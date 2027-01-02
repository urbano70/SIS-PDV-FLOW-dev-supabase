#!/usr/bin/env node
'use strict';
require('tsx/cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const express = require('express');
const { once } = require('node:events');
const { A, B, fakeDb } = require('./delivery-fixtures.cjs');
const { createDeliveryAccessService, deliveryManagerUrl, registerDeliveryOwnerRoutes, registerDeliveryDevRoutes } = require('../src/server/delivery-access.ts');
const { authorizeAdminRequest, sendAdminAuthFailure } = require('../src/server/admin-auth.ts');
const NOW = Date.parse('2027-01-02T04:00:00Z');

test('ausência de permissão fica desabilitada e GET não escreve', async () => {
  const db = fakeDb();
  assert.equal((await createDeliveryAccessService(db).getPermissions(A)).delivery, false);
  assert.equal(db.rows.length, 0);
  await assert.rejects(createDeliveryAccessService(db).issueTicket(A), { status: 403 });
  assert.equal(db.rows.length, 0);
});
test('permissão e ticket de A não concedem acesso a B', async () => {
  const db = fakeDb(), service = createDeliveryAccessService(db, { now: () => NOW });
  await service.setPermissions(A, { delivery: true });
  assert.equal((await service.getPermissions(B)).delivery, false);
  await assert.rejects(service.issueTicket(B), { status: 403 });
  const target = new URL((await service.issueTicket(A)).url);
  assert.equal(target.origin, 'https://fechaconta-delivery.vercel.app');
  assert.equal(target.pathname, '/gestor');
  assert.equal(target.search, '');
  const ticket = new URLSearchParams(target.hash.slice(1)).get('access');
  assert.match(ticket, /^[A-Za-z0-9_-]{43}$/);
  const row = db.rows.find(row => row.data.kind === 'delivery-ticket');
  assert.equal(row.tenant_id, A);
  assert.equal(row.data.user_id, A);
  assert.equal(row.id, 'fc:delivery-access:' + createHash('sha256').update(ticket).digest('hex'));
  assert.equal(Date.parse(row.data.expires_at) - Date.parse(row.data.created_at), 90000);
  assert.equal(JSON.stringify(db.rows).includes(ticket), false);
});
test('alterar a permissão revoga versão, repetir preserva versão e outros namespaces', async () => {
  const db = fakeDb(), service = createDeliveryAccessService(db);
  db.rows.push({ tenant_id: A, id: A + ':app', data: { orders: ['preservar'] } }, { tenant_id: A, id: 'fc:delivery-onboarding', data: { welcome_seen_at: 'data' } });
  const before = structuredClone(db.rows);
  const enabled = await service.setPermissions(A, { delivery: true });
  assert.equal((await service.setPermissions(A, { delivery: true })).access_version, enabled.access_version);
  const disabled = await service.setPermissions(A, { delivery: false });
  assert.notEqual(disabled.access_version, enabled.access_version);
  assert.notEqual((await service.setPermissions(A, { delivery: true })).access_version, enabled.access_version);
  assert.deepEqual(db.rows.slice(0, 2), before);
});
test('PUT estrito recusa string, null, extras, versão e tenant forjado', async () => {
  const db = fakeDb(), service = createDeliveryAccessService(db);
  for (const input of [null, [], {}, { delivery: 'true' }, { delivery: true, tenantId: B }, { delivery: true, access_version: 'forged' }]) {
    await assert.rejects(service.setPermissions(A, input), { status: 400 });
  }
  assert.equal(db.rows.length, 0);
  await assert.rejects(service.getPermissions('default'), { status: 400 });
});
test('falha de leitura/gravação não concede acesso nem responde sucesso', async () => {
  const db = fakeDb(), service = createDeliveryAccessService(db);
  db.fail = true;
  await assert.rejects(service.getPermissions(A), { status: 503 });
  await assert.rejects(service.setPermissions(A, { delivery: true }), { status: 503 });
  db.fail = false; await service.setPermissions(A, { delivery: true }); db.fail = true;
  await assert.rejects(service.issueTicket(A), { status: 503 });
  await assert.rejects(createDeliveryAccessService(null).getPermissions(A), { status: 503 });
});
test('URL inválida é rejeitada antes de emitir ticket', async () => {
  for (const base of ['http://example.com', 'https://user:password@example.com', 'https://example.com/?token=x', 'https://example.com/#x', 'https://example.com/public', 'javascript:alert(1)']) {
    assert.throws(() => deliveryManagerUrl(base), { status: 503 });
  }
  assert.equal(deliveryManagerUrl('https://example.com/gestor').toString(), 'https://example.com/gestor');
});
test('rotas HTTP owner/dev separadas, tenant derivado do Auth e erros sem detalhes sensíveis', async t => {
  const db = fakeDb(), app = express();
  const requireOwner = async (req, res, tenantIds, requireTenant) => {
    const result = await authorizeAdminRequest(req, { tenantIds, requireTenant, getUser: async token => ({ data: { user: token === 'owner-a' ? { id: A } : token === 'owner-b' ? { id: B } : null }, error: null }) });
    if (!result.ok) { sendAdminAuthFailure(res, result); return null; }
    return result;
  };
  const requireDev = (req, res) => { if (req.headers['x-dev-token'] === 'dev-only') return true; res.status(401).json({ error: 'Dev obrigatório' }); return false; };
  registerDeliveryOwnerRoutes({ app, getDb: () => db, json: express.json(), requireOwner });
  registerDeliveryDevRoutes({ app, getDb: () => db, json: express.json(), requireDev });
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = (url, token = 'owner-a', method = 'GET', body, extra = {}) => fetch(base + url, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  assert.equal((await call('/api/delivery/module', 'forged')).status, 401);
  assert.equal((await call('/api/delivery/module?tenantId=' + B)).status, 403);
  assert.equal((await call('/api/delivery/launch', 'owner-a', 'POST', { tenantId: B })).status, 403);
  assert.equal((await call('/api/delivery/launch', 'owner-a', 'POST', {}, { 'X-Tenant-Id': B })).status, 403);
  const initial = await call('/api/delivery/module');
  assert.equal(initial.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await initial.json(), { ok: true, permissions: { delivery: false } });
  assert.equal((await call('/api/delivery/launch', 'owner-a', 'POST', {})).status, 403);
  assert.equal((await call('/api/dev/tenants/' + A + '/modules', 'owner-a', 'PUT', { delivery: true })).status, 401);
  const granted = await call('/api/dev/tenants/' + A + '/modules', '', 'PUT', { delivery: true }, { 'x-dev-token': 'dev-only' });
  assert.deepEqual(await granted.json(), { ok: true, permissions: { delivery: true } });
  const launch = await call('/api/delivery/launch', 'owner-a', 'POST', {});
  assert.equal(launch.status, 200); const payload = await launch.json(); assert.equal(payload.ok, true);
  assert.equal(JSON.stringify(payload).includes('access_version'), false);
  assert.equal((await call('/api/delivery/launch', 'owner-b', 'POST', {})).status, 403);
  const noTenant = await call('/api/dev/tenants/33333333-3333-4333-8333-333333333333/modules', '', 'GET', undefined, { 'x-dev-token': 'dev-only' });
  assert.equal(noTenant.status, 404);
  db.fail = true;
  const failed = await call('/api/delivery/module'); assert.equal(failed.status, 503);
  assert.equal((await failed.text()).includes('sensitive-db-detail'), false);
});
