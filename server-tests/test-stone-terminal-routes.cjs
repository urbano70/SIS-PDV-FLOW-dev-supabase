#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');
const esbuild = require('esbuild');
const ROOT = path.resolve(__dirname, '..');
function load(file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stone-terminal-test-'));
  const out = path.join(dir, 'module.cjs');
  esbuild.buildSync({ entryPoints: [path.join(ROOT, file)], bundle: true, platform: 'node', format: 'cjs', target: 'node18', outfile: out, logLevel: 'silent' });
  return require(out);
}
const routes = load('src/server/stone-terminal-routes.ts');

class MemoryStore {
  constructor() {
    this.sessions = new Map(); this.userSessions = new Map(); this.activations = new Map();
    this.attempts = new Map(); this.userCounter = 0; this.attemptCounter = 0;
  }
  async activate(input) {
    if (!input.activationToken || input.activationToken === 'used') throw new Error('STONE_ACTIVATION_TOKEN_INVALID');
    if (this.activations.has(input.activationToken)) throw new Error('STONE_ACTIVATION_TOKEN_ALREADY_USED');
    this.activations.set(input.activationToken, true);
    const result = { terminalId: 'terminal-1', tenantId: 'tenant-1', companyId: 'tenant-1', terminalSessionToken: 'session-1', expiresAt: new Date(Date.now() + 60000).toISOString() };
    this.sessions.set('session-1', { terminalId: result.terminalId, tenantId: result.tenantId, expiresAt: result.expiresAt });
    return result;
  }
  async getSession(token) { return this.sessions.get(token) || null; }
  async createUserSession(_terminalToken, userId, role) {
    this.userCounter += 1;
    const result = { terminalId: 'terminal-1', tenantId: 'tenant-1', userId, role, userSessionToken: `user-session-${this.userCounter}`, expiresAt: new Date(Date.now() + 3600000).toISOString() };
    this.userSessions.set(result.userSessionToken, result); return result;
  }
  async getUserSession(token) { return this.userSessions.get(token) || null; }
  async createPaymentAttempt(input) {
    const existing = await this.findPaymentAttemptByIdempotencyKey(input.tenantId, input.idempotencyKey);
    if (existing) return { ...existing, reused: true };
    this.attemptCounter += 1;
    const id = `attempt-${this.attemptCounter}`;
    const attempt = {
      paymentAttemptId: id, tenantId: input.tenantId, terminalId: input.terminalId, userId: input.userId, role: input.role,
      kind: input.kind, orderId: input.orderId, deliveryOrderId: input.deliveryOrderId || null,
      amount: input.amount, amountCents: Math.round(input.amount * 100), paymentMethod: input.paymentMethod,
      installments: input.installments, status: 'CREATED', idempotencyKey: input.idempotencyKey,
      stoneOrderReference: crypto.createHash('sha256').update(id).digest('hex').replace(/\D/g, '').padEnd(12, '0').slice(0, 12),
      result: null, transactionKey: null, paidAt: null, createdAt: new Date().toISOString(),
    };
    this.attempts.set(id, attempt);
    return { ...attempt };
  }
  async findPaymentAttemptByIdempotencyKey(tenantId, key) {
    const found = [...this.attempts.values()].find((attempt) => attempt.tenantId === tenantId && attempt.idempotencyKey === key);
    return found ? { ...found } : null;
  }
  async getPaymentAttempt(tenantId, id) {
    const found = this.attempts.get(id);
    return found && found.tenantId === tenantId ? { ...found } : null;
  }
  async listOpenPaymentAttempts(tenantId, orderId) {
    return [...this.attempts.values()].filter((attempt) => attempt.tenantId === tenantId && attempt.orderId === orderId && attempt.status === 'CREATED').map((attempt) => ({ ...attempt }));
  }
  async recordPaymentAttemptResult(tenantId, id, input) {
    const found = this.attempts.get(id);
    if (!found || found.tenantId !== tenantId) throw new Error('STONE_PAYMENT_ATTEMPT_NOT_FOUND');
    if (found.status !== 'CREATED') return { attempt: { ...found }, changed: false };
    if (input.transactionKey && [...this.attempts.values()].some((attempt) => attempt.transactionKey === input.transactionKey)) {
      throw new Error('STONE_PAYMENT_TRANSACTION_DUPLICATED');
    }
    Object.assign(found, { status: input.status, result: input.result, transactionKey: input.transactionKey || null, paidAt: input.paidAt || null });
    return { attempt: { ...found }, changed: true };
  }
}

// Itens do PDV guardam o preço da linha (unitário × quantidade).
const state = {
  pizzariaConfig: { establishmentName: 'Teste', waiterCanPay: true, comandasEnabled: true },
  isCashRegisterOpen: true,
  dailyCounter: 7,
  lastOrderDate: 'outro-dia',
  tables: Array.from({ length: 40 }, (_, index) => ({ id: index + 1, name: `Mesa ${String(index + 1).padStart(2, '0')}`, status: index === 0 ? 'occupied' : 'free', currentOrder: index === 0 ? 'order-1' : null })),
  comandas: [{ id: 2, status: 'free' }],
  orders: [{ id: 'order-1', tableId: 1, waiterId: 'waiter-1', waiterName: 'Garçom Teste', status: 'pending', items: [{ id: 'item-1', name: 'Prato', quantity: 2, price: 25 }], paymentLog: [] }],
  waiters: [{ id: 'waiter-1', name: 'Garçom Teste', status: 'approved', password: '1234' }],
  menu: [
    { name: 'Lanches', type: 'lanches', items: [{ id: 'x-burger', name: 'X-Burger', price: 20 }, { id: 'x-off', name: 'Esgotado', price: 10, available: false }],
      subcategories: [{ id: 'adds', name: 'Adicionais', isAdicional: true, items: [{ id: 'bacon', name: 'Bacon', price: 5 }] }] },
    { name: 'Pizzas', type: 'pizzas', items: [{ id: 'pz-1', name: 'Mussarela', price: 40 }] },
  ],
};

const calls = { launched: [], created: [], payments: [], commits: 0 };
let tail = Promise.resolve();
const commands = {
  run(_tenantId, operation) {
    const current = tail.catch(() => undefined).then(operation);
    tail = current.catch(() => undefined);
    return current;
  },
  async commitOrder(_tenantId, staged) {
    calls.commits += 1;
    const index = state.orders.findIndex((order) => String(order.id) === String(staged.order.id));
    if (index === -1) state.orders.push(staged.order); else state.orders[index] = staged.order;
    for (const [key, rows] of [['tables', staged.tables || []], ['comandas', staged.comandas || []]]) {
      for (const row of rows) {
        const { expectedCurrentOrder, ...clean } = row;
        const position = state[key].findIndex((entity) => String(entity.id) === String(row.id));
        assert.equal(String(state[key][position].currentOrder ?? null), String(expectedCurrentOrder ?? null), 'expectedCurrentOrder must match');
        state[key][position] = clean;
      }
    }
  },
  onItemsLaunched(_tenantId, order, items) { calls.launched.push({ orderId: order.id, items }); },
  onOrderCreated(_tenantId, counter) { calls.created.push(counter); state.dailyCounter = counter.dailyCounter; state.lastOrderDate = counter.lastOrderDate; },
  onPaymentApplied(_tenantId, input) { calls.payments.push(input); },
};

const deliveries = new Map([['dorder-1', { deliveryOrderId: 'do-1', orderId: 'dorder-1', customerName: 'Cliente', customerPhone: null, address: 'Rua A, 1', neighborhood: null, reference: null, notes: null, amount: 42.5, amountCents: 4250, cardKind: 'credit', deliveryStatus: 'dispatched', paymentStatus: 'collect_on_delivery', createdAt: null, currency: 'BRL' }]]);
const delivery = {
  riders: [{ id: 'rider-1', name: 'Entregador Teste', pin: '5678' }, { id: 'rider-2', name: 'A', pin: '9999' }, { id: 'rider-3', name: 'B', pin: '9999' }],
  marked: [],
  async findRidersByPin(_tenantId, pin) { return this.riders.filter((rider) => rider.pin === pin).map(({ id, name }) => ({ id, name })); },
  async getRider(_tenantId, id) { const rider = this.riders.find((candidate) => candidate.id === id); return rider ? { id: rider.id, name: rider.name } : null; },
  async listRiderDeliveries(_tenantId, riderId) { return riderId === 'rider-1' ? [...deliveries.values()].filter((row) => row.paymentStatus !== 'paid') : []; },
  async getRiderDelivery(_tenantId, riderId, orderId) { const row = deliveries.get(orderId); return riderId === 'rider-1' && row && row.paymentStatus !== 'paid' ? row : null; },
  async markDeliveryPaid(_tenantId, deliveryOrderId, input) {
    this.marked.push({ deliveryOrderId, ...input });
    for (const row of deliveries.values()) if (row.deliveryOrderId === deliveryOrderId) row.paymentStatus = 'paid';
    return true;
  },
};

(async () => {
  const app = express(); app.use(express.json());
  const store = new MemoryStore();
  const waiterCalls = [];
  routes.registerStoneTerminalRoutes(app, {
    store,
    loadTenantIfNeeded: async () => undefined,
    authenticateUser: async (_tenantId, pin) => {
      if (pin === '1111') return 'AMBIGUOUS';
      return pin === '1234' ? { userId: 'waiter-1', name: 'Garçom Teste', role: 'waiter', permissions: ['receive_payment'] } : null;
    },
    getState: () => state,
    commands,
    delivery,
    getWaiterCalls: () => waiterCalls,
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (method, url, token, body, headers = {}) => {
    const response = await fetch(`${base}/api/stone-terminals${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const activationBody = { activationToken: 'qr-1', deviceId: 'device-1', terminalSerial: 'serial-1', model: 'SUNMI_P2_B', appVersion: '1.0.0' };
  try {
    // Ativação e configuração
    let r = await request('POST', '/activate', null, activationBody);
    assert.equal(r.status, 200); const activation = r.body; assert.equal(activation.activated, true);
    const terminal = activation.terminalSessionToken;
    r = await request('GET', '/me'); assert.equal(r.status, 401);
    r = await request('GET', '/me', terminal);
    assert.equal(r.status, 200); assert.equal(r.body.companyName, 'Teste'); assert.equal(r.body.tables.length, 40); assert.equal(r.body.commands.length, 1);
    assert.deepEqual(r.body.roles, ['waiter', 'delivery']); assert.equal(r.body.features.launchItems, true); assert.equal(r.body.features.commandsEnabled, true);

    // Login por perfil (garçom ou entregador escolhido antes do PIN)
    r = await request('POST', '/login', terminal, { pin: '1234' });
    assert.equal(r.status, 200); const login = r.body; assert.equal(login.authenticated, true); assert.equal(login.role, 'waiter'); assert.equal(login.workItems[0].amount, 25);
    const waiter = login.userSessionToken;
    r = await request('POST', '/login', terminal, { pin: '1111', role: 'waiter' }); assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_TERMINAL_PIN_AMBIGUOUS');
    r = await request('POST', '/login', terminal, { pin: '9999', role: 'delivery' }); assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_TERMINAL_PIN_AMBIGUOUS');
    r = await request('POST', '/login', terminal, { pin: '1234', role: 'delivery' }); assert.equal(r.status, 401); assert.match(r.body.message, /entregador/);
    r = await request('POST', '/login', terminal, { pin: '5678', role: 'waiter' }); assert.equal(r.status, 401); assert.match(r.body.message, /garçom/);
    r = await request('POST', '/login', terminal, { pin: '5678', role: 'gerente' }); assert.equal(r.status, 400);
    r = await request('POST', '/login', terminal, { pin: '5678', role: 'delivery' });
    assert.equal(r.status, 200); assert.equal(r.body.role, 'delivery'); assert.equal(r.body.workItems.length, 1);
    const rider = r.body.userSessionToken;

    // Salão
    r = await request('GET', '/work-items', waiter); assert.equal(r.status, 200); assert.equal(r.body.items[0].orderId, 'order-1');
    r = await request('GET', '/tables', waiter);
    assert.equal(r.status, 200); assert.equal(r.body.tables.length, 40); assert.deepEqual(r.body.summary, { total: 40, occupied: 1, free: 39 });
    assert.equal(r.body.tables[0].status, 'occupied'); assert.equal(r.body.tables[0].waiterName, 'Garçom Teste'); assert.equal(r.body.tables[0].itemsCount, 2); assert.equal(r.body.tables[0].amount, 25);
    assert.equal(r.body.tables[1].status, 'free'); assert.equal(r.body.tables[1].amount, 0);
    r = await request('GET', '/commands', waiter); assert.equal(r.status, 200); assert.equal(r.body.enabled, true); assert.equal(r.body.commands.length, 1);
    r = await request('GET', '/tables/1', waiter); assert.equal(r.status, 200); assert.equal(r.body.canPay, true); assert.equal(r.body.canAddItems, true); assert.equal(r.body.order.items.length, 1);
    r = await request('GET', '/tables/99', waiter); assert.equal(r.status, 404);
    r = await request('GET', '/work-items/order-1', waiter); assert.equal(r.status, 200); assert.equal(r.body.order.amount, 25);
    r = await request('GET', '/tables', rider); assert.equal(r.status, 403);
    r = await request('GET', '/deliveries', waiter); assert.equal(r.status, 403);

    // Cardápio
    r = await request('GET', '/menu', waiter);
    assert.equal(r.status, 200);
    const lanches = r.body.categories.find((category) => category.name === 'Lanches');
    assert.equal(lanches.items.length, 2); assert.equal(lanches.items[1].available, false); assert.equal(lanches.adicionais[0].id, 'bacon');
    assert.equal(r.body.categories.find((category) => category.name === 'Pizzas').requiresFlavorSelection, true);

    // Lançamento: preço do servidor, idempotência e evento de impressão por setor
    const newOrderBody = { kind: 'table', targetId: '2', requestId: 'req-table-2-0001', items: [{ menuItemId: 'x-burger', quantity: 2, adicionais: ['bacon'], price: 0.01, observations: 'sem cebola' }] };
    r = await request('POST', '/orders', waiter, newOrderBody);
    assert.equal(r.status, 201); assert.equal(r.body.alreadyApplied, false); assert.equal(r.body.launchedItems, 1);
    const table2OrderId = r.body.orderId;
    assert.match(table2OrderId, /^\d{8}0001$/);
    assert.equal(r.body.detail.status, 'occupied'); assert.equal(r.body.detail.amount, 50);
    assert.equal(r.body.detail.order.items[0].price, 50); assert.equal(r.body.detail.order.items[0].observations, 'sem cebola');
    assert.equal(state.tables[1].currentOrder, table2OrderId); assert.equal(state.tables[1].status, 'occupied');
    assert.equal(calls.created.length, 1); assert.equal(calls.launched.length, 1); assert.equal(calls.launched[0].items[0].type, 'lanches');
    r = await request('POST', '/orders', waiter, newOrderBody);
    assert.equal(r.status, 200); assert.equal(r.body.alreadyApplied, true); assert.equal(r.body.orderId, table2OrderId);
    assert.equal(calls.launched.length, 1); assert.equal(state.orders.length, 2);
    r = await request('POST', '/orders', waiter, { kind: 'table', targetId: '1', requestId: 'req-table-1-0001', items: [{ menuItemId: 'x-burger' }] });
    assert.equal(r.status, 201); assert.equal(r.body.orderId, 'order-1'); assert.equal(state.orders[0].items.length, 2); assert.equal(calls.created.length, 1);
    r = await request('POST', '/orders', waiter, { kind: 'table', targetId: '3', requestId: 'req-pizza-0001', items: [{ menuItemId: 'pz-1' }] });
    assert.equal(r.status, 422); assert.equal(r.body.error, 'STONE_PIZZA_FLAVOR_SELECTION_UNSUPPORTED');
    r = await request('POST', '/orders', waiter, { kind: 'table', targetId: '3', requestId: 'req-off-0001', items: [{ menuItemId: 'x-off' }] });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_MENU_ITEM_UNAVAILABLE');
    r = await request('POST', '/orders', waiter, { kind: 'table', targetId: '3', requestId: 'curto', items: [{ menuItemId: 'x-burger' }] });
    assert.equal(r.status, 400);
    r = await request('POST', '/orders', waiter, { kind: 'command', targetId: '2', requestId: 'req-comanda-0001', items: [{ menuItemId: 'x-burger' }] });
    assert.equal(r.status, 201); assert.equal(state.comandas[0].status, 'occupied'); assert.equal(r.body.detail.kind, 'command');
    state.isCashRegisterOpen = false;
    r = await request('POST', '/orders', waiter, { kind: 'table', targetId: '4', requestId: 'req-closed-0001', items: [{ menuItemId: 'x-burger' }] });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_CASH_REGISTER_CLOSED');
    state.isCashRegisterOpen = true;
    r = await request('POST', '/orders', rider, newOrderBody); assert.equal(r.status, 403);

    // Pagamento parcial por valor (saldo da mesa 1: 25 + 20 = 45)
    r = await request('POST', '/payment-attempts', waiter, { orderId: 'order-1', paymentMethod: 'CREDIT', amount: 9999 }, { 'idempotency-key': 'too-much-0001' });
    assert.equal(r.status, 400); assert.equal(r.body.error, 'STONE_PAYMENT_AMOUNT_INVALID');
    r = await request('POST', '/payment-attempts', waiter, { orderId: 'order-1', paymentMethod: 'CREDIT', amountCents: 1000, installments: 2 }, { 'idempotency-key': 'partial-0001' });
    assert.equal(r.status, 201); const partial = r.body; assert.equal(partial.amountCents, 1000); assert.equal(partial.installments, 2); assert.equal(partial.status, 'CREATED');
    r = await request('POST', '/payment-attempts', waiter, { orderId: 'order-1', paymentMethod: 'CREDIT', amountCents: 1000, installments: 2 }, { 'idempotency-key': 'partial-0001' });
    assert.equal(r.status, 200); assert.equal(r.body.paymentAttemptId, partial.paymentAttemptId);
    r = await request('POST', '/payment-attempts', waiter, { orderId: 'order-1', paymentMethod: 'PIX' }, { 'idempotency-key': 'partial-0001' });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_PAYMENT_ATTEMPT_IDEMPOTENCY_CONFLICT');
    r = await request('POST', '/payment-attempts', waiter, { orderId: 'order-1', paymentMethod: 'DEBIT' }, { 'idempotency-key': 'second-0001' });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_PAYMENT_ATTEMPT_PENDING'); assert.equal(r.body.details.pendingPaymentAttemptId, partial.paymentAttemptId);
    r = await request('POST', `/payment-attempts/${partial.paymentAttemptId}/result`, waiter, { code: '0', stoneOrderId: '000', atk: 'atk-1' });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_PAYMENT_RESULT_MISMATCH');
    r = await request('POST', `/payment-attempts/${partial.paymentAttemptId}/result`, waiter, { code: '0', stoneOrderId: partial.stoneOrderReference, atk: 'atk-1', itk: 'itk-1', authorizationCode: 'A1', brand: 'VISA', amount: 1000 });
    assert.equal(r.status, 200); assert.equal(r.body.status, 'APPROVED'); assert.equal(r.body.applied, true); assert.equal(r.body.balance, 35);
    assert.equal(state.orders[0].paymentLog.length, 1); assert.equal(state.orders[0].paymentLog[0].method, 'Crédito'); assert.equal(state.orders[0].paymentLog[0].stone.atk, 'atk-1');
    assert.equal(state.orders[0].paymentLog[0].type, 'partial'); assert.equal(state.orders[0].paymentLog[0].closedByWaiter, 'Garçom Teste');
    assert.equal(calls.payments.length, 1);
    r = await request('POST', `/payment-attempts/${partial.paymentAttemptId}/result`, waiter, { code: '0', atk: 'atk-1' });
    assert.equal(r.status, 200); assert.equal(r.body.changed, false); assert.equal(r.body.alreadyApplied, true); assert.equal(state.orders[0].paymentLog.length, 1);
    r = await request('GET', `/payment-attempts/${partial.paymentAttemptId}`, waiter); assert.equal(r.status, 200); assert.equal(r.body.applied, true);

    // Recusa e abandono não baixam nada
    r = await request('POST', '/payment-attempts', waiter, { orderId: 'order-1', paymentMethod: 'DEBIT' }, { 'idempotency-key': 'declined-0001' });
    assert.equal(r.status, 201); assert.equal(r.body.amountCents, 3500);
    r = await request('POST', `/payment-attempts/${r.body.paymentAttemptId}/result`, waiter, { code: '1003', message: 'Saldo insuficiente' });
    assert.equal(r.status, 200); assert.equal(r.body.status, 'DECLINED'); assert.equal(r.body.applied, false); assert.equal(state.orders[0].paymentLog.length, 1);
    r = await request('POST', '/payment-attempts', waiter, { orderId: table2OrderId, paymentMethod: 'PIX' }, { 'idempotency-key': 'abandon-0001' });
    assert.equal(r.status, 201);
    r = await request('POST', `/payment-attempts/${r.body.paymentAttemptId}/abandon`, waiter, { reason: 'cliente desistiu' });
    assert.equal(r.status, 200); assert.equal(r.body.status, 'ABANDONED');
    r = await request('POST', '/payment-attempts', waiter, { orderId: table2OrderId, paymentMethod: 'PIX' }, { 'idempotency-key': 'abandon-0002' });
    assert.equal(r.status, 201);

    // Quitação total sem "pagar e fechar": vai para aguardando_baixa (NFC-e segue no caixa)
    r = await request('POST', '/payment-attempts', waiter, { orderId: 'order-1', paymentMethod: 'PIX' }, { 'idempotency-key': 'settle-0001' });
    assert.equal(r.status, 201); assert.equal(r.body.amountCents, 3500);
    r = await request('POST', `/payment-attempts/${r.body.paymentAttemptId}/result`, waiter, { code: '0', atk: 'atk-2' });
    assert.equal(r.status, 200); assert.equal(r.body.orderStatus, 'aguardando_baixa'); assert.equal(r.body.balance, 0);
    assert.equal(state.tables[0].status, 'aguardando_baixa'); assert.equal(calls.payments[1].closed, false);
    r = await request('POST', '/orders', waiter, { kind: 'table', targetId: '1', requestId: 'req-after-baixa-01', items: [{ menuItemId: 'x-burger' }] });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_ORDER_AWAITING_BAIXA');
    r = await request('POST', '/payment-attempts', waiter, { orderId: 'order-1', paymentMethod: 'PIX' }, { 'idempotency-key': 'settle-0002' });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_PAYMENT_ALREADY_SETTLED');

    // Entregador: cobra o valor total da entrega atribuída a ele
    r = await request('GET', '/deliveries', rider); assert.equal(r.status, 200); assert.equal(r.body.items[0].orderId, 'dorder-1');
    r = await request('POST', '/payment-attempts', rider, { orderId: 'dorder-1', paymentMethod: 'CREDIT', amount: 10 }, { 'idempotency-key': 'delivery-partial-01' });
    assert.equal(r.status, 400);
    r = await request('POST', '/payment-attempts', rider, { orderId: 'dorder-1', paymentMethod: 'CREDIT' }, { 'idempotency-key': 'delivery-0001' });
    assert.equal(r.status, 201); assert.equal(r.body.kind, 'delivery'); assert.equal(r.body.amountCents, 4250); assert.equal(r.body.deliveryOrderId, 'do-1');
    const deliveryAttempt = r.body.paymentAttemptId;
    r = await request('POST', `/payment-attempts/${deliveryAttempt}/result`, rider, { code: '0', atk: 'atk-3' });
    assert.equal(r.status, 200); assert.equal(r.body.applied, true); assert.equal(r.body.deliveryMarkedPaid, true); assert.equal(r.body.pdvOrderUpdated, false);
    assert.equal(delivery.marked.length, 1); assert.equal(delivery.marked[0].amount, 42.5); assert.equal(delivery.marked[0].paymentAttemptId, deliveryAttempt);
    r = await request('GET', '/deliveries', rider); assert.equal(r.body.items.length, 0);
    r = await request('POST', `/payment-attempts/${deliveryAttempt}/result`, rider, { code: '0', atk: 'atk-3' });
    assert.equal(r.status, 200); assert.equal(r.body.changed, false);

    // Alertas por polling
    waiterCalls.push({ tableId: 5, timestamp: Date.now() });
    state.tables[2].status = 'bill_requested';
    r = await request('GET', `/alerts?since=${Date.now() - 60000}`, waiter);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.alerts.map((alert) => `${alert.type}:${alert.id}`).sort(), ['bill_requested:3', 'waiter_called:5']);
    state.tables[2].status = 'free';

    // Sessão e ativação
    r = await request('POST', '/login', terminal, { pin: '12' }); assert.equal(r.status, 400);
    r = await request('POST', '/login', 'invalid', { pin: '1234' }); assert.equal(r.status, 401);
    r = await request('POST', '/activate', null, activationBody); assert.equal(r.status, 401);
    console.log('test-stone-terminal-routes: ok');
  } finally { server.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
