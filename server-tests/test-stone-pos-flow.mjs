#!/usr/bin/env node
// Local-only: real POS service/store/worker over disposable PGlite; no network or environment credentials.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';
const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
function load(file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stone-flow-'));
  const out = path.join(dir, 'module.cjs');
  try {
    esbuild.buildSync({ entryPoints: [path.join(root, file)], outfile: out, bundle: true,
      platform: 'node', format: 'cjs', target: 'node18', logLevel: 'silent' });
    return require(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const core = load('src/server/stone-core.ts');
const { SupabaseStoneStore } = load('src/server/stone-store.ts');
const { SupabaseStonePosStore } = load('src/server/stone-pos-store.ts');
const { StonePosService } = load('src/server/stone-pos.ts');
const { stageStonePaid, stageStoneRefunded } = load('src/server/stone-order.ts');
const db = new PGlite();
const sql = async (query, params = []) => (await db.query(query, params)).rows;
const rpcDb = {
  async rpc(name, args) {
    assert.match(name, /^[a-z_]+$/);
    const keys = Object.keys(args);
    assert.ok(keys.every(key => /^p_[a-z0-9_]+$/.test(key)));
    try {
      const rows = await sql(`SELECT public.${name}(${keys.map((key, i) => `${key} := $${i + 1}`).join(',')}) AS result`,
        Object.values(args).map(value => value && typeof value === 'object' ? JSON.stringify(value) : value));
      return { data: rows[0]?.result ?? null };
    } catch (error) { return { error }; }
  },
};
const env = { STONE_ACCOUNT_ID: 'acc_fixture', STONE_TENANT_ID: 'tenant-a', STONE_SECRET_KEY: 'sk_fixture' };
const store = new SupabaseStoneStore(rpcDb);
const posStore = new SupabaseStonePosStore(rpcDb);
const st = { pizzariaConfig: { stoneConnectEnabled: true }, orders: [], tables: [], comandas: [] };
const calls = { post: 0, apply: 0, fiscal: 0, close: 0 };
const deps = {
  isEnabled: async tenant => tenant === 'tenant-a',
  async applyPayment(tenant, attempt, event) {
    assert.equal(tenant, 'tenant-a');
    const staged = event.kind === 'refunded' ? stageStoneRefunded(st, attempt, event) : stageStonePaid(st, attempt, event);
    st.orders[st.orders.findIndex(order => order.id === attempt.orderId)] = staged.order;
    for (const table of staged.tables) st.tables[st.tables.findIndex(row => row.id === table.id)] = table;
    calls.apply++;
    return { fullyPaid: staged.fullyPaid };
  },
  async issueFiscal(tenant, orderId) { calls.fiscal++; if (orderId === 'sale-fiscal-fails') throw new Error('FISCAL_FIXTURE_FAILURE'); },
  async closeStoneOrder(attempt, event) { assert.equal(attempt.externalOrderId, event.orderId); calls.close++; },
};
function localSale(id) {
  st.orders.push({ id, status: 'aberta', items: [{ id: `item-${id}`, price: 12.5 }], paymentLog: [] });
  st.tables.push({ id: `table-${id}`, currentOrder: id, status: 'occupied' });
}
function input(id) {
  return { tenantId: 'tenant-a', orderId: id, accountId: 'acc_fixture', requestId: `request-${id}`, amountCents: 1250,
    displayName: `Venda ${id}`, customerName: 'Estabelecimento fixture', terminalSerial: 'POS_FIXTURE',
    mode: 'listed', paymentMethod: 'credit', serviceRefererName: 'partner_fixture' };
}
function payload(id, remoteOrder, changes = {}) {
  const refunded = changes.refunded === true;
  return JSON.stringify({ id, type: refunded ? 'charge.refunded' : 'charge.paid', created_at: new Date().toISOString(),
    account: { id: changes.account || 'acc_fixture' }, data: { id: changes.charge || `ch_${remoteOrder}`, amount: changes.amount || 1250,
      paid_amount: changes.amount || 1250, ...(refunded ? { canceled_amount: 1250, canceled_at: new Date().toISOString() } : {}),
      status: refunded ? 'canceled' : 'paid', currency: 'BRL', payment_method: 'credit_card',
      order: { id: remoteOrder }, metadata: { terminal_serial_number: changes.serial || 'POS_FIXTURE' } } });
}
async function ingest(raw, verification = 'verified') {
  const parsed = await core.parseStoneWebhook(raw, {}, () => ({ status: verification }));
  assert.equal(parsed.ok, true);
  return store.ingestWebhook(core.ingressFromParse(parsed));
}
async function work() { return core.runStoneWorkerOnce(store, deps, 'fixture-worker'); }
function response(remoteOrder) {
  return { status: 200, json: async () => ({ id: remoteOrder, amount: 1250, currency: 'BRL', closed: false,
    poi_payment_settings: { devices_serial_number: ['POS_FIXTURE'] } }) };
}
try {
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;');
  for (const name of ['20261211_stone_connect_webhook.sql', '20261212_stone_pos_orders.sql']) {
    await db.exec(fs.readFileSync(path.join(root, 'supabase/migrations', name), 'utf8'));
  }
  localSale('sale-early');
  const rawPaid = payload('hook_early', 'or_early');
  let fixtureError;
  const service = new StonePosService(posStore, { env, fetch: async () => {
    try {
    calls.post++;
    const reserved = await posStore.getLatest('tenant-a', 'sale-early');
    assert.equal(reserved.state, 'SENDING');
    assert.equal(reserved.externalOrderId, null);
    await ingest(rawPaid);
    const early = await work();
    assert.equal(early.reason, 'STONE_ATTEMPT_NOT_FOUND_DEFERRED');
    assert.equal(calls.apply, 0);
    return response('or_early');
    } catch (error) { fixtureError = error; throw error; }
  } });
  const sent = await service.send(input('sale-early'));
  if (fixtureError) throw fixtureError;
  assert.equal(sent.request.externalOrderId, 'or_early');
  assert.equal(sent.request.paymentStatus, 'PENDING');
  assert.equal((await work()).status, 'applied');
  assert.equal(st.orders[0].status, 'finalizada');
  assert.equal(st.orders[0].paymentLog.length, 1);
  assert.equal(st.tables[0].status, 'free');
  assert.equal(calls.fiscal, 1); assert.equal(calls.close, 1);
  assert.equal((await posStore.getLatest('tenant-a', 'sale-early')).paymentStatus, 'PAID');
  const attempt = await store.findAttempt({ accountId: 'acc_fixture', orderId: 'or_early', chargeId: 'ch_or_early' });
  assert.equal(attempt.externalChargeId, 'ch_or_early');
  console.log('PASS SQL+service+worker: webhook before link, one payment/close/fiscal and charge bound');

  assert.equal((await ingest(rawPaid)).duplicate, true);
  assert.equal(await work(), null);
  await ingest(payload('hook_same_charge_new_event', 'or_early'));
  assert.equal((await work()).status, 'applied');
  assert.equal(calls.apply, 1); assert.equal(calls.fiscal, 1); assert.equal(calls.close, 1);
  assert.equal((await service.send(input('sale-early'))).created, false);
  assert.equal(calls.post, 1);
  assert.equal(await posStore.getLatest('tenant-b', 'sale-early'), null);
  console.log('PASS duplicate event/new hook for same charge and restart-style replay do not duplicate effects');

  await ingest(payload('hook_wrong_order', 'or_inconsistent', { charge: 'ch_or_early' }));
  // The SQL correlation rejects this even before the worker's defensive guard.
  assert.equal((await work()).reason, 'STONE_ATTEMPT_NOT_FOUND');
  assert.equal(calls.apply, 1); assert.equal(calls.close, 1);

  await ingest(payload('hook_refund', 'or_early', { refunded: true }));
  assert.equal((await work()).status, 'applied');
  assert.equal((await posStore.getLatest('tenant-a', 'sale-early')).paymentStatus, 'REFUNDED');
  assert.equal(st.orders[0].paymentLog.length, 1);
  assert.equal(st.orders[0].paymentLog[0].refunds.length, 1);
  assert.equal(st.tables[0].status, 'free');
  await ingest(payload('hook_paid_after_refund', 'or_early'));
  assert.equal((await work()).reason, 'STONE_PAID_AFTER_REFUND_IGNORED');
  assert.equal(calls.fiscal, 1); assert.equal(calls.close, 1);
  assert.equal(await store.findAttempt({ accountId: 'acc_fixture', orderId: 'or_early', chargeId: 'ch_wrong' }), null);
  console.log('PASS refund preserves history/table and paid-after-refund/second charge cannot reuse the link');

  localSale('sale-persist-fails');
  let failFirstLink = true;
  const flakyStore = {
    reserve: posStore.reserve.bind(posStore), getLatest: posStore.getLatest.bind(posStore),
    getByRequestId: posStore.getByRequestId.bind(posStore),
    async finish(value) {
      if (failFirstLink && value.state === 'AWAITING_PAYMENT') { failFirstLink = false; throw new Error('fixture DB unavailable'); }
      return posStore.finish(value);
    },
  };
  const flakyService = new StonePosService(flakyStore, { env, fetch: async () => { calls.post++; return response('or_persist'); } });
  await assert.rejects(flakyService.send(input('sale-persist-fails')), error => error.code === 'STONE_POS_LINK_PERSISTENCE_UNKNOWN');
  const recovered = await posStore.getLatest('tenant-a', 'sale-persist-fails');
  assert.equal(recovered.state, 'UNKNOWN'); assert.equal(recovered.externalOrderId, 'or_persist');
  assert.equal((await flakyService.send(input('sale-persist-fails'))).created, false);
  assert.equal(calls.post, 2);
  await ingest(payload('hook_bad_terminal', 'or_persist', { serial: 'POS_OTHER' }));
  assert.equal((await work()).reason, 'STONE_TERMINAL_SERIAL_MISMATCH');
  assert.equal(st.orders[1].paymentLog.length, 0);
  await ingest(payload('hook_persist_paid', 'or_persist'));
  assert.equal((await work()).status, 'applied');
  assert.equal((await posStore.getLatest('tenant-a', 'sale-persist-fails')).paymentStatus, 'PAID');
  console.log('PASS lost link write retains known remote ID/UNKNOWN, never resends, and rejects wrong terminal');

  localSale('sale-fiscal-fails');
  const fiscalService = new StonePosService(posStore, { env, fetch: async () => response('or_fiscal') });
  await fiscalService.send(input('sale-fiscal-fails'));
  await ingest(payload('hook_fiscal_failure', 'or_fiscal'));
  const before = { ...calls };
  assert.equal((await work()).status, 'failed');
  assert.equal(calls.fiscal, before.fiscal + 1); assert.equal(calls.close, before.close + 1);
  assert.equal(st.orders[2].status, 'finalizada');
  await ingest(payload('hook_fiscal_failure_repeat', 'or_fiscal'));
  assert.equal((await work()).status, 'failed');
  assert.equal(calls.fiscal, before.fiscal + 1); assert.equal(calls.close, before.close + 1);
  console.log('PASS fiscal failure does not prevent provider close and a new event does not repeat fiscal/payment');
  console.log('test-stone-pos-flow: ok (PGlite disposable, network mocked, no real financial/fiscal action)');
} finally { await db.close(); }
