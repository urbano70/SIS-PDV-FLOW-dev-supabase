#!/usr/bin/env node
'use strict';
require('tsx/cjs');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseDeliveryLaunchResponse, DELIVERY_LAUNCH_ENDPOINT } = require('../src/lib/delivery-module.ts');
const source = ts.createSourceFile('UserPanel.tsx', fs.readFileSync(path.join(__dirname, '../src/pages/UserPanel.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let handler;
function walk(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'handleOpenDelivery') handler = node.initializer.getText(source);
  ts.forEachChild(node, walk);
}
walk(source);
assert.ok(handler, 'handler real da UI ausente');
const compiled = ts.transpileModule('const handler = ' + handler + ';', { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const names = ['deliveryEnabled','deliveryLoading','deliveryError','deliveryLaunching','deliveryAccountRef','tenantId','tenantGenerationRef','deliveryRequestVersionRef','window','toast','mountedRef','currentTenantRef','setDeliveryLaunching','adminFetch','DELIVERY_LAUNCH_ENDPOINT','parseDeliveryLaunchResponse'];
function fixture() {
  const tenant = '11111111-1111-4111-8111-111111111111';
  const state = { opened: 0, closed: 0, navigated: [], requests: [], errors: [], launching: [] };
  const popup = { opener: 'parent', close() { state.closed++; }, location: { replace(url) { assert.equal(popup.opener, null); state.navigated.push(url); } } };
  const context = {
    deliveryEnabled: true, deliveryLoading: false, deliveryError: false, deliveryLaunching: false,
    deliveryAccountRef: { current: tenant }, tenantId: tenant, tenantGenerationRef: { current: 1 }, deliveryRequestVersionRef: { current: 1 },
    window: { open(url, target) { assert.equal(url, ''); assert.equal(target, '_blank'); state.opened++; return popup; } },
    toast: { error(message) { state.errors.push(message); } }, mountedRef: { current: true }, currentTenantRef: { current: tenant },
    setDeliveryLaunching(value) { state.launching.push(value); },
    adminFetch: async (url, init) => { assert.equal(popup.opener, null); state.requests.push({ url, init }); return { ok: true, json: async () => ({ ok: true, url: 'https://fechaconta-delivery.vercel.app/gestor#access=' + 'A'.repeat(43) }) }; },
    DELIVERY_LAUNCH_ENDPOINT, parseDeliveryLaunchResponse,
  };
  const run = () => new Function(...names, compiled + '\nreturn handler;')(...names.map(name => context[name]))();
  return { state, context, popup, run };
}
test('abre imediatamente outra aba, remove opener e só navega após API confirmada', async () => {
  const f = fixture(); await f.run();
  assert.equal(f.state.opened, 1); assert.equal(f.state.requests.length, 1); assert.equal(f.state.navigated.length, 1);
  assert.equal(f.state.requests[0].url, '/api/delivery/launch'); assert.equal(f.state.requests[0].init.method, 'POST');
  assert.deepEqual(f.state.launching, [true, false]); assert.equal(f.state.closed, 0);
});
test('pop-up bloqueado não emite ticket e mostra orientação', async () => {
  const f = fixture(); f.context.window.open = () => null; await f.run();
  assert.equal(f.state.requests.length, 0); assert.match(f.state.errors[0], /pop-ups/);
});
test('sem permissão, carregando, erro ou já abrindo não cria aba', async () => {
  for (const [key, value] of [['deliveryEnabled', false], ['deliveryLoading', true], ['deliveryError', true], ['deliveryLaunching', true]]) {
    const f = fixture(); f.context[key] = value; await f.run(); assert.equal(f.state.opened, 0);
  }
});
test('API 403 ou rede falha fecha aba sem navegar', async () => {
  for (const fail of [async () => ({ ok: false, json: async () => ({ ok: false }) }), async () => { throw new Error('network'); }]) {
    const f = fixture(); f.context.adminFetch = fail; await f.run();
    assert.equal(f.state.closed, 1); assert.equal(f.state.navigated.length, 0); assert.equal(f.state.errors.length, 1);
  }
});
test('URL de outro domínio não recebe ticket/navegação', async () => {
  const f = fixture(); f.context.adminFetch = async () => ({ ok: true, json: async () => ({ ok: true, url: 'https://evil.example/gestor#access=' + 'A'.repeat(43) }) });
  await f.run(); assert.equal(f.state.closed, 1); assert.equal(f.state.navigated.length, 0);
});
test('resposta de A após troca para B ou desmontagem não navega nem modifica estado novo', async () => {
  for (const invalidate of [f => { f.context.currentTenantRef.current = '22222222-2222-4222-8222-222222222222'; }, f => { f.context.mountedRef.current = false; }, f => { f.context.tenantGenerationRef.current++; }]) {
    const f = fixture(); const fetch = f.context.adminFetch;
    f.context.adminFetch = async (...args) => { const response = await fetch(...args); invalidate(f); return response; };
    await f.run(); assert.equal(f.state.closed, 1); assert.equal(f.state.navigated.length, 0); assert.deepEqual(f.state.launching, [true]);
  }
});
