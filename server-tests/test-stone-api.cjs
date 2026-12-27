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
const basic = (username, password) => `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`;
async function testCredentials() {
  assert.equal(mod.getAccountKey('acc-1', env), 'sk_test_secret');
  assert.throws(() => mod.getAccountKey('acc-2', env), e => e.code === 'STONE_ACCOUNT_NOT_CONFIGURED');
  assert.equal(mod.getAccountKey('acc-1', { STONE_SECRET_KEY: 'sk_one', STONE_ACCOUNT_ID: 'acc-1' }), 'sk_one');
  assert.throws(() => mod.getAccountKey('acc-2', { STONE_SECRET_KEY: 'sk_one', STONE_ACCOUNT_ID: 'acc-1' }), e => e.code === 'STONE_ACCOUNT_MISMATCH');
  assert.throws(() => mod.getAccountKey('acc-1', { STONE_ACCOUNT_KEYS_JSON: '{bad' }), e => e.code === 'STONE_ACCOUNT_KEYS_INVALID');
  assert.deepEqual(mod.verifyStoneWebhook('{"type":"charge.paid"}', { authorization: 'Bearer test' }, {}), { status: 'unconfigured', reason: 'STONE_WEBHOOK_AUTH_UNCONFIGURED' });
}
function testWebhookAuthentication() {
  const credentials = { STONE_WEBHOOK_USERNAME: 'fixture_webhook', STONE_WEBHOOK_PASSWORD: 'fixture-only-password:with-colon' };
  const header = basic(credentials.STONE_WEBHOOK_USERNAME, credentials.STONE_WEBHOOK_PASSWORD);
  const verify = (headers, configured = credentials) => mod.verifyStoneWebhook('fixture body', headers, configured);
  const invalid = { status: 'invalid', reason: 'STONE_WEBHOOK_AUTH_INVALID' };
  const unconfigured = { status: 'unconfigured', reason: 'STONE_WEBHOOK_AUTH_UNCONFIGURED' };
  assert.deepEqual(verify({ authorization: header }), { status: 'verified' });
  assert.deepEqual(verify({ Authorization: header }), { status: 'verified' });
  assert.deepEqual(verify({ authorization: header.replace('Basic ', 'basic\t') }), { status: 'verified' });
  assert.deepEqual(verify({ authorization: ` ${header}\t` }), { status: 'verified' });
  for (const headers of [
    {}, { authorization: '' }, { authorization: 'Bearer fixture' },
    { authorization: basic('other-user', credentials.STONE_WEBHOOK_PASSWORD) },
    { authorization: basic(credentials.STONE_WEBHOOK_USERNAME, 'wrong-password') },
    { authorization: basic('sk_test_secret', '') },
    { authorization: [header] }, { authorization: header, Authorization: header },
    { authorization: `${header}, ${header}` }, { authorization: 'Basic %%%' },
    { authorization: 'Basic Zg===' }, { authorization: 'Basic Zg' },
    { authorization: 'Basic !!!!' }, { authorization: `Basic ${'A'.repeat(8192)}` },
  ]) assert.deepEqual(verify(headers), invalid);
  for (const configured of [
    {}, { STONE_SECRET_KEY: 'sk_test_secret', STONE_ACCOUNT_ID: 'acc-1' },
    { ...credentials, STONE_WEBHOOK_USERNAME: '' }, { ...credentials, STONE_WEBHOOK_PASSWORD: '' },
    { ...credentials, STONE_WEBHOOK_USERNAME: 'invalid:username' },
    { ...credentials, STONE_WEBHOOK_PASSWORD: 'invalid\npassword' },
    { ...credentials, STONE_WEBHOOK_USERNAME: 'x'.repeat(257) },
    { ...credentials, STONE_WEBHOOK_PASSWORD: 'x'.repeat(4097) },
  ]) assert.deepEqual(verify({ authorization: header }, configured), unconfigured);
  const unicode = { STONE_WEBHOOK_USERNAME: 'fixture', STONE_WEBHOOK_PASSWORD: ' senha:çã ' };
  assert.deepEqual(verify({ authorization: basic(unicode.STONE_WEBHOOK_USERNAME, unicode.STONE_WEBHOOK_PASSWORD) }, unicode), { status: 'verified' });
  assert.deepEqual(verify({ authorization: basic(unicode.STONE_WEBHOOK_USERNAME, unicode.STONE_WEBHOOK_PASSWORD.trim()) }, unicode), invalid);
  const previous = { username: process.env.STONE_WEBHOOK_USERNAME, password: process.env.STONE_WEBHOOK_PASSWORD };
  try {
    process.env.STONE_WEBHOOK_USERNAME = credentials.STONE_WEBHOOK_USERNAME;
    process.env.STONE_WEBHOOK_PASSWORD = credentials.STONE_WEBHOOK_PASSWORD;
    assert.deepEqual(mod.verifyStoneWebhook('body', { authorization: header }), { status: 'verified' }, 'production call reads server environment');
  } finally {
    for (const [key, value] of [['STONE_WEBHOOK_USERNAME', previous.username], ['STONE_WEBHOOK_PASSWORD', previous.password]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
  assert.equal(JSON.stringify(verify({ authorization: header })).includes(credentials.STONE_WEBHOOK_PASSWORD), false);
  console.log('PASS webhook Basic Auth: válidas, ausentes, erradas, duplicadas, malformadas, limites, UTF-8 e ambiente server-side');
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
async function testAlreadyClosedIsIdempotent() {
  const calls = [];
  const result = await mod.closeStoneOrder('acc-1', 'or-1', { env, fetch: async (url, options) => {
    calls.push({ url, method: options.method });
    if (options.method === 'PATCH') return { status: 409, async json() { return { code: 'order_closed', message: 'Order já fechada' }; } };
    return { status: 200, async json() { return { id: 'or-1', closed: true, status: 'paid' }; } };
  } });
  assert.equal(result.closed, true); assert.deepEqual(calls.map(call => call.method), ['PATCH', 'GET']);
}
async function testErrors() {
  const fetcher = (response) => async () => response;
  await assert.rejects(mod.closeStoneOrder('acc-1', 'or-1', { fetch: fetcher({ status: 400, async json() { return { id: 'or-1' }; } }), env }), e => e.code === 'STONE_HTTP_ERROR' && e.status === 400);
  await assert.rejects(mod.closeStoneOrder('acc-1', 'or-1', { fetch: fetcher({ status: 200, async json() { return { id: 'or-other', closed: true, status: 'paid' }; } }), env }), e => e.code === 'STONE_RESPONSE_INVALID');
  await assert.rejects(mod.closeStoneOrder('acc-1', 'or-1', { fetch: async () => { throw { name: 'AbortError' }; }, env }), e => e.code === 'STONE_TIMEOUT' && e.status === 504);
  await assert.rejects(mod.closeStoneOrder('acc-1', 'or-1', { fetch: fetcher({ status: 200, async json() { throw new Error('bad json'); } }), env }), e => e.code === 'STONE_RESPONSE_INVALID_JSON');
}
(async () => { await testCredentials(); testWebhookAuthentication(); await testPatchAndGet(); await testAlreadyClosedIsIdempotent(); await testErrors(); console.log('test-stone-api: ok'); })().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
