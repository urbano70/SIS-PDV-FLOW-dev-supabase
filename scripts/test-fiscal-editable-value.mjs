#!/usr/bin/env node
// Fixtures locais: nenhum servidor, certificado, pagamento, SEFAZ ou banco real.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import * as esbuild from 'esbuild';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
function load(file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiscal-value-'));
  const out = path.join(dir, 'module.cjs');
  try {
    esbuild.buildSync({ entryPoints: [path.join(root, file)], outfile: out, bundle: true,
      platform: 'node', format: 'cjs', target: 'node18', logLevel: 'silent' });
    return require(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const { parseFiscalAmountInput, validateFiscalAmountOverride, adjustFiscalItemAmounts } = load('src/lib/fiscal/amount.ts');
const { gerarXmlNFCe } = load('src/lib/fiscal/xml-nfce.ts');
const { gerarXmlNFe } = load('src/lib/fiscal/xml-nfe.ts');
const cents = value => Math.round(value * 100);
for (const [text, expected] of [['1,10', 1.1], ['1.10', 1.1], ['1.234,56', 1234.56], [' 1 ', 1], ['0,01', .01]]) {
  assert.equal(parseFiscalAmountInput(text), expected);
}
for (const text of ['', ' ', '0', '-1', 'NaN', 'Infinity', '1e2', '1,2345', '1.2.3', '100000000000']) {
  assert.equal(parseFiscalAmountInput(text), null, text);
}
assert.equal(validateFiscalAmountOverride(undefined), undefined);
for (const value of [null, '', '1.10', 0, -1, NaN, Infinity, true, 1.001, 100000000000]) {
  assert.throws(() => validateFiscalAmountOverride(value), /valor fiscal válido/);
}
assert.equal(validateFiscalAmountOverride(.1 + .2), .3);
const pureItems = [1, 2, 3].map((value, index) => ({ codigo: `${index}`, valorTotal: value, quantidade: index + 1, valorUnitario: value / (index + 1) }));
const pureOriginal = JSON.stringify(pureItems);
for (const total of [.01, 1.1, 6, 100, 99999999999.99]) {
  const adjusted = adjustFiscalItemAmounts(pureItems, total);
  assert.equal(adjusted.reduce((sum, item) => sum + cents(item.valorTotal), 0), cents(total));
  assert.ok(adjusted.every((item, index) => item.quantidade === pureItems[index].quantidade && Number.isFinite(item.valorUnitario)));
}
assert.equal(JSON.stringify(pureItems), pureOriginal);

const serverSource = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
const dashboardSource = fs.readFileSync(path.join(root, 'src/components/Dashboard.tsx'), 'utf8');
const serverAst = ts.createSourceFile('server.ts', serverSource, ts.ScriptTarget.Latest, true);
const uiAst = ts.createSourceFile('Dashboard.tsx', dashboardSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function find(ast, predicate) {
  const matches = [];
  function visit(node) { if (predicate(node)) matches.push(node); ts.forEachChild(node, visit); }
  visit(ast); return matches;
}
function variable(ast, name) {
  return find(ast, node => ts.isVariableDeclaration(node) && node.name.getText(ast) === name)[0].initializer.getText(ast);
}
function compile(expression, bindings, jsx = false) {
  const code = esbuild.transformSync(`const __handler = ${expression};`, {
    loader: jsx ? 'tsx' : 'ts', jsx: 'transform', target: 'es2022', format: 'cjs',
  }).code;
  return vm.runInNewContext(`${code}\n__handler`, { ...bindings, console: { log() {}, warn() {}, error() {} } });
}
const issueFunction = find(serverAst, node => ts.isFunctionDeclaration(node) && node.name?.text === 'issueNfceForOrder')[0].getText(serverAst);
const routes = new Map(find(serverAst, node => ts.isCallExpression(node) && node.expression.getText(serverAst) === 'app.post')
  .filter(node => node.arguments[0] && ts.isStringLiteral(node.arguments[0]))
  .map(node => [node.arguments[0].text, node.arguments[node.arguments.length - 1].getText(serverAst)]));
const fiscalRoutes = ['/api/fiscal/nfce/:orderId', '/api/fiscal/nfe/:orderId', '/api/fiscal/nfce-offline/:orderId', '/api/fiscal/nfe-epec/:orderId', '/api/fiscal/nfe-svcrs/:orderId'];
const fiscalConfig = { cnpj: '00000000000000', razaoSocial: 'ESTABELECIMENTO FICTICIO', ie: 'ISENTO', uf: 'MT', codigoMunicipio: '5103403', municipio: 'Cuiaba', crt: '1', ambiente: 'homologacao', stoneAcquirerCnpj: '00000000000000' };
function fixtureOrder(id = 'ficticio-1') {
  return { id, status: 'finalizada', discount: 10, discountType: 'percentage',
    items: [{ id: 'i1', name: 'Item A', price: 10, quantity: 3, discount: 20, discountType: 'percentage' },
      { id: 'i2', name: 'Item B', price: 20, quantity: 2 }, { id: 'removed', price: 100, quantity: 1, removed: true }],
    paymentLog: [{ method: 'cartao_debito', amount: 25.2, provider: 'MANUAL' }] };
}
function effective(item) { return item.discount ? item.discountType === 'percentage' ? item.price * (1 - item.discount / 100) : Math.max(0, item.price - item.discount) : item.price; }
async function runRoute(route, body, options = {}) {
  const order = options.order ?? fixtureOrder();
  const original = JSON.stringify(order);
  const captured = { calls: 0, counters: 0, writes: [], intentions: [], queries: [] };
  const db = { from(table) {
    const query = { table, filters: [] }; captured.queries.push(query);
    const builder = {
      select(columns) { query.columns = columns; return this; },
      eq(key, value) { query.filters.push([key, value]); return this; },
      in(key, values) { query.filters.push([key, values]); return this; },
      order() { return this; }, limit() { return this; },
      async maybeSingle() { return { data: query.columns === 'numero' ? { numero: 0 } : table === 'fiscal_notes' ? options.existing ?? null : null }; },
      async upsert(value) { captured.writes.push({ table, value: structuredClone(value) }); return { error: null }; },
      update(value) { captured.writes.push({ table, value: structuredClone(value) }); return this; },
      then(resolve) { resolve({ error: null }); },
    }; return builder;
  } };
  const authorize = async intention => {
    captured.calls++; intention.numero = 1; intention.chaveAcesso = '0'.repeat(44);
    captured.intentions.push(structuredClone(intention));
    return { status: 'AUTORIZADO', chaveAcesso: intention.chaveAcesso, cStat: '100', protocolo: 'FICTICIO', dhRecbto: '2026-12-30T12:00:00-04:00' };
  };
  const bindings = { crypto, createHash: crypto.createHash, db, tenants: new Map([
    ['tenant-a', { fiscalConfig, orders: [order] }], ['tenant-b', { fiscalConfig, orders: [{ ...fixtureOrder(), items: [{ price: 999, quantity: 1 }] }] }],
  ]), parseFiscalAmountInput, validateFiscalAmountOverride, adjustFiscalItemAmounts,
    getCertificado: () => ({}), getEffectiveItemPrice: effective, rowToOrder: value => value,
    sincronizarContador: async () => { captured.counters++; },
    requireAdminHttp: async (req, res, tenantIds) => {
      if (options.unauthorized || tenantIds[0] !== 'tenant-a') { res.status(403).json({ error: 'FORBIDDEN' }); return false; }
      return { userId: 'tenant-a' };
    }, T_PAG: { dinheiro: '01', cartao_debito: '04', outros: '99' },
    stoneFiscalPayments: () => [{ tPag: '04', vPag: 30, cAut: 'FICTICIO', tpIntegra: '1' }],
    autorizarNFCe: authorize, autorizarNFe: authorize, emitirNFCeOffline: authorize,
    emitirEpecNFe: authorize, emitirNFeSvcRs: authorize,
    io: { to: () => ({ emit() {} }) },
  };
  bindings.issueNfceForOrder = compile(issueFunction, bindings);
  const handler = compile(routes.get(route), bindings);
  const res = { code: 200, payload: null, status(code) { this.code = code; return this; }, json(value) { this.payload = value; return this; } };
  await handler({ params: { orderId: order.id }, body: { tenantId: 'tenant-a', pagamento: 'cartao_debito', dhCont: '2026-12-30T10:00:00-04:00', xJust: 'Teste inteiramente ficticio e local', ...body } }, res);
  assert.equal(JSON.stringify(order), original, 'Não mutar pedido ou paymentLog');
  assert.ok(captured.writes.every(write => write.table === 'fiscal_notes'), 'Somente intenção fiscal pode ser persistida');
  return { ...captured, res };
}
let routeScenarios = 0;
for (const route of fiscalRoutes) {
  for (const total of [.01, 1.1, 25.2, 100]) {
    const result = await runRoute(route, { valorOverride: total });
    assert.equal(result.res.code, 200, `${route}: ${JSON.stringify(result.res.payload)}`);
    assert.equal(result.calls, 1, route);
    const intention = result.intentions[0];
    assert.equal(intention.total, total);
    assert.equal(intention.items.reduce((sum, item) => sum + cents(item.valorTotal), 0), cents(total));
    assert.equal(intention.pagamentos.reduce((sum, payment) => sum + cents(payment.vPag), 0), cents(total));
    assert.equal(intention.items.length, 2);
    const xmlOptions = { dhCont: '2026-12-30T10:00:00-04:00', xJust: 'Teste inteiramente ficticio e local' };
    const xml = intention.modelo === '65' ? gerarXmlNFCe(intention, xmlOptions) : gerarXmlNFe(intention, xmlOptions);
    assert.match(xml, new RegExp(`<vNF>${total.toFixed(2).replace('.', '\\.')}</vNF>`));
    assert.match(xml, new RegExp(`<vPag>${total.toFixed(2).replace('.', '\\.')}</vPag>`));
    const products = [...xml.matchAll(/<det\b[^>]*>[\s\S]*?<vProd>([\d.]+)<\/vProd>[\s\S]*?<\/det>/g)];
    assert.equal(products.reduce((sum, match) => sum + cents(Number(match[1])), 0), cents(total));
    assert.ok(result.writes.some(write => write.value.total === total));
    assert.ok(result.queries.filter(query => query.table === 'fiscal_notes').every(query => query.columns === undefined || query.filters.some(([key, value]) => key === 'tenant_id' && value === 'tenant-a')));
    routeScenarios++;
  }
  const unchanged = await runRoute(route, {});
  assert.equal(unchanged.intentions[0].total, route.includes('/nfe/:') ? 25.2 : 30);
  routeScenarios++;
  for (const invalid of [null, '1.10', 0, -1, NaN, Infinity, 1.001]) {
    const rejected = await runRoute(route, { valorOverride: invalid });
    assert.equal(rejected.res.code, 400);
    assert.equal(rejected.calls, 0); assert.equal(rejected.counters, 0); assert.equal(rejected.writes.length, 0);
    routeScenarios++;
  }
  const duplicate = await runRoute(route, { valorOverride: 1.1 }, { existing: { status: 'AUTORIZADO', chave_acesso: 'FICTICIO' } });
  assert.equal(duplicate.res.code, 409); assert.equal(duplicate.calls, 0); assert.equal(duplicate.counters, 0);
  const forbidden = await runRoute(route, { valorOverride: 1.1 }, { unauthorized: true });
  assert.equal(forbidden.res.code, 403); assert.equal(forbidden.writes.length, 0);
  const otherTenant = await runRoute(route, { tenantId: 'tenant-b', valorOverride: 1.1 });
  assert.equal(otherTenant.res.code, 403); assert.equal(otherTenant.calls, 0);
  routeScenarios += 3;
}
for (const route of fiscalRoutes.slice(0, 2)) {
  const consolidated = await runRoute(route, { valorOverride: 1.1, consolidarItem: { id: 'ficticio', name: 'Refeicao' } });
  assert.equal(consolidated.intentions[0].items.length, 1);
  assert.equal(consolidated.intentions[0].items[0].valorTotal, 1.1);
  routeScenarios++;
}
const integrated = await runRoute(fiscalRoutes[0], { integratedPayment: true });
assert.equal(integrated.intentions[0].pagamentos[0].vPag, 30);
assert.equal(integrated.intentions[0].pagamentos[0].cAut, 'FICTICIO');
const conflict = await runRoute(fiscalRoutes[0], { integratedPayment: true, valorOverride: 1.1 });
assert.equal(conflict.res.code, 422); assert.equal(conflict.calls, 0); assert.equal(conflict.counters, 0);
routeScenarios += 2;

// Executar os callbacks/inputs reais sem importar o Dashboard e seus providers.
const getOrderFiscalTotal = compile(variable(uiAst, 'getOrderFiscalTotal'), {});
assert.equal(getOrderFiscalTotal(fixtureOrder()), 25.2);
function attribute(node, name) {
  const opening = ts.isJsxElement(node) ? node.openingElement : node;
  return opening.attributes.properties.find(prop => ts.isJsxAttribute(prop) && prop.name.getText(uiAst) === name);
}
const buttons = find(uiAst, node => ts.isJsxElement(node) && node.openingElement.tagName.getText(uiAst) === 'button');
const openNfce = buttons.find(node => attribute(node, 'onClick')?.getText(uiAst).includes('setNfceModal({ orderId: order.id'));
const openNfe = buttons.find(node => attribute(node, 'onClick')?.getText(uiAst).includes('setNfeOrderId(String(order.id))'));
const manualEmit = buttons.find(node => attribute(node, 'onClick')?.getText(uiAst).includes('const valorOverride = parseFiscalAmountInput(nfceModal.valor)'));
const uiState = { nfceModal: null, nfeValor: '' };
const uiBindings = { getOrderFiscalTotal, parseFiscalAmountInput, React, fiscalConfig: { permitirEdicaoValorNfce: false },
  mapPaymentMethod: method => method, orderPayment: 'cartao_debito', _pl: [], nfceEmitting: false, nfeLoading: false,
};
for (const setter of [...new Set(dashboardSource.match(/\bset(?:Nfce|Nfe)\w+/g))]) {
  uiBindings[setter] = value => {
    const key = setter.charAt(3).toLowerCase() + setter.slice(4);
    uiState[key] = typeof value === 'function' ? value(uiState[key]) : value;
  };
}
for (const order of [fixtureOrder('primeiro'), { ...fixtureOrder('segundo'), discount: 0, items: [{ price: 7, quantity: 1 }] }, fixtureOrder('primeiro')]) {
  compile(attribute(openNfce, 'onClick').initializer.expression.getText(uiAst), { ...uiBindings, order })();
  assert.equal(uiState.nfceModal.valor, getOrderFiscalTotal(order).toFixed(2));
  uiState.nfceModal.valor = '999';
  compile(attribute(openNfe, 'onClick').initializer.expression.getText(uiAst), { ...uiBindings, order })();
  assert.equal(uiState.nfeValor, getOrderFiscalTotal(order).toFixed(2));
  uiState.nfeValor = '999';
}
for (const id of ['nfce-fiscal-value', 'nfe-fiscal-value']) {
  const inputNode = find(uiAst, node => ts.isJsxSelfClosingElement(node) && attribute(node, 'id')?.initializer?.getText(uiAst) === `"${id}"`)[0];
  const bindings = { ...uiBindings, nfceModal: { orderId: 'ficticio', total: 1, valor: '1.00' }, nfeValor: '1.00' };
  uiState.nfceModal = bindings.nfceModal;
  const input = compile(`() => (${inputNode.getText(uiAst)})`, bindings, true)();
  assert.equal(input.props.type, 'text'); assert.equal(input.props.inputMode, 'decimal');
  assert.equal(input.props.value, '1.00'); assert.equal(input.props.disabled, false);
  input.props.onChange({ target: { value: '1,10' } });
  assert.equal(id.startsWith('nfce') ? uiState.nfceModal.valor : uiState.nfeValor, '1,10');
}
let requests = [];
const runtime = { ...uiBindings, tenantId: 'tenant-a', nfeOrderId: 'ficticio', nfeValor: '1,10', nfePagamento: 'cartao_debito', nfeConsolidar: false,
  nfeTipo: 'pf', nfeCpfCnpj: '', nfeNome: '', nfeIe: '', nfeEmail: '', nfeLogradouro: '', nfeCodigoMunicipio: '', nfeNumero: '', nfeBairro: '',
  nfeMunicipio: '', nfeUf: '', nfeCep: '', nfeTelefone: '', nfceModal: { orderId: 'ficticio', total: 1, valor: '1,10' },
  nfcePagamento: 'cartao_debito', nfceCpf: '', nfceConsolidar: false, nfceDhCont: '2026-12-30T10:00', nfceXJust: 'Teste ficticio inteiramente local',
  toast: { error() {}, info() {}, success() {}, warning() {} }, window: {},
  fetch: async (url, options) => { requests.push({ url, body: JSON.parse(options.body) }); return { ok: true, json: async () => ({ status: 'AUTORIZADO', cStat: '100' }) }; },
};
await compile(variable(uiAst, 'emitirNfe'), runtime)();
assert.equal(requests[0].body.valorOverride, 1.1);
for (const nfceContingenciaMode of ['normal', 'offline', 'epec', 'svcrs']) {
  await compile(attribute(manualEmit, 'onClick').initializer.expression.getText(uiAst), { ...runtime, nfceContingenciaMode })();
  assert.equal(requests.at(-1).body.valorOverride, 1.1);
  assert.equal(requests.at(-1).body.pagamento, 'cartao_debito');
}
assert.equal(requests.length, 5);
requests = [];
for (const invalid of ['', '0', '-1', 'Infinity', '1,2345']) {
  await compile(variable(uiAst, 'emitirNfe'), { ...runtime, nfeValor: invalid })();
  await compile(attribute(manualEmit, 'onClick').initializer.expression.getText(uiAst), { ...runtime, nfceContingenciaMode: 'normal', nfceModal: { ...runtime.nfceModal, valor: invalid } })();
}
assert.equal(requests.length, 0, 'Valor inválido não deve emitir nem ser substituído pelo total original');
const nfeEmitButton = buttons.find(node => attribute(node, 'onClick')?.initializer?.expression?.getText(uiAst) === 'emitirNfe');
for (const value of ['1,10', '', '0', '-1']) {
  const valid = parseFiscalAmountInput(value) !== null;
  assert.equal(compile(attribute(manualEmit, 'disabled').initializer.expression.getText(uiAst), { ...runtime, nfceModal: { ...runtime.nfceModal, valor: value } }), !valid);
  assert.equal(compile(attribute(nfeEmitButton, 'disabled').initializer.expression.getText(uiAst), { ...runtime, nfeSaved: true, nfeSaving: false, nfeValor: value }), !valid);
}
const postNfeButton = buttons.find(node => attribute(node, 'data-nfce-btn')?.initializer?.getText(uiAst) === '"2"');
compile(attribute(postNfeButton, 'onClick').initializer.expression.getText(uiAst), { ...runtime,
  nfcePostPayment: { orderId: 'ficticio', total: 10, method: 'cartao_debito' },
  fiscalConfig: { permitirEdicaoValorNfce: true }, nfcePostTotalEdited: '1,10',
})();
assert.equal(uiState.nfeValor, '1,10'); assert.equal(uiState.nfePedidoTotal, 10);
const postNfceButton = buttons.find(node => attribute(node, 'data-nfce-btn')?.initializer?.getText(uiAst) === '"1"');
for (const invalid of ['', '0', '-1', '1,2345']) {
  await compile(attribute(postNfceButton, 'onClick').initializer.expression.getText(uiAst), { ...runtime,
    nfcePostPayment: { orderId: 'ficticio', total: 10 }, fiscalConfig: { permitirEdicaoValorNfce: true },
    nfcePostTotalEdited: invalid, emitirNfceAuto() { throw new Error('Valor inválido chegou à emissão'); },
  })();
}
// Regressão: não extrair só o input; renderizar seu card para exercitar condições de visibilidade.
assert.doesNotMatch(dashboardSource, /permitirEdicaoValorNfce/, 'Flag legada não deve esconder nem descartar edição manual');
const postInput = find(uiAst, node => ts.isJsxSelfClosingElement(node) && attribute(node, 'id')?.initializer?.getText(uiAst) === '"nfce-post-fiscal-value"')[0];
assert.ok(postInput);
let postCard = postInput.parent;
while (!ts.isJsxElement(postCard) || postCard.openingElement.tagName.getText(uiAst) !== 'div') postCard = postCard.parent;
let postChecks = 0;
for (const fiscalConfig of [null, {}, { permitirEdicaoValorNfce: false }, { permitirEdicaoValorNfce: true }]) {
  for (const edited of [null, '1,10', '', '0', '-1', '1,2345']) {
    const context = { ...runtime, fiscalConfig, nfcePostPayment: { orderId: 'ficticio', total: 10, method: 'cartao_debito' },
      nfcePostTotalEdited: edited, nfcePostEmitting: false, nfcePostCpf: '', socket: { emit() {} } };
    const card = compile(`() => (${postCard.getText(uiAst)})`, context, true)();
    const html = renderToStaticMarkup(card);
    assert.match(html, /id="nfce-post-fiscal-value"/);
    assert.match(html, /type="text"/);
    assert.match(html, new RegExp(`value="${edited ?? '10.00'}"`));
    const disabled = compile(attribute(postNfceButton, 'disabled').initializer.expression.getText(uiAst), context);
    assert.equal(disabled, parseFiscalAmountInput(edited ?? '10.00') === null);
    compile(attribute(postNfeButton, 'onClick').initializer.expression.getText(uiAst), context)();
    assert.equal(uiState.nfeValor, edited ?? '10.00', 'NF-e deve receber a edição independente da flag legada');
    let emitted = [];
    await compile(attribute(postNfceButton, 'onClick').initializer.expression.getText(uiAst), { ...context,
      emitirNfceAuto: async (...args) => { emitted.push(args); },
    })();
    const expected = parseFiscalAmountInput(edited ?? '10.00');
    assert.equal(emitted.length, expected === null ? 0 : 1);
    if (expected !== null) assert.equal(emitted[0][4], expected);
    postChecks++;
  }
}
const postDialog = find(uiAst, node => ts.isJsxElement(node) && node.openingElement.tagName.getText(uiAst) === 'motion.div'
  && attribute(node, 'onKeyDown')?.getText(uiAst).includes('setNfcePostKbdIdx'))[0];
let prevented = 0, clicked = 0;
const keyboard = compile(attribute(postDialog, 'onKeyDown').initializer.expression.getText(uiAst), { ...uiBindings,
  nfcePostKbdIdx: 0, document: { querySelectorAll: () => [{ click() { clicked++; } }] } });
for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
  for (const key of ['Enter', 'ArrowLeft', 'ArrowRight']) keyboard({ target: { tagName }, key, preventDefault() { prevented++; } });
}
assert.equal(prevented, 0); assert.equal(clicked, 0);
keyboard({ target: { tagName: 'BUTTON' }, key: 'Enter', preventDefault() { prevented++; } });
assert.equal(clicked, 1, 'Atalho existente continua funcionando fora dos campos');
console.log(`Pós-pagamento sempre editável: ${postChecks} combinações de configuração/valor, HTML real e teclado aprovados.`);
console.log(`Valor fiscal editável: ${routeScenarios} cenários de backend aprovados; parser/rateio/XML, campos/callbacks reais, reabertura, pós-pagamento e preservação Stone aprovados.`);
