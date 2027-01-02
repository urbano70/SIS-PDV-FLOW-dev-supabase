// Testes locais: executa a UI e callbacks reais com hooks/serviços simulados.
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
  return ts.createSourceFile(file, fs.readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}
function find(ast, predicate) {
  const found = [];
  function visit(node) { if (predicate(node)) found.push(node); ts.forEachChild(node, visit); }
  visit(ast); return found;
}
function variable(ast, name) {
  const matches = find(ast, n => ts.isVariableDeclaration(n) && n.name.getText(ast) === name);
  assert.equal(matches.length, 1, name); return matches[0].initializer.getText(ast);
}
function compile(expression, bindings = {}) {
  const code = esbuild.transformSync(`const handler = ${expression};`, { loader: 'tsx', jsx: 'transform', target: 'es2022', format: 'cjs' }).code;
  return vm.runInNewContext(`${code}\nhandler`, { React, ...bindings });
}
const modal = source('src/components/PaymentModal.tsx');
const dashboard = source('src/components/Dashboard.tsx');
const waiter = source('src/components/WaiterTerminal.tsx');
const component = find(modal, n => ts.isFunctionDeclaration(n) && n.name?.text === 'PaymentModal')[0];
const stateNames = find(modal, n => ts.isVariableDeclaration(n) && n.initializer && ts.isCallExpression(n.initializer) && n.initializer.expression.getText(modal) === 'useState')
  .map(n => n.name.elements[0].getText(modal));
const order = Object.freeze({ id: 'pedido-ficticio', tableId: 1, status: 'pending', items: Object.freeze([Object.freeze({ id: 'i1', name: 'Item fictício', price: 15, quantity: 1, guestName: 'dade' })]), paymentLog: Object.freeze([]) });
export function renderModal(mode, stone, pix, tap, fixture = {}) {
  let stateIndex = 0;
  const states = { step: 'methods', selectedItems: { i1: 1 }, ...fixture.states };
  const noop = () => {};
  const icons = Object.fromEntries(['X', 'ArrowLeft', 'Check', 'CreditCard', 'Banknote', 'QrCode', 'Wallet', 'Users', 'Smartphone'].map(name => [name, () => React.createElement('i')]));
  const Component = compile(component.getText(modal).replace(/^export default /, ''), {
    ...icons, ...fixture.icons,
    useState(initial) { const name = stateNames[stateIndex++]; return [Object.hasOwn(states, name) ? states[name] : typeof initial === 'function' ? initial() : initial, noop]; },
    useRef: current => ({ current }), useEffect: noop, useMemo: fn => fn(), useCallback: fn => fn,
    useDeepLink: noop, motion: new Proxy({}, { get: () => 'div' }), AnimatePresence: ({ children }) => children,
    QRCodeSVG: () => null, toBRL: value => Math.round(value * 100),
    StonePaymentPanel: fixture.StonePaymentPanel || (props => React.createElement('button', { 'data-stone-amount': props.amountCents }, 'Enviar para a Stone')),
  });
  const before = JSON.stringify(order);
  const html = renderToStaticMarkup(Component({ isOpen: true, onClose: noop, order, onPaymentComplete: noop, onApplyDiscount: noop,
    paymentDisplayMode: mode, stoneConnectEnabled: stone, pixEnabled: pix, infiniteTapEnabled: tap }));
  assert.equal(JSON.stringify(order), before);
  const all = mode !== 'cash_stone';
  for (const method of ['Crédito', 'Débito', 'PIX']) assert.equal(html.includes(`>${method}</span>`), all, `${mode}: ${method}`);
  assert.ok(html.includes('>Dinheiro</span>'));
  assert.equal(html.includes(fixture.StonePaymentPanel ? 'aria-label="Pagamento Stone"' : 'Enviar para a Stone'), stone);
  assert.equal(html.includes('PIX via InfinitePay'), all && pix);
  assert.equal(html.includes('InfiniteTap'), all && tap);
  assert.ok(html.includes(all ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-1'));
  return html;
}
let renderCases = 0;
for (const mode of [undefined, 'all', 'cash_stone']) for (const stone of [false, true]) for (const pix of [false, true]) for (const tap of [false, true]) {
  renderModal(mode, stone, pix, tap); renderCases++;
}
// Ambos consumidores reais recebem a mesma configuração e o mesmo default.
for (const ast of [dashboard, waiter]) {
  const node = find(ast, n => ts.isJsxSelfClosingElement(n) && n.tagName.getText(ast) === 'PaymentModal')[0];
  const attr = node.attributes.properties.find(n => ts.isJsxAttribute(n) && n.name.getText(ast) === 'paymentDisplayMode');
  const getMode = compile(`pizzariaConfig => ${attr.initializer.expression.getText(ast)}`);
  assert.equal(getMode({}), 'all'); assert.equal(getMode({ paymentDisplayMode: 'cash_stone' }), 'cash_stone');
}
// O switch real preserva o restante da configuração e não liga Stone.
const label = find(dashboard, n => ts.isJsxAttribute(n) && n.name.getText(dashboard) === 'id' && n.initializer?.text === 'payment-methods-visibility-label')[0];
let control = label.parent.parent;
while (control && !(ts.isJsxElement(control) && control.getText(dashboard).includes('role="switch"'))) control = control.parent;
for (const mode of [undefined, 'all', 'cash_stone']) {
  const config = Object.freeze({ paymentDisplayMode: mode, stoneConnectEnabled: false, waiterCanPay: false, custom: 'preservar' });
  let payload;
  const element = compile(`() => (${control.getText(dashboard)})`, { pizzariaConfig: config, updatePizzeriaConfig: value => { payload = value; return Promise.resolve(true); } })();
  const button = element.props.children.find(child => child?.type === 'button');
  assert.equal(button.props['aria-checked'], mode !== 'cash_stone');
  button.props.onClick();
  assert.equal(payload.paymentDisplayMode, mode === 'cash_stone' ? 'all' : 'cash_stone');
  assert.equal(payload.stoneConnectEnabled, false); assert.equal(payload.waiterCanPay, false); assert.equal(payload.custom, 'preservar');
}
const paymentFixture = () => Object.fromEntries(['Crédito', 'Débito', 'PIX', 'Dinheiro'].map(method => [method, { method, enabled: true, amount: 5, received: method === 'Dinheiro' ? 10 : undefined }]));
const cleanup = find(modal, n => ts.isCallExpression(n) && n.expression.getText(modal) === 'useEffect' && n.arguments[1]?.getText(modal) === '[showPaymentMethods]')[0].arguments[0].getText(modal);
for (const visible of [true, false]) {
  let payments = paymentFixture(); const cash = payments.Dinheiro; let updated = false; let confirmation = true; let index = 3;
  compile(cleanup, { showPaymentMethods: visible, setKbdMethodIdx: value => { index = value; }, setIsConfirming: value => { confirmation = value; }, setPayments: fn => { payments = fn(payments); updated = true; } })();
  assert.equal(index, 0); assert.equal(updated, !visible); assert.equal(payments.Dinheiro, cash);
  if (!visible) { assert.equal(confirmation, false); for (const method of ['Crédito', 'Débito', 'PIX']) { assert.equal(payments[method].enabled, false); assert.equal(payments[method].amount, 0); } }
}
// Totais e confirmação não usam forma oculta nem antes de o efeito limpar o rascunho.
for (const visible of [true, false]) {
  const payments = paymentFixture();
  const totalPaid = compile(`() => ${variable(modal, 'totalPaid')}`, { payments, showPaymentMethods: visible, useMemo: fn => fn() })();
  assert.equal(totalPaid, visible ? 20 : 5);
  const methods = compile(`showPaymentMethods => ${variable(modal, 'PAYMENT_METHODS')}`)(visible);
  let submitted;
  await compile(variable(modal, 'confirmFinal'), { isSubmittingRef: { current: false }, PAYMENT_METHODS: methods, payments, totalPaid,
    isSplitPayment: false, selectedItems: { i1: 1 }, submitPayment: async (...args) => { submitted = args; }, setErrorMessage() {} })();
  assert.equal(submitted[1], visible ? 20 : 5); assert.equal(submitted[2], visible ? 'Crédito' : 'Dinheiro');
}
let rejected = false;
await compile(variable(modal, 'confirmFinal'), { isSubmittingRef: { current: false }, PAYMENT_METHODS: ['Dinheiro'], payments: { ...paymentFixture(), Dinheiro: { method: 'Dinheiro', enabled: false, amount: 0 } }, totalPaid: 0,
  setErrorMessage: () => { rejected = true; }, submitPayment: () => assert.fail('não enviar modalidade oculta') })();
assert.ok(rejected);
// Guardas de entrada: cliques antigos não reativam nem iniciam forma oculta.
compile(variable(modal, 'handlePaymentToggle'), { PAYMENT_METHODS: ['Dinheiro'], setPayments: () => assert.fail('não ativar crédito oculto') })('Crédito');
await compile(variable(modal, 'handleGeneratePixQR'), { showPaymentMethods: false })();
compile(variable(modal, 'handleOpenInfiniteTap'), { showPaymentMethods: false })();
// Teclado real: índice antigo 3 não acessa undefined em modo de apenas Dinheiro.
const keyboardEffect = find(modal, n => ts.isCallExpression(n) && n.expression.getText(modal) === 'useEffect' && n.arguments[0].getText(modal).includes("window.addEventListener('keydown', handler)"))[0];
let handler; let toggled; let keyboardIndex = 3;
compile(keyboardEffect.arguments[0].getText(modal), { isOpen: true, isConfirming: false, isCashModalOpen: false, isSplitModalOpen: false, isDiscountModalOpen: false, step: 'methods', kbdMethodIdx: 3,
  PAYMENT_METHODS: ['Dinheiro'], setKbdMethodIdx: fn => { keyboardIndex = fn(keyboardIndex); }, handlePaymentToggle: method => { toggled = method; },
  window: { addEventListener: (_event, fn) => { handler = fn; }, removeEventListener() {} }, document: { activeElement: null },
  finalizarBtnRef: { current: {} }, setTimeout() {},
})();
for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown']) { handler({ key, target: { tagName: 'DIV' }, preventDefault() {} }); assert.equal(keyboardIndex, 0); }
handler({ key: 'Enter', target: { tagName: 'DIV' }, preventDefault() {} }); assert.equal(toggled, 'Dinheiro');
const body = component.getText(modal);
assert.ok(body.includes("!!(isOpen && infiniteTapEnabled && infiniteTapStep === 'waiting')"), 'callback externo já iniciado preservado');
assert.ok(body.includes("if (!isOpen || !pixEnabled || pixStep !== 'waiting') return;"), 'listener PIX já iniciado preservado');
console.log(`OK: ${renderCases} renderizações reais da tela, pais Dashboard/garçom, switch real, troca de modo, totais, confirmação e teclado. Sem rede/banco/pagamento real.`);
