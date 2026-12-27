#!/usr/bin/env node
/* Local-only SQL test. Never reads DATABASE_URL, Supabase credentials, or Stone data. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const pgliteEntry = process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite';
const { PGlite } = await import(pgliteEntry);
const root = resolve(import.meta.dirname, '..');
const previousMigration = await readFile(resolve(root, 'supabase/migrations/20261211_stone_connect_webhook.sql'), 'utf8');
const migration = await readFile(resolve(root, 'supabase/migrations/20261212_stone_pos_orders.sql'), 'utf8');
const listMigration = await readFile(resolve(root, 'supabase/migrations/20261223_stone_pos_operations_list.sql'), 'utf8');
const closeMigration = await readFile(resolve(root, 'supabase/migrations/20261227_stone_pos_close.sql'), 'utf8');
const closeStatusFixMigration = await readFile(resolve(root, 'supabase/migrations/20261227_stone_pos_close_status_fix.sql'), 'utf8');
const db = new PGlite('memory://stone-pos-store-sql-test');
let checks = 0;

const query = (sql, params = []) => db.query(sql, params);
const scalar = async (sql, params = []) => (await query(sql, params)).rows[0];
const resultJson = value => (typeof value === 'string' ? JSON.parse(value) : value);
const requestFrom = value => resultJson(resultJson(value).request);
const reserve = async ({
  id = `req-${Date.now()}-${Math.random()}`,
  tenant = 'tenant-a',
  order = `order-${id}`,
  account = 'acc-a',
  amount = 12500,
  request = id,
  fingerprint = `fp-${request}`,
  serial = 'POS-A',
  mode = 'listed',
  method = 'credit',
} = {}) => resultJson((await query(
  'SELECT public.stone_pos_reserve($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS result',
  [id, tenant, order, account, amount, request, fingerprint, serial, mode, method],
)).rows[0].result);
const finish = async (tenant, id, state, externalOrderId = null, errorCode = null) => resultJson((await query(
  'SELECT public.stone_pos_finish($1,$2,$3,$4,$5) AS result',
  [tenant, id, state, externalOrderId, errorCode],
)).rows[0].result);
const expectFailure = async (fn, pattern) => assert.rejects(fn, pattern);

const ingest = async ({
  id,
  hash = id,
  verification = 'verified',
  ingress = 'received',
  account = 'acc-a',
  charge = `ch-${id}`,
  order = 'or_1',
  amount = 12500,
  type = 'charge.paid',
}) => resultJson((await query(
  `SELECT public.stone_ingest_webhook(
     $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14
   ) AS result`,
  [id, `{"id":"${id}"}`, hash, verification, null, ingress, type, account,
    charge, order, null, amount, 'BRL', JSON.stringify({ externalEventId: id })],
)).rows[0].result);

try {
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  `);
  await db.exec(previousMigration);
  await db.exec(migration);
  await db.exec(closeMigration);
  await db.exec(closeStatusFixMigration);
  await db.exec(listMigration);
  await db.exec(migration);
  await db.exec(closeMigration);
  await db.exec(closeStatusFixMigration);
  await db.exec(listMigration);
  checks += 1;
  console.log('PASS migration applies twice without dropping existing Stone schema');

  const first = await reserve({ id: 'pos-1', order: 'local-1', request: 'request-1', fingerprint: 'fingerprint-1' });
  const firstRequest = requestFrom(first);
  assert.equal(first.should_send, true);
  assert.equal(firstRequest.state, 'SENDING');
  assert.equal(firstRequest.payment_status, 'PENDING');
  const otherTenantRequest = await reserve({ id: 'pos-tenant-b', tenant: 'tenant-b', order: 'local-1', request: 'request-1', fingerprint: 'fingerprint-b' });
  const otherTenant = requestFrom(otherTenantRequest);
  assert.equal((await scalar('SELECT public.stone_pos_get_latest($1,$2) AS result', ['tenant-a', 'local-1'])).result.id, firstRequest.id);
  assert.equal(resultJson((await scalar('SELECT public.stone_pos_get_latest($1,$2) AS result', ['tenant-b', 'local-1'])).result).id, otherTenant.id);
  assert.equal(resultJson((await scalar('SELECT public.stone_pos_get_by_request_id($1,$2) AS result', ['tenant-b', 'request-1'])).result).id, otherTenant.id);
  assert.equal((await scalar('SELECT public.stone_pos_get_by_request_id($1,$2) AS result', ['tenant-b', 'request-absent'])).result, null);
  const attempt = await scalar(
    `SELECT id, provider, status, amount_cents, payment_method, account_id,
            external_charge_id, external_order_id, metadata
       FROM public.payment_attempts
      WHERE id = $1`,
    [firstRequest.attempt_id],
  );
  assert.equal(attempt.provider, 'STONE_CONNECT');
  assert.equal(attempt.status, 'PENDING');
  assert.equal(Number(attempt.amount_cents), 12500);
  assert.equal(attempt.external_charge_id, null);
  assert.equal(attempt.external_order_id, null);
  assert.deepEqual(resultJson(attempt.metadata), { stonePos: true, terminalSerial: 'POS-A', mode: 'listed' });
  checks += 1;
  console.log('PASS reserve creates one pending attempt with no external refs');

  const retry = await reserve({ id: 'pos-different-id', order: 'local-1', request: 'request-1', fingerprint: 'fingerprint-1' });
  assert.equal(retry.should_send, false);
  assert.equal(requestFrom(retry).id, firstRequest.id);
  await expectFailure(
    () => reserve({ id: 'pos-conflict', order: 'local-1', request: 'request-1', fingerprint: 'other-fingerprint' }),
    /stone_pos_request_fingerprint_conflict/,
  );
  await expectFailure(
    () => reserve({ id: 'pos-active', order: 'local-1', request: 'request-2', fingerprint: 'fingerprint-2' }),
    /stone_pos_order_payment_active_or_finalized/,
  );
  assert.equal(Number((await scalar("SELECT count(*) AS n FROM public.payment_attempts WHERE tenant_id = 'tenant-a' AND order_id = 'local-1'")).n), 1);
  checks += 1;
  console.log('PASS tenant/request fingerprint idempotency and active-order exclusion');

  const awaiting = await finish('tenant-a', firstRequest.id, 'AWAITING_PAYMENT', 'or_1');
  assert.equal(awaiting.state, 'AWAITING_PAYMENT');
  assert.equal(awaiting.external_order_id, 'or_1');
  const linkedAttempt = await scalar('SELECT external_order_id, status FROM public.payment_attempts WHERE id = $1', [firstRequest.attempt_id]);
  assert.equal(linkedAttempt.external_order_id, 'or_1');
  assert.equal(linkedAttempt.status, 'PENDING');
  const latest = resultJson((await scalar('SELECT public.stone_pos_get_latest($1,$2) AS result', ['tenant-a', 'local-1'])).result);
  assert.equal(latest.payment_status, 'PENDING');
  const unknownRequest = await reserve({ id: 'pos-unknown', order: 'local-unknown', request: 'request-unknown', fingerprint: 'fingerprint-unknown' });
  const unknown = requestFrom(unknownRequest);
  const unknownFinished = await finish('tenant-a', unknown.id, 'UNKNOWN', 'or_unknown', 'STONE_POS_LINK_PERSIST_FAILED');
  assert.equal(unknownFinished.state, 'UNKNOWN');
  assert.equal(unknownFinished.external_order_id, 'or_unknown');
  assert.equal(unknownFinished.error_code, 'STONE_POS_LINK_PERSIST_FAILED');
  assert.equal((await scalar('SELECT external_order_id FROM public.payment_attempts WHERE id = $1', [unknown.attempt_id])).external_order_id, 'or_unknown');
  const capturedRequest = await reserve({ id: 'pos-captured', order: 'local-captured', request: 'request-captured', fingerprint: 'fingerprint-captured' });
  const captured = requestFrom(capturedRequest);
  await finish('tenant-a', captured.id, 'AWAITING_PAYMENT', 'or_captured');
  await query('SELECT public.stone_claim_effect($1,$2,$3,$4,$5)', ['tenant-a', captured.attempt_id, 'local-captured', 'payment', 'stone:ch_captured:paid']);
  await query("SELECT public.stone_finish_effect($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)", ['tenant-a', captured.attempt_id, 'local-captured', 'payment', 'stone:ch_captured:paid', 'done', JSON.stringify({ chargeId: 'ch_captured' }), 'paid', null]);
  assert.equal((await scalar('SELECT external_charge_id FROM public.payment_attempts WHERE id = $1', [captured.attempt_id])).external_charge_id, 'ch_captured');
  await query("UPDATE public.payment_attempts SET response_data = response_data || '{\"chargeId\":\"ch_other\"}'::jsonb WHERE id = $1", [captured.attempt_id]);
  assert.equal((await scalar('SELECT external_charge_id FROM public.payment_attempts WHERE id = $1', [captured.attempt_id])).external_charge_id, 'ch_captured');
  const failedRequest = await reserve({ id: 'pos-late', order: 'local-late', request: 'request-late', fingerprint: 'fingerprint-late' });
  const failed = requestFrom(failedRequest);
  await finish('tenant-a', failed.id, 'FAILED', null, 'STONE_BAD_REQUEST');
  await reserve({ id: 'pos-late-new', order: 'local-late', request: 'request-late-new', fingerprint: 'fingerprint-late-new' });
  await expectFailure(
    () => finish('tenant-a', failed.id, 'AWAITING_PAYMENT', 'or_late'),
    /stone_pos_order_payment_active_or_finalized/,
  );
  checks += 1;
  console.log('PASS finish validates or_, preserves UNKNOWN links, captures one charge, and rejects late link after a new active reservation');

  const paidRequest = await reserve({ id: 'pos-paid', order: 'local-paid', request: 'request-paid', fingerprint: 'fingerprint-paid' });
  const paid = requestFrom(paidRequest);
  await finish('tenant-a', paid.id, 'AWAITING_PAYMENT', 'or_paid');
  await query("UPDATE public.payment_attempts SET status = 'PAID' WHERE id = $1", [paid.attempt_id]);
  const paidLatest = resultJson((await scalar('SELECT public.stone_pos_get_by_request_id($1,$2) AS result', ['tenant-a', 'request-paid'])).result);
  assert.equal(paidLatest.payment_status, 'PAID');
  const noDowngrade = await finish('tenant-a', paid.id, 'FAILED', null, 'STONE_TIMEOUT');
  assert.equal(noDowngrade.payment_status, 'PAID');
  await query("UPDATE public.payment_attempts SET status = 'ERROR' WHERE id = $1", [paid.attempt_id]);
  const stillPaid = resultJson((await scalar('SELECT public.stone_pos_get_latest($1,$2) AS result', ['tenant-a', 'local-paid'])).result);
  assert.equal(stillPaid.payment_status, 'PAID');
  await query("UPDATE public.payment_attempts SET status = 'PAID' WHERE id = $1", [paid.attempt_id]);
  await query("UPDATE public.stone_pos_requests SET payment_status = 'PENDING' WHERE id = $1", [paid.id]);
  const closed = resultJson((await scalar('SELECT public.stone_pos_close($1,$2) AS result', ['tenant-a', paid.id])).result);
  assert.equal(closed.payment_status, 'PAID');
  assert.ok(closed.pos_closed_at);
  const closedAgain = resultJson((await scalar('SELECT public.stone_pos_close($1,$2) AS result', ['tenant-a', paid.id])).result);
  assert.equal(closedAgain.payment_status, 'PAID');
  const visible = resultJson((await scalar('SELECT public.stone_pos_list($1,$2) AS result', ['tenant-a', 100])).result);
  assert.equal(visible.some(row => row.id === paid.id), false);
  checks += 1;
  console.log('PASS close local idempotency hides paid operation without changing payment status');
  await expectFailure(
    () => reserve({ id: 'pos-paid-2', order: 'local-paid', request: 'request-paid-2', fingerprint: 'fingerprint-paid-2' }),
    /stone_pos_order_payment_active_or_finalized/,
  );
  checks += 1;
  console.log('PASS current payment status is joined and paid/refunded cannot downgrade or duplicate');

  const deferredRequest = await reserve({ id: 'pos-defer', order: 'local-defer', request: 'request-defer', fingerprint: 'fingerprint-defer' });
  const deferred = requestFrom(deferredRequest);
  await ingest({ id: 'hook-defer', order: 'or_defer', charge: 'ch-defer' });
  const deferredLease = resultJson((await scalar("SELECT public.stone_claim_webhook('worker-defer', 60) AS result")).result);
  assert.equal(deferredLease.status, 'processing');
  assert.equal(await scalar('SELECT public.stone_defer_unmatched_webhook($1) AS result', [deferredLease.id]).then(row => row.result), true);
  const deferredInbox = await scalar('SELECT status, next_attempt_at, last_error FROM public.stone_webhook_inbox WHERE id = $1', [deferredLease.id]);
  assert.equal(deferredInbox.status, 'received');
  assert.ok(deferredInbox.next_attempt_at);
  assert.equal(deferredInbox.last_error, 'STONE_ATTEMPT_NOT_FOUND');
  await finish('tenant-a', deferred.id, 'AWAITING_PAYMENT', 'or_defer');
  const linkedDeferred = await scalar('SELECT status, next_attempt_at, last_error FROM public.stone_webhook_inbox WHERE id = $1', [deferredLease.id]);
  assert.equal(linkedDeferred.status, 'received');
  assert.equal(linkedDeferred.last_error, null);
  await query("SELECT public.stone_finish_webhook($1,'applied',NULL)", [deferredLease.id]);
  checks += 1;
  console.log('PASS verified unmatched webhook is bounded/requeued and finish links it exactly');

  const raceRequest = await reserve({ id: 'pos-race', order: 'local-race', request: 'request-race', fingerprint: 'fingerprint-race' });
  const race = requestFrom(raceRequest);
  await ingest({ id: 'hook-race', order: 'or_race', charge: 'ch-race' });
  const raceLease = resultJson((await scalar("SELECT public.stone_claim_webhook('worker-race', 60) AS result")).result);
  await query("SELECT public.stone_finish_webhook($1,'quarantined','STONE_ATTEMPT_NOT_FOUND')", [raceLease.id]);
  assert.equal((await scalar('SELECT status FROM public.stone_webhook_inbox WHERE id = $1', [raceLease.id])).status, 'quarantined');
  await finish('tenant-a', race.id, 'AWAITING_PAYMENT', 'or_race');
  assert.equal((await scalar('SELECT status FROM public.stone_webhook_inbox WHERE id = $1', [raceLease.id])).status, 'received');
  await query("SELECT public.stone_finish_webhook($1,'quarantined','STONE_ATTEMPT_NOT_FOUND')", [raceLease.id]);
  assert.equal((await scalar('SELECT status FROM public.stone_webhook_inbox WHERE id = $1', [raceLease.id])).status, 'received');
  await query("SELECT public.stone_finish_webhook($1,'applied',NULL)", [raceLease.id]);
  checks += 1;
  console.log('PASS stale worker quarantine cannot overwrite a concurrent exact requeue');

  const conflictRequest = await reserve({ id: 'pos-conflict-hook', order: 'local-conflict-hook', request: 'request-conflict-hook', fingerprint: 'fingerprint-conflict-hook' });
  const conflict = requestFrom(conflictRequest);
  await ingest({ id: 'hook-conflict', order: 'or_conflict', charge: 'ch-conflict', hash: 'hash-a' });
  await ingest({ id: 'hook-conflict', order: 'or_conflict', charge: 'ch-conflict', hash: 'hash-b' });
  const conflictLease = resultJson((await scalar("SELECT public.stone_claim_webhook('worker-conflict', 60) AS result")).result);
  await query("SELECT public.stone_finish_webhook($1,'quarantined','STONE_ATTEMPT_NOT_FOUND')", [conflictLease.id]);
  await finish('tenant-a', conflict.id, 'AWAITING_PAYMENT', 'or_conflict');
  const conflictInbox = await scalar('SELECT status, conflict_count FROM public.stone_webhook_inbox WHERE id = $1', [conflictLease.id]);
  assert.equal(conflictInbox.status, 'quarantined');
  assert.equal(Number(conflictInbox.conflict_count), 1);
  checks += 1;
  console.log('PASS conflicting webhook is never promoted by finish');

  const invalidRequest = await reserve({ id: 'pos-invalid-hook', order: 'local-invalid-hook', request: 'request-invalid-hook', fingerprint: 'fingerprint-invalid-hook' });
  const invalid = requestFrom(invalidRequest);
  await ingest({ id: 'hook-invalid', order: 'or_invalid', charge: 'ch-invalid', verification: 'invalid', ingress: 'quarantined' });
  await finish('tenant-a', invalid.id, 'AWAITING_PAYMENT', 'or_invalid');
  const invalidInbox = await scalar("SELECT status, verification_status FROM public.stone_webhook_inbox WHERE external_event_id = 'hook-invalid'");
  assert.equal(invalidInbox.status, 'quarantined');
  assert.equal(invalidInbox.verification_status, 'invalid');
  checks += 1;
  console.log('PASS invalid/unverified webhook remains quarantined');

  await query("UPDATE public.stone_webhook_inbox SET attempt_count = 12, received_at = now() WHERE external_event_id = 'hook-defer'");
  const bounded = await scalar("SELECT public.stone_defer_unmatched_webhook(id) AS result FROM public.stone_webhook_inbox WHERE external_event_id = 'hook-defer'");
  assert.equal(bounded.result, false);
  checks += 1;
  console.log('PASS deferral stops at 12 attempts');

  const privileges = await scalar(`
    SELECT
      has_function_privilege('anon', 'public.stone_pos_reserve(text,text,text,text,integer,text,text,text,text,text)', 'EXECUTE') AS anon_reserve,
      has_function_privilege('authenticated', 'public.stone_pos_finish(text,text,text,text,text)', 'EXECUTE') AS authenticated_finish,
      has_function_privilege('service_role', 'public.stone_pos_reserve(text,text,text,text,integer,text,text,text,text,text)', 'EXECUTE') AS service_reserve,
      has_function_privilege('service_role', 'public.stone_defer_unmatched_webhook(text)', 'EXECUTE') AS service_defer
  `);
  assert.equal(privileges.anon_reserve, false);
  assert.equal(privileges.authenticated_finish, false);
  assert.equal(privileges.service_reserve, true);
  assert.equal(privileges.service_defer, true);
  const rls = await scalar("SELECT relrowsecurity FROM pg_class WHERE oid = 'public.stone_pos_requests'::regclass");
  assert.equal(rls.relrowsecurity, true);
  assert.equal((await scalar("SELECT public.stone_pos_requeue_linked_webhooks($1,$2,$3) AS result", ['tenant-b', 'acc-a', 'or_1'])).result, 0);
  checks += 1;
  console.log('PASS tenant read isolation, RPC service_role-only privileges, and RLS');

  console.log(`PASS: ${checks} Stone POS SQL scenarios in disposable PGlite`);
} finally {
  await db.close();
}
