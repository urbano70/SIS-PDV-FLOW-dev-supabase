#!/usr/bin/env node
/* Local-only SQL test (PGlite descartável). Nunca lê DATABASE_URL, credenciais Supabase ou dados Stone. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import esbuild from 'esbuild';

const pgliteEntry = process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite';
const { PGlite } = await import(pgliteEntry);
const root = resolve(import.meta.dirname, '..');
const migrations = [
  '20261211_stone_connect_webhook.sql',
  '20261212_stone_pos_orders.sql',
  '20261216_stone_terminal_pos_payments.sql',
];

const out = join(mkdtempSync(join(tmpdir(), 'stone-terminal-sql-')), 'store.cjs');
esbuild.buildSync({ entryPoints: [resolve(root, 'src/server/stone-terminal-store.ts')], bundle: true, platform: 'node', format: 'cjs', target: 'node18', outfile: out, logLevel: 'silent' });
const { StoneTerminalStore } = createRequire(import.meta.url)(out);

const db = new PGlite('memory://stone-terminal-payments-sql-test');
const pgPool = { query: (sql, params = []) => db.query(sql, params) };
const store = new StoneTerminalStore({ pgPool, supabase: null });
let checks = 0;
const pass = (message) => { checks += 1; console.log(`PASS ${message}`); };

const attemptInput = (overrides = {}) => ({
  tenantId: 'tenant-a', terminalId: 'terminal-1', userId: 'waiter-1', role: 'waiter', kind: 'salon',
  orderId: 'order-1', deliveryOrderId: null, amount: 12.5, paymentMethod: 'CREDIT', installments: 1,
  idempotencyKey: 'key-1', ...overrides,
});

try {
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  `);
  for (const file of migrations) await db.exec(await readFile(resolve(root, 'supabase/migrations', file), 'utf8'));
  await db.exec(await readFile(resolve(root, 'supabase/migrations', migrations[2]), 'utf8'));
  pass('migração aplica duas vezes sobre o schema Stone existente');

  // Linha legada STONE_CONNECT com a mesma chave não conflita com STONE_POS_APP.
  await db.query(
    `INSERT INTO public.payment_attempts (id, tenant_id, order_id, provider, status, amount_cents, idempotency_key)
     VALUES ('legacy-1', 'tenant-a', 'order-1', 'STONE_CONNECT', 'PENDING', 1250, 'key-1')`,
  );

  const first = await store.createPaymentAttempt(attemptInput());
  assert.equal(first.status, 'CREATED'); assert.equal(first.amountCents, 1250); assert.equal(first.reused, undefined);
  assert.match(first.stoneOrderReference, /^\d{12}$/);
  const again = await store.createPaymentAttempt(attemptInput());
  assert.equal(again.paymentAttemptId, first.paymentAttemptId); assert.equal(again.reused, true);
  await assert.rejects(() => store.createPaymentAttempt(attemptInput({ amount: 99 })), /STONE_PAYMENT_ATTEMPT_IDEMPOTENCY_CONFLICT/);
  pass('idempotência por (tenant, provider, chave) devolve a mesma tentativa e recusa conflito');

  const otherTenant = await store.createPaymentAttempt(attemptInput({ tenantId: 'tenant-b' }));
  assert.notEqual(otherTenant.paymentAttemptId, first.paymentAttemptId);
  assert.equal(await store.getPaymentAttempt('tenant-b', first.paymentAttemptId), null);
  pass('isolamento por tenant');

  const open = await store.listOpenPaymentAttempts('tenant-a', 'order-1');
  assert.deepEqual(open.map((attempt) => attempt.paymentAttemptId), [first.paymentAttemptId]);
  pass('tentativas abertas ignoram outros providers');

  const byItems = await store.createPaymentAttempt(attemptInput({ orderId: 'order-items', idempotencyKey: 'key-items', selectedItems: { 'item-1': 2 }, payerName: 'Ana' }));
  assert.equal(first.selectedItems, null); assert.equal(first.payerName, null);
  const reread = await store.getPaymentAttempt('tenant-a', byItems.paymentAttemptId);
  assert.deepEqual(reread.selectedItems, { 'item-1': 2 }); assert.equal(reread.payerName, 'Ana');
  pass('pagamento por itens guarda seleção e pagador em request_params (sem migração)');

  const approved = await store.recordPaymentAttemptResult('tenant-a', first.paymentAttemptId, {
    status: 'APPROVED', result: { code: '0', atk: 'atk-1' }, transactionKey: 'atk-1', initiatorTransactionKey: 'itk-1', paidAt: new Date().toISOString(),
  });
  assert.equal(approved.changed, true); assert.equal(approved.attempt.status, 'APPROVED'); assert.equal(approved.attempt.transactionKey, 'atk-1');
  const retry = await store.recordPaymentAttemptResult('tenant-a', first.paymentAttemptId, {
    status: 'DECLINED', result: { code: '9' }, transactionKey: null,
  });
  assert.equal(retry.changed, false); assert.equal(retry.attempt.status, 'APPROVED');
  assert.equal((await store.listOpenPaymentAttempts('tenant-a', 'order-1')).length, 0);
  pass('resultado é gravado uma vez; reenvio não rebaixa APPROVED');

  const second = await store.createPaymentAttempt(attemptInput({ idempotencyKey: 'key-2' }));
  await assert.rejects(() => store.recordPaymentAttemptResult('tenant-a', second.paymentAttemptId, {
    status: 'APPROVED', result: { code: '0', atk: 'atk-1' }, transactionKey: 'atk-1', paidAt: new Date().toISOString(),
  }), /STONE_PAYMENT_TRANSACTION_DUPLICATED/);
  assert.equal((await store.getPaymentAttempt('tenant-a', second.paymentAttemptId)).status, 'CREATED');
  pass('o mesmo ATK não quita duas tentativas');

  const legacy = (await db.query(`SELECT status FROM public.payment_attempts WHERE id = 'legacy-1'`)).rows[0];
  assert.equal(legacy.status, 'PENDING');
  pass('linha STONE_CONNECT existente permanece intacta');

  console.log(`test-stone-terminal-payments-sql: ok (${checks} cenários, PGlite descartável)`);
} finally {
  await db.close();
}
