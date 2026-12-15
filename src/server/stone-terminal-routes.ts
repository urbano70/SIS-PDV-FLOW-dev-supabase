import type { Express, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { normalizeActivationInput, StoneTerminalStore } from './stone-terminal-store.ts';

type TerminalState = {
  pizzariaConfig?: Record<string, any> | null;
  establishmentName?: string | null;
  printerConfig?: Record<string, any> | null;
  establishmentBranding?: Record<string, any> | null;
  tables?: any[];
  comandas?: any[];
  orders?: any[];
};

export type StoneTerminalRoutesDeps = {
  store: StoneTerminalStore;
  loadTenantIfNeeded: (tenantId: string) => Promise<void>;
  reloadTenantIfNeeded?: (tenantId: string) => Promise<void>;
  getState: (tenantId: string) => TerminalState;
  authenticateUser?: (tenantId: string, pin: string) => Promise<{
    userId: string;
    name: string;
    role: 'waiter' | 'delivery';
    permissions: string[];
    workItems?: any[];
  } | null>;
  authorizeAdmin?: (req: Request, res: Response, tenantId: string) => Promise<{ userId: string } | null>;
};

const bearer = (req: Request): string | null => {
  const value = req.header('authorization') || '';
  const match = value.match(/^Bearer\s+([^\s]+)$/i);
  return match?.[1] || null;
};

const publicError = (error: unknown): { status: number; code: string } => {
  const code = error instanceof Error ? error.message : '';
  if (code === 'STONE_ACTIVATION_TOKEN_INVALID' || code === 'STONE_ACTIVATION_TOKEN_NOT_FOUND' || code === 'STONE_ACTIVATION_TOKEN_EXPIRED' || code === 'STONE_ACTIVATION_TOKEN_REVOKED' || code === 'STONE_ACTIVATION_TOKEN_ALREADY_USED') {
    return { status: 401, code };
  }
  if (code === 'STONE_TERMINAL_INPUT_INVALID') return { status: 400, code };
  if (code === 'STONE_TERMINAL_STORAGE_UNAVAILABLE') return { status: 503, code };
  if (code === 'STONE_PAYMENT_ATTEMPT_INPUT_INVALID') return { status: 400, code };
  if (code === 'STONE_WORK_ITEM_UNAVAILABLE') return { status: 404, code };
  return { status: 503, code: 'STONE_TERMINAL_STORAGE_UNAVAILABLE' };
};

const safeTable = (row: any) => ({
  id: String(row?.id ?? ''),
  name: String(row?.name ?? row?.label ?? `Mesa ${row?.id ?? ''}`),
  active: row?.active !== false,
  status: String(row?.status ?? 'free'),
});

const safeCommand = (row: any) => ({
  id: String(row?.id ?? ''),
  name: String(row?.name ?? row?.label ?? `Comanda ${row?.id ?? ''}`),
  active: row?.active !== false,
  status: String(row?.status ?? 'free'),
});

const orderBalance = (order: any): number => {
  const itemsTotal = (Array.isArray(order?.items) ? order.items : [])
    .filter((item: any) => !item?.removed)
    .reduce((sum: number, item: any) => sum + (Number(item?.price) || 0), 0);
  const discount = Number(order?.discount) || 0;
  const total = order?.discountType === 'percentage'
    ? itemsTotal * (1 - discount / 100)
    : Math.max(0, itemsTotal - discount);
  const paid = (Array.isArray(order?.paymentLog) ? order.paymentLog : [])
    .reduce((sum: number, payment: any) => sum + (Number(payment?.amount) || 0), 0);
  return Math.max(0, Math.round((total - paid) * 100) / 100);
};

const workItemsFor = (state: TerminalState, user: { userId: string; role: 'waiter' | 'delivery' }): any[] => {
  const orders = Array.isArray(state.orders) ? state.orders : [];
  return orders.filter((order: any) => {
    if (['finalizada', 'paid', 'cancelada', 'cancelled'].includes(String(order?.status))) return false;
    if (orderBalance(order) <= 0) return false;
    if (user.role === 'waiter') return true;
    const assigned = [order?.deliveryId, order?.deliveryPersonId, order?.assignedDeliveryId, order?.entregadorId]
      .filter((value) => value !== undefined && value !== null).map(String);
    return assigned.includes(String(user.userId));
  }).map((order: any) => ({
    orderId: String(order.id),
    tableId: order.tableId === undefined || order.tableId === null ? null : String(order.tableId),
    isComanda: order.isComanda === true,
    customerName: typeof order.customerName === 'string' ? order.customerName.slice(0, 120) : null,
    address: typeof order.address === 'string' ? order.address.slice(0, 240) : null,
    amount: orderBalance(order),
    currency: 'BRL',
  }));
};

const activeOrderForTable = (state: TerminalState, tableId: string, user: { userId: string; role: 'waiter' | 'delivery' }): any | null => {
  const orders = Array.isArray(state.orders) ? state.orders : [];
  return orders.find((order: any) => {
    if (String(order?.tableId ?? '') !== tableId) return false;
    if (!workItemsFor({ orders: [order] }, user).length) return false;
    return true;
  }) || null;
};

const waiterNameFor = (table: any, order: any): string | null => firstMeaningfulText(
  order?.waiterName,
  order?.garcomName,
  order?.waiter,
  order?.serverName,
  table?.waiterName,
  table?.garcomName,
);

const waiterIdFor = (table: any, order: any): string | null => {
  const value = order?.waiterId ?? order?.garcomId ?? order?.serverId ?? table?.waiterId ?? table?.garcomId;
  return value === undefined || value === null || String(value).trim() === '' ? null : String(value);
};

const tableItemsCount = (order: any): number => (Array.isArray(order?.items) ? order.items : [])
  .filter((item: any) => !item?.removed)
  .reduce((sum: number, item: any) => sum + Math.max(1, Number(item?.quantity ?? item?.qty) || 1), 0);

const tablesFor = (state: TerminalState, user: { userId: string; role: 'waiter' | 'delivery' }): any[] => {
  const configuredTables = Array.isArray(state.tables) ? state.tables : [];
  return configuredTables.map((table: any) => {
    const tableId = String(table?.id ?? table?.tableId ?? '');
    const order = tableId ? activeOrderForTable(state, tableId, user) : null;
    const occupied = Boolean(order);
    return {
      id: tableId,
      name: String(table?.name ?? table?.label ?? `Mesa ${tableId}`),
      number: table?.number ?? table?.tableNumber ?? null,
      status: occupied ? 'occupied' : 'free',
      waiterId: waiterIdFor(table, order),
      waiterName: waiterNameFor(table, order),
      orderId: occupied ? String(order.id) : null,
      itemsCount: occupied ? tableItemsCount(order) : 0,
      amount: occupied ? orderBalance(order) : 0,
      currency: 'BRL',
    };
  }).filter((table: any) => table.id);
};

const firstMeaningfulText = (...values: unknown[]): string | null => {
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const text = value.trim();
    if (text) return text;
  }
  return null;
};

const companyNameFor = (state: TerminalState, fallback: string): string => {
  const config = state.pizzariaConfig || {};
  const printer = state.printerConfig || {};
  const branding = state.establishmentBranding || {};
  return firstMeaningfulText(
    state.establishmentName,
    config.establishmentName,
    config.establishment_name,
    config.companyName,
    config.company_name,
    config.restaurantName,
    config.name,
    printer.establishmentName,
    printer.establishment_name,
    printer.companyName,
    branding.establishmentName,
    branding.establishment_name,
    branding.companyName,
  ) || fallback;
};

export function registerStoneTerminalRoutes(app: Express, deps: StoneTerminalRoutesDeps): void {
  app.post('/api/stone-terminals/activation-tokens', async (req, res) => {
    const tenantId = typeof req.body?.tenantId === 'string' ? req.body.tenantId.trim() : '';
    const ttlMinutes = Number(req.body?.ttlMinutes ?? 30);
    if (!tenantId || !Number.isInteger(ttlMinutes) || ttlMinutes < 5 || ttlMinutes > 1440) {
      return res.status(400).json({ error: 'STONE_ACTIVATION_TOKEN_INPUT_INVALID' });
    }
    if (!deps.authorizeAdmin) return res.status(503).json({ error: 'STONE_ADMIN_AUTH_UNAVAILABLE' });
    const authorization = await deps.authorizeAdmin(req, res, tenantId);
    if (!authorization) return;
    try {
      const token = await deps.store.createActivationToken({ tenantId, ttlMinutes, createdBy: authorization.userId });
      return res.status(201).json({
        activationToken: token.activationToken,
        activationUrl: `https://fechaconta.app/stone-activation?token=${encodeURIComponent(token.activationToken)}`,
        tenantId: token.tenantId,
        expiresAt: token.expiresAt,
        singleUse: true,
      });
    } catch (error) {
      const failure = publicError(error);
      return res.status(failure.status).json({ error: failure.code });
    }
  });

  app.post('/api/stone-terminals/activate', async (req, res) => {
    try {
      const activation = await deps.store.activate(normalizeActivationInput(req.body));
      await (deps.reloadTenantIfNeeded || deps.loadTenantIfNeeded)(activation.tenantId);
      const state = deps.getState(activation.tenantId);
      return res.status(200).json({
        activated: true,
        terminalId: activation.terminalId,
        companyId: activation.companyId,
        companyName: companyNameFor(state, activation.tenantId),
        terminalSessionToken: activation.terminalSessionToken,
        expiresAt: activation.expiresAt,
      });
    } catch (error) {
      const failure = publicError(error);
      return res.status(failure.status).json({ activated: false, error: failure.code });
    }
  });

  app.get('/api/stone-terminals/me', async (req, res) => {
    const rawSession = bearer(req);
    if (!rawSession) return res.status(401).json({ error: 'STONE_TERMINAL_SESSION_REQUIRED' });
    try {
      const session = await deps.store.getSession(rawSession);
      if (!session) return res.status(401).json({ error: 'STONE_TERMINAL_SESSION_INVALID' });
      await deps.loadTenantIfNeeded(session.tenantId);
      const state = deps.getState(session.tenantId);
      const config = state.pizzariaConfig || {};
      return res.json({
        companyId: session.tenantId,
        companyName: companyNameFor(state, session.tenantId),
        terminalId: session.terminalId,
        tables: (state.tables || []).map(safeTable).filter((row) => row.id),
        commands: (state.comandas || []).map(safeCommand).filter((row) => row.id),
        paymentMethods: ['CREDIT', 'DEBIT', 'PIX'],
        features: {
          tablePayments: config.waiterCanPay !== false,
          deliveryPayments: config.deliveryPayments !== false,
        },
        expiresAt: session.expiresAt,
      });
    } catch (error) {
      const failure = publicError(error);
      return res.status(failure.status).json({ error: failure.code });
    }
  });

  app.post('/api/stone-terminals/login', async (req, res) => {
    const rawSession = bearer(req);
    if (!rawSession) return res.status(401).json({ authenticated: false, error: 'STONE_TERMINAL_SESSION_REQUIRED' });
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!/^\d{4}$/.test(pin)) {
      return res.status(400).json({ authenticated: false, error: 'STONE_TERMINAL_PIN_INVALID' });
    }
    if (!deps.authenticateUser) {
      return res.status(503).json({ authenticated: false, error: 'STONE_TERMINAL_LOGIN_UNAVAILABLE' });
    }
    try {
      const session = await deps.store.getSession(rawSession);
      if (!session) return res.status(401).json({ authenticated: false, error: 'STONE_TERMINAL_SESSION_INVALID' });
      const user = await deps.authenticateUser(session.tenantId, pin);
      if (!user) return res.status(401).json({ authenticated: false, error: 'STONE_TERMINAL_USER_INVALID' });
      const workItems = workItemsFor(deps.getState(session.tenantId), user);
      const userSession = await deps.store.createUserSession(rawSession, user.userId, user.role);
      return res.json({ authenticated: true, ...user, userSessionToken: userSession.userSessionToken, userSessionExpiresAt: userSession.expiresAt, workItems });
    } catch (error) {
      const failure = publicError(error);
      return res.status(failure.status).json({ authenticated: false, error: failure.code });
    }
  });

  app.post('/api/stone-terminals/payment-attempts', async (req, res) => {
    const rawUserSession = bearer(req);
    if (!rawUserSession) return res.status(401).json({ error: 'STONE_USER_SESSION_REQUIRED' });
    const paymentMethod = typeof req.body?.paymentMethod === 'string' ? req.body.paymentMethod.trim().toUpperCase() : '';
    const orderId = typeof req.body?.orderId === 'string' || typeof req.body?.orderId === 'number' ? String(req.body.orderId).trim() : '';
    const idempotencyKey = String(req.header('Idempotency-Key') || req.body?.idempotencyKey || randomUUID()).trim();
    if (!orderId || !['CREDIT', 'DEBIT', 'PIX'].includes(paymentMethod) || !idempotencyKey || idempotencyKey.length > 160) {
      return res.status(400).json({ error: 'STONE_PAYMENT_ATTEMPT_INPUT_INVALID' });
    }
    try {
      const userSession = await deps.store.getUserSession(rawUserSession);
      if (!userSession) return res.status(401).json({ error: 'STONE_USER_SESSION_INVALID' });
      if (userSession.role !== 'waiter') return res.status(403).json({ error: 'STONE_WAITER_ROLE_REQUIRED' });
      await deps.loadTenantIfNeeded(userSession.tenantId);
      const order = (deps.getState(userSession.tenantId).orders || []).find((candidate: any) => String(candidate?.id) === orderId);
      if (!order || !workItemsFor({ orders: [order] }, userSession).length) {
        return res.status(404).json({ error: 'STONE_WORK_ITEM_UNAVAILABLE' });
      }
      const amount = orderBalance(order);
      if (amount <= 0) return res.status(409).json({ error: 'STONE_PAYMENT_ALREADY_SETTLED' });
      const attempt = await deps.store.createPaymentAttempt({
        tenantId: userSession.tenantId,
        terminalId: userSession.terminalId,
        userId: userSession.userId,
        orderId,
        amount,
        paymentMethod: paymentMethod as 'CREDIT' | 'DEBIT' | 'PIX',
        idempotencyKey,
      });
      return res.status(201).json({
        paymentAttemptId: attempt.paymentAttemptId,
        orderId: attempt.orderId,
        amount: attempt.amount,
        amountCents: Math.round(attempt.amount * 100),
        currency: 'BRL',
        paymentMethod: attempt.paymentMethod,
        status: attempt.status,
        idempotencyKey: attempt.idempotencyKey,
        createdAt: attempt.createdAt,
      });
    } catch (error) {
      const failure = publicError(error);
      return res.status(failure.status).json({ error: failure.code });
    }
  });

  app.get('/api/stone-terminals/work-items', async (req, res) => {
    const rawUserSession = bearer(req);
    if (!rawUserSession) return res.status(401).json({ error: 'STONE_USER_SESSION_REQUIRED' });
    try {
      const userSession = await deps.store.getUserSession(rawUserSession);
      if (!userSession) return res.status(401).json({ error: 'STONE_USER_SESSION_INVALID' });
      if (userSession.role !== 'waiter') return res.status(403).json({ error: 'STONE_WAITER_ROLE_REQUIRED' });
      await deps.loadTenantIfNeeded(userSession.tenantId);
      return res.json({ role: userSession.role, items: workItemsFor(deps.getState(userSession.tenantId), userSession) });
    } catch (error) {
      const failure = publicError(error);
      return res.status(failure.status).json({ error: failure.code });
    }
  });

  app.get('/api/stone-terminals/tables', async (req, res) => {
    const rawUserSession = bearer(req);
    if (!rawUserSession) return res.status(401).json({ error: 'STONE_USER_SESSION_REQUIRED' });
    try {
      const userSession = await deps.store.getUserSession(rawUserSession);
      if (!userSession) return res.status(401).json({ error: 'STONE_USER_SESSION_INVALID' });
      if (userSession.role !== 'waiter') return res.status(403).json({ error: 'STONE_WAITER_ROLE_REQUIRED' });
      await deps.loadTenantIfNeeded(userSession.tenantId);
      const tables = tablesFor(deps.getState(userSession.tenantId), userSession);
      const occupied = tables.filter((table) => table.status === 'occupied').length;
      return res.json({
        role: userSession.role,
        tables,
        summary: {
          total: tables.length,
          occupied,
          free: Math.max(0, tables.length - occupied),
        },
      });
    } catch (error) {
      const failure = publicError(error);
      return res.status(failure.status).json({ error: failure.code });
    }
  });

  app.get('/api/stone-terminals/work-items/:orderId', async (req, res) => {
    const rawUserSession = bearer(req);
    if (!rawUserSession) return res.status(401).json({ error: 'STONE_USER_SESSION_REQUIRED' });
    try {
      const userSession = await deps.store.getUserSession(rawUserSession);
      if (!userSession) return res.status(401).json({ error: 'STONE_USER_SESSION_INVALID' });
      if (userSession.role !== 'waiter') return res.status(403).json({ error: 'STONE_WAITER_ROLE_REQUIRED' });
      await deps.loadTenantIfNeeded(userSession.tenantId);
      const order = (deps.getState(userSession.tenantId).orders || []).find((candidate: any) => String(candidate?.id) === String(req.params.orderId));
      if (!order || !workItemsFor({ orders: [order] }, userSession).length) return res.status(404).json({ error: 'STONE_WORK_ITEM_UNAVAILABLE' });
      return res.json({ order: { id: String(order.id), tableId: order.tableId ?? null, isComanda: order.isComanda === true, items: (order.items || []).filter((item: any) => !item?.removed).map((item: any) => ({ id: String(item.id), name: String(item.name || 'Item'), quantity: Number(item.quantity) || 1, price: Number(item.price) || 0 })), amount: orderBalance(order), currency: 'BRL' } });
    } catch (error) {
      const failure = publicError(error);
      return res.status(failure.status).json({ error: failure.code });
    }
  });
}
