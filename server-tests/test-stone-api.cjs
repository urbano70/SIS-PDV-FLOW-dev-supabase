#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
function load() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stone-api-')); const out = path.join(dir, 'module.cjs');
  try { esbuild.buildSync({ entryPoints: [path.join(ROOT, 'src/server/stone-api.ts')], bundle: true, platform: 'node', format: 'cjs', target: 'node18', outfile: out, logLevel: 'silent' }); return require(out); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const mod = load();
const env = { STONE_ACCOUNT_KEYS_JSON: JSON.stringify({ 'acc-1': 'sk_test_secret' }) };
const body = { id: 'or-1', closed: true, status: 'paid', amount: 1400 };
async function testCredentials() {
  assert.equal(mod.getAccountKey('acc-1', env), 'sk_test_secret');
  assert.throws(() => mod.getAccountKey('acc-2', env), e => e.code === 'STONE_ACCOUNT_NOT_CONFIGURED');
  assert.equal(mod.getAccountKey('acc-1', { STONE_SECRET_KEY: 'sk_one', STONE_ACCOUNT_ID: 'acc-1' }), 'sk_one');
  assert.throws(() => mod.getAccountKey('acc-2', { STONE_SECRET_KEY: 'sk_one', STONE_ACCOUNT_ID: 'acc-1' }), e => e.code === 'STONE_ACCOUNT_MISMATCH');
  assert.throws(() => mod.getAccountKey('acc-1', { STONE_ACCOUNT_KEYS_JSON: '{bad' }), e => e.code === 'STONE_ACCOUNT_KEYS_INVALID');
  assert.deepEqual(mod.verifyStoneWebhook('{"type":"charge.paid"}', { authorization: 'Bearer test' }), { status: 'unconfigured', reason: 'STONE_WEBHOOK_AUTH_UNCONFIGURED' });
}
async function testPatchAndGet() {
  const calls = [];
  const fetchMock = async (url, options) => { calls.push({ url, options }); return { status: 200, async json() { return body; } }; };
  const result = await mod.closeStoneOrder('acc-1', 'or-1', { fetch: fetchMock, env });
  assert.deepEqual(result, body); assert.equal(calls[0].url, 'https://api.pagar.me/core/v5/orders/or-1/closed');
  assert.equal(calls[0].options.method, 'PATCH'); assert.equal(calls[0].options.redirect, 'error'); assert.equal(calls[0].options.body, '{"status":"paid"}');
  assert.equal(calls[0].options.headers.Authorization, `Basic ${Buffer.from('sk_test_secret:').toString('base64')}`);
  assert.equal(calls[0].options.headers.Authorization.includes('sk_test_secret'), false);
  const got = await mod.getStoneOrder('acc-1', 'or-1', { fetch: async (url, options) => { assert.equal(options.method, 'GET'); assert.equal(url, 'https://api.pagar.me/core/v5/orders/or-1'); return { status: 200, async json() { return body; } }; }, env });
  assert.equal(got.id, 'or-1');
}
async function testErrors() {
  const fetcher = (response) => async () => response;
  await assert.rejects(mod.closeStoneOrder('acc-1', 'or-1', { fetch: fetcher({ status: 400, async json() { return { id: 'or-1' }; } }), env }), e => e.code === 'STONE_HTTP_ERROR' && e.status === 400);
  await assert.rejects(mod.closeStoneOrder('acc-1', 'or-1', { fetch: fetcher({ status: 200, async json() { return { id: 'or-other', closed: true, status: 'paid' }; } }), env }), e => e.code === 'STONE_RESPONSE_INVALID');
  await assert.rejects(mod.closeStoneOrder('acc-1', 'or-1', { fetch: async () => { throw { name: 'AbortError' }; }, env }), e => e.code === 'STONE_TIMEOUT' && e.status === 504);
  await assert.rejects(mod.closeStoneOrder('acc-1', 'or-1', { fetch: fetcher({ status: 200, async json() { throw new Error('bad json'); } }), env }), e => e.code === 'STONE_RESPONSE_INVALID_JSON');
}
(async () => { await testCredentials(); await testPatchAndGet(); await testErrors(); console.log('test-stone-api: ok'); })().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
