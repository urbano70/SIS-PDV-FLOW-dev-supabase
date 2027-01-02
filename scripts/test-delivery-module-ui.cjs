#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { register } = require('tsx/cjs/api');

register();
const root = path.join(__dirname, '..');
const delivery = require(path.join(root, 'src/lib/delivery-module.ts'));
const adminSource = fs.readFileSync(path.join(root, 'src/lib/admin-http.ts'), 'utf8');
const adminPageSource = fs.readFileSync(path.join(root, 'src/pages/AdminPage.tsx'), 'utf8');
const userPanelSource = fs.readFileSync(path.join(root, 'src/pages/UserPanel.tsx'), 'utf8');

assert.deepEqual(delivery.parseDeliveryModuleResponse({
  ok: true,
  permissions: { delivery: true },
}), { ok: true, permissions: { delivery: true } });
assert.throws(
  () => delivery.parseDeliveryModuleResponse({ ok: true, permissions: {} }),
  /Resposta inválida/,
);

const token = 'a'.repeat(43);
const accepted = `https://fechaconta-delivery.vercel.app/gestor#access=${token}`;
assert.equal(delivery.parseDeliveryLaunchResponse({ ok: true, url: accepted }), accepted);
for (const url of [
  `http://fechaconta-delivery.vercel.app/gestor#access=${token}`,
  `https://evil.example/gestor#access=${token}`,
  `https://fechaconta-delivery.vercel.app/gestor-extra#access=${token}`,
  `https://fechaconta-delivery.vercel.app/gestor?next=https://evil.example#access=${token}`,
  `https://fechaconta-delivery.vercel.app/gestor#access=${'a'.repeat(42)}`,
  `https://fechaconta-delivery.vercel.app/gestor#access=${token}.evil`,
]) {
  assert.throws(() => delivery.validateDeliveryLaunchUrl(url), url);
}

assert.ok(adminSource.includes('delivery\\/(?:module|launch)'));
assert.match(adminPageSource, /Permissões da conta/);
assert.match(adminPageSource, /role="switch"/);
assert.match(adminPageSource, /method: 'PUT'/);
assert.match(userPanelSource, /adminFetch\(DELIVERY_MODULE_ENDPOINT/);
assert.match(userPanelSource, /adminFetch\(DELIVERY_LAUNCH_ENDPOINT/);
assert.match(userPanelSource, /window\.open\('', '_blank'\)/);
assert.match(userPanelSource, /popup\.opener = null/);
assert.match(userPanelSource, /popup\.close\(\)/);
assert.match(userPanelSource, /setInterval\(\(\) => \{ void load\(\); \}, 30_000\)/);

console.log('test-delivery-module-ui: ok');
