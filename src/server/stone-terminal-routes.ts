import type { Express, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import {
  normalizeActivationInput,
  type StonePaymentAttempt,
  type StonePaymentMethod,
  type StoneTerminalStore,
  type StoneUserSession,
} from './stone-terminal-store.ts';
import {
  TerminalCommandError,
  normalizeAlertAck,
  normalizeRequestId,
  normalizeSelectedItems,
  orderDetailView,
  orderTotals,
  paymentRequestId,
  priceSelectedItems,
  priceTerminalItems,
  round2,
  salonEntityDetail,
  salonList,
  stageItemCancel,
  stageItemDelivery,
  stageItemGuest,
  stageOrderGuests,
  stageTerminalOrder,
  stageTerminalPayment,
  terminalAlerts,
  terminalMenu,
  type SalonKind,
} from './stone-terminal-domain.ts';
import type { StoneTerminalDeliveryPort } from './stone-terminal-delivery.ts';

type TerminalState = {
  pizzariaConfig?: Record<string, any> | null;
  establishmentName?: string | null;
  printerConfig?: Record<string, any> | null;
  establishmentBranding?: Record<string, any> | null;
  tables?: any[];
  comandas?: any[];
  orders?: any[];
  waiters?: any[];
  menu?: any[];
  isCashRegisterOpen?: boolean;
  dailyCounter?: number;
  lastOrderDate?: string;
  pizzaSizes?: any[];
  pizzaFlavors?: any[];
  pizzaCrusts?: any[];
};

type TerminalUser = {
  userId: string;
  name: string;
  role: 'waiter' | 'delivery';
  permissions: string[];
  workItems?: any[];
};

/**
 * Mutations of orders/tables go through the same per-tenant command queue,
 * durable commit and broadcasts used by the Socket.IO commands. server.ts
 * implements this port; the socket handlers themselves are not changed.
 */
export type StoneTerminalCommandPort = {
  run<T>(tenantId: string, operation: () => Promise<T>): Promise<T>;
  /** commitCriticalOrderState → replaceStagedOrderState → update_* broadcasts. */
  commitOrder(tenantId: string, staged: { order: any; tables?: any[]; comandas?: any[] }): Promise<void>;
  /** Kitchen/KDS event, sector printing through the Dashboard, stock and client session. */
  onItemsLaunched(tenantId: string, order: any, newItems: any[]): void;
  /** Daily order counter after a new order is durable. */
  onOrderCreated(tenantId: string, counter: { dailyCounter: number; lastOrderDate: string }): void;
  /** Audit and client-session invalidation after a durable payment. */
  onPaymentApplied(tenantId: string, input: { order: any; payment: any; closed: boolean; tables: any[]; comandas: any[]; operatorName: string }): void;
  /** Audit (`item_removed` / auto-liberação) after a durable item cancel. */
  onItemRemoved?(tenantId: string, input: { order: any; actorName: string; reason: string; itemName: string; quantity: number; released: boolean; tables: any[]; comandas: any[] }): void;
  /** Records the OK of an alert and relays `alert:ack` to the web waiter app and Dashboard. */
  onAlertAck?(tenantId: string, input: { alertId: string; tableId: string; isComanda: boolean; actorName: string }): void;
  /** In-memory status of a PDV order changed by the delivery module (already durable there). */
  onExternalOrderStatus?(tenantId: string, input: { orderId: string; status: string }): void;
};

export type StoneTerminalRoutesDeps = {
  store: StoneTerminalStore;
  /** O fluxo SDK/Deeplink fica preservado para arquivo/homologação, mas não opera por padrão. */
  sdkPaymentsEnabled?: boolean;
  loadTenantIfNeeded: (tenantId: string) => Promise<void>;
  reloadTenantIfNeeded?: (tenantId: string) => Promise<void>;
  getState: (tenantId: string) => TerminalState;
  /** Waiter PIN lookup. Returns 'AMBIGUOUS' when the PIN matches more than one waiter. */
  authenticateUser?: (tenantId: string, pin: string, role?: 'waiter' | 'delivery') => Promise<TerminalUser | 'AMBIGUOUS' | null>;
  authorizeAdmin?: (req: Request, res: Response, tenantId: string) => Promise<{ userId: string } | null>;
  commands?: StoneTerminalCommandPort;
  delivery?: StoneTerminalDeliveryPort | null;
  getWaiterCalls?: (tenantId: string) => Array<{ tableId: number | string; timestamp: number }>;
  /** OKs of alerts (alertId → epoch ms), shared with the socket `alert:ack`. */
  getAlertAcks?: (tenantId: string) => ReadonlyMap<string, number>;
  isReservedItem?: (item: any, tenantId: string) => boolean;
  now?: () => number;
};

/** Another CREATED attempt for the same order blocks a new one during this window. */
const OPEN_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

const sdkPaymentsEnabled = (deps: StoneTerminalRoutesDeps): boolean => deps.sdkPaymentsEnabled !== false;

const rejectSuspendedSdkPayments = (deps: StoneTerminalRoutesDeps, res: Response): boolean => {
  if (sdkPaymentsEnabled(deps)) return false;
  res.status(410).json({ error: 'STONE_SDK_PAYMENT_SUSPENDED' });
  return true;
};

const bearer = (req: Request): string | null => {
  const value = req.header('authorization') || '';
  const match = value.match(/^Bearer\s+([^\s]+)$/i);
  return match?.[1] || null;
};

const PUBLIC_ERRORS: Record<string, number> = {
  STONE_ACTIVATION_TOKEN_INVALID: 401,
  STONE_ACTIVATION_TOKEN_NOT_FOUND: 401,
  STONE_ACTIVATION_TOKEN_EXPIRED: 401,
  STONE_ACTIVATION_TOKEN_REVOKED: 401,
  STONE_ACTIVATION_TOKEN_ALREADY_USED: 401,
  STONE_TERMINAL_INPUT_INVALID: 400,
  STONE_TERMINAL_STORAGE_UNAVAILABLE: 503,
  STONE_PAYMENT_ATTEMPT_INPUT_INVALID: 400,
  STONE_WORK_ITEM_UNAVAILABLE: 404,
  STONE_PAYMENT_ATTEMPT_IDEMPOTENCY_CONFLICT: 409,
  STONE_PAYMENT_TRANSACTION_DUPLICATED: 409,
  STONE_PAYMENT_ATTEMPT_NOT_FOUND: 404,
  STONE_DELIVERY_UNAVAILABLE: 503,
};

const publicError = (error: unknown): { status: number; code: string; message?: string; details?: Record<string, unknown> } => {
  if (error instanceof TerminalCommandError) {
    return { status: error.status, code: error.code, message: error.message, details: error.details };
  }
  const code = error instanceof Error ? error.message : '';
  if (PUBLIC_ERRORS[code]) return { status: PUBLIC_ERRORS[code], code };
  return { status: 503, code: 'STONE_TERMINAL_STORAGE_UNAVAILABLE' };
};

const sendError = (res: Response, error: unknown, extra: Record<string, unknown> = {}) => {
  const failure = publicError(error);
  return res.status(failure.status).json({
    ...extra,
    error: failure.code,
    ...(failure.message ? { message: failure.message } : {}),
    ...(failure.details ? { details: failure.details } : {}),
  });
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

const CLOSED_ORDER_STATUSES = ['finalizada', 'paid', 'cancelada', 'cancelled'];

/** Salon orders with an open balance (waiter profile). */
const waiterWorkItems = (state: TerminalState): any[] => {
  const orders = Array.isArray(state.orders) ? state.orders : [];
  return orders.filter((order: any) => !CLOSED_ORDER_STATUSES.includes(String(order?.status)) && orderTotals(order).balance > 0)
    .map((order: any) => ({
      orderId: String(order.id),
      tableId: order.tableId === undefined || order.tableId === null ? null : String(order.tableId),
      isComanda: order.isComanda === true,
      customerName: typeof order.customerName === 'string' ? order.customerName.slice(0, 120) : null,
      address: typeof order.address === 'string' ? order.address.slice(0, 240) : null,
      amount: orderTotals(order).balance,
      currency: 'BRL',
    }));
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

const activeWaiter = (state: TerminalState, userId: string): any | null => {
  const waiters = Array.isArray(state.waiters) ? state.waiters : [];
  const waiter = waiters.find((candidate: any) => String(candidate?.id) === userId);
  return waiter && waiter.status === 'approved' ? waiter : null;
};

const attemptView = (attempt: StonePaymentAttempt) => ({
  paymentAttemptId: attempt.paymentAttemptId,
  orderId: attempt.orderId,
  kind: attempt.kind,
  deliveryOrderId: attempt.deliveryOrderId,
  amount: attempt.amount,
  amountCents: attempt.amountCents,
  currency: 'BRL',
  paymentMethod: attempt.paymentMethod,
  installments: attempt.installments,
  status: attempt.status,
  idempotencyKey: attempt.idempotencyKey,
  stoneOrderReference: attempt.stoneOrderReference,
  selectedItems: attempt.selectedItems || null,
  payerName: attempt.payerName || null,
  createdAt: attempt.createdAt,
});

const parseAmountCents = (body: any): number | null => {
  if (body?.amountCents !== undefined && body?.amountCents !== null && body?.amountCents !== '') {
    const cents = Number(body.amountCents);
    return Number.isInteger(cents) ? cents : NaN;
  }
  if (body?.amount !== undefined && body?.amount !== null && body?.amount !== '') {
    const amount = Number(body.amount);
    return Number.isFinite(amount) ? Math.round(amount * 100) : NaN;
  }
  return null;
};

const optionalString = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const result = String(value).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return result ? result.slice(0, max) : null;
};

export function registerStoneTerminalRoutes(app: Express, deps: StoneTerminalRoutesDeps): void {
  const now = deps.now || (() => Date.now());

  const requireUserSession = async (req: Request, res: Response, roles: Array<'waiter' | 'delivery'>): Promise<StoneUserSession | null> => {
    const rawUserSession = bearer(req);
    if (!rawUserSession) {
      res.status(401).json({ error: 'STONE_USER_SESSION_REQUIRED' });
      return null;
    }
    const userSession = await deps.store.getUserSession(rawUserSession);
    if (!userSession) {
      res.status(401).json({ error: 'STONE_USER_SESSION_INVALID' });
      return null;
    }
    if (!roles.includes(userSession.role)) {
      res.status(403).json({ error: roles.length === 1 && roles[0] === 'delivery' ? 'STONE_DELIVERY_ROLE_REQUIRED' : 'STONE_WAITER_ROLE_REQUIRED' });
      return null;
    }
    await deps.loadTenantIfNeeded(userSession.tenantId);
    return userSession;
  };

  const requireCommands = (res: Response): StoneTerminalCommandPort | null => {
    if (!deps.commands) {
      res.status(503).json({ error: 'STONE_TERMINAL_COMMANDS_UNAVAILABLE' });
      return null;
    }
    return deps.commands;
  };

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
      return sendError(res, error);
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
      return sendError(res, error, { activated: false });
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
        roles: deps.delivery ? ['waiter', 'delivery'] : ['waiter'],
        features: {
          tablePayments: config.waiterCanPay !== false,
          deliveryPayments: Boolean(deps.delivery) && config.deliveryPayments !== false,
          commandsEnabled: config.comandasEnabled === true,
          cashRegisterOpen: state.isCashRegisterOpen !== false,
          launchItems: Boolean(deps.commands),
        },
        expiresAt: session.expiresAt,
      });
    } catch (error) {
      return sendError(res, error);
    }
  });

  app.post('/api/stone-terminals/login', async (req, res) => {
    const rawSession = bearer(req);
    if (!rawSession) return res.status(401).json({ authenticated: false, error: 'STONE_TERMINAL_SESSION_REQUIRED' });
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!/^\d{4}$/.test(pin)) {
      return res.status(400).json({ authenticated: false, error: 'STONE_TERMINAL_PIN_INVALID' });
    }
    const rawRole = req.body?.role === undefined || req.body?.role === null || req.body?.role === '' ? 'waiter' : req.body.role;
    if (rawRole !== 'waiter' && rawRole !== 'delivery') {
      return res.status(400).json({ authenticated: false, error: 'STONE_TERMINAL_ROLE_INVALID' });
    }
    const role: 'waiter' | 'delivery' = rawRole;
    try {
      const session = await deps.store.getSession(rawSession);
      if (!session) return res.status(401).json({ authenticated: false, error: 'STONE_TERMINAL_SESSION_INVALID' });
      let user: TerminalUser | null = null;
      let workItems: any[] = [];
      if (role === 'delivery') {
        if (!deps.delivery) return res.status(503).json({ authenticated: false, error: 'STONE_DELIVERY_UNAVAILABLE' });
        const riders = await deps.delivery.findRidersByPin(session.tenantId, pin);
        if (riders.length > 1) {
          return res.status(409).json({ authenticated: false, error: 'STONE_TERMINAL_PIN_AMBIGUOUS', message: 'Este PIN está repetido no cadastro de entregadores. Peça ao gerente para corrigir.' });
        }
        if (riders.length === 1) {
          user = { userId: riders[0].id, name: riders[0].name, role: 'delivery', permissions: ['receive_payment', 'delivery_payment'] };
          workItems = await deps.delivery.listRiderDeliveries(session.tenantId, riders[0].id);
        }
      } else {
        if (!deps.authenticateUser) {
          return res.status(503).json({ authenticated: false, error: 'STONE_TERMINAL_LOGIN_UNAVAILABLE' });
        }
        const result = await deps.authenticateUser(session.tenantId, pin, 'waiter');
        if (result === 'AMBIGUOUS') {
          return res.status(409).json({ authenticated: false, error: 'STONE_TERMINAL_PIN_AMBIGUOUS', message: 'Este PIN está repetido no cadastro de garçons. Peça ao gerente para corrigir.' });
        }
        if (result && result.role === 'waiter') {
          user = result;
          workItems = waiterWorkItems(deps.getState(session.tenantId));
        }
      }
      if (!user) {
        return res.status(401).json({
          authenticated: false,
          error: 'STONE_TERMINAL_USER_INVALID',
          message: role === 'delivery' ? 'PIN inválido para entregador.' : 'PIN inválido para garçom.',
        });
      }
      const userSession = await deps.store.createUserSession(rawSession, user.userId, user.role);
      const { workItems: _ignored, ...safeUser } = user;
      return res.json({ authenticated: true, ...safeUser, userSessionToken: userSession.userSessionToken, userSessionExpiresAt: userSession.expiresAt, workItems });
    } catch (error) {
      return sendError(res, error, { authenticated: false });
    }
  });

  // ── Garçom: salão ────────────────────────────────────────────────────────

  app.get('/api/stone-terminals/work-items', async (req, res) => {
    try {
      const userSession = await requireUserSession(req, res, ['waiter']);
      if (!userSession) return;
      return res.json({ role: userSession.role, items: waiterWorkItems(deps.getState(userSession.tenantId)) });
    } catch (error) {
      return sendError(res, error);
    }
  });

  app.get('/api/stone-terminals/tables', async (req, res) => {
    try {
      const userSession = await requireUserSession(req, res, ['waiter']);
      if (!userSession) return;
      const result = salonList(deps.getState(userSession.tenantId), 'table');
      return res.json({ role: userSession.role, tables: result.items, summary: result.summary });
    } catch (error) {
      return sendError(res, error);
    }
  });

  app.get('/api/stone-terminals/commands', async (req, res) => {
    try {
      const userSession = await requireUserSession(req, res, ['waiter']);
      if (!userSession) return;
      const state = deps.getState(userSession.tenantId);
      const result = salonList(state, 'command');
      return res.json({ role: userSession.role, enabled: state.pizzariaConfig?.comandasEnabled === true, commands: result.items, summary: result.summary });
    } catch (error) {
      return sendError(res, error);
    }
  });

  const salonDetailRoute = (kind: SalonKind) => async (req: Request, res: Response) => {
    try {
      const userSession = await requireUserSession(req, res, ['waiter']);
      if (!userSession) return;
      const detail = salonEntityDetail(deps.getState(userSession.tenantId), kind, String(req.params.id));
      if (!detail) return res.status(404).json({ error: 'STONE_SALON_TARGET_NOT_FOUND' });
      return res.json(detail);
    } catch (error) {
      return sendError(res, error);
    }
  };
  app.get('/api/stone-terminals/tables/:id', salonDetailRoute('table'));
  app.get('/api/stone-terminals/commands/:id', salonDetailRoute('command'));

  app.get('/api/stone-terminals/work-items/:orderId', async (req, res) => {
    try {
      const userSession = await requireUserSession(req, res, ['waiter']);
      if (!userSession) return;
      const order = (deps.getState(userSession.tenantId).orders || []).find((candidate: any) => String(candidate?.id) === String(req.params.orderId));
      if (!order || CLOSED_ORDER_STATUSES.includes(String(order.status)) || orderTotals(order).balance <= 0) {
        return res.status(404).json({ error: 'STONE_WORK_ITEM_UNAVAILABLE' });
      }
      const detail = orderDetailView(order, deps.getState(userSession.tenantId));
      return res.json({
        order: {
          ...detail,
          // Formato legado: somente itens ativos.
          items: detail.items.filter((item) => !item.removed),
        },
      });
    } catch (error) {
      return sendError(res, error);
    }
  });

  app.get('/api/stone-terminals/menu', async (req, res) => {
    try {
      const userSession = await requireUserSession(req, res, ['waiter']);
      if (!userSession) return;
      const isReserved = (item: any) => deps.isReservedItem?.(item, userSession.tenantId) === true;
      return res.json(terminalMenu(deps.getState(userSession.tenantId), isReserved));
    } catch (error) {
      return sendError(res, error);
    }
  });

  app.get('/api/stone-terminals/alerts', async (req, res) => {
    try {
      const userSession = await requireUserSession(req, res, ['waiter']);
      if (!userSession) return;
      const sinceParam = Number(req.query.since);
      const sinceMs = Number.isFinite(sinceParam) && sinceParam > 0 ? sinceParam : now() - 30 * 60 * 1000;
      const calls = deps.getWaiterCalls ? deps.getWaiterCalls(userSession.tenantId) : [];
      const acks = deps.getAlertAcks ? deps.getAlertAcks(userSession.tenantId) : undefined;
      return res.json(terminalAlerts(deps.getState(userSession.tenantId), calls, sinceMs, { now: now(), acks }));
    } catch (error) {
      return sendError(res, error);
    }
  });

  app.post('/api/stone-terminals/orders', async (req, res) => {
    try {
      const userSession = await requireUserSession(req, res, ['waiter']);
      if (!userSession) return;
      const commands = requireCommands(res);
      if (!commands) return;
      const kind: SalonKind | null = req.body?.kind === 'command' ? 'command' : req.body?.kind === 'table' ? 'table' : null;
      const targetId = optionalString(req.body?.targetId, 40);
      if (!kind || !targetId) return res.status(400).json({ error: 'STONE_ORDER_TARGET_INVALID' });
      const requestId = normalizeRequestId(req.body?.requestId ?? req.header('Idempotency-Key'));
      const tenantId = userSession.tenantId;
      const result = await commands.run(tenantId, async () => {
        await deps.loadTenantIfNeeded(tenantId);
        const state = deps.getState(tenantId);
        const waiter = activeWaiter(state, userSession.userId);
        if (!waiter) throw new TerminalCommandError('STONE_WAITER_INACTIVE', 'Seu acesso está inativo. Entre em contato com o gerente.', 403);
        if (kind === 'command' && state.pizzariaConfig?.comandasEnabled !== true) {
          throw new TerminalCommandError('STONE_COMMANDS_DISABLED', 'Comandas estão desativadas neste estabelecimento.', 409);
        }
        const waiterName = String(waiter.name || 'Garçom');
        const timestamp = now();
        const items = priceTerminalItems(state, req.body?.items, {
          requestId,
          waiterName,
          now: timestamp,
          isReserved: (item: any) => deps.isReservedItem?.(item, tenantId) === true,
        });
        const staged = stageTerminalOrder(state, {
          kind,
          targetId,
          items,
          observations: typeof req.body?.observations === 'string' ? req.body.observations : '',
          waiterName,
          waiterId: String(waiter.id),
          requestId,
          now: timestamp,
          guests: Array.isArray(req.body?.guests) ? req.body.guests : [],
        });
        if (staged.kind === 'already_applied') {
          return { status: 200, orderId: staged.orderId, orderStatus: staged.status, alreadyApplied: true, launchedItems: 0 };
        }
        if (staged.kind === 'append') {
          await commands.commitOrder(tenantId, { order: staged.order });
          commands.onItemsLaunched(tenantId, staged.order, staged.newItems);
          return { status: 201, orderId: String(staged.order.id), orderStatus: String(staged.order.status), alreadyApplied: false, launchedItems: staged.newItems.length };
        }
        await commands.commitOrder(tenantId, { order: staged.order, tables: staged.tables, comandas: staged.comandas });
        commands.onOrderCreated(tenantId, staged.counter);
        commands.onItemsLaunched(tenantId, staged.order, staged.order.items);
        return { status: 201, orderId: String(staged.order.id), orderStatus: String(staged.order.status), alreadyApplied: false, launchedItems: staged.order.items.length };
      });
      const detail = salonEntityDetail(deps.getState(tenantId), kind, targetId);
      const { status, ...body } = result;
      return res.status(status).json({ ...body, requestId, detail });
    } catch (error) {
      return sendError(res, error);
    }
  });

  app.post('/api/stone-terminals/alerts/ack', async (req, res) => {
    try {
      const userSession = await requireUserSession(req, res, ['waiter']);
      if (!userSession) return;
      const ack = normalizeAlertAck(req.body);
      const waiter = activeWaiter(deps.getState(userSession.tenantId), userSession.userId);
      if (!waiter) return res.status(403).json({ error: 'STONE_WAITER_INACTIVE' });
      if (!deps.commands?.onAlertAck) return res.status(503).json({ error: 'STONE_TERMINAL_COMMANDS_UNAVAILABLE' });
      deps.commands.onAlertAck(userSession.tenantId, { ...ack, actorName: String(waiter.name || 'Garçom') });
      return res.json({ ok: true, alertId: ack.alertId });
    } catch (error) {
      return sendError(res, error);
    }
  });

  // ── Garçom: ações na conta (convidados, cancelar, entregar) ──────────────

  const detailForOrder = (tenantId: string, order: any) => {
    if (!order || order.tableId === undefined || order.tableId === null) return null;
    return salonEntityDetail(deps.getState(tenantId), order.isComanda === true ? 'command' : 'table', String(order.tableId));
  };

  /** Runs a waiter action inside the tenant queue with an approved waiter. */
  const waiterOrderAction = (
    operation: (ctx: { tenantId: string; state: TerminalState; waiter: any; commands: StoneTerminalCommandPort; req: Request }) => Promise<{ status?: number; order: any; body?: Record<string, unknown> }>,
  ) => async (req: Request, res: Response) => {
    try {
      const userSession = await requireUserSession(req, res, ['waiter']);
      if (!userSession) return;
      const commands = requireCommands(res);
      if (!commands) return;
      const tenantId = userSession.tenantId;
      const result = await commands.run(tenantId, async () => {
        await deps.loadTenantIfNeeded(tenantId);
        const state = deps.getState(tenantId);
        const waiter = activeWaiter(state, userSession.userId);
        if (!waiter) throw new TerminalCommandError('STONE_WAITER_INACTIVE', 'Seu acesso está inativo. Entre em contato com o gerente.', 403);
        return operation({ tenantId, state, waiter, commands, req });
      });
      const order = (deps.getState(tenantId).orders || []).find((candidate: any) => String(candidate?.id) === String(result.order?.id)) || result.order;
      return res.status(result.status || 200).json({ ok: true, orderId: String(order?.id ?? ''), ...(result.body || {}), detail: detailForOrder(tenantId, order) });
    } catch (error) {
      return sendError(res, error);
    }
  };

  app.put('/api/stone-terminals/orders/:orderId/guests', waiterOrderAction(async ({ tenantId, state, commands, req }) => {
    const staged = stageOrderGuests(state, String(req.params.orderId), req.body?.guests);
    if (staged.changed) await commands.commitOrder(tenantId, { order: staged.order });
    return { order: staged.order, body: { changed: staged.changed, guests: staged.order.guests || [] } };
  }));

  app.post('/api/stone-terminals/orders/:orderId/items/:itemId/guest', waiterOrderAction(async ({ tenantId, state, commands, req }) => {
    const staged = stageItemGuest(state, String(req.params.orderId), String(req.params.itemId), req.body?.guestName ?? null);
    if (staged.changed) await commands.commitOrder(tenantId, { order: staged.order });
    return { order: staged.order, body: { changed: staged.changed } };
  }));

  app.post('/api/stone-terminals/orders/:orderId/items/:itemId/cancel', waiterOrderAction(async ({ tenantId, state, waiter, commands, req }) => {
    const requestId = normalizeRequestId(req.body?.requestId ?? req.header('Idempotency-Key'));
    const actorName = String(waiter.name || 'Garçom');
    const staged = stageItemCancel(state, {
      orderId: String(req.params.orderId),
      itemId: String(req.params.itemId),
      quantity: req.body?.quantity,
      reason: req.body?.reason,
      actorName,
      requestId,
      now: now(),
    });
    if (staged.kind === 'already_applied') return { order: staged.order, body: { alreadyApplied: true, released: false } };
    await commands.commitOrder(tenantId, { order: staged.order, tables: staged.tables, comandas: staged.comandas });
    commands.onItemRemoved?.(tenantId, {
      order: staged.order,
      actorName,
      reason: String(req.body?.reason || '').slice(0, 200),
      itemName: staged.itemName,
      quantity: staged.quantity,
      released: staged.released,
      tables: staged.tables,
      comandas: staged.comandas,
    });
    return { order: staged.order, body: { alreadyApplied: false, released: staged.released } };
  }));

  app.post('/api/stone-terminals/orders/:orderId/items/:itemId/deliver', waiterOrderAction(async ({ tenantId, state, waiter, commands, req }) => {
    const staged = stageItemDelivery(state, {
      orderId: String(req.params.orderId),
      itemId: String(req.params.itemId),
      actorName: String(waiter.name || 'Garçom'),
      now: now(),
    });
    if (staged.kind === 'apply') await commands.commitOrder(tenantId, { order: staged.order });
    return { order: staged.order, body: { alreadyDelivered: staged.kind === 'already_applied', deliveredAt: staged.item.deliveredAt || null } };
  }));

  // ── Entregador ───────────────────────────────────────────────────────────

  app.get('/api/stone-terminals/deliveries', async (req, res) => {
    try {
      const userSession = await requireUserSession(req, res, ['delivery']);
      if (!userSession) return;
      if (!deps.delivery) return res.status(503).json({ error: 'STONE_DELIVERY_UNAVAILABLE' });
      const rider = await deps.delivery.getRider(userSession.tenantId, userSession.userId);
      if (!rider) return res.status(403).json({ error: 'STONE_DELIVERY_RIDER_INACTIVE' });
      const items = await deps.delivery.listRiderDeliveries(userSession.tenantId, rider.id);
      return res.json({ role: 'delivery', rider: { id: rider.id, name: rider.name }, items });
    } catch (error) {
      return sendError(res, error);
    }
  });

  app.post('/api/stone-terminals/deliveries/:deliveryOrderId/delivered', async (req, res) => {
    try {
      const userSession = await requireUserSession(req, res, ['delivery']);
      if (!userSession) return;
      if (!deps.delivery) return res.status(503).json({ error: 'STONE_DELIVERY_UNAVAILABLE' });
      const tenantId = userSession.tenantId;
      const deliveryOrderId = optionalString(req.params.deliveryOrderId, 80) || '';
      if (!/^[0-9a-f-]{36}$/i.test(deliveryOrderId)) return res.status(400).json({ error: 'STONE_DELIVERY_INPUT_INVALID' });
      const run = deps.commands
        ? <T>(id: string, operation: () => Promise<T>) => deps.commands!.run(id, operation)
        : <T>(_id: string, operation: () => Promise<T>) => operation();
      const result = await run(tenantId, async () => {
        const rider = await deps.delivery!.getRider(tenantId, userSession.userId);
        if (!rider) throw new TerminalCommandError('STONE_DELIVERY_RIDER_INACTIVE', 'Entregador inativo.', 403);
        const confirmed = await deps.delivery!.confirmDelivered(tenantId, rider, deliveryOrderId);
        if (!confirmed) throw new TerminalCommandError('STONE_WORK_ITEM_UNAVAILABLE', 'Entrega não encontrada para este entregador.', 404);
        if (!confirmed.alreadyDelivered) {
          deps.commands?.onExternalOrderStatus?.(tenantId, { orderId: confirmed.orderId, status: 'finalizada' });
        }
        return confirmed;
      });
      return res.json({ ok: true, deliveryOrderId, orderId: result.orderId, alreadyDelivered: result.alreadyDelivered, deliveryStatus: 'delivered' });
    } catch (error) {
      return sendError(res, error);
    }
  });

  // ── Pagamento Stone (Deeplink) ───────────────────────────────────────────

  app.post('/api/stone-terminals/payment-attempts', async (req, res) => {
    if (rejectSuspendedSdkPayments(deps, res)) return;
    const paymentMethod = typeof req.body?.paymentMethod === 'string' ? req.body.paymentMethod.trim().toUpperCase() : '';
    const orderId = optionalString(req.body?.orderId, 80) || '';
    const idempotencyKey = String(req.header('Idempotency-Key') || req.body?.idempotencyKey || randomUUID()).trim();
    if (!orderId || !['CREDIT', 'DEBIT', 'PIX'].includes(paymentMethod) || !idempotencyKey || idempotencyKey.length > 160) {
      return res.status(400).json({ error: 'STONE_PAYMENT_ATTEMPT_INPUT_INVALID' });
    }
    const requestedCents = parseAmountCents(req.body);
    if (requestedCents !== null && (!Number.isInteger(requestedCents) || requestedCents <= 0)) {
      return res.status(400).json({ error: 'STONE_PAYMENT_AMOUNT_INVALID' });
    }
    let selectedItems: Record<string, number> | null = null;
    try {
      selectedItems = normalizeSelectedItems(req.body?.items);
    } catch (error) {
      return sendError(res, error);
    }
    if (selectedItems && requestedCents !== null) {
      return res.status(400).json({ error: 'STONE_PAYMENT_AMOUNT_INVALID', message: 'Com itens selecionados o valor é calculado pelo servidor.' });
    }
    const payerName = optionalString(req.body?.payerName, 40);
    const rawInstallments = Number(req.body?.installments ?? 1);
    const installments = paymentMethod === 'CREDIT' ? rawInstallments : 1;
    if (!Number.isInteger(installments) || installments < 1 || installments > 12) {
      return res.status(400).json({ error: 'STONE_PAYMENT_INSTALLMENTS_INVALID' });
    }
    try {
      const userSession = await requireUserSession(req, res, ['waiter', 'delivery']);
      if (!userSession) return;
      const tenantId = userSession.tenantId;
      const run = deps.commands
        ? <T>(id: string, operation: () => Promise<T>) => deps.commands!.run(id, operation)
        : <T>(_id: string, operation: () => Promise<T>) => operation();
      const result = await run(tenantId, async () => {
        const existing = await deps.store.findPaymentAttemptByIdempotencyKey(tenantId, idempotencyKey);
        if (existing) {
          const sameItems = JSON.stringify(existing.selectedItems || null) === JSON.stringify(selectedItems);
          if (existing.orderId !== orderId || existing.paymentMethod !== paymentMethod || !sameItems) {
            throw new TerminalCommandError('STONE_PAYMENT_ATTEMPT_IDEMPOTENCY_CONFLICT', 'Chave de idempotência já usada para outro pagamento.', 409);
          }
          return { status: 200, attempt: existing };
        }
        let kind: 'salon' | 'delivery' = 'salon';
        let deliveryOrderId: string | null = null;
        let balanceCents = 0;
        let itemsCents: number | null = null;
        if (userSession.role === 'delivery') {
          if (!deps.delivery) throw new TerminalCommandError('STONE_DELIVERY_UNAVAILABLE', 'Entregas indisponíveis neste servidor.', 503);
          const rider = await deps.delivery.getRider(tenantId, userSession.userId);
          if (!rider) throw new TerminalCommandError('STONE_DELIVERY_RIDER_INACTIVE', 'Entregador inativo.', 403);
          const delivery = await deps.delivery.getRiderDelivery(tenantId, rider.id, orderId);
          if (!delivery) throw new TerminalCommandError('STONE_WORK_ITEM_UNAVAILABLE', 'Entrega não encontrada para este entregador.', 404);
          kind = 'delivery';
          deliveryOrderId = delivery.deliveryOrderId;
          balanceCents = delivery.amountCents;
          if (balanceCents <= 0) throw new TerminalCommandError('STONE_PAYMENT_ALREADY_SETTLED', 'Esta entrega não tem valor a cobrar.', 409);
          if (selectedItems) throw new TerminalCommandError('STONE_PAYMENT_ITEMS_INVALID', 'Entrega é cobrada pelo valor total.', 400);
          if (requestedCents !== null && requestedCents !== balanceCents) {
            throw new TerminalCommandError('STONE_PAYMENT_AMOUNT_INVALID', 'Entrega é cobrada pelo valor total.', 400, { balanceCents });
          }
        } else {
          const state = deps.getState(tenantId);
          if (Array.isArray(state.waiters) && !activeWaiter(state, userSession.userId)) {
            throw new TerminalCommandError('STONE_WAITER_INACTIVE', 'Seu acesso está inativo. Entre em contato com o gerente.', 403);
          }
          if (state.pizzariaConfig?.waiterCanPay === false) {
            throw new TerminalCommandError('STONE_WAITER_PAYMENT_DISABLED', 'Pagamento pelo garçom está desativado.', 403);
          }
          const order = (state.orders || []).find((candidate: any) => String(candidate?.id) === orderId);
          if (!order || CLOSED_ORDER_STATUSES.includes(String(order.status))) {
            throw new TerminalCommandError('STONE_WORK_ITEM_UNAVAILABLE', 'Conta não encontrada ou já encerrada.', 404);
          }
          balanceCents = Math.round(orderTotals(order).balance * 100);
          if (balanceCents <= 0) throw new TerminalCommandError('STONE_PAYMENT_ALREADY_SETTLED', 'Esta conta já está paga.', 409);
          if (requestedCents !== null && requestedCents > balanceCents) {
            throw new TerminalCommandError('STONE_PAYMENT_AMOUNT_INVALID', 'Valor maior que o restante da conta.', 400, { balanceCents });
          }
          if (selectedItems) {
            const itemsAmount = priceSelectedItems(order, selectedItems);
            if (itemsAmount === null) {
              throw new TerminalCommandError('STONE_PAYMENT_ITEMS_INVALID', 'Algum item selecionado já foi pago, cancelado ou mudou de quantidade.', 409);
            }
            // Desconto da conta e pagamentos avulsos podem deixar o saldo menor que os itens.
            itemsCents = Math.min(Math.round(itemsAmount * 100), balanceCents);
            if (itemsCents <= 0) throw new TerminalCommandError('STONE_PAYMENT_AMOUNT_INVALID', 'Itens selecionados sem valor a cobrar.', 400);
          }
        }
        const open = (await deps.store.listOpenPaymentAttempts(tenantId, orderId))
          .filter((attempt) => now() - new Date(attempt.createdAt).getTime() < OPEN_ATTEMPT_WINDOW_MS);
        if (open.length > 0) {
          throw new TerminalCommandError('STONE_PAYMENT_ATTEMPT_PENDING', 'Já existe um pagamento em andamento para esta conta.', 409, {
            pendingPaymentAttemptId: open[0].paymentAttemptId,
            sameTerminal: open[0].terminalId === userSession.terminalId,
          });
        }
        const attempt = await deps.store.createPaymentAttempt({
          tenantId,
          terminalId: userSession.terminalId,
          userId: userSession.userId,
          role: userSession.role,
          kind,
          orderId,
          deliveryOrderId,
          amount: round2((itemsCents ?? requestedCents ?? balanceCents) / 100),
          paymentMethod: paymentMethod as StonePaymentMethod,
          installments,
          idempotencyKey,
          selectedItems: kind === 'salon' ? selectedItems : null,
          payerName: kind === 'salon' ? payerName : null,
        });
        return { status: attempt.reused ? 200 : 201, attempt };
      });
      return res.status(result.status).json(attemptView(result.attempt));
    } catch (error) {
      return sendError(res, error);
    }
  });

  const loadOwnAttempt = async (req: Request, res: Response): Promise<{ userSession: StoneUserSession; attempt: StonePaymentAttempt } | null> => {
    const userSession = await requireUserSession(req, res, ['waiter', 'delivery']);
    if (!userSession) return null;
    const attempt = await deps.store.getPaymentAttempt(userSession.tenantId, String(req.params.id));
    if (!attempt) {
      res.status(404).json({ error: 'STONE_PAYMENT_ATTEMPT_NOT_FOUND' });
      return null;
    }
    if (attempt.terminalId !== userSession.terminalId) {
      res.status(403).json({ error: 'STONE_PAYMENT_ATTEMPT_OTHER_TERMINAL' });
      return null;
    }
    return { userSession, attempt };
  };

  const salonPaymentApplied = (tenantId: string, attempt: StonePaymentAttempt): boolean => {
    const order = (deps.getState(tenantId).orders || []).find((candidate: any) => String(candidate?.id) === attempt.orderId);
    const requestId = paymentRequestId(attempt.paymentAttemptId);
    return Boolean(order && (order.paymentLog || []).some((payment: any) => String(payment?.requestId || '') === requestId));
  };

  app.get('/api/stone-terminals/payment-attempts/:id', async (req, res) => {
    if (rejectSuspendedSdkPayments(deps, res)) return;
    try {
      const loaded = await loadOwnAttempt(req, res);
      if (!loaded) return;
      const { userSession, attempt } = loaded;
      const applied = attempt.status === 'APPROVED' && (attempt.kind === 'delivery' || salonPaymentApplied(userSession.tenantId, attempt));
      return res.json({ ...attemptView(attempt), applied });
    } catch (error) {
      return sendError(res, error);
    }
  });

  app.post('/api/stone-terminals/payment-attempts/:id/abandon', async (req, res) => {
    if (rejectSuspendedSdkPayments(deps, res)) return;
    try {
      const loaded = await loadOwnAttempt(req, res);
      if (!loaded) return;
      const { userSession, attempt } = loaded;
      const reason = optionalString(req.body?.reason, 200) || 'abandoned_by_terminal';
      const recorded = await deps.store.recordPaymentAttemptResult(userSession.tenantId, attempt.paymentAttemptId, {
        status: 'ABANDONED',
        result: { reason, userId: userSession.userId, receivedAt: new Date(now()).toISOString() },
      });
      return res.json({ ...attemptView(recorded.attempt), changed: recorded.changed });
    } catch (error) {
      return sendError(res, error);
    }
  });

  app.post('/api/stone-terminals/payment-attempts/:id/result', async (req, res) => {
    if (rejectSuspendedSdkPayments(deps, res)) return;
    try {
      const loaded = await loadOwnAttempt(req, res);
      if (!loaded) return;
      const { userSession } = loaded;
      let { attempt } = loaded;
      const tenantId = userSession.tenantId;
      const body = req.body || {};
      const code = optionalString(body.code, 40);
      if (code === null) return res.status(400).json({ error: 'STONE_PAYMENT_RESULT_INPUT_INVALID' });
      const stoneReference = optionalString(body.stoneOrderId ?? body.orderId, 40);
      if (stoneReference && stoneReference !== attempt.stoneOrderReference) {
        return res.status(409).json({ error: 'STONE_PAYMENT_RESULT_MISMATCH' });
      }
      const approved = code === '0';
      const stoneAmountCents = body.amount === undefined || body.amount === null || body.amount === '' ? null : Number(body.amount);
      const amountCents = approved && Number.isInteger(stoneAmountCents) && (stoneAmountCents as number) > 0
        ? stoneAmountCents as number
        : attempt.amountCents;
      const outcome = approved ? 'APPROVED' : String(body.outcome || '').toUpperCase() === 'CANCELLED' ? 'CANCELLED' : 'DECLINED';
      const result = {
        code,
        message: optionalString(body.message, 300),
        atk: optionalString(body.atk, 160),
        itk: optionalString(body.itk, 160),
        authorizationCode: optionalString(body.authorizationCode, 40),
        brand: optionalString(body.brand, 40),
        transactionType: optionalString(body.transactionType, 40),
        installments: Number.isInteger(Number(body.installments)) && Number(body.installments) > 0 ? Number(body.installments) : attempt.installments,
        amountCents,
        amountMismatch: approved && amountCents !== attempt.amountCents,
        stoneOrderReference: stoneReference,
        userId: userSession.userId,
        receivedAt: new Date(now()).toISOString(),
      };
      const recorded = await deps.store.recordPaymentAttemptResult(tenantId, attempt.paymentAttemptId, {
        status: outcome,
        result,
        transactionKey: result.atk,
        initiatorTransactionKey: result.itk,
        paidAt: approved ? result.receivedAt : null,
      });
      attempt = recorded.attempt;
      if (attempt.status !== 'APPROVED') {
        return res.json({ ...attemptView(attempt), applied: false, changed: recorded.changed });
      }

      // The first stored approval is authoritative for every retry.
      const stored: Record<string, any> = attempt.result || {};
      const appliedCents = Number.isInteger(Number(stored.amountCents)) && Number(stored.amountCents) > 0 ? Number(stored.amountCents) : attempt.amountCents;
      const commands = requireCommands(res);
      if (!commands) return;
      let operatorName = 'Garçom';
      if (attempt.role === 'delivery') {
        const rider = deps.delivery ? await deps.delivery.getRider(tenantId, attempt.userId).catch(() => null) : null;
        operatorName = rider?.name || 'Entregador';
      } else {
        const waiter = (deps.getState(tenantId).waiters || []).find((candidate: any) => String(candidate?.id) === attempt.userId);
        operatorName = String(waiter?.name || 'Garçom');
      }

      let deliveryMarked: boolean | null = null;
      if (attempt.kind === 'delivery') {
        if (!deps.delivery || !attempt.deliveryOrderId) return res.status(503).json({ error: 'STONE_DELIVERY_UNAVAILABLE' });
        deliveryMarked = await deps.delivery.markDeliveryPaid(tenantId, attempt.deliveryOrderId, {
          amount: appliedCents / 100,
          paymentAttemptId: attempt.paymentAttemptId,
        });
      }

      const approvedAttempt = attempt;
      const applied = await commands.run(tenantId, async () => {
        await deps.loadTenantIfNeeded(tenantId);
        const state = deps.getState(tenantId);
        const order = (state.orders || []).find((candidate: any) => String(candidate?.id) === approvedAttempt.orderId);
        if (!order) return { orderInState: false, alreadyApplied: false, order: null as any, paymentType: null as string | null, itemsReconciliation: null as string | null };
        const staged = stageTerminalPayment(state, order, {
          paymentAttemptId: approvedAttempt.paymentAttemptId,
          amount: appliedCents / 100,
          paymentMethod: approvedAttempt.paymentMethod,
          operatorName,
          role: approvedAttempt.role,
          terminalId: approvedAttempt.terminalId,
          installments: Number(stored.installments) || approvedAttempt.installments,
          stone: {
            atk: typeof stored.atk === 'string' ? stored.atk : null,
            itk: typeof stored.itk === 'string' ? stored.itk : null,
            authorizationCode: typeof stored.authorizationCode === 'string' ? stored.authorizationCode : null,
            brand: typeof stored.brand === 'string' ? stored.brand : null,
          },
          now: now(),
          selectedItems: approvedAttempt.selectedItems || null,
          payerName: approvedAttempt.payerName || null,
        });
        if (staged.kind === 'already_applied') {
          const previous = (staged.order.paymentLog || []).find((payment: any) => String(payment?.requestId || '') === paymentRequestId(approvedAttempt.paymentAttemptId));
          return { orderInState: true, alreadyApplied: true, order: staged.order, paymentType: previous?.type ? String(previous.type) : null, itemsReconciliation: previous?.reconciliation ? String(previous.reconciliation) : null };
        }
        await commands.commitOrder(tenantId, { order: staged.order, tables: staged.tables, comandas: staged.comandas });
        commands.onPaymentApplied(tenantId, { order: staged.order, payment: staged.payment, closed: staged.closed, tables: staged.tables, comandas: staged.comandas, operatorName });
        return { orderInState: true, alreadyApplied: false, order: staged.order, paymentType: String(staged.payment.type), itemsReconciliation: staged.payment.reconciliation ? String(staged.payment.reconciliation) : null };
      });

      const fullyApplied = attempt.kind === 'delivery' ? deliveryMarked === true : applied.orderInState;
      return res.status(fullyApplied ? 200 : 202).json({
        ...attemptView(attempt),
        changed: recorded.changed,
        applied: fullyApplied,
        alreadyApplied: applied.alreadyApplied,
        amountMismatch: stored.amountMismatch === true,
        appliedAmountCents: appliedCents,
        orderStatus: applied.order ? String(applied.order.status || '') : null,
        balance: applied.order ? orderTotals(applied.order).balance : null,
        ...(attempt.kind === 'delivery' ? { deliveryMarkedPaid: deliveryMarked, pdvOrderUpdated: applied.orderInState } : {}),
        ...(applied.paymentType ? { paymentType: applied.paymentType } : {}),
        ...(applied.itemsReconciliation ? { itemsReconciliation: applied.itemsReconciliation } : {}),
        ...(!fullyApplied ? { reconciliation: 'PAYMENT_RECORDED_ORDER_NOT_UPDATED' } : {}),
      });
    } catch (error) {
      return sendError(res, error);
    }
  });
}

export { TerminalCommandError } from './stone-terminal-domain.ts';
