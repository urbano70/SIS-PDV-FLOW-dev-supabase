#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
function load() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stone-order-')); const out = path.join(dir, 'module.cjs');
  try { esbuild.buildSync({ entryPoints: [path.join(ROOT, 'src/server/stone-order.ts')], bundle: true, platform: 'node', format: 'cjs', target: 'node18', outfile: out, logLevel: 'silent' }); return require(out); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const mod = load();
const attempt = { id: 'attempt-1', tenantId: 'tenant-1', orderId: 'local-1', provider: 'STONE_CONNECT', status: 'pending', amountCents: 1400, idempotencyKey: 'idem-1' };
const paidEvent = (kind = 'paid') => ({ provider: 'STONE_CONNECT', externalEventId: `hook-${kind}`, type: `charge.${kind}`, kind, createdAt: '2026-12-11T16:00:00.000Z', accountId: 'acc-1', chargeId: 'ch-1', amountCents: 1400, currency: 'BRL', orderId: 'or-1', orderCode: 'order-code', externalReference: '12345', transactionId: 'tran-1', paymentMethod: 'credit_card', dataStatus: kind === 'paid' ? 'paid' : 'canceled', refundReference: kind === 'paid' ? null : 'tran-1', metadata: { raw: { nsu: '12345' }, schemeName: 'Visa', authorizationCode: 'AUTH-1', initiatorTransactionKey: 'POS-1' }, rawPayload: '{}', rawSha256: 'hash' });
function state() { return { pizzariaConfig: { stoneConnectEnabled: true }, orders: [{ id: 'local-1', tableId: 7, status: 'pending', items: [{ id: 'i-1', price: 12, discount: 2, discountType: 'value', removed: false, paid: false }, { id: 'i-2', price: 4, removed: false, paid: false }, { id: 'removed', price: 99, removed: true }], paymentLog: [] }], tables: [{ id: 7, status: 'occupied', currentOrder: 'local-1', linkedTo: null }], comandas: [{ id: 3, status: 'occupied', currentOrder: 'local-1', linkedTo: 1 }] }; }
function testPaidExactAndCopy() {
  const st = state(); const before = structuredClone(st); const result = mod.stageStonePaid(st, attempt, paidEvent());
  assert.equal(result.fullyPaid, true); assert.equal(result.alreadyApplied, false); assert.equal(result.order.status, 'finalizada');
  assert.deepEqual(result.order.items.filter(i => !i.removed).map(i => i.paid), [true, true]);
  assert.deepEqual(result.tables[0], { id: 7, status: 'free', currentOrder: null, linkedTo: null, expectedCurrentOrder: 'local-1' });
  assert.deepEqual(result.comandas[0], { id: 3, status: 'free', currentOrder: null, linkedTo: null, expectedCurrentOrder: 'local-1' });
  const payment = result.order.paymentLog[0]; assert.equal(payment.amount, 14); assert.equal(payment.type, 'full'); assert.equal(payment.requestId, 'stone:ch-1:tran-1');
  assert.equal(payment.provider, 'STONE_CONNECT'); assert.equal(payment.externalOrderId, 'or-1'); assert.equal(payment.nsu, '12345');
  assert.equal(payment.authorization, 'AUTH-1'); assert.equal(payment.brand, 'Visa'); assert.equal(payment.transactionRef, 'POS-1');
  assert.equal(payment.customerName, undefined); assert.equal(payment.pan, undefined); assert.deepEqual(st, before);
}
function testDuplicateAndPartial() {
  const st = state(); st.orders[0].paymentLog = [{ amount: 4, method: 'PIX', type: 'partial', timestamp: 'old' }];
  const partial = mod.stageStonePaid(st, attempt, { ...paidEvent(), amountCents: 1000 });
  assert.equal(partial.fullyPaid, true); assert.equal(partial.order.status, 'finalizada');
  const duplicate = mod.stageStonePaid(st, attempt, { ...paidEvent(), amountCents: 1000 });
  assert.equal(duplicate.alreadyApplied, false); assert.equal(duplicate.fullyPaid, true);
  const full = mod.stageStonePaid(state(), attempt, paidEvent()); const repeated = mod.stageStonePaid({ ...state(), orders: [full.order] }, attempt, paidEvent());
  assert.equal(repeated.alreadyApplied, true); assert.equal(repeated.order.paymentLog.length, 1);
}
function testMultipleStonePartsSameCharge() {
  const st = state();
  const first = mod.stageStonePaid(st, attempt, { ...paidEvent(), amountCents: 700, transactionId: 'tran-a', externalEventId: 'hook-a' });
  assert.equal(first.fullyPaid, false); assert.equal(first.order.paymentLog.length, 1);
  const second = mod.stageStonePaid({ ...st, orders: [first.order] }, attempt, { ...paidEvent(), amountCents: 700, transactionId: 'tran-b', externalEventId: 'hook-b' });
  assert.equal(second.fullyPaid, true); assert.equal(second.order.paymentLog.length, 2);
  assert.equal(second.order.paymentLog.reduce((sum, p) => sum + p.amount, 0), 14);
  const duplicate = mod.stageStonePaid({ ...st, orders: [second.order] }, attempt, { ...paidEvent(), amountCents: 700, transactionId: 'tran-b', externalEventId: 'hook-b' });
  assert.equal(duplicate.alreadyApplied, true); assert.equal(duplicate.order.paymentLog.length, 2);
}
function testGuestPaymentContext() {
  const st = state();
  st.orders[0].items[0].guestName = 'João';
  st.orders[0].items[1].guestName = 'Maria';
  const guestAttempt = { ...attempt, metadata: { payerName: 'João', selectedItems: { 'i-1': 1 } } };
  const result = mod.stageStonePaid(st, guestAttempt, { ...paidEvent(), amountCents: 1000 });
  assert.equal(result.fullyPaid, false);
  assert.equal(result.order.paymentLog[0].payer, 'João');
  assert.equal(result.order.paymentLog[0].guestItemsReconciled, true);
  assert.equal(result.order.items.find(i => i.id === 'i-1').paid, true);
  assert.equal(result.order.items.find(i => i.id === 'i-2').paid, false);
  assert.equal(result.order.paymentLog[0].amount, 10);
}
function testRejectsExcessAndInactive() {
  assert.throws(() => mod.stageStonePaid(state(), attempt, { ...paidEvent(), amountCents: 1401 }), e => e.code === 'STONE_PAYMENT_EXCESS');
  const st = state(); st.orders[0].status = 'finalizada';
  assert.throws(() => mod.stageStonePaid(st, { ...attempt, id: 'other' }, paidEvent()), e => e.code === 'STONE_ORDER_INACTIVE');
}
function testRefundOnlyAnnotates() {
  const st = state(); const paid = mod.stageStonePaid(st, attempt, paidEvent());
  const refund = mod.stageStoneRefunded({ ...st, orders: [paid.order] }, attempt, paidEvent('refunded'));
  assert.equal(refund.fullyPaid, false); assert.equal(refund.alreadyApplied, false); assert.equal(refund.order.status, 'finalizada');
  assert.equal(refund.order.tableId, 7); assert.equal(refund.order.paymentLog[0].amount, 14); assert.equal(refund.tables.length, 0);
  assert.equal(refund.order.paymentLog[0].refunded, true); assert.equal(refund.order.paymentLog[0].refunds[0].amount, 14);
  const again = mod.stageStoneRefunded({ ...st, orders: [refund.order] }, attempt, paidEvent('refunded')); assert.equal(again.alreadyApplied, true);
}
testPaidExactAndCopy(); testDuplicateAndPartial(); testMultipleStonePartsSameCharge(); testGuestPaymentContext(); testRejectsExcessAndInactive(); testRefundOnlyAnnotates();
console.log('test-stone-order: ok');
