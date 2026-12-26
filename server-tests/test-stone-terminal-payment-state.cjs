#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');
const ROOT = path.resolve(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stone-terminal-payment-state-'));
const out = path.join(dir, 'domain.cjs');
try {
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'src/server/stone-terminal-domain.ts')],
    bundle: true, platform: 'node', format: 'cjs', target: 'node18',
    outfile: out, logLevel: 'silent',
  });
  const { stageTerminalPayment } = require(out);
  const state = {
    pizzariaConfig: { waiterCanPayAndClose: false },
    tables: [{ id: 22, status: 'aguardando_baixa', currentOrder: 'order-22' }],
    comandas: [],
  };
  const order = {
    id: 'order-22', tableId: 22, status: 'aguardando_baixa', paymentStatus: 'STONE_PENDING',
    paymentProvider: 'STONE_CONNECT', paymentFinalized: false, paymentLog: [],
    items: [{ id: 'item-1', price: 1.5, quantity: 1, removed: false }],
  };
  const result = stageTerminalPayment(state, order, {
    paymentAttemptId: 'attempt-22', amount: 1.5, paymentMethod: 'DEBIT',
    operatorName: 'Garçom Teste', role: 'waiter', terminalId: 'terminal-1', installments: 1,
    stone: { atk: 'atk-22', itk: 'itk-22', authorizationCode: 'auth-22', brand: 'Visa' },
    now: Date.parse('2026-12-26T21:10:00.000Z'),
  });
  assert.equal(result.fullyPaid, true);
  assert.equal(result.order.paymentStatus, 'PAID');
  assert.equal(result.order.paymentProvider, 'STONE_POS_APP');
  assert.equal(result.order.paymentFinalized, true);
  assert.equal(result.order.paymentCompletedAt, '2026-12-26T21:10:00.000Z');
  assert.equal(result.order.status, 'aguardando_baixa');
  assert.equal(result.closed, false);
  assert.equal(result.tables[0].status, 'aguardando_baixa');
  console.log('test-stone-terminal-payment-state: ok');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
