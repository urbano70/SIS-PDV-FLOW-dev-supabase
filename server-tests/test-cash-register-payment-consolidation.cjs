#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { loadTsModule } = require('./testsHelpers.cjs');

const {
  summarizeCashRegisterOrders: summarize,
  buildCashRegisterReportDocument: buildDocument,
  buildCashRegisterReportEscPos: buildEscPos,
  renderCashRegisterReportHtml: renderHtml,
} = loadTsModule('src/lib/cashRegisterReport.ts', 'cash-register-payment-consolidation');

const scenarios = [];
const test = (name, run) => {
  run();
  scenarios.push(name);
};

const toCents = (value) => Math.round(Number(value || 0) * 100);
const sumCents = (values) => values.reduce((sum, value) => sum + toCents(value), 0);
const assertMoney = (actual, expectedValues, message) => {
  assert.equal(toCents(actual), sumCents(expectedValues), message);
};

const paymentRow = (model, name) => {
  const row = model.payments.find((candidate) => candidate.name === name);
  assert.ok(row, `linha de pagamento ausente: ${name}`);
  return row;
};

const stoneModelCents = (model) => sumCents([
  ...model.stoneCredit.map((row) => row.total),
  ...model.stoneDebit.map((row) => row.total),
  model.stonePixTotal,
  model.stoneUnknownTotal,
]);

const connect = (method, amount, extra = {}) => ({
  provider: 'STONE_CONNECT',
  method,
  amount,
  ...extra,
});

const terminal = (method, amount, extra = {}) => ({
  provider: 'STONE_POS_APP',
  method,
  amount,
  ...extra,
});

const order = (payments, extra = {}) => ({
  id: extra.id || 'pedido-ficticio',
  timestamp: '2026-12-31T01:00:00.000Z',
  status: 'finalizada',
  items: [{ name: 'Item fictício', type: 'outros', quantity: 1, price: 100 }],
  paymentLog: payments,
  ...extra,
});

const reportInput = (reportData) => ({
  type: 'close',
  cashRegisterName: 'Caixa fictício',
  shiftStartedAt: '2026-12-30T23:00:00.000Z',
  createdAt: '2026-12-31T03:00:00.000Z',
  reportData,
});

// 1. A origem não muda a modalidade: PIX manual + Connect + terminal e cartão manual + Stone.
test('consolida manual, Connect com paymentMethod e terminal nos meios de pagamento', () => {
  const summary = summarize([order([
    { method: 'PIX', amount: 10.05 },
    connect('Stone', 12.10, { paymentMethod: 'pix', requestId: 'connect-pix-1' }),
    { method: 'Cartão', amount: 20.40, cardBrand: 'Elo' },
    connect('Stone', 30.15, { paymentMethod: 'credit_card', brand: 'Visa', requestId: 'connect-credit-1' }),
    terminal('Crédito', 40.20, {
      requestId: 'terminal-credit-1',
      stone: { brand: 'Mastercard', paymentAttemptId: 'attempt-credit-1' },
    }),
    terminal('Débito', 11.10, {
      requestId: 'terminal-debit-1',
      stone: { brand: 'Elo', paymentAttemptId: 'attempt-debit-1' },
    }),
  ])]);
  const model = buildDocument(reportInput(summary), '80mm').model;

  assertMoney(summary.totalPaid, [10.05, 12.10, 20.40, 30.15, 40.20, 11.10], 'totalPaid do resumo');
  assertMoney(summary.totalCash, [], 'Stone não é dinheiro');
  assertMoney(paymentRow(model, 'PIX').computed, [10.05, 12.10], 'PIX manual + Stone');
  assertMoney(paymentRow(model, 'Cartão').computed, [20.40, 30.15, 40.20, 11.10], 'cartão manual + crédito/débito Stone');
  assertMoney(model.totalPaid, [10.05, 12.10, 20.40, 30.15, 40.20, 11.10], 'totalPaid do modelo');
  assertMoney(model.totalCash, [], 'totalCash do modelo');
  assert.equal(stoneModelCents(model), sumCents([12.10, 30.15, 40.20, 11.10]), 'detalhamento Stone em centavos');
});

// 2. A modalidade canônica já registrada pelo pagamento Stone não pode voltar a ser somada
// quando o detalhamento de bandeira é materializado.
test('modalidades canônicas Stone entram uma única vez nos agregados gerais', () => {
  const summary = summarize([order([
    { method: 'PIX', amount: 5.15 },
    connect('PIX', 6.25, { requestId: 'canonical-pix' }),
    connect('Crédito', 7.35, { brand: 'Visa', requestId: 'canonical-credit' }),
    terminal('Débito', 8.45, {
      requestId: 'canonical-debit',
      stone: { brand: 'Elo', paymentAttemptId: 'canonical-attempt' },
    }),
  ])]);
  const model = buildDocument(reportInput(summary)).model;

  assertMoney(paymentRow(model, 'PIX').computed, [5.15, 6.25], 'PIX canônico não duplica');
  assertMoney(paymentRow(model, 'Cartão').computed, [7.35, 8.45], 'cartão canônico não duplica');
  assertMoney(model.totalPaid, [5.15, 6.25, 7.35, 8.45], 'totalPaid sem agregar Stone novamente');
  assert.equal(stoneModelCents(model), sumCents([6.25, 7.35, 8.45]));
});

// 3. A bandeira só detalha o Stone; a linha Cartão continua sendo uma só.
test('crédito e débito de bandeiras diferentes agregam na linha Cartão', () => {
  const summary = summarize([order([
    { method: 'Cartão', amount: 4.01, cardBrand: 'Visa' },
    connect('Crédito', 10.02, { brand: 'Visa', requestId: 'brand-credit-visa' }),
    connect('Crédito', 11.03, { brand: 'Elo', requestId: 'brand-credit-elo' }),
    connect('Débito', 12.04, { brand: 'Mastercard', requestId: 'brand-debit-mastercard' }),
    terminal('Débito', 13.05, {
      requestId: 'brand-debit-terminal',
      stone: { brand: 'Hipercard', paymentAttemptId: 'brand-attempt' },
    }),
    { method: 'PIX', amount: 2.06 },
    terminal('PIX', 3.07, {
      requestId: 'brand-pix-terminal',
      stone: { brand: 'N/A', paymentAttemptId: 'brand-pix-attempt' },
    }),
  ])]);
  const model = buildDocument(reportInput(summary)).model;

  assertMoney(paymentRow(model, 'Cartão').computed, [4.01, 10.02, 11.03, 12.04, 13.05], 'todas as bandeiras de cartão');
  assertMoney(paymentRow(model, 'PIX').computed, [2.06, 3.07], 'PIX não vira cartão por bandeira');
  assertMoney(model.totalPaid, [4.01, 10.02, 11.03, 12.04, 13.05, 2.06, 3.07]);
  assert.equal(stoneModelCents(model), sumCents([10.02, 11.03, 12.04, 13.05, 3.07]));
});

// 4. Só pagamentos Stone válidos e distintos chegam aos totais. refunded:true é um
// snapshot bruto do recebimento original e permanece incluído.
test('deduplica requestId, transactionRef e paymentAttemptId e exclui estados não recebidos', () => {
  const rejected = [
    connect('PIX', 50, { status: 'pending', requestId: 'ignored-pending' }),
    connect('PIX', 51, { status: 'failed', requestId: 'ignored-failed' }),
    connect('PIX', 52, { status: 'canceled', requestId: 'ignored-canceled' }),
    connect('PIX', 53, { status: 'estornado', requestId: 'ignored-reversed' }),
    connect('PIX', 54, { type: 'refund', requestId: 'ignored-refund' }),
    connect('PIX', 0, { requestId: 'ignored-zero' }),
    connect('PIX', -1, { requestId: 'ignored-negative' }),
    connect('PIX', Number.NaN, { requestId: 'ignored-nan' }),
    connect('PIX', Number.POSITIVE_INFINITY, { requestId: 'ignored-infinity' }),
  ];
  const summary = summarize([order([
    connect('PIX', 3.11, { status: 'paid', requestId: 'duplicate-request' }),
    connect('PIX', 99, { status: 'paid', requestId: 'duplicate-request' }),
    connect('Crédito', 4.22, { transactionRef: 'duplicate-transaction', brand: 'Visa' }),
    connect('Crédito', 98, { transactionRef: 'duplicate-transaction', brand: 'Visa' }),
    terminal('Débito', 5.33, { stone: { brand: 'Elo', paymentAttemptId: 'duplicate-attempt' } }),
    terminal('Débito', 97, { stone: { brand: 'Elo', paymentAttemptId: 'duplicate-attempt' } }),
    connect('PIX', 6.44, {
      status: 'paid',
      refunded: true,
      requestId: 'original-refunded',
      refunds: [{ reference: 'refund-ficticio', amount: 6.44 }],
    }),
    { method: 'Dinheiro', amount: 7.50 },
    { method: 'Cheque', amount: 2.25 },
    ...rejected,
  ])]);
  const model = buildDocument(reportInput(summary)).model;

  assertMoney(summary.totalPaid, [3.11, 4.22, 5.33, 6.44, 7.50, 2.25], 'totalPaid só com recebimentos aceitos');
  assertMoney(summary.totalCash, [7.50], 'somente dinheiro manual em totalCash');
  assertMoney(paymentRow(model, 'PIX').computed, [3.11, 6.44]);
  assertMoney(paymentRow(model, 'Cartão').computed, [4.22, 5.33]);
  assertMoney(model.totalPaid, [3.11, 4.22, 5.33, 6.44, 7.50, 2.25]);
  assertMoney(model.totalCash, [7.50]);
  assert.equal(stoneModelCents(model), sumCents([3.11, 4.22, 5.33, 6.44]), 'estorno original continua bruto');
});

// 5. Duas operações da mesma cobrança são recebimentos distintos quando a identidade
// provider + operação é distinta; chargeId sozinho nunca é chave de deduplicação.
test('não funde operações distintas da mesma cobrança por chargeId', () => {
  const summary = summarize([order([
    connect('PIX', 1.01, { chargeId: 'cobranca-mesma', requestId: 'operacao-1', transactionRef: 'transacao-1' }),
    connect('PIX', 2.02, { chargeId: 'cobranca-mesma', requestId: 'operacao-2', transactionRef: 'transacao-2' }),
    connect('PIX', 3.03, { chargeId: 'cobranca-mesma', requestId: 'operacao-3', transactionRef: 'transacao-3' }),
  ])]);
  const model = buildDocument(reportInput(summary)).model;

  assertMoney(summary.totalPaid, [1.01, 2.02, 3.03]);
  assertMoney(paymentRow(model, 'PIX').computed, [1.01, 2.02, 3.03]);
  assert.equal(stoneModelCents(model), sumCents([1.01, 2.02, 3.03]));
});

// 6. Uma bandeira presente não autoriza inferência: modalidade desconhecida fica no
// agregado Stone desconhecido e não contamina Cartão/PIX.
test('modalidade Stone desconhecida é explícita e não é inferida pela bandeira', () => {
  const summary = summarize([order([
    { method: 'Cartão', amount: 4, cardBrand: 'Visa' },
    { method: 'PIX', amount: 3 },
    connect('Stone', 8, { paymentMethod: 'other', brand: 'Visa', requestId: 'unknown-connect' }),
    terminal('Stone', 9, {
      paymentMethod: 'mystery',
      requestId: 'unknown-terminal',
      stone: { brand: 'Mastercard', paymentAttemptId: 'unknown-attempt' },
    }),
  ])]);
  const model = buildDocument(reportInput(summary)).model;

  assertMoney(paymentRow(model, 'Cartão').computed, [4], 'bandeira Visa não infere cartão');
  assertMoney(paymentRow(model, 'PIX').computed, [3], 'modalidade desconhecida não infere PIX');
  assertMoney(model.totalPaid, [4, 3, 8, 9]);
  assertMoney(model.stoneUnknownTotal, [8, 9]);
  assert.equal(stoneModelCents(model), sumCents([8, 9]));
});

// 7. enteredAmount deve seguir a modalidade consolidada, não o nome bruto nem o
// detalhamento de bandeira Stone.
test('enteredAmount acompanha a modalidade real após a consolidação', () => {
  const summary = summarize([order([
    { method: 'PIX', amount: 3.50, enteredAmount: 3.00 },
    connect('Stone', 4.25, { paymentMethod: 'pix', enteredAmount: 4.00, requestId: 'entered-pix' }),
    { method: 'Cartão', amount: 5.75, enteredAmount: 6.00, cardBrand: 'Elo' },
    connect('Stone', 6.50, {
      paymentMethod: 'credit_card',
      enteredAmount: 6.25,
      brand: 'Visa',
      requestId: 'entered-credit',
    }),
    terminal('Débito', 7.75, {
      enteredAmount: 7.50,
      requestId: 'entered-debit',
      stone: { brand: 'Mastercard', paymentAttemptId: 'entered-attempt' },
    }),
  ])]);
  const model = buildDocument(reportInput(summary)).model;
  const pix = paymentRow(model, 'PIX');
  const card = paymentRow(model, 'Cartão');

  assertMoney(pix.computed, [3.50, 4.25]);
  assertMoney(pix.entered, [3.00, 4.00]);
  assertMoney(pix.difference, [0.75]);
  assertMoney(card.computed, [5.75, 6.50, 7.75]);
  assertMoney(card.entered, [6.00, 6.25, 7.50]);
  assertMoney(card.difference, [0.25]);
  assertMoney(model.totalPaid, [3.50, 4.25, 5.75, 6.50, 7.75]);
  assert.equal(stoneModelCents(model), sumCents([4.25, 6.50, 7.75]));
});

// 8. Renderizações preservam o snapshot sem recontar Stone. Histórico já salvo com
// methodTotals + stone*Totals não pode inventar ou somar novamente os detalhamentos.
test('snapshot JSON, legado e render 80/50mm não duplicam agregados Stone', () => {
  const summary = summarize([order([
    { method: 'Dinheiro', amount: 5 },
    { method: 'PIX', amount: 10.10 },
    connect('Stone', 11.11, { paymentMethod: 'pix', requestId: 'snapshot-pix' }),
    { method: 'Cartão', amount: 20.20, cardBrand: 'Elo' },
    connect('Stone', 30.30, { paymentMethod: 'credit_card', brand: 'Visa', requestId: 'snapshot-credit' }),
    terminal('Débito', 40.40, {
      requestId: 'snapshot-debit',
      stone: { brand: 'Mastercard', paymentAttemptId: 'snapshot-attempt' },
    }),
  ])]);
  const snapshot = JSON.parse(JSON.stringify(summary));
  const expectedPaymentCents = {
    PIX: sumCents([10.10, 11.11]),
    Cartão: sumCents([20.20, 30.30, 40.40]),
  };
  const expectedTotalPaid = sumCents([5, 10.10, 11.11, 20.20, 30.30, 40.40]);
  const expectedStone = sumCents([11.11, 30.30, 40.40]);

  for (const [paperWidth, columns] of [['80mm', 48], ['50mm', 32]]) {
    const rendered = buildDocument(reportInput(snapshot), paperWidth);
    assert.equal(rendered.model.width, columns);
    assert.equal(toCents(paymentRow(rendered.model, 'PIX').computed), expectedPaymentCents.PIX);
    assert.equal(toCents(paymentRow(rendered.model, 'Cartão').computed), expectedPaymentCents.Cartão);
    assert.equal(toCents(rendered.model.totalPaid), expectedTotalPaid);
    assert.equal(stoneModelCents(rendered.model), expectedStone);
    assert(rendered.lines.every((line) => line.text.length <= columns), `${paperWidth} excedeu a largura`);
    assert(rendered.text.includes('MEIOS DE PAGAMENTO') && rendered.text.includes('STONE'));
    assert(renderHtml(reportInput(snapshot), paperWidth).includes('TOTAL STONE BRUTO'));
    const escpos = buildEscPos(reportInput(snapshot), paperWidth);
    assert(Buffer.from(escpos).includes(Buffer.from('STONE')));
  }

  const legacy = buildDocument(reportInput({
    methodTotals: { Dinheiro: 5, PIX: 21.21, Cartão: 90.90 },
    enteredTotals: { Dinheiro: 5, PIX: 21.21, Cartão: 90.90 },
    totalPaid: 117.11,
    totalCash: 5,
    stoneCreditTotals: { Visa: 30.30 },
    stoneDebitTotals: { Mastercard: 40.40 },
    stonePixTotal: 11.11,
    stoneInventoryComplete: true,
  })).model;
  assertMoney(paymentRow(legacy, 'PIX').computed, [21.21], 'legado não soma stonePixTotal novamente');
  assertMoney(paymentRow(legacy, 'Cartão').computed, [90.90], 'legado não soma stone*Totals novamente');
  assertMoney(legacy.totalPaid, [117.11]);
  assertMoney(legacy.totalCash, [5]);
  assert.equal(stoneModelCents(legacy), expectedStone, 'snapshot Stone permanece apenas no detalhamento');

  const stoneOnly = buildDocument(reportInput({
    totalPaid: 41.41,
    stoneCreditTotals: { Visa: 30.30 },
    stonePixTotal: 11.11,
    stoneInventoryComplete: true,
  })).model;
  assert.equal(stoneOnly.payments.some((row) => row.name === 'Cartão' || row.name === 'PIX'), false, 'normalizador não inventa meios a partir de Stone');
  assertMoney(stoneOnly.totalPaid, [41.41]);
  assertMoney(stoneOnly.totalStone, [30.30, 11.11]);
});

console.log(`OK: ${scenarios.length} cenários de consolidação de pagamentos Stone; sem operações reais, banco ou rede.`);
