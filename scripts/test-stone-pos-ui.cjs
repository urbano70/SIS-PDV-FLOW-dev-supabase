#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const esbuild = require('../node_modules/esbuild');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const adminSource = read('src/lib/admin-http.ts');
const clientSource = read('src/lib/stone-pos-client.ts');
const panelSource = read('src/components/StonePaymentPanel.tsx');
const dashboardSource = read('src/components/Dashboard.tsx');
const modalSource = read('src/components/PaymentModal.tsx');

// Static owner-auth boundary: Stone is same-origin/private and never an external
// browser call. The fixture models the exact allowlist decision without login.
const privateApi = /^\/api\/(?:payments\/stone(?:\/|$))/;
const origin = 'https://fixture.example.test';
const transportFor = input => {
  const url = new URL(input, origin);
  return url.origin === origin && privateApi.test(url.pathname) ? 'admin' : 'native';
};
for (const url of ['/api/payments/stone/options', '/api/payments/stone/orders', '/api/payments/stone/orders/order-1']) {
  assert.equal(transportFor(url), 'admin', `${url} deve usar o helper autenticado`);
}
for (const url of ['/api/payments/stonehouse', 'https://stone.example.test/api/payments/stone/orders']) {
  assert.equal(transportFor(url), 'native', `${url} não deve entrar na allowlist`);
}
assert.match(adminSource, /payments\\\/stone\(\?:\\\/\|\$\)/);
assert.match(dashboardSource, /const canMutateStone = \(\) => canMutate\(\) && !stoneCashRegisterBlocked/);
assert.match(dashboardSource, /Abra um caixa antes de enviar uma cobrança Stone/);
assert.match(dashboardSource, /stoneTerminalSerial/);
assert.match(dashboardSource, /\^\[A-Za-z0-9_-\]\{1,128\}\$/);
assert.match(dashboardSource, /stoneOrderMode \?\? 'listed'/);
assert.match(modalSource, /stoneConnectEnabled/);
assert.match(panelSource, /getStoneOptions\(/);
assert.match(panelSource, /getStoneOrder\(orderId\)/);
assert.match(panelSource, /POST is only reached by/);
assert.match(panelSource, /O POS físico exige a Account\/chave de produção destinada à homologação pela Stone/);
assert.doesNotMatch(panelSource, /onPaymentComplete/);
assert.match(dashboardSource, /canMutate=\{canMutateStone\}/);
assert.doesNotMatch(clientSource, /api\.pagar\.me/);

// Parse changed TS/TSX without importing the application, Auth, Supabase, or a
// production server. No request here reaches Stone or a database.
esbuild.transformSync(clientSource, { loader: 'ts', format: 'esm', target: 'es2022' });
esbuild.transformSync(panelSource, { loader: 'tsx', format: 'esm', target: 'es2022' });

const fixtureSource = clientSource.replace(
  "import { adminFetch } from './admin-http';",
  'const adminFetch = (...args) => globalThis.__stoneAdminFetch(...args);',
);
const transformed = esbuild.transformSync(fixtureSource, { loader: 'ts', format: 'cjs', target: 'node18' });
const compiled = { exports: {} };
new Function('module', 'exports', transformed.code)(compiled, compiled.exports);
const api = compiled.exports;

const publicRequest = {
  id: 'req-row-1',
  orderId: 'order-1',
  state: 'AWAITING_PAYMENT',
  paymentStatus: 'PENDING',
  amountCents: 1234,
  externalOrderId: null,
  errorCode: null,
  updatedAt: new Date().toISOString(),
};
const calls = [];
globalThis.__stoneAdminFetch = async (input, init = {}) => {
  calls.push({ input, init });
  if (init.method === 'POST') return new Response(JSON.stringify(publicRequest), { status: 201 });
  if (String(input).endsWith('/options')) {
    return new Response(JSON.stringify({ enabled: true, configured: true, mode: 'listed', terminalConfigured: true, missing: [] }), { status: 200 });
  }
  return new Response(JSON.stringify({ request: null }), { status: 200 });
};

(async () => {
  const options = await api.getStoneOptions();
  assert.deepEqual(options, {
    enabled: true,
    configured: true,
    mode: 'listed',
    terminalConfigured: true,
    terminalSelectionRequired: false,
    terminalChoices: [],
    payerLabel: undefined,
    terminalName: undefined,
    terminalSerial: undefined,
    terminalWaiterName: undefined,
    missing: [],
  });
  assert.equal(await api.getStoneOrder('order-1'), null);
  const directRead = await api.getStoneOrder('order-1', {
    fetcher: async () => new Response(JSON.stringify(publicRequest), { status: 200 }),
  });
  assert.deepEqual(directRead, publicRequest, 'GET também aceita o request público direto');

  const first = await api.createStonePosOrder('order-1', {
    requestId: 'request-fixed-1', amountCents: 1234, payerName: 'João', selectedItems: { 'item-1': 1 },
  });
  assert.equal(first.id, publicRequest.id);
  const post = calls.find(call => call.init.method === 'POST');
  assert.equal(post.input, '/api/payments/stone/orders');
  assert.deepEqual(JSON.parse(post.init.body), {
    orderId: 'order-1', requestId: 'request-fixed-1', amountCents: 1234,
    payerName: 'João', selectedItems: { 'item-1': 1 },
  });
  assert.equal(post.init.headers.Authorization, undefined, 'o helper não fabrica Bearer; adminFetch injeta a sessão');

  await api.createStonePosOrder('order-1', { requestId: 'request-direct-1', paymentMethod: 'debit', amountCents: 1234 });
  const directPost = calls.filter(call => call.init.method === 'POST').at(-1);
  assert.deepEqual(JSON.parse(directPost.init.body), { orderId: 'order-1', requestId: 'request-direct-1', paymentMethod: 'debit', amountCents: 1234 });

  // A browser timeout is transport-unknown. The helper performs no automatic
  // replay; an explicit caller retry can reuse the same idempotency key.
  globalThis.__stoneAdminFetch = async (input, init = {}) => {
    calls.push({ input, init });
    if (init.method === 'POST') throw new DOMException('timeout', 'AbortError');
    return new Response(JSON.stringify({ request: null }), { status: 200 });
  };
  await assert.rejects(
    () => api.createStonePosOrder('order-1', { requestId: 'request-fixed-1', amountCents: 1234 }),
    error => error.code === 'STONE_TIMEOUT' && error.transport === true,
  );
  const timeoutPostCount = calls.filter(call => call.init.method === 'POST').length;
  assert.equal(timeoutPostCount, 3, 'somente os cliques explícitos do fixture geram POST; não há replay interno');
  assert.equal(JSON.parse(calls.at(-1).init.body).requestId, 'request-fixed-1');

  globalThis.__stoneAdminFetch = async () => new Response(JSON.stringify({ error: 'STONE_CASH_REGISTER_CLOSED' }), { status: 409 });
  await assert.rejects(
    () => api.createStonePosOrder('order-1', { requestId: 'request-fixed-1', amountCents: 1234 }),
    error => error.code === 'STONE_CASH_REGISTER_CLOSED' && error.message === 'STONE_CASH_REGISTER_CLOSED',
  );

  console.log('test-stone-pos-ui: allowlist, auth seam, payload, retry/idempotência, erro saneado e ausência de pagamento real: ok');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
