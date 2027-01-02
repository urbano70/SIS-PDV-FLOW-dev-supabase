#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const { loadTsModule } = require('./testsHelpers.cjs');
const {
  summarizeCashRegisterOrders: summarize,
  buildCashRegisterReportDocument: document,
  buildCashRegisterReportEscPos: escpos,
  renderCashRegisterReportHtml: html,
} = loadTsModule('src/lib/cashRegisterReport.ts', 'cash-register-stone-report');
const names = [];
function test(name, run) { run(); names.push(name); }
const sum = values => values.reduce((cents, value) => cents + Math.round(value * 100), 0) / 100;
const connect = (method, amount, extra = {}) => ({ provider: 'STONE_CONNECT', method, amount, ...extra });
const order = (payments, extra = {}) => ({ id: 'pedido-ficticio', timestamp: '2026-12-31T01:00:00.000Z', status: 'finalizada', items: [{ name: 'Item fictício', type: 'outros', quantity: 1, price: 100 }], paymentLog: payments, ...extra });
const input = reportData => ({ type: 'close', cashRegisterName: 'Caixa fictício', shiftStartedAt: '2026-12-30T23:00:00.000Z', createdAt: '2026-12-31T03:00:00.000Z', reportData });
const mixed = [
  connect('Crédito', 10.1, { brand: 'Visa', requestId: 'paid-c1' }),
  connect('Stone', 20.2, { paymentMethod: 'credit_card', brand: ' VISA ', requestId: 'paid-c2' }),
  connect('Débito', 6.75, { brand: 'Visa', requestId: 'paid-d1' }),
  { provider: 'STONE_POS_APP', method: 'Crédito', amount: 9.9, requestId: 'terminal-1', stone: { brand: 'Elo', paymentAttemptId: 'tentativa-ficticia' } },
  connect('PIX', 12.34, { requestId: 'paid-p1' }),
  connect('Stone', 4.56, { requestId: 'paid-unknown' }),
  { method: 'Crédito', amount: 500, brand: 'Visa' },
  { method: 'Dinheiro', amount: 999 },
];
const snapshot = summarize([order(mixed)]);

test('crédito e débito por bandeira, PIX e origem do terminal', () => {
  assert.equal(snapshot.stoneInventoryComplete, true);
  assert.equal(snapshot.stoneCreditTotals.Visa, sum([10.1, 20.2]));
  assert.equal(snapshot.stoneCreditTotals.Elo, 9.9);
  assert.equal(Object.keys(snapshot.stoneCreditTotals).length, 2);
  assert.deepEqual(snapshot.stoneDebitTotals, { Visa: 6.75 });
  assert.equal(snapshot.stonePixTotal, 12.34);
  assert.equal(snapshot.stoneUnknownTotal, 4.56);
  const model = document(input(snapshot)).model;
  assert.equal(model.totalStone, sum([10.1, 20.2, 6.75, 9.9, 12.34, 4.56]));
});
test('somente providers Stone explícitos, sem inferência por método ou bandeira', () => {
  const s = summarize([order([
    { method: 'Stone', amount: 1, brand: 'Visa' },
    { method: 'PIX', amount: 2, provider: 'INFINITEPAY' },
    { method: 'Crédito', amount: 3, brand: 'Visa', provider: 'MANUAL' },
  ], { paymentProvider: 'STONE_CONNECT' })]);
  assert.deepEqual(s.stoneCreditTotals, {});
  assert.deepEqual(s.stoneDebitTotals, {});
  assert.equal(s.stonePixTotal, 0);
  assert.equal(s.stoneUnknownTotal, 0);
  assert.equal(s.totalPaid, sum([1, 2, 3]), 'totais gerais anteriores preservados');
});
test('bandeira ausente não é inventada; modalidade desconhecida não vira crédito', () => {
  const s = summarize([order([connect('Crédito', 8), connect('Stone', 9, { brand: 'Visa' })])]);
  assert.deepEqual(s.stoneCreditTotals, { 'Bandeira não informada': 8 });
  assert.equal(s.stoneUnknownTotal, 9);
  assert.equal(s.stoneCreditTotals.Visa, undefined);
});
test('centavos e duas transações da mesma cobrança sem fusão por chargeId', () => {
  const p = connect('PIX', 0.1, { requestId: 'r1', externalChargeId: 'c1', transactionRef: 't1' });
  const s = summarize([order([p, { ...p }, connect('PIX', 0.2, { requestId: 'r2', externalChargeId: 'c1', transactionRef: 't2' })])]);
  assert.equal(s.stonePixTotal, sum([0.1, 0.2]));
});
test('fallback de identidade por transação e sem deduplicar por valor', () => {
  const p = connect('Débito', 1.25, { transactionRef: 'transacao-ficticia', brand: 'Elo' });
  const s = summarize([order([p, { ...p }, connect('Débito', 1.25, { brand: 'Elo' }), connect('Débito', 1.25, { brand: 'Elo' })])]);
  assert.equal(s.stoneDebitTotals.Elo, sum([1.25, 1.25, 1.25]));
});
test('pendentes, falhas, cancelados e entradas de estorno não são recebimentos', () => {
  const invalid = [0, -1, NaN, Infinity].map(amount => connect('PIX', amount));
  const states = ['PENDING', 'FAILED', 'CANCELED', 'REFUNDED'].map(status => connect('PIX', 50, { status }));
  const s = summarize([order([...invalid, ...states, connect('PIX', 7, { type: 'refund' }), connect('PIX', 3)])]);
  assert.equal(s.stonePixTotal, 3);
});
test('recebimentos históricos brutos e observação clara sobre estornos', () => {
  const s = summarize([order([connect('Crédito', 12, { brand: 'Visa', refunded: true, refunds: [{ reference: 'ref-ficticia', amount: 4 }] })])]);
  assert.equal(s.stoneCreditTotals.Visa, 12);
  const text = document(input(s)).text;
  assert.ok(text.includes('TOTAL STONE BRUTO'));
  assert.ok(text.includes('estornos não deduzidos'));
});
test('filtros existentes de turno, finalização, liberação forçada e caixa preservados', () => {
  const a = connect('PIX', 5, { cashRegister: 'A' });
  const b = connect('PIX', 7, { cashRegister: 'B' });
  const rows = [order([a]), order([b]), order([a], { timestamp: '2026-12-30T20:00:00Z' }), order([a], { status: 'open' }), order([a], { forceReleased: true })];
  const s = summarize(rows, { shiftStartedAt: '2026-12-30T23:00:00Z', cashRegisterName: 'A' });
  assert.equal(s.stonePixTotal, 5);
  assert.equal(s.orderCount, 1);
});
test('fallback legado partialPayments não duplica paymentLog', () => {
  const s = summarize([order([connect('PIX', 5)], { partialPayments: [connect('PIX', 500)] })]);
  assert.equal(s.stonePixTotal, 5);
});
test('dados de contas diferentes em chamadas isoladas e ausência de mutação', () => {
  const a = [order([connect('PIX', 1, { requestId: 'mesmo-id' })])];
  const b = [order([connect('PIX', 2, { requestId: 'mesmo-id' })])];
  const before = JSON.stringify([a, b]);
  assert.equal(summarize(a).stonePixTotal, 1);
  assert.equal(summarize(b).stonePixTotal, 2);
  assert.equal(JSON.stringify([a, b]), before);
});
test('snapshot JSON preserva o detalhamento sem recalcular histórico', () => {
  const roundtrip = JSON.parse(JSON.stringify(snapshot));
  assert.equal(document(input(roundtrip)).text, document(input(snapshot)).text);
});
test('snapshot antigo não transforma cartões genéricos em Stone', () => {
  const d = document(input({ cardTotals: { Visa: 99 }, methodTotals: { PIX: 5, Crédito: 99 }, totalPaid: 104 }));
  assert.equal(d.model.availability.stone, false);
  assert.equal(d.model.totalStone, null);
  assert.ok(d.text.includes('N/D — detalhamento Stone não coletado'));
  assert.ok(!d.text.includes('Visa'));
  assert.equal(d.model.totalCards, 99, 'modelo legado preservado internamente');
});
test('nenhum recebimento Stone confirmado é zero, diferente de N/D legado', () => {
  const d = document(input(summarize([order([{ method: 'Dinheiro', amount: 5 }])])));
  assert.equal(d.model.availability.stone, true);
  assert.equal(d.model.totalStone, 0);
  assert.equal(d.model.stonePixTotal, 0);
});
test('texto, HTML e ESC/POS 80/50mm compartilham seção STONE e respeitam largura', () => {
  for (const [paper, columns] of [['80mm', 48], ['50mm', 32]]) {
    const d = document(input(snapshot), paper);
    assert.ok(d.text.includes('STONE') && d.text.includes('CARTÃO CRÉDITO') && d.text.includes('CARTÃO DÉBITO'));
    assert.ok(!d.text.includes('TOTAL CARTÕES'));
    assert.ok(d.lines.every(line => line.text.length <= columns));
    const page = html(input(snapshot), paper);
    assert.ok(page.includes('TOTAL STONE BRUTO'));
    const bytes = escpos(input(snapshot), paper);
    assert.ok(Buffer.from(bytes).includes(Buffer.from('STONE')));
    assert.deepEqual(Array.from(bytes.slice(-7)), [10, 10, 10, 29, 86, 66, 0]);
  }
});
test('bandeiras longas quebram em linhas e HTML escapa conteúdo', () => {
  const brand = '<script>alert(1)</script> Bandeira fictícia muito longa';
  const s = summarize([order([connect('Crédito', 1, { brand })])]);
  assert.ok(!html(input(s)).includes('<script>alert(1)</script>'));
  for (const [paper, columns] of [['80mm', 48], ['50mm', 32]]) assert.ok(document(input(s), paper).lines.every(line => line.text.length <= columns));
});
test('rótulos externos não colidem com propriedades herdadas dos acumuladores', () => {
  const s = summarize([order([connect('Crédito', 1, { brand: 'constructor' }), connect('Débito', 2, { brand: '__proto__' })])]);
  assert.equal(s.stoneCreditTotals.constructor, 1);
  assert.equal(s.stoneDebitTotals.__proto__, 2);
  assert.equal(document(input(s)).model.totalStone, sum([1, 2]));
});
console.log(`OK: ${names.length} cenários Stone no relatório: providers, crédito/débito por bandeira, PIX, centavos, deduplicação por operação, filtros, legado/N-D, snapshot e impressão. Sem operações reais.`);
