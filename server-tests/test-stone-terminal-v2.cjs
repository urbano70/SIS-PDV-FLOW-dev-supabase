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
      selectedItems: input.selectedItems || null, payerName: input.payerName || null,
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


// Roadmap v2 do terminal: pizza multissabor, bebidas, convidados, cancelar,
// confirmar entrega, divisão por itens/convidado, alertas e entregador.
const NOW = Date.parse('2026-12-16T20:00:00.000Z');
const minutesAgo = (minutes) => new Date(NOW - minutes * 60000).toISOString();
const state = {
  pizzariaConfig: { establishmentName: 'Teste', waiterCanPay: true, comandasEnabled: true, waiterCanCancelItem: true, enabled: true, alertModeEnabled: true, redMinutes: 30, inactivityMinutes: 45, kdsEnabled: true },
  isCashRegisterOpen: true,
  dailyCounter: 0,
  lastOrderDate: 'outro-dia',
  tables: Array.from({ length: 10 }, (_, index) => ({ id: index + 1, status: 'free', currentOrder: null })),
  comandas: [],
  orders: [],
  waiters: [{ id: 'waiter-1', name: 'Garçom Teste', status: 'approved', password: '1234' }],
  pizzaSizes: [{ name: 'Grande', maxFlavors: 3, basePrice: 0 }],
  pizzaFlavors: [
    { name: 'Calabresa', price: 0, ingredients: 'calabresa, cebola' },
    { name: 'Mussarela', price: 0, ingredients: 'mussarela' },
    { name: 'Camarão', price: 12 },
    { name: 'Fora', price: 0, available: false },
  ],
  pizzaCrusts: ['Catupiry', 'Cheddar', 'Chocolate'],
  menu: [
    { name: 'Pizzas', type: 'pizzas', items: [{ id: 'pz-media', name: 'Pizza Média', price: 50 }],
      subcategories: [
        { id: 'sem', name: 'Sem borda', items: [{ id: 'pz-grande', name: 'Pizza Grande', price: 0 }] },
        { id: 'com', name: 'Com borda', items: [{ id: 'pz-grande-borda', name: 'Pizza Grande Borda', price: 70 }] },
      ] },
    { name: 'Bebidas', type: 'bebidas', items: [{ id: 'coca', name: 'Coca 2L', price: 14 }] },
    { name: 'Lanches', type: 'lanches', mostrarOpcionalMilhoCebola: true, items: [{ id: 'x-tudo', name: 'X-Tudo', price: 30 }] },
    { name: 'Porções', type: 'porcoes', items: [{ id: 'fritas', name: 'Fritas', price: 20 }] },
  ],
};

const calls = { removed: [], acks: [], external: [] };
let tail = Promise.resolve();
const commands = {
  run(_tenantId, operation) { const current = tail.catch(() => undefined).then(operation); tail = current.catch(() => undefined); return current; },
  async commitOrder(_tenantId, staged) {
    const index = state.orders.findIndex((order) => String(order.id) === String(staged.order.id));
    if (index === -1) state.orders.push(staged.order); else state.orders[index] = staged.order;
    for (const [key, rows] of [['tables', staged.tables || []], ['comandas', staged.comandas || []]]) {
      for (const row of rows) {
        const { expectedCurrentOrder, ...clean } = row;
        const position = state[key].findIndex((entity) => String(entity.id) === String(row.id));
        assert.equal(String(state[key][position].currentOrder ?? null), String(expectedCurrentOrder ?? null));
        state[key][position] = clean;
      }
    }
  },
  onItemsLaunched() {},
  onOrderCreated(_t, counter) { state.dailyCounter = counter.dailyCounter; state.lastOrderDate = counter.lastOrderDate; },
  onPaymentApplied() {},
  onItemRemoved(_t, input) { calls.removed.push(input); },
  onAlertAck(_t, input) { calls.acks.push(input); acks.set(input.alertId, NOW); },
  onExternalOrderStatus(_t, input) { calls.external.push(input); },
};
const acks = new Map();

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';
const deliveryRows = [
  { deliveryOrderId: UUID_1, orderId: 'd-card', paymentMethod: 'card_delivery', deliveryStatus: 'dispatched', paymentStatus: 'collect_on_delivery', amount: 30, amountCents: 3000 },
  { deliveryOrderId: UUID_2, orderId: 'd-cash', paymentMethod: 'cash', deliveryStatus: 'dispatched', paymentStatus: 'collect_on_delivery', amount: 25, amountCents: 2500 },
  { deliveryOrderId: UUID_3, orderId: 'd-prep', paymentMethod: 'pix', deliveryStatus: 'preparing', paymentStatus: 'paid', amount: 40, amountCents: 4000 },
];
const delivery = {
  async findRidersByPin(_t, pin) { return pin === '5678' ? [{ id: 'rider-1', name: 'Entregador Teste' }] : []; },
  async getRider(_t, id) { return id === 'rider-1' ? { id, name: 'Entregador Teste' } : null; },
  async listRiderDeliveries() { return deliveryRows.filter((row) => row.deliveryStatus !== 'delivered').map((row) => ({ ...row, canCharge: row.paymentMethod === 'card_delivery' && row.paymentStatus !== 'paid' })); },
  async getRiderDelivery(_t, _r, orderId) { const row = deliveryRows.find((candidate) => candidate.orderId === orderId && candidate.paymentMethod === 'card_delivery' && candidate.paymentStatus !== 'paid'); return row ? { ...row } : null; },
  async markDeliveryPaid(_t, id) { const row = deliveryRows.find((candidate) => candidate.deliveryOrderId === id); row.paymentStatus = 'paid'; return true; },
  async confirmDelivered(_t, rider, id) {
    const row = deliveryRows.find((candidate) => candidate.deliveryOrderId === id);
    if (!row || rider.id !== 'rider-1') return null;
    if (row.deliveryStatus === 'delivered') return { orderId: row.orderId, alreadyDelivered: true };
    if (!['ready', 'dispatched'].includes(row.deliveryStatus)) throw new routes.TerminalCommandError('STONE_DELIVERY_STATUS_INVALID', 'x', 409);
    if (row.paymentMethod === 'card_delivery' && row.paymentStatus !== 'paid') throw new routes.TerminalCommandError('STONE_DELIVERY_PAYMENT_PENDING', 'x', 409);
    row.deliveryStatus = 'delivered';
    return { orderId: row.orderId, alreadyDelivered: false };
  },
};

(async () => {
  const app = express(); app.use(express.json());
  const store = new MemoryStore();
  routes.registerStoneTerminalRoutes(app, {
    store,
    loadTenantIfNeeded: async () => undefined,
    authenticateUser: async (_t, pin) => (pin === '1234' ? { userId: 'waiter-1', name: 'Garçom Teste', role: 'waiter', permissions: [] } : null),
    getState: () => state,
    commands,
    delivery,
    getWaiterCalls: () => [],
    getAlertAcks: () => acks,
    now: () => NOW,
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
  const passed = [];
  const scenario = (name) => passed.push(name);
  try {
    let r = await request('POST', '/activate', null, { activationToken: 'qr-1', deviceId: 'd', terminalSerial: 's', model: 'SUNMI_P2_B', appVersion: '0.4.0' });
    const terminal = r.body.terminalSessionToken;
    r = await request('POST', '/login', terminal, { pin: '1234' });
    const waiter = r.body.userSessionToken;
    r = await request('POST', '/login', terminal, { pin: '5678', role: 'delivery' });
    const rider = r.body.userSessionToken;

    // Cardápio: metadados de pizza, bebidas e opções "sem"
    r = await request('GET', '/menu', waiter);
    assert.equal(r.status, 200);
    const pizzas = r.body.categories.find((category) => category.type === 'pizzas');
    const grande = pizzas.items.find((item) => item.id === 'pz-grande');
    const borda = pizzas.items.find((item) => item.id === 'pz-grande-borda');
    const media = pizzas.items.find((item) => item.id === 'pz-media');
    assert.equal(grande.maxFlavors, 3); assert.equal(grande.requiresCrust, false);
    assert.equal(borda.requiresCrust, true); assert.equal(media.maxFlavors, 2); assert.equal(media.requiresCrust, false);
    assert.deepEqual(r.body.pizza.flavors.map((flavor) => flavor.name), ['Calabresa', 'Camarão', 'Mussarela']);
    assert.deepEqual(r.body.pizza.crusts, ['Catupiry', 'Cheddar', 'Chocolate']); assert.equal(r.body.pizza.maxCrusts, 2);
    assert.equal(r.body.categories.find((category) => category.type === 'bebidas').drinkOptions, true);
    assert.deepEqual(r.body.categories.find((category) => category.type === 'lanches').withoutOptions, ['Sem milho', 'Sem ervilha', 'Sem cebola']);
    assert.deepEqual(r.body.categories.find((category) => category.type === 'porcoes').withoutOptions, []);
    scenario('cardápio expõe sabores, bordas, máximo de sabores e opções de bebida');

    // Pizza multissabor: preço e nome calculados no servidor como no app web
    r = await request('POST', '/orders', waiter, { kind: 'table', targetId: '1', requestId: 'req-pizza-bad-01', items: [{ menuItemId: 'pz-media', flavors: ['Calabresa', 'Mussarela', 'Camarão'] }] });
    assert.equal(r.status, 400); assert.equal(r.body.error, 'STONE_PIZZA_FLAVORS_INVALID'); assert.equal(r.body.details.maxFlavors, 2);
    r = await request('POST', '/orders', waiter, { kind: 'table', targetId: '1', requestId: 'req-pizza-bad-02', items: [{ menuItemId: 'pz-grande', flavors: ['Fora'] }] });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_PIZZA_FLAVOR_UNAVAILABLE');
    r = await request('POST', '/orders', waiter, { kind: 'table', targetId: '1', requestId: 'req-pizza-bad-03', items: [{ menuItemId: 'pz-grande-borda', flavors: ['Calabresa'] }] });
    assert.equal(r.status, 400); assert.equal(r.body.error, 'STONE_PIZZA_CRUSTS_INVALID');
    r = await request('POST', '/orders', waiter, { kind: 'table', targetId: '1', requestId: 'req-pizza-bad-04', items: [{ menuItemId: 'pz-grande', flavors: ['Calabresa'], crusts: ['Catupiry'] }] });
    assert.equal(r.status, 400); assert.equal(r.body.error, 'STONE_PIZZA_CRUSTS_INVALID');
    r = await request('POST', '/orders', waiter, { kind: 'table', targetId: '1', requestId: 'req-pizza-bad-05', items: [{ menuItemId: 'pz-grande-borda', flavors: ['Calabresa'], crusts: ['Goiabada'] }] });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_PIZZA_CRUST_UNAVAILABLE');
    r = await request('POST', '/orders', waiter, {
      kind: 'table', targetId: '1', requestId: 'req-mesa1-0001', guests: ['Ana', 'Bia'],
      items: [
        { menuItemId: 'pz-grande', flavors: ['Calabresa', 'Calabresa', 'Camarão'], quantity: 2, observations: 'bem assada', guestName: 'Ana', price: 0.01 },
        { menuItemId: 'pz-grande-borda', flavors: ['Mussarela'], crusts: ['Catupiry', 'Cheddar'], crustObservations: 'borda crocante' },
        { menuItemId: 'coca', quantity: 1, drink: { servings: [{ cups: 2, ice: true, lemon: true }, { cups: 1, ice: true }], withOrder: true }, guestName: 'Bia' },
        { menuItemId: 'x-tudo', without: ['Sem cebola', 'Sem milho'], observations: 'ponto da carne', guestName: 'Caio' },
        { menuItemId: 'fritas', quantity: 2 },
      ],
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const orderId = r.body.orderId;
    let order = state.orders.find((candidate) => candidate.id === orderId);
    const [pizza, pizzaBorda, coca, lanche, fritas] = order.items;
    assert.equal(pizza.name, 'Pizza Grande (2x Calabresa / Camarão)'); assert.equal(pizza.price, 24); assert.equal(pizza.quantity, 2);
    assert.deepEqual(pizza.flavors, ['Calabresa', 'Calabresa', 'Camarão']); assert.equal(pizza.crust, null); assert.equal(pizza.type, 'pizzas');
    assert.equal(pizza.ingredients, 'calabresa, cebola'); assert.equal(pizza.observations, 'bem assada'); assert.equal(pizza.guestName, 'Ana');
    assert.equal(pizzaBorda.name, 'Pizza Grande Borda (Mussarela) + Borda Catupiry / Cheddar'); assert.equal(pizzaBorda.price, 70);
    assert.equal(pizzaBorda.crust, 'Catupiry / Cheddar'); assert.equal(pizzaBorda.observations, 'borda crocante');
    assert.equal(coca.observations, '2 copos (Gelo+Limão) · 1 copo (Gelo) · Junto com pedido'); assert.equal(coca.price, 14);
    assert.equal(lanche.observations, 'Sem milho · Sem cebola · ponto da carne');
    assert.deepEqual(order.guests, ['Ana', 'Bia', 'Caio']);
    assert.equal(r.body.detail.amount, 24 + 70 + 14 + 30 + 40);
    assert.equal(r.body.detail.canCancelItems, true);
    scenario('pizza multissabor com borda, bebida com copos e lanche "sem" são lançados com preço do servidor');
    r = await request('POST', '/orders', waiter, { kind: 'table', targetId: '2', requestId: 'req-drink-bad-01', items: [{ menuItemId: 'fritas', drink: { servings: [{ cups: 1 }] } }] });
    assert.equal(r.status, 400);
    r = await request('POST', '/orders', waiter, { kind: 'table', targetId: '2', requestId: 'req-drink-bad-02', items: [{ menuItemId: 'fritas', without: ['Sem cebola'] }] });
    assert.equal(r.status, 400);
    scenario('opções de bebida e "sem" são recusadas em produtos que não as oferecem');

    // Convidados
    r = await request('PUT', `/orders/${orderId}/guests`, waiter, { guests: ['Ana', 'Bia', 'Caio', 'Duda'] });
    assert.equal(r.status, 200); assert.deepEqual(r.body.guests, ['Ana', 'Bia', 'Caio', 'Duda']);
    r = await request('PUT', `/orders/${orderId}/guests`, waiter, { guests: ['Ana'] });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_GUEST_IN_USE');
    r = await request('POST', `/orders/${orderId}/items/${fritas.id}/guest`, waiter, { guestName: 'Duda' });
    assert.equal(r.status, 200); assert.equal(r.body.changed, true);
    order = state.orders.find((candidate) => candidate.id === orderId);
    assert.equal(order.items[4].guestName, 'Duda');
    r = await request('POST', `/orders/${orderId}/items/${fritas.id}/guest`, waiter, { guestName: null });
    assert.equal(r.status, 200); assert.equal(state.orders.find((candidate) => candidate.id === orderId).items[4].guestName, undefined);
    r = await request('GET', '/tables/1', waiter);
    assert.deepEqual(r.body.order.guests, ['Ana', 'Bia', 'Caio', 'Duda']);
    scenario('convidados: lista, vínculo e desvínculo de item; não remove convidado em uso');

    // Confirmar entrega (KDS ligado: pizza só depois de pronta)
    const detailItem = (id) => r.body.order.items.find((item) => item.id === id);
    assert.equal(detailItem(pizza.id).deliveryPending, true); assert.equal(detailItem(pizza.id).readyForDelivery, false);
    assert.equal(detailItem(fritas.id).readyForDelivery, true); assert.equal(detailItem(coca.id).deliveryPending, false);
    r = await request('POST', `/orders/${orderId}/items/${pizza.id}/deliver`, waiter, {});
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_ITEM_NOT_READY');
    state.orders.find((candidate) => candidate.id === orderId).items[0].kitchenStatus = 'ready';
    r = await request('POST', `/orders/${orderId}/items/${pizza.id}/deliver`, waiter, {});
    assert.equal(r.status, 200); assert.equal(r.body.alreadyDelivered, false);
    order = state.orders.find((candidate) => candidate.id === orderId);
    assert.equal(order.items[0].deliveredBy, 'Garçom Teste'); assert.equal(order.deliveryLog.length, 1); assert.equal(order.deliveryLog[0].itemId, pizza.id);
    r = await request('POST', `/orders/${orderId}/items/${pizza.id}/deliver`, waiter, {});
    assert.equal(r.status, 200); assert.equal(r.body.alreadyDelivered, true); assert.equal(state.orders.find((candidate) => candidate.id === orderId).deliveryLog.length, 1);
    scenario('confirmar entrega respeita o KDS, grava deliveryLog e é idempotente');

    // Alertas: preparo excedido e mesa ociosa
    order = state.orders.find((candidate) => candidate.id === orderId);
    order.items[1].timestamp = minutesAgo(40);
    r = await request('GET', `/alerts?since=${NOW - 60000}`, waiter);
    let exceeded = r.body.alerts.filter((alert) => alert.type === 'item_exceeded');
    assert.equal(exceeded.length, 1); assert.equal(exceeded[0].alertId, `item_${orderId}_${pizzaBorda.id}`); assert.match(exceeded[0].message, /\(\+10min no preparo\)$/);
    assert.equal(r.body.alerts.filter((alert) => alert.type === 'table_idle').length, 0);
    r = await request('POST', '/alerts/ack', waiter, { alertId: exceeded[0].alertId, kind: 'table', id: '1' });
    assert.equal(r.status, 200); assert.equal(calls.acks.length, 1); assert.equal(calls.acks[0].isComanda, false);
    r = await request('GET', `/alerts?since=${NOW - 60000}`, waiter);
    assert.equal(r.body.alerts.filter((alert) => alert.type === 'item_exceeded').length, 0);
    state.orders.push({ id: 'idle-1', tableId: 9, status: 'pending', timestamp: minutesAgo(60), items: [{ id: 'i1', name: 'Fritas', type: 'porcoes', price: 20, timestamp: minutesAgo(50) }], paymentLog: [] });
    r = await request('GET', `/alerts?since=${NOW - 60000}`, waiter);
    const idle = r.body.alerts.find((alert) => alert.type === 'table_idle');
    assert.equal(idle.alertId, 'idle_t_9'); assert.equal(idle.message, '50 min sem novo pedido'); assert.equal(idle.id, '9');
    acks.set('idle_t_9', NOW - 5 * 60000);
    r = await request('GET', `/alerts?since=${NOW - 60000}`, waiter);
    assert.equal(r.body.alerts.filter((alert) => alert.type === 'table_idle').length, 0);
    r = await request('POST', '/alerts/ack', waiter, { alertId: 'qualquer', kind: 'table', id: '1' });
    assert.equal(r.status, 400);
    state.pizzariaConfig.alertModeEnabled = false;
    acks.clear();
    r = await request('GET', `/alerts?since=${NOW - 60000}`, waiter);
    assert.equal(r.body.alerts.length, 0);
    state.pizzariaConfig.alertModeEnabled = true;
    state.orders = state.orders.filter((candidate) => candidate.id !== 'idle-1');
    scenario('alertas de preparo excedido e inatividade seguem o Modo Alerta e o OK compartilhado');

    // Divisão de conta por itens / por convidado
    r = await request('POST', '/payment-attempts', waiter, { orderId, paymentMethod: 'DEBIT', items: { [pizza.id]: 1 }, amountCents: 100 }, { 'idempotency-key': 'items-bad-0001' });
    assert.equal(r.status, 400);
    r = await request('POST', '/payment-attempts', waiter, { orderId, paymentMethod: 'DEBIT', items: { nada: 1 } }, { 'idempotency-key': 'items-bad-0002' });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_PAYMENT_ITEMS_INVALID');
    r = await request('POST', '/payment-attempts', waiter, { orderId, paymentMethod: 'DEBIT', items: { [pizza.id]: 1, [coca.id]: 1 }, payerName: 'Ana' }, { 'idempotency-key': 'items-ana-0001' });
    assert.equal(r.status, 201); assert.equal(r.body.amountCents, 1200 + 1400); assert.equal(r.body.payerName, 'Ana'); assert.deepEqual(r.body.selectedItems, { [pizza.id]: 1, [coca.id]: 1 });
    const itemsAttempt = r.body;
    r = await request('POST', '/payment-attempts', waiter, { orderId, paymentMethod: 'DEBIT', items: { [pizza.id]: 2 } }, { 'idempotency-key': 'items-ana-0001' });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_PAYMENT_ATTEMPT_IDEMPOTENCY_CONFLICT');
    r = await request('POST', `/payment-attempts/${itemsAttempt.paymentAttemptId}/result`, waiter, { code: '0', atk: 'atk-items-1', amount: 2600 });
    assert.equal(r.status, 200); assert.equal(r.body.paymentType, 'items'); assert.equal(r.body.balance, 178 - 26);
    order = state.orders.find((candidate) => candidate.id === orderId);
    const payment = order.paymentLog[0];
    assert.equal(payment.type, 'items'); assert.equal(payment.payer, 'Ana'); assert.equal(payment.amount, 26);
    assert.equal(order.items[0].quantity, 1); assert.equal(order.items[0].price, 12); assert.equal(order.items[0].paid, undefined);
    const paidSplit = order.items.find((item) => item.id === `${pizza.id}-paid-${itemsAttempt.paymentAttemptId}`);
    assert.equal(paidSplit.paid, true); assert.equal(paidSplit.quantity, 1); assert.equal(paidSplit.price, 12);
    assert.equal(order.items[2].paid, true);
    r = await request('POST', `/payment-attempts/${itemsAttempt.paymentAttemptId}/result`, waiter, { code: '0', atk: 'atk-items-1' });
    assert.equal(r.body.alreadyApplied, true); assert.equal(r.body.paymentType, 'items'); assert.equal(state.orders.find((candidate) => candidate.id === orderId).paymentLog.length, 1);
    scenario('divisão por itens/convidado: valor do servidor, item pago separado e reenvio idempotente');

    // Itens mudaram entre a cobrança e o resultado: dinheiro registrado como parcial
    r = await request('POST', '/payment-attempts', waiter, { orderId, paymentMethod: 'PIX', items: { [fritas.id]: 1 }, payerName: 'Duda' }, { 'idempotency-key': 'items-duda-0001' });
    assert.equal(r.status, 201); assert.equal(r.body.amountCents, 2000);
    const changedAttempt = r.body;
    state.orders.find((candidate) => candidate.id === orderId).items[4].paid = true;
    r = await request('POST', `/payment-attempts/${changedAttempt.paymentAttemptId}/result`, waiter, { code: '0', atk: 'atk-items-2' });
    assert.equal(r.status, 200); assert.equal(r.body.paymentType, 'partial'); assert.equal(r.body.itemsReconciliation, 'ITEMS_CHANGED_RECORDED_AS_PARTIAL');
    order = state.orders.find((candidate) => candidate.id === orderId);
    assert.equal(order.paymentLog[1].type, 'partial'); assert.equal(order.paymentLog[1].payer, 'Duda');
    order.items[4].paid = false;
    scenario('itens alterados depois da cobrança viram pagamento parcial sinalizado');

    // Cancelar item: bloqueado com pagamento parcial (regra do remove_item)
    r = await request('POST', `/orders/${orderId}/items/${lanche.id}/cancel`, waiter, { requestId: 'cancel-blocked-01' });
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_ITEM_CANCEL_PARTIAL_PAYMENT');
    r = await request('POST', '/orders', waiter, { kind: 'table', targetId: '3', requestId: 'req-mesa3-0001', items: [{ menuItemId: 'fritas', quantity: 3 }, { menuItemId: 'coca' }] });
    assert.equal(r.status, 201);
    const order3 = r.body.orderId;
    const [fritas3, coca3] = state.orders.find((candidate) => candidate.id === order3).items;
    state.pizzariaConfig.waiterCanCancelItem = false;
    r = await request('POST', `/orders/${order3}/items/${fritas3.id}/cancel`, waiter, { requestId: 'cancel-off-0001' });
    assert.equal(r.status, 403); assert.equal(r.body.error, 'STONE_ITEM_CANCEL_DISABLED');
    state.pizzariaConfig.waiterCanCancelItem = true;
    r = await request('POST', `/orders/${order3}/items/${fritas3.id}/cancel`, waiter, { requestId: 'cancel-0001', quantity: 4 });
    assert.equal(r.status, 400);
    r = await request('POST', `/orders/${order3}/items/${fritas3.id}/cancel`, waiter, { requestId: 'cancel-0002', quantity: 1, reason: 'cliente desistiu' });
    assert.equal(r.status, 200); assert.equal(r.body.released, false); assert.equal(r.body.detail.amount, 40 + 14);
    let o3 = state.orders.find((candidate) => candidate.id === order3);
    assert.equal(o3.items[0].quantity, 2); assert.equal(o3.items[0].price, 40);
    const removedSplit = o3.items.find((item) => item.id === `${fritas3.id}-cancel-cancel-0002`);
    assert.equal(removedSplit.removed, true); assert.equal(removedSplit.removedBy, 'Garçom Teste'); assert.equal(removedSplit.removalReason, 'cliente desistiu');
    r = await request('POST', `/orders/${order3}/items/${fritas3.id}/cancel`, waiter, { requestId: 'cancel-0002', quantity: 1 });
    assert.equal(r.status, 200); assert.equal(r.body.alreadyApplied, true); assert.equal(state.orders.find((candidate) => candidate.id === order3).items.length, 3);
    assert.equal(calls.removed.length, 1);
    r = await request('POST', `/orders/${order3}/items/${fritas3.id}/cancel`, waiter, { requestId: 'cancel-0003' });
    assert.equal(r.status, 200);
    r = await request('POST', `/orders/${order3}/items/${coca3.id}/cancel`, waiter, { requestId: 'cancel-0004' });
    assert.equal(r.status, 200); assert.equal(r.body.released, true);
    o3 = state.orders.find((candidate) => candidate.id === order3);
    assert.equal(o3.status, 'finalizada'); assert.equal(o3.forceReleased, true);
    assert.equal(state.tables[2].status, 'free'); assert.equal(state.tables[2].currentOrder, null);
    assert.equal(r.body.detail.status, 'free'); assert.equal(calls.removed[2].released, true);
    scenario('cancelar item: permissão, quantidade parcial, idempotência e auto-liberação da mesa');

    // Entregador: todas as entregas, cobrança só no cartão e confirmação de entrega
    r = await request('GET', '/deliveries', rider);
    assert.equal(r.status, 200); assert.equal(r.body.items.length, 3);
    r = await request('POST', `/deliveries/${UUID_1}/delivered`, rider, {});
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_DELIVERY_PAYMENT_PENDING');
    r = await request('POST', `/deliveries/${UUID_3}/delivered`, rider, {});
    assert.equal(r.status, 409); assert.equal(r.body.error, 'STONE_DELIVERY_STATUS_INVALID');
    r = await request('POST', `/deliveries/${UUID_2}/delivered`, rider, {});
    assert.equal(r.status, 200); assert.equal(r.body.orderId, 'd-cash'); assert.equal(r.body.alreadyDelivered, false);
    assert.deepEqual(calls.external, [{ orderId: 'd-cash', status: 'finalizada' }]);
    r = await request('POST', `/deliveries/${UUID_2}/delivered`, rider, {});
    assert.equal(r.status, 200); assert.equal(r.body.alreadyDelivered, true); assert.equal(calls.external.length, 1);
    r = await request('POST', '/deliveries/nao-uuid/delivered', rider, {}); assert.equal(r.status, 400);
    r = await request('POST', `/deliveries/${UUID_2}/delivered`, waiter, {}); assert.equal(r.status, 403);
    r = await request('POST', '/payment-attempts', rider, { orderId: 'd-card', paymentMethod: 'CREDIT', items: { x: 1 } }, { 'idempotency-key': 'rider-items-0001' });
    assert.equal(r.status, 400);
    r = await request('POST', '/payment-attempts', rider, { orderId: 'd-card', paymentMethod: 'CREDIT' }, { 'idempotency-key': 'rider-card-0001' });
    assert.equal(r.status, 201);
    r = await request('POST', `/payment-attempts/${r.body.paymentAttemptId}/result`, rider, { code: '0', atk: 'atk-rider-1' });
    assert.equal(r.status, 200);
    r = await request('POST', `/deliveries/${UUID_1}/delivered`, rider, {});
    assert.equal(r.status, 200);
    scenario('entregador: lista todas as entregas, cobra cartão e confirma a entrega');

    for (const name of passed) console.log(`PASS ${name}`);
    console.log(`test-stone-terminal-v2: ok (${passed.length} cenários)`);
  } finally { server.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
