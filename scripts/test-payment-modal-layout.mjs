// Layout local: JSX real, hooks simulados e nenhum acesso a banco/rede/maquininha.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import * as esbuild from 'esbuild';
import ts from 'typescript';
import React from 'react';
import * as icons from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderModal } from './test-payment-method-visibility.mjs';
const root = path.resolve(import.meta.dirname, '..');
function ast(file) { return ts.createSourceFile(file, fs.readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); }
function find(source, predicate) {
  const result = [];
  function visit(node) { if (predicate(node)) result.push(node); ts.forEachChild(node, visit); }
  visit(source); return result;
}
const stone = ast('src/components/StonePaymentPanel.tsx');
const client = ast('src/lib/stone-pos-client.ts');
const helpers = find(stone, n => ts.isFunctionDeclaration(n) && n.name?.text !== 'StonePaymentPanel').map(n => n.getText(stone)).join('\n');
const statusHelpers = find(client, n => ts.isFunctionDeclaration(n) && ['isStonePaymentSettled', 'isStoneRequestActive'].includes(n.name?.text)).map(n => n.getText(client).replace(/^export /, '')).join('\n');
const component = find(stone, n => ts.isFunctionDeclaration(n) && n.name?.text === 'StonePaymentPanel')[0].getText(stone).replace(/^export default /, '');
const names = find(stone, n => ts.isVariableDeclaration(n) && n.initializer && ts.isCallExpression(n.initializer) && n.initializer.expression.getText(stone) === 'useState').map(n => n.name.elements[0].getText(stone));
const options = { enabled: true, configured: true, terminalConfigured: true, mode: 'listed', missing: [], terminalName: 'Terminal fictício' };
function panel(overrides = {}) {
  return props => {
    let index = 0;
    const states = { options, ...overrides };
    const code = esbuild.transformSync(`${helpers}\n${statusHelpers}\nconst Panel = ${component};`, { loader: 'tsx', jsx: 'transform', format: 'cjs', target: 'es2022' }).code;
    const Panel = vm.runInNewContext(`${code}\nPanel`, {
      React, ...icons,
      useState(initial) { const name = names[index++]; return [Object.hasOwn(states, name) ? states[name] : typeof initial === 'function' ? initial() : initial, () => {}]; },
      useRef: current => ({ current }), useEffect() {}, useCallback: fn => fn,
    });
    return Panel({ ...props, canMutate: () => true, tenantId: 'tenant-ficticio' });
  };
}
const request = { id: 'request-ficticio', state: 'AWAITING_PAYMENT', paymentStatus: 'PENDING', externalOrderId: 'stone-ficticio', amountCents: 1500 };
for (const [state, expected] of [
  [{}, 'Enviar para a Stone'],
  [{ options: { ...options, mode: 'direct' } }, 'Enviar crédito/débito'],
  [{ request }, 'Cancelar cobrança'],
  [{ request: { ...request, state: 'UNKNOWN' } }, 'Consultar status'],
  [{ request: { ...request, state: 'FAILED' } }, 'Tentar nova cobrança'],
  [{ request: { ...request, state: 'CANCELED' } }, 'Enviar novamente'],
  [{ request: { ...request, paymentStatus: 'PAID' } }, 'Como estornar'],
]) {
  const html = renderToStaticMarkup(panel(state)({ isOpen: true, orderId: 'pedido-ficticio', amountCents: 1500, stoneConnectEnabled: true }));
  assert.ok(html.includes(expected));
  assert.match(html, /min-h-11/, 'alvo de toque mínimo sem botão desproporcional');
  assert.ok(html.includes('Não altere o valor no POS.'));
}
const cashPayments = Object.fromEntries(['Crédito', 'Débito', 'PIX', 'Dinheiro'].map(method => [method, { method, enabled: method === 'Dinheiro', amount: method === 'Dinheiro' ? 15 : 0, received: method === 'Dinheiro' ? 20 : undefined }]));
const cases = [
  ['restrito', 'cash_stone', {}, {}],
  ['todas', 'all', {}, {}],
  ['dinheiro-selecionado', 'cash_stone', { payments: cashPayments }, {}],
  ['dinheiro-ajustado', 'cash_stone', { payments: { ...cashPayments, Dinheiro: { ...cashPayments.Dinheiro, amount: 5 } } }, {}],
  ['parcial', 'cash_stone', { isSplitPayment: true, splitAmount: 5 }, {}],
  ['erro', 'cash_stone', { errorMessage: 'Não foi possível confirmar. Confira o pagamento antes de tentar novamente.' }, { request: { ...request, state: 'UNKNOWN' } }],
  ['convidados', 'cash_stone', { stonePaymentSettled: true }, {}],
];
const outputIndex = process.argv.indexOf('--preview-dir');
const outputDir = outputIndex >= 0 ? path.resolve(process.argv[outputIndex + 1]) : null;
let css = '';
if (outputDir) {
  fs.mkdirSync(outputDir, { recursive: true });
  const cssFiles = fs.readdirSync(path.join(root, 'dist/assets')).filter(name => name.endsWith('.css'));
  assert.ok(cssFiles.length, 'Execute npm run build antes da prévia');
  css = cssFiles.map(name => fs.readFileSync(path.join(root, 'dist/assets', name), 'utf8')).join('\n');
}
for (const [name, mode, states, stoneStates] of cases) {
  const html = renderModal(mode, true, false, false, { icons, states, StonePaymentPanel: panel(stoneStates) });
  assert.ok(html.includes('md:max-w-2xl'));
  assert.ok(html.includes('min-h-11'));
  assert.ok(!html.includes('py-3.5 rounded-2xl font-bold text-lg'));
  assert.ok(html.includes('aria-label="Fechar pagamento"'));
  const cashCard = html.match(/<div[^>]*data-payment-method="Dinheiro"[^>]*>/)?.[0];
  assert.ok(cashCard, 'cartão Dinheiro presente');
  if (mode === 'cash_stone') {
    assert.ok(html.includes('justify-items-center'), 'Dinheiro centralizado horizontalmente sem esticar');
    assert.ok(html.includes('self-stretch content-center'), 'Dinheiro centralizado verticalmente na área direita');
    assert.ok(html.includes('sm:grid-cols-[minmax(0,1fr)_10rem]'), 'Stone à esquerda e Dinheiro à direita em telas com espaço');
    assert.ok(html.includes('data-payment-provider="stone"'), 'painel Stone inteiro preservado');
    assert.ok(cashCard.includes(states.payments?.Dinheiro.enabled ? 'w-full max-w-64 p-2' : 'w-fit p-0'));
    assert.ok(!html.includes('Finalizar Pagamento'), 'sem botão redundante no modo Dinheiro/Stone');
    assert.equal(html.includes('Confirmar valor ajustado'), name === 'dinheiro-ajustado');
    assert.equal(html.includes('Voltar para seleção de itens e convidados'), name === 'convidados');
  } else {
    assert.ok(html.includes('Finalizar Pagamento'), 'formas manuais mantêm ação necessária');
  }
  if (outputDir) {
    fs.writeFileSync(path.join(outputDir, `${name}.html`), `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Prévia local · Pagamento</title><style>${css}</style></head><body>${html}<script>
    window.addEventListener('load', () => { setTimeout(() => {
      const box = el => { const r=el.getBoundingClientRect(); return { x:r.x,y:r.y,width:r.width,height:r.height }; };
      const buttons=[...document.querySelectorAll('button')].filter(el=>el.getClientRects().length).map(el=>({label:el.textContent.trim()||el.getAttribute('aria-label'),...box(el)}));
      const overflow=[...document.querySelectorAll('section,button,input,select')].filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&(r.left< -1||r.right>innerWidth+1);}).map(el=>el.textContent.trim().slice(0,60));
      document.body.setAttribute('data-layout-metrics',JSON.stringify({width:innerWidth,height:innerHeight,modal:box(document.querySelector('[class*="md:max-w-2xl"]')),cashCard:box(document.querySelector('[data-payment-method="Dinheiro"]')),cashArea:box(document.querySelector('[data-payment-method="Dinheiro"]').parentElement),stonePanel:box(document.querySelector('[aria-label="Pagamento Stone"]')),buttons,overflow}));
    },100); });
    </script></body></html>\n`);
  }
}
const confirmation = renderModal('cash_stone', true, false, false, { icons, states: { payments: cashPayments, isConfirming: true } });
assert.ok(confirmation.includes('Deseja concluir o pagamento desta comanda?'));
assert.ok(confirmation.includes('>Sim</button>'));
assert.ok(!confirmation.includes('Finalizar Pagamento'));
const modal = ast('src/components/PaymentModal.tsx');
const cashConfirm = find(modal, n => ts.isVariableDeclaration(n) && n.name.getText(modal) === 'handleCashConfirm')[0].initializer.getText(modal);
for (const amountDue of [5, 15]) {
  let payments = cashPayments; let open = true; let confirming = false;
  const code = esbuild.transformSync(`const run = ${cashConfirm};`, { loader: 'tsx', target: 'es2022' }).code;
  vm.runInNewContext(`${code}\nrun()`, { cashAmountDue: amountDue, cashReceivedNum: 20, finalSelectedTotal: amountDue,
    setPayments: fn => { payments = fn(payments); }, setIsCashModalOpen: value => { open = value; },
    setIsConfirming: value => { confirming = value; }, setTimeout: fn => fn(),
    submitPayment: () => assert.fail('apenas abrir confirmação, sem registrar pagamento antecipado'),
  });
  assert.equal(open, false); assert.equal(confirming, true);
  assert.equal(payments.Dinheiro.amount, amountDue); assert.equal(payments.Dinheiro.received, 20);
}
console.log('OK: layout de 7 cenários do modal e 7 estados Stone; confirmação Dinheiro integral/parcial e ação manual preservadas, sem requisições externas.');
