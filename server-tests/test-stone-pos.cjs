#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const esbuild = require('esbuild');
const ROOT = path.resolve(__dirname, '..');
function load(file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stone-pos-test-'));
  const out = path.join(dir, 'module.cjs');
  try {
    esbuild.buildSync({ entryPoints: [path.join(ROOT, file)], bundle: true, platform: 'node', format: 'cjs', target: 'node18', outfile: out, logLevel: 'silent' });
    return require(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const api = load('src/server/stone-api.ts');
const config = load('src/server/stone-config.ts');
const pos = load('src/server/stone-pos.ts');
const routes = load('src/server/stone-pos-routes.ts');
const order = load('src/server/stone-order.ts');
const env = {
  STONE_ACCOUNT_ID: 'acc_fixture', STONE_TENANT_ID: 'tenant-a', STONE_SECRET_KEY: 'sk_fixture',
  STONE_SERVICE_REFERER_NAME: 'partner_fixture', STONE_WEBHOOK_USERNAME: 'fixture', STONE_WEBHOOK_PASSWORD: 'fixture-password',
};
const prepared = {
  tenantId: 'tenant-a', orderId: 'venda-1', accountId: 'acc_fixture', requestId: 'request-1',
  amountCents: 1250, displayName: 'Venda fixture', customerName: 'Cliente fixture',
  terminalSerial: 'SERIAL_FIXTURE', mode: 'listed', paymentMethod: 'credit', serviceRefererName: 'partner_fixture',
};
const response = (changes = {}) => ({ id: 'or_fixture', amount: 1250, currency: 'BRL', closed: false,
  poi_payment_settings: { devices_serial_number: ['SERIAL_FIXTURE'] }, ...changes });
class MemoryStore {
  constructor() { this.rows = []; this.failAwaiting = false; }
  async reserve(input) {
    const previous = await this.getByRequestId(input.tenantId, input.requestId);
    if (previous) {
      if (previous.fingerprint !== input.fingerprint) throw new Error('stone_pos_request_conflict');
      return { request: previous, shouldSend: false };
    }
    // Recheck after the async read to emulate the database's serialized reservation.
    const raced = this.rows.find(row => row.tenantId === input.tenantId && row.requestId === input.requestId);
    if (raced) return { request: raced, shouldSend: false };
    const active = this.rows.find(row => row.tenantId === input.tenantId && row.orderId === input.orderId && row.state !== 'FAILED');
    if (active) throw new Error('stone_pos_active');
    const row = { ...input, id: `fixture-${this.rows.length}`, attemptId: 'fixture-attempt', state: 'SENDING',
      paymentStatus: 'PENDING', externalOrderId: null, posClosedAt: null, errorCode: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    this.rows.push(row); return { request: row, shouldSend: true };
  }
  async finish(input) {
    if (this.failAwaiting && input.state === 'AWAITING_PAYMENT') throw new Error('private database detail');
    const row = this.rows.find(row => row.id === input.id && row.tenantId === input.tenantId);
    if (!row) throw new Error('stone_pos_not_found');
    Object.assign(row, { state: input.state, externalOrderId: input.externalOrderId || row.externalOrderId,
      errorCode: input.errorCode || null, updatedAt: new Date().toISOString() });
    return row;
  }
  async getByRequestId(tenant, requestId) { return this.rows.find(row => row.tenantId === tenant && row.requestId === requestId) || null; }
  async getLatest(tenant, orderId) { return this.rows.findLast(row => row.tenantId === tenant && row.orderId === orderId) || null; }
  async close(tenant, id) { const row = this.rows.find(candidate => candidate.tenantId === tenant && candidate.id === id); if (!row) throw new Error('stone_pos_not_found'); row.posClosedAt = new Date().toISOString(); return row; }
}
async function testApi() {
  let calls = 0;
  await api.createStonePosOrder('acc_fixture', prepared, { env, fetch: async (url, options) => {
    calls++;
    assert.equal(url, 'https://api.pagar.me/core/v5/orders/');
    assert.equal(options.method, 'POST'); assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, `Basic ${Buffer.from('sk_fixture:').toString('base64')}`);
    assert.equal(options.headers.ServiceRefererName, 'partner_fixture');
    assert.equal('Idempotency-Key' in options.headers, false);
    const body = JSON.parse(options.body);
    assert.equal(body.closed, false); assert.equal(body.items[0].amount, 1250);
    assert.deepEqual(body.poi_payment_settings.devices_serial_number, ['SERIAL_FIXTURE']);
    assert.equal('payments' in body, false); assert.equal('payment_setup' in body.poi_payment_settings, false);
    assert.equal('code' in body, false); assert.equal('metadata' in body, false);
    return { status: 200, json: async () => response() };
  } });
  assert.equal(calls, 1);
  let cancelBody = null;
  const canceled = await api.cancelStoneOrder('acc_fixture', 'or_fixture', { env, fetch: async (url, options) => {
    assert.equal(url, 'https://api.pagar.me/core/v5/orders/or_fixture/closed');
    assert.equal(options.method, 'PATCH');
    cancelBody = JSON.parse(options.body);
    return { status: 200, json: async () => ({ id: 'or_fixture', closed: true, status: 'canceled' }) };
  } });
  assert.deepEqual(cancelBody, { status: 'canceled' });
  assert.equal(canceled.status, 'canceled');
  const canceledNoContent = await api.cancelStoneOrder('acc_fixture', 'or_fixture', {
    env, fetch: async () => ({ status: 204 }),
  });
  assert.deepEqual(canceledNoContent, { id: 'or_fixture', closed: true, status: 'canceled' });
  const direct = api.buildStonePosOrderPayload({ ...prepared, mode: 'direct', paymentMethod: 'debit' });
  assert.deepEqual(direct.poi_payment_settings.payment_setup, { type: 'debit', installments: 1, installment_type: 'merchant' });
  for (const changes of [{ amount: 1200 }, { closed: true }, { currency: 'USD' }, { id: 'invalid' },
    { account: { id: 'acc_other' } }, { poi_payment_settings: { devices_serial_number: ['OTHER'] } }]) {
    await assert.rejects(api.createStonePosOrder('acc_fixture', prepared, { env, fetch: async () => ({ status: 200, json: async () => response(changes) }) }), e => e.code === 'STONE_POS_RESPONSE_MISMATCH');
  }
  for (const [status, code] of [[400, 'STONE_POS_REJECTED'], [401, 'STONE_POS_REJECTED'], [403, 'STONE_POS_REJECTED'], [422, 'STONE_POS_REJECTED'], [408, 'STONE_POS_RESULT_UNKNOWN'], [409, 'STONE_POS_RESULT_UNKNOWN'], [429, 'STONE_POS_RESULT_UNKNOWN'], [500, 'STONE_POS_RESULT_UNKNOWN'], [302, 'STONE_POS_RESULT_UNKNOWN']]) {
    await assert.rejects(api.createStonePosOrder('acc_fixture', prepared, { env, fetch: async () => ({ status }) }), e => e.code === code);
  }
  await assert.rejects(api.createStonePosOrder('acc_fixture', prepared, { env, fetch: async () => { throw Object.assign(new Error('private token'), { name: 'AbortError' }); } }), e => e.code === 'STONE_POS_TIMEOUT' && !e.message.includes('private token'));
  await assert.rejects(api.createStonePosOrder('acc_fixture', prepared, { env, fetch: async () => ({ status: 200, json: async () => { throw new Error('sensitive body'); } }) }), e => e.code === 'STONE_RESPONSE_INVALID_JSON');
  for (const bad of [{ STONE_SECRET_KEY: 'pk_public' }, { STONE_ACCOUNT_ID: 'acc_other' }]) {
    await assert.rejects(api.createStonePosOrder('acc_fixture', prepared, { env: { ...env, ...bad }, fetch: async () => { throw new Error('must not fetch'); } }));
  }
  assert.throws(() => api.buildStonePosOrderPayload({ ...prepared, amountCents: -1 }));
  assert.throws(() => api.buildStonePosOrderPayload({ ...prepared, terminalSerial: 'bad\nserial' }));
  console.log('PASS contrato POS: Basic SK server-side, partner, listado/direto, saldo, terminal e resposta saneada');
}
function testConfigAndBalance() {
  const cfg = { stoneTerminalSerial: 'SERIAL_FIXTURE', stoneOrderMode: 'listed' };
  assert.deepEqual(config.resolveStonePosConfig('tenant-a', cfg, env).missing, []);
  assert.ok(config.resolveStonePosConfig('tenant-b', cfg, env).missing.includes('STONE_ACCOUNT_TENANT_BINDING'));
  assert.ok(config.resolveStonePosConfig('tenant-a', {}, env).missing.includes('STONE_TERMINAL_SERIAL'));
  assert.ok(config.resolveStonePosConfig('tenant-a', cfg, { ...env, STONE_SERVICE_REFERER_NAME: '' }).missing.includes('STONE_SERVICE_REFERER_NAME'));
  assert.ok(config.resolveStonePosConfig('tenant-a', cfg, { ...env, STONE_SECRET_KEY: 'pk_public' }).missing.includes('STONE_SECRET_KEY'));
  assert.ok(config.resolveStonePosConfig('tenant-a', cfg, { ...env, STONE_ACCOUNT_TENANTS_JSON: JSON.stringify({ acc_other: 'tenant-a' }) }).missing.includes('STONE_ACCOUNT_AMBIGUOUS'));
  assert.equal(config.resolveStonePosConfig('tenant-a', { stoneTerminalSerial: 'SERIAL_FIXTURE' }, env).mode, 'listed');
  const sale = { status: 'open', items: [{ price: 20 }, { price: 10, discount: 10, discountType: 'percentage' }, { price: 500, removed: true }], discount: 10, discountType: 'percentage', paymentLog: [{ amount: 5 }, { amount: 100, type: 'refund' }] };
  assert.equal(order.getStoneOrderBalanceCents(sale), 2110);
  for (const status of ['paid','finalizada','cancelada','aguardando_baixa']) assert.throws(() => order.getStoneOrderBalanceCents({ ...sale, status }));
  console.log('PASS tenant/Account, configuração incompleta e cálculo de saldo com descontos/pagamentos existentes');
}
async function testService() {
  const store = new MemoryStore(); let calls = 0;
  const service = new pos.StonePosService(store, { env, fetch: async () => { calls++; await new Promise(r => setTimeout(r, 10)); return { status: 200, json: async () => response() }; } });
  await Promise.all([service.send(prepared), service.send(prepared)]);
  assert.equal(calls, 1); assert.equal(store.rows.length, 1);
  assert.equal(store.rows[0].state, 'AWAITING_PAYMENT'); assert.equal(store.rows[0].paymentStatus, 'PENDING');
  assert.equal(store.rows[0].externalOrderId, 'or_fixture');
  store.rows[0].paymentStatus = 'PAID'; await service.send(prepared); assert.equal(calls, 1); assert.equal(store.rows[0].paymentStatus, 'PAID');
  assert.notEqual(pos.stonePosFingerprint(prepared), pos.stonePosFingerprint({ ...prepared, amountCents: 1300 }));
  for (const mode of ['timeout', 'invalid_json', 'http500', 'rejected', 'link_failure']) {
    const memory = new MemoryStore(); let sent = 0; memory.failAwaiting = mode === 'link_failure';
    const svc = new pos.StonePosService(memory, { env, fetch: async () => {
      sent++;
      if (mode === 'timeout') throw Object.assign(new Error('fixture timeout'), { name: 'AbortError' });
      if (mode === 'invalid_json') return { status: 200, json: async () => { throw new Error('private'); } };
      if (mode === 'http500') return { status: 500 };
      if (mode === 'rejected') return { status: 422 };
      return { status: 200, json: async () => response() };
    } });
    if (mode === 'link_failure') await assert.rejects(svc.send(prepared), e => e.code === 'STONE_POS_LINK_PERSISTENCE_UNKNOWN');
    else await svc.send(prepared);
    assert.equal(memory.rows[0].state, mode === 'rejected' ? 'FAILED' : 'UNKNOWN');
    await svc.send(prepared); assert.equal(sent, 1, 'no automatic repeat even after unknown or rejected same key');
    if (mode === 'link_failure') assert.equal(memory.rows[0].externalOrderId, 'or_fixture');
  }
  const publicRow = pos.publicStonePosRequest({ ...store.rows[0], state: 'SENDING', createdAt: '2020-01-01T00:00:00Z' });
  assert.equal(publicRow.state, 'UNKNOWN');
  for (const field of ['tenantId','accountId','fingerprint','requestId']) assert.equal(field in publicRow, false);
  assert.equal(publicRow.terminalSerial, 'SERIAL_FIXTURE');
  console.log('PASS reserva antes da rede, duplo clique, vínculo, PAID preservado e UNKNOWN sem reenvio');
}
async function testHttp() {
  const memory = new MemoryStore(); let sends = 0, prepares = 0;
  const service = new pos.StonePosService(memory, { env, fetch: async (url, options) => { sends++; return { status: 200, json: async () => options.method === 'PATCH' ? { id: 'or_fixture', closed: true, status: 'paid' } : response() }; } });
  const app = express(); app.use(express.json());
  routes.registerStonePosRoutes(app, {
    service,
    authorize: async (req, res) => {
      if (req.headers.authorization === 'Bearer fixture-owner') return { tenantId: 'tenant-a' };
      if (req.headers.authorization === 'Bearer fixture-other') return { tenantId: 'tenant-b' };
      res.status(401).json({ error: 'UNAUTHORIZED' }); return null;
    },
    options: async () => ({ enabled: true, configured: true, mode: 'listed', terminalConfigured: true, missing: [] }),
    prepare: async (tenantId, input) => { prepares++; assert.equal(tenantId, 'tenant-a'); return { ...prepared, ...input, tenantId }; },
  });
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/payments/stone`;
  const request = (route, body, token = 'fixture-owner') => fetch(base + route, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  try {
    for (const route of ['/options','/orders/venda-1']) assert.equal((await request(route, null, '')).status, 401);
    assert.equal((await request('/orders', { orderId: 'venda-1', requestId: 'r' }, '')).status, 401);
    assert.equal(prepares, 0); assert.equal(sends, 0);
    const opts = await (await request('/options')).json(); assert.equal(opts.configured, true); assert.equal('accountId' in opts, false);
    for (const body of [{ orderId: 'venda-1', requestId: 'r', tenantId: 'tenant-b' }, { orderId: 'venda-1', requestId: 'r', amountCents: 1 }, { orderId: 'venda-1', requestId: 'r', paymentMethod: 'pix' }]) assert.equal((await request('/orders', body)).status, 400);
    const body = { orderId: 'venda-1', requestId: 'r-http' };
    assert.equal((await request('/orders', body)).status, 201); assert.equal(sends, 1);
    memory.rows[0].paymentStatus = 'PAID';
    const replay = await request('/orders', body); assert.equal(replay.status, 200); assert.equal((await replay.json()).paymentStatus, 'PAID'); assert.equal(prepares, 1); assert.equal(sends, 1);
    assert.equal((await request('/orders', { ...body, orderId: 'other-sale' })).status, 409);
    assert.deepEqual(await (await request('/orders/venda-1', null, 'fixture-other')).json(), { request: null });
    const last = await (await request('/orders/venda-1')).json(); assert.equal(last.paymentStatus, 'PAID'); assert.equal('accountId' in last, false);
    const bulk = await request('/orders/close', { orderIds: ['venda-1'] });
    assert.equal(bulk.status, 200); const bulkPayload = await bulk.json(); assert.equal(bulkPayload.requests.length, 1); assert.equal(bulkPayload.errors.length, 0);
    assert.equal(bulkPayload.requests[0].posClosedAt !== null, true); assert.equal(memory.rows[0].paymentStatus, 'PAID');
    assert.equal((await request('/orders/close', { orderIds: [] })).status, 400);
    console.log('PASS HTTP privado: exige auth, isola tenant, rejeita valores arbitrários e recupera retry após pagamento');
  } finally { server.closeAllConnections(); await new Promise(r => server.close(r)); }
  const source = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  assert.match(source, /authorize: \(req, res\) => authorizeStonePosRequest\(req, res\)/);
  assert.match(source, /STONE_CASH_REGISTER_CLOSED/); assert.match(source, /resolveStonePosConfig\(tenantId, st\.pizzariaConfig\)/);
}
(async () => { await testApi(); testConfigAndBalance(); await testService(); await testHttp(); console.log('test-stone-pos: ok (somente mocks e HTTP local)'); })().catch(error => { console.error(error); process.exitCode = 1; });
