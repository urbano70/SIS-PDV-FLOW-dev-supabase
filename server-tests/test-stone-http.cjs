#!/usr/bin/env node
'use strict';
require('tsx/cjs');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');
const fs = require('node:fs');
const { registerStoneWebhook } = require('../src/server/stone-routes.ts');
const { parseStoneWebhook } = require('../src/server/stone-core.ts');
const { verifyStoneWebhook } = require('../src/server/stone-api.ts');

async function testAuthenticatedHttp() {
  const app = express();
  const credentials = { STONE_WEBHOOK_USERNAME: 'http_fixture', STONE_WEBHOOK_PASSWORD: 'fixture-password-only' };
  let configured = credentials;
  const auth = `Basic ${Buffer.from(`${credentials.STONE_WEBHOOK_USERNAME}:${credentials.STONE_WEBHOOK_PASSWORD}`).toString('base64')}`;
  const audit = [];
  const accepted = new Set();
  let mockEffects = 0;
  registerStoneWebhook(app, {
    async receive(raw, headers) {
      const parsed = await parseStoneWebhook(raw, headers, (body, incoming) => verifyStoneWebhook(body, incoming, configured));
      audit.push(parsed);
      const duplicate = accepted.has(parsed.externalEventId);
      if (parsed.ok && !duplicate) { accepted.add(parsed.externalEventId); mockEffects++; }
      return { invalid: !parsed.event, duplicate, quarantined: !parsed.ok };
    },
  });
  app.use(express.json());
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/webhooks/stone`;
  const post = (raw, authorization) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) }, body: raw });
  const example = kind => JSON.parse(fs.readFileSync(require('node:path').join(__dirname, `../docs/examples/stone-charge-${kind}.json`), 'utf8'));
  try {
    const paid = example('paid'); paid.id = 'hook_http_paid';
    const raw = JSON.stringify(paid, null, 2) + '\n';
    let response = await post(raw, auth);
    assert.equal(response.status, 200); assert.equal((await response.json()).quarantined, false);
    assert.equal(audit.at(-1).verification.status, 'verified'); assert.equal(audit.at(-1).rawPayload, raw);
    assert.equal(mockEffects, 1);
    console.log('PASS HTTP Paid com Basic Auth real e bytes brutos preservados, sem login PDV');
    response = await post(raw, auth);
    assert.equal(response.status, 200); assert.equal((await response.json()).duplicate, true); assert.equal(mockEffects, 1);
    console.log('PASS HTTP autenticado duplicado sem efeito mock adicional');
    const refunded = example('refunded'); refunded.id = 'hook_http_refunded';
    response = await post(JSON.stringify(refunded), auth);
    assert.equal(response.status, 200); assert.equal((await response.json()).quarantined, false); assert.equal(mockEffects, 2);
    console.log('PASS HTTP Refunded com Basic Auth real');
    for (const [id, authorization] of [['missing', undefined], ['wrong', `Basic ${Buffer.from('wrong:password').toString('base64')}`], ['malformed', 'Basic %%%']]) {
      paid.id = `hook_http_${id}`;
      response = await post(JSON.stringify(paid), authorization);
      assert.equal(response.status, 200); assert.equal((await response.json()).quarantined, true);
      assert.equal(audit.at(-1).verification.status, 'invalid'); assert.equal(mockEffects, 2);
      console.log(`PASS HTTP autenticação ${id}: auditada em quarentena, sem efeito mock`);
    }
    paid.id = 'hook_http_duplicate_authorization';
    const duplicatePayload = JSON.stringify(paid);
    const duplicateHeaders = await new Promise((resolve, reject) => {
      const request = http.request(url, { method: 'POST', headers: ['Host', new URL(url).host, 'Content-Type', 'application/json', 'Content-Length', String(Buffer.byteLength(duplicatePayload)), 'Authorization', auth, 'Authorization', auth] }, incoming => {
        let body = ''; incoming.on('data', chunk => { body += chunk; });
        incoming.on('end', () => {
          try { resolve({ status: incoming.statusCode, body: JSON.parse(body) }); }
          catch (error) { reject(error); }
        });
      });
      request.on('error', reject); request.end(duplicatePayload);
    });
    assert.equal(duplicateHeaders.status, 200); assert.equal(duplicateHeaders.body.quarantined, true);
    assert.equal(audit.at(-1).verification.status, 'invalid'); assert.equal(mockEffects, 2);
    console.log('PASS HTTP Authorization duplicado real não é escondido pela normalização do Node');
    configured = {};
    paid.id = 'hook_http_unconfigured';
    response = await post(JSON.stringify(paid), auth);
    assert.equal(response.status, 200); assert.equal((await response.json()).quarantined, true);
    assert.equal(audit.at(-1).verification.status, 'unconfigured'); assert.equal(mockEffects, 2);
    console.log('PASS HTTP sem credenciais server-side permanece em quarentena');
    configured = credentials;
    response = await post('{invalid', auth);
    assert.equal(response.status, 400); assert.equal(audit.at(-1).rawPayload, '{invalid'); assert.equal(mockEffects, 2);
    console.log('PASS HTTP JSON inválido com autenticação continua auditado e rejeitado');
    assert.equal(JSON.stringify(audit).includes(credentials.STONE_WEBHOOK_PASSWORD), false, 'credentials are never persisted in audit');
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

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
  await testAuthenticatedHttp();
}
main().catch(error => { console.error(error); process.exitCode = 1; });
