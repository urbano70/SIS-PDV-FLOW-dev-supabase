#!/usr/bin/env node
'use strict';
require('tsx/cjs');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');
const fs = require('node:fs');
const { registerStoneWebhook } = require('../src/server/stone-routes.ts');

async function main() {
  const app = express();
  const received = [];
  const ids = new Set();
  registerStoneWebhook(app, {
    async receive(raw) {
      received.push(raw);
      if (raw.toString() === 'store-failure') throw new Error('private database detail');
      let event;
      try { event = JSON.parse(raw.toString()); } catch { return { invalid: true }; }
      if (!event?.id || !event?.type) return { invalid: true };
      const duplicate = ids.has(event.id);
      ids.add(event.id);
      // Production default is unconfigured authentication: no financial effects.
      return { duplicate, quarantined: true };
    },
  });
  app.use(express.json());
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/webhooks/stone`;
  const post = raw => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw });
  try {
    const raw = '{\n  "id": "hook_local", "type": "Charge.Paid", "data": {"id":"ch_local"}\n}\n';
    let response = await post(raw);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).quarantined, true);
    assert.equal(received[0].toString(), raw, 'exact bytes are preserved before global JSON parser');
    console.log('PASS HTTP 200 público sem login e payload bruto preservado');
    response = await post(raw);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).duplicate, true);
    console.log('PASS HTTP duplicado sem erro');
    response = await post('{invalid');
    assert.equal(response.status, 400);
    assert.equal(received.at(-1).toString(), '{invalid');
    console.log('PASS JSON inválido auditado antes do HTTP 400');
    response = await post('{}');
    assert.equal(response.status, 400);
    console.log('PASS payload incompleto');
    response = await post('store-failure');
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { received: false, error: 'STONE_INBOX_UNAVAILABLE' });
    console.log('PASS falha durável não retorna ACK e não expõe erro');
    response = await post('x'.repeat(256 * 1024 + 1));
    assert.equal(response.status, 413);
    console.log('PASS limite de corpo');
    response = await fetch(url);
    assert.equal(response.status, 404);
    console.log('PASS somente POST');
    const source = fs.readFileSync(require('node:path').join(__dirname, '../server.ts'), 'utf8');
    const registration = source.indexOf('registerStoneWebhook(app,');
    assert.ok(registration !== -1 && registration < source.indexOf('app.use(express.json('), 'raw route precedes global JSON');
    assert.match(source, /app\.post\("\/api\/fiscal\/nfce\/:orderId"[\s\S]*?requireAdminHttp\(req, res, \[req\.body\?\.tenantId\]\)/);
    console.log('PASS integração no servidor e autorização fiscal preservada');
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
