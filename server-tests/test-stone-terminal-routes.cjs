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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stone-terminal-test-'));
  const out = path.join(dir, 'module.cjs');
  esbuild.buildSync({ entryPoints: [path.join(ROOT, file)], bundle: true, platform: 'node', format: 'cjs', target: 'node18', outfile: out, logLevel: 'silent' });
  return require(out);
}
const routes = load('src/server/stone-terminal-routes.ts');

class MemoryStore {
  constructor() { this.sessions = new Map(); this.userSessions = new Map(); this.activations = new Map(); }
  async activate(input) {
    if (!input.activationToken || input.activationToken === 'used') throw new Error('STONE_ACTIVATION_TOKEN_INVALID');
    if (this.activations.has(input.activationToken)) throw new Error('STONE_ACTIVATION_TOKEN_ALREADY_USED');
    this.activations.set(input.activationToken, true);
    const result = { terminalId: 'terminal-1', tenantId: 'tenant-1', companyId: 'tenant-1', terminalSessionToken: 'session-1', expiresAt: new Date(Date.now() + 60000).toISOString() };
    this.sessions.set('session-1', { terminalId: result.terminalId, tenantId: result.tenantId, expiresAt: result.expiresAt });
    return result;
  }
  async getSession(token) { return this.sessions.get(token) || null; }
  async createUserSession(_terminalToken, userId, role) { const result = { terminalId: 'terminal-1', tenantId: 'tenant-1', userId, role, userSessionToken: 'user-session-1', expiresAt: new Date(Date.now() + 3600000).toISOString() }; this.userSessions.set(result.userSessionToken, result); return result; }
  async getUserSession(token) { return this.userSessions.get(token) || null; }
  async createPaymentAttempt(input) { return { paymentAttemptId: 'attempt-1', ...input, status: 'CREATED', createdAt: new Date().toISOString() }; }
}

(async () => {
  const app = express(); app.use(express.json());
  const store = new MemoryStore();
  routes.registerStoneTerminalRoutes(app, {
    store,
    loadTenantIfNeeded: async () => undefined,
    authenticateUser: async (_tenantId, pin) => pin === '1234' ? {
      userId: 'waiter-1', name: 'Garçom Teste', role: 'waiter', permissions: ['receive_payment'],
    } : null,
    getState: () => ({ pizzariaConfig: { establishmentName: 'Teste', waiterCanPay: true }, tables: Array.from({ length: 40 }, (_, index) => ({ id: index + 1, name: `Mesa ${String(index + 1).padStart(2, '0')}`, status: 'free' })), comandas: [{ id: 2, status: 'free' }], orders: [{ id: 'order-1', tableId: 1, waiterId: 'waiter-1', waiterName: 'Garçom Teste', status: 'open', items: [{ id: 'item-1', quantity: 2, price: 25 }], paymentLog: [] }] }),
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    let response = await fetch(`${base}/api/stone-terminals/activate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ activationToken: 'qr-1', deviceId: 'device-1', terminalSerial: 'serial-1', model: 'SUNMI_P2_B', appVersion: '1.0.0' }) });
    assert.equal(response.status, 200); const activation = await response.json(); assert.equal(activation.activated, true);
    response = await fetch(`${base}/api/stone-terminals/me`); assert.equal(response.status, 401);
    response = await fetch(`${base}/api/stone-terminals/me`, { headers: { authorization: `Bearer ${activation.terminalSessionToken}` } });
    assert.equal(response.status, 200); const config = await response.json(); assert.equal(config.companyName, 'Teste'); assert.equal(config.tables.length, 40); assert.equal(config.commands.length, 1);
    response = await fetch(`${base}/api/stone-terminals/login`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${activation.terminalSessionToken}` }, body: JSON.stringify({ pin: '1234' }) });
    assert.equal(response.status, 200); const login = await response.json(); assert.equal(login.authenticated, true); assert.equal(login.role, 'waiter'); assert.equal(login.workItems[0].amount, 25); assert.equal(login.userSessionToken, 'user-session-1');
    response = await fetch(`${base}/api/stone-terminals/work-items`, { headers: { authorization: `Bearer ${login.userSessionToken}` } });
    assert.equal(response.status, 200); const workItems = await response.json(); assert.equal(workItems.items[0].orderId, 'order-1');
    response = await fetch(`${base}/api/stone-terminals/tables`, { headers: { authorization: `Bearer ${login.userSessionToken}` } });
    assert.equal(response.status, 200); const salon = await response.json();
    assert.equal(salon.tables.length, 40); assert.equal(salon.summary.total, 40); assert.equal(salon.summary.occupied, 1); assert.equal(salon.summary.free, 39);
    assert.equal(salon.tables[0].status, 'occupied'); assert.equal(salon.tables[0].waiterName, 'Garçom Teste'); assert.equal(salon.tables[0].itemsCount, 2); assert.equal(salon.tables[0].amount, 25);
    assert.equal(salon.tables[1].status, 'free'); assert.equal(salon.tables[1].amount, 0);
    response = await fetch(`${base}/api/stone-terminals/work-items/order-1`, { headers: { authorization: `Bearer ${login.userSessionToken}` } });
    assert.equal(response.status, 200); const detail = await response.json(); assert.equal(detail.order.amount, 25);
    response = await fetch(`${base}/api/stone-terminals/payment-attempts`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${login.userSessionToken}`, 'idempotency-key': 'test-attempt-1' }, body: JSON.stringify({ orderId: 'order-1', paymentMethod: 'CREDIT' }) });
    assert.equal(response.status, 201); const attempt = await response.json(); assert.equal(attempt.paymentAttemptId, 'attempt-1'); assert.equal(attempt.amount, 25); assert.equal(attempt.amountCents, 2500); assert.equal(attempt.status, 'CREATED');
    response = await fetch(`${base}/api/stone-terminals/login`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${activation.terminalSessionToken}` }, body: JSON.stringify({ pin: '12' }) });
    assert.equal(response.status, 400);
    response = await fetch(`${base}/api/stone-terminals/login`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer invalid` }, body: JSON.stringify({ pin: '1234' }) });
    assert.equal(response.status, 401);
    response = await fetch(`${base}/api/stone-terminals/activate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ activationToken: 'qr-1', deviceId: 'device-1', terminalSerial: 'serial-1', model: 'SUNMI_P2_B', appVersion: '1.0.0' }) });
    assert.equal(response.status, 401);
    console.log('test-stone-terminal-routes: ok');
  } finally { server.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
