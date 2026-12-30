// Regressão local: executa trechos reais da UI, sem rede, banco ou pagamentos reais.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import * as esbuild from 'esbuild';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = path.resolve(import.meta.dirname, '..');
function source(file) {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}
function find(ast, predicate) {
  const matches = [];
  function visit(node) { if (predicate(node)) matches.push(node); ts.forEachChild(node, visit); }
  visit(ast);
  return matches;
}
function declaration(ast, name) {
  const matches = find(ast, node => ts.isVariableDeclaration(node) && node.name.getText(ast) === name);
  assert.equal(matches.length, 1, name);
  return matches[0];
}
function compile(expression, bindings) {
  const code = esbuild.transformSync(`const handler = ${expression};`, {
    loader: 'tsx', jsx: 'transform', target: 'es2022', format: 'cjs',
  }).code;
  return vm.runInNewContext(`${code}\nhandler`, { React, ...bindings });
}
const dashboard = source('src/components/Dashboard.tsx');
const modal = source('src/components/PaymentModal.tsx');
let mapCallback = declaration(dashboard, 'paymentGuestName');
while (mapCallback && !ts.isArrowFunction(mapCallback)) mapCallback = mapCallback.parent;
assert.ok(mapCallback, 'callback real de paymentLog');
const renderPayment = compile(mapCallback.getText(dashboard), {});
const base = { amount: 15, method: 'Débito', timestamp: '2026-12-30T19:21:00Z', type: 'items' };
let renderCases = 0;
for (const fixture of [
  { payer: 'dade', expected: 'dade' },
  { payer: 'vovo', method: 'PIX', amount: 10, expected: 'vovo' },
  { payer: ' dade ', expected: 'dade' },
  { payer: undefined, expected: '' },
  { payer: '', expected: '' },
  { payer: '   ', expected: '' },
  { payer: null, expected: '' },
  { payer: 123, expected: '' },
  { payer: 'dade', type: 'partial', expected: 'dade' },
  { payer: 'dade', type: 'full', expected: 'dade' },
  { payer: 'dade', provider: 'STONE_CONNECT', paymentMethod: 'debit_card', expected: 'dade', stoneMethod: 'Débito' },
  { payer: 'vovo', provider: 'STONE_CONNECT', paymentMethod: 'credit_card', expected: 'vovo', stoneMethod: 'Crédito' },
  { payer: 'vovo', provider: 'STONE_CONNECT', paymentMethod: 'pix', expected: 'vovo', stoneMethod: 'PIX' },
  { payer: 'dade', provider: 'STONE_CONNECT', paymentMethod: 'other', method: 'other', expected: 'dade', stoneMethod: 'Stone · forma não informada' },
  { payer: 'João & Maria <script>', expected: 'João &amp; Maria &lt;script&gt;' },
  { payer: 'NomeMuitoLongo'.repeat(25), expected: 'NomeMuitoLongo'.repeat(25) },
  { payer: 'dade', cashRegister: 'Caixa 1', closedByWaiter: 'Garçom 2', expected: 'dade' },
  { payer: 'dade', provider: 'STONE_CONNECT', terminalName: 'Terminal 1', waiterName: 'Garçom 2', expected: 'dade' },
]) {
  const { expected, stoneMethod, ...overrides } = fixture;
  const payment = Object.freeze({ ...base, ...overrides });
  const before = JSON.stringify(payment);
  const html = renderToStaticMarkup(renderPayment(payment, 0));
  assert.equal(JSON.stringify(payment), before, 'render não modifica pagamento');
  assert.ok(html.includes(`R$ ${payment.amount.toFixed(2)}`));
  assert.equal((html.match(/data-payment-guest/g) || []).length, expected ? 1 : 0);
  if (expected) {
    assert.ok(html.includes(`— ${expected}</span>`));
    assert.match(html, /flex items-center gap-1\.5 flex-wrap/);
    assert.match(html, /break-words min-w-0/);
    const labelStart = html.indexOf('<div class="flex items-center gap-1.5 flex-wrap">');
    const labelRow = html.slice(labelStart, html.indexOf('</div>', labelStart));
    assert.ok(labelRow.includes('data-payment-guest'), 'nome dentro da mesma linha da modalidade');
    assert.ok(html.indexOf('data-payment-guest') > html.indexOf('font-bold text-xs'));
  }
  if (payment.type === 'partial') assert.ok(html.includes('Parcial'));
  if (stoneMethod) assert.ok(html.includes(`>${stoneMethod}</span>`));
  if (payment.cashRegister) assert.ok(html.includes('Caixa: Caixa 1'));
  if (payment.closedByWaiter) assert.ok(html.includes('Garçom: Garçom 2'));
  if (payment.terminalName) assert.ok(html.includes('Stone · Terminal 1'));
  if (payment.waiterName) assert.ok(html.includes('Garçom: Garçom 2'));
  assert.ok(!html.includes('<script>'));
  renderCases++;
}
// Dois convidados, mesmo pagador em vários métodos, sem adivinhar pelo valor.
const twoPayments = [{ ...base, payer: 'dade' }, { ...base, amount: 10, method: 'PIX', payer: 'vovo' }];
const history = renderToStaticMarkup(React.createElement('div', {}, twoPayments.map(renderPayment)));
assert.ok(history.includes('— dade') && history.includes('— vovo'));
assert.ok(renderToStaticMarkup(renderPayment({ ...base, method: 'PIX', payer: 'dade' }, 1)).includes('— dade'));
assert.ok(!renderToStaticMarkup(renderPayment({ ...base }, 0)).includes('data-payment-guest'));

const activeItems = Object.freeze([
  Object.freeze({ id: 'i-dade', guestName: 'dade' }),
  Object.freeze({ id: 'i-dade-2', guestName: 'dade' }),
  Object.freeze({ id: 'i-vovo', guestName: 'vovo' }),
  Object.freeze({ id: 'i-sem', guestName: undefined }),
]);
const payerExpression = declaration(modal, 'resolvePaymentPayer').initializer.getText(modal);
let payerCases = 0;
function resolver(payerName, guestFilter) {
  return compile(payerExpression, { payerName, guestFilter, activeItems });
}
for (const [payerName, guestFilter, items, expected] of [
  ['', 'dade', { 'i-dade': 1 }, 'dade'],
  ['', 'dade', { 'i-dade': 1, 'i-dade-2': 2 }, 'dade'],
  ['', 'vovo', { 'i-vovo': 1 }, 'vovo'],
  ['  Outro pagador  ', 'dade', { 'i-dade': 1 }, 'Outro pagador'],
  ['   ', 'dade', { 'i-dade': 1 }, 'dade'],
  ['', '', { 'i-dade': 1 }, undefined],
  ['', 'dade', {}, undefined],
  ['', 'dade', { 'i-dade': 0 }, undefined],
  ['', 'dade', { 'i-dade': 1, 'i-vovo': 1 }, undefined],
  ['', 'dade', { 'i-vovo': 1 }, undefined],
  ['', 'dade', { 'i-sem': 1 }, undefined],
  ['', 'dade', { desconhecido: 1 }, undefined],
  ['', 'vovo', { 'i-dade': 1 }, undefined],
  ['Pagador explícito', '', {}, 'Pagador explícito'],
]) {
  const before = JSON.stringify(items);
  assert.equal(resolver(payerName, guestFilter)(Object.freeze(items)), expected);
  assert.equal(JSON.stringify(items), before);
  payerCases++;
}

const stonePanel = find(modal, node => ts.isJsxSelfClosingElement(node) && node.tagName.getText(modal) === 'StonePaymentPanel')[0];
assert.ok(stonePanel);
const stonePayerAttribute = stonePanel.attributes.properties.find(node => ts.isJsxAttribute(node) && node.name.getText(modal) === 'payerName');
const stonePayerExpression = stonePayerAttribute.initializer.expression.getText(modal);
for (const [typedName, guestFilter, split, items, expected] of [
  ['', 'dade', false, { 'i-dade': 1 }, 'dade'],
  ['', 'dade', true, { 'i-dade': 1 }, undefined],
  ['', 'dade', false, { 'i-vovo': 1 }, undefined],
  ['', '', false, { 'i-dade': 1 }, undefined],
  [' Outro pagador ', 'dade', false, { 'i-dade': 1 }, 'Outro pagador'],
  [' Outro pagador ', 'dade', true, {}, 'Outro pagador'],
]) {
  const stonePayer = compile(`(isSplitPayment, selectedItems) => ${stonePayerExpression}`, {
    resolvePaymentPayer: resolver(typedName, guestFilter),
  });
  assert.equal(stonePayer(split, items), expected, 'metadado Stone usa o mesmo vínculo validado');
}

const resolvePaymentPayer = resolver('', 'dade');
const order = { id: 'pedido-ficticio' };
const paymentIntent = compile(declaration(modal, 'paymentIntent').initializer.getText(modal), { order, resolvePaymentPayer });
const selection = Object.freeze({ 'i-dade': 1 });
const intent = JSON.parse(paymentIntent(selection, 15, 'Débito'));
assert.equal(intent.payerName, 'dade');
assert.equal(intent.amount, 15);
assert.equal(JSON.parse(paymentIntent({}, 15, 'PIX')).payerName, '');
const refs = { paymentIntentRef: { current: '' }, paymentRequestIdRef: { current: '' }, isSubmittingRef: { current: false }, currentOrderIdRef: { current: String(order.id) } };
let requests = 0;
let closes = 0;
let callbackResult = false;
const calls = [];
const submit = compile(declaration(modal, 'submitPayment').initializer.getText(modal), {
  ...refs, order, resolvePaymentPayer, paymentIntent,
  createOrderRequestId: () => `request-ficticio-${++requests}`,
  setIsSubmitting() {}, setIsConfirming() {}, setErrorMessage() {},
  onCloseRef: { current: () => { closes++; } },
  onPaymentComplete: async (...args) => { calls.push(args); return callbackResult; },
});
assert.equal(await submit(selection, 15, 'Débito'), false);
callbackResult = true;
assert.equal(await submit(selection, 15, 'Débito'), true);
assert.equal(calls[0][4], calls[1][4], 'retry preserva requestId para o mesmo vínculo');
assert.equal(requests, 1);
assert.equal(closes, 1);
assert.equal(calls[0][0], selection);
assert.equal(calls[0][1], 15);
assert.equal(calls[0][2], 'Débito');
assert.equal(calls[0][3], 'dade');
refs.isSubmittingRef.current = true;
assert.equal(await submit(selection, 15, 'Débito'), false);
assert.equal(calls.length, 2, 'bloqueia duplo clique');
refs.isSubmittingRef.current = false;
assert.equal(await submit({}, 5, 'PIX'), true);
assert.equal(calls[2][3], undefined, 'valor parcial sem itens não assume o filtro anterior');
assert.equal(calls[2][1], 5);
assert.equal(requests, 2);
console.log(`OK: ${renderCases} renderizações reais + dois convidados/repetição/legado, ${payerCases} seleções de pagador, 6 metadados Stone, callback real e idempotência. Sem rede/banco/pagamento real.`);
