import type { Express, Request, Response } from 'express';
import { StonePosError, StonePosService, publicStonePosRequest, type StonePosPrepared } from './stone-pos.ts';
import { StoneApiError } from './stone-api.ts';
import type { StonePosRequest } from './stone-pos-store.ts';

export interface StonePosRoutesDeps {
  authorize(req: Request, res: Response): Promise<{ tenantId: string; userId?: string; role?: 'waiter' | 'delivery' | 'cashier' | 'admin' } | null>;
  service: StonePosService | null;
  accountId(tenantId: string): Promise<string | null>;
  options(tenantId: string, operator?: { userId?: string; role?: 'waiter' | 'delivery' | 'cashier' | 'admin' }, orderId?: string): Promise<{ enabled: boolean; configured: boolean; mode: 'listed' | 'direct'; terminalConfigured: boolean; terminalSelectionRequired?: boolean; terminalChoices?: Array<{ id: string; name: string; serial: string; waiterName?: string }>; missing: string[] }>;
  prepare(tenantId: string, input: { orderId: string; requestId: string; paymentMethod: 'credit' | 'debit'; terminalId?: string; amountCents?: number; payerName?: string; selectedItems?: Record<string, number> }, operator?: { userId?: string; role?: 'waiter' | 'delivery' | 'cashier' | 'admin' }): Promise<StonePosPrepared>;
  /** Atualiza o bloqueio visual e de lançamento da mesa após uma mudança durável. */
  onRequestStateChanged?(tenantId: string, request: StonePosRequest): Promise<void> | void;
  onOrphanAction?(tenantId: string, orderId: string, action: 'inspected' | 'canceled' | 'closed', result: Record<string, unknown>): Promise<void> | void;
}
const reference = (value: unknown): value is string => typeof value === 'string' && value.length <= 128 && value.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(value);
const errorCode = (error: any): string => {
  if (typeof error?.code === 'string' && /^STONE_[A-Z0-9_]{1,72}$/.test(error.code)) return error.code;
  const message = typeof error?.message === 'string' ? error.message.toUpperCase() : '';
  return /^STONE_[A-Z0-9_]{1,72}$/.test(message) ? message : 'STONE_POS_STORAGE_UNAVAILABLE';
};
const fail = (res: Response, error: unknown) => {
  const code = errorCode(error);
  const status = error instanceof StonePosError ? error.status
    : /CONFLICT|ACTIVE|ALREADY|UNAVAILABLE|DISABLED/.test(code) && code !== 'STONE_POS_STORAGE_UNAVAILABLE' ? 409 : 503;
  const payload: Record<string, unknown> = { error: code };
  if (error instanceof StoneApiError) {
    payload.message = error.message;
    if (error.details && typeof error.details === 'object') {
      const details = error.details as Record<string, unknown>;
      payload.details = Object.fromEntries(Object.entries(details).filter(([key]) =>
        ['code', 'message', 'type', 'status', 'id'].includes(key)).slice(0, 8));
    }
  }
  return res.status(status).json(payload);
};
const orphanIds = (body: any): string[] | null => {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Array.isArray(body.orderIds) || body.orderIds.length < 1 || body.orderIds.length > 200) return null;
  const ids: string[] = [...new Set<string>(body.orderIds.map((value: unknown) => typeof value === 'string' ? value.trim() : '').filter((value: string) => /^or_[A-Za-z0-9_-]{1,120}$/.test(value)))];
  return ids.length === body.orderIds.length ? ids : null;
};
const selectedItemsValue = (value: unknown): value is Record<string, number> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value as Record<string, unknown>);
  return entries.length <= 100 && entries.every(([key, itemQuantity]) =>
    reference(key) && typeof itemQuantity === 'number' && Number.isSafeInteger(itemQuantity) && itemQuantity > 0);
};

export function registerStonePosRoutes(app: Express, deps: StonePosRoutesDeps): void {
  app.get('/api/payments/stone/options', async (req, res) => {
    const auth = await deps.authorize(req, res); if (!auth) return;
    if (!deps.service) return res.status(503).json({ error: 'STONE_STORE_UNAVAILABLE' });
    const orderId = typeof req.query.orderId === 'string' ? req.query.orderId.trim() : undefined;
    const operator = { ...auth, role: auth.role || 'admin' as const };
    try { return res.json(await deps.options(auth.tenantId, operator, orderId)); } catch (error) { return fail(res, error); }
  });
  app.get('/api/payments/stone/orders', async (req, res) => {
    const auth = await deps.authorize(req, res); if (!auth) return;
    if (!deps.service) return res.status(503).json({ error: 'STONE_STORE_UNAVAILABLE' });
    const rawLimit = Number(req.query.limit ?? 100);
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 200) return res.status(400).json({ error: 'STONE_LIMIT_INVALID' });
    try {
      const requests = await deps.service.store.list(auth.tenantId, rawLimit);
      return res.json({ requests: requests.map(publicStonePosRequest) });
    } catch (error) { return fail(res, error); }
  });
  app.post('/api/payments/stone/orphan-orders/inspect', async (req, res) => {
    const auth = await deps.authorize(req, res); if (!auth) return;
    if (auth.role && !['admin', 'cashier'].includes(auth.role)) return res.status(403).json({ error: 'STONE_ORPHAN_ADMIN_REQUIRED' });
    if (!deps.service) return res.status(503).json({ error: 'STONE_STORE_UNAVAILABLE' });
    const orderIds = orphanIds(req.body);
    if (!orderIds) return res.status(400).json({ error: 'STONE_ORPHAN_ORDER_IDS_INVALID' });
    const accountId = await deps.accountId(auth.tenantId);
    if (!accountId) return res.status(503).json({ error: 'STONE_ACCOUNT_TENANT_BINDING' });
    const results: Array<Record<string, unknown>> = [];
    for (const orderId of orderIds) {
      try {
        const result = await deps.service.inspectOrphan(accountId, orderId);
        await deps.onOrphanAction?.(auth.tenantId, orderId, 'inspected', result);
        results.push({ ...result, ok: true });
      } catch (error) {
        const code = errorCode(error);
        results.push({ externalOrderId: orderId, state: error instanceof StoneApiError && error.status === 404 ? 'not_found' : 'error', ok: false, error: code, ...(error instanceof StoneApiError ? { message: error.message } : {}) });
      }
    }
    return res.json({ results });
  });
  app.post('/api/payments/stone/orphan-orders/cancel', async (req, res) => {
    const auth = await deps.authorize(req, res); if (!auth) return;
    if (auth.role && !['admin', 'cashier'].includes(auth.role)) return res.status(403).json({ error: 'STONE_ORPHAN_ADMIN_REQUIRED' });
    if (!deps.service) return res.status(503).json({ error: 'STONE_STORE_UNAVAILABLE' });
    const orderIds = orphanIds(req.body);
    if (!orderIds) return res.status(400).json({ error: 'STONE_ORPHAN_ORDER_IDS_INVALID' });
    const accountId = await deps.accountId(auth.tenantId);
    if (!accountId) return res.status(503).json({ error: 'STONE_ACCOUNT_TENANT_BINDING' });
    const results: Array<Record<string, unknown>> = [];
    for (const orderId of orderIds) {
      try {
        const result = await deps.service.cancelOrphan(accountId, orderId);
        await deps.onOrphanAction?.(auth.tenantId, orderId, 'canceled', result);
        results.push({ ...result, ok: true });
      } catch (error) {
        const code = errorCode(error);
        results.push({ externalOrderId: orderId, state: code === 'STONE_ORPHAN_ALREADY_PAID' ? 'paid' : 'error', ok: false, error: code, ...(error instanceof StoneApiError ? { message: error.message } : {}) });
      }
    }
    return res.json({ results });
  });
  app.post('/api/payments/stone/orphan-orders/close', async (req, res) => {
    const auth = await deps.authorize(req, res); if (!auth) return;
    if (auth.role && !['admin', 'cashier'].includes(auth.role)) return res.status(403).json({ error: 'STONE_ORPHAN_ADMIN_REQUIRED' });
    if (!deps.service) return res.status(503).json({ error: 'STONE_STORE_UNAVAILABLE' });
    const orderIds = orphanIds(req.body);
    if (!orderIds) return res.status(400).json({ error: 'STONE_ORPHAN_ORDER_IDS_INVALID' });
    const accountId = await deps.accountId(auth.tenantId);
    if (!accountId) return res.status(503).json({ error: 'STONE_ACCOUNT_TENANT_BINDING' });
    const results: Array<Record<string, unknown>> = [];
    for (const orderId of orderIds) {
      try {
        const result = await deps.service.closeOrphan(accountId, orderId);
        await deps.onOrphanAction?.(auth.tenantId, orderId, 'closed', result);
        results.push({ ...result, ok: true });
      } catch (error) {
        const code = errorCode(error);
        results.push({ externalOrderId: orderId, state: code === 'STONE_ORPHAN_PAYMENT_NOT_PAID' ? 'not_paid' : 'error', ok: false, error: code, ...(error instanceof StoneApiError ? { message: error.message } : {}) });
      }
    }
    return res.json({ results });
  });
  app.get('/api/payments/stone/orders/:orderId', async (req, res) => {
    const auth = await deps.authorize(req, res); if (!auth) return;
    if (!deps.service) return res.status(503).json({ error: 'STONE_STORE_UNAVAILABLE' });
    if (!reference(req.params.orderId)) return res.status(400).json({ error: 'STONE_REFERENCE_INVALID' });
    try {
      const request = await deps.service.store.getLatest(auth.tenantId, req.params.orderId);
      if (request) await deps.onRequestStateChanged?.(auth.tenantId, request);
      return res.json(request ? publicStonePosRequest(request) : { request: null });
    } catch (error) { return fail(res, error); }
  });
  app.post('/api/payments/stone/orders', async (req, res) => {
    const auth = await deps.authorize(req, res); if (!auth) return;
    if (!deps.service) return res.status(503).json({ error: 'STONE_STORE_UNAVAILABLE' });
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some(key => !['orderId', 'requestId', 'paymentMethod', 'terminalId', 'amountCents', 'payerName', 'selectedItems'].includes(key)) ||
        !reference(body.orderId) || !reference(body.requestId) ||
        (body.paymentMethod !== undefined && !['credit', 'debit'].includes(body.paymentMethod)) ||
        (body.amountCents !== undefined && (!Number.isSafeInteger(body.amountCents) || body.amountCents <= 0)) ||
        (body.payerName !== undefined && !reference(body.payerName)) ||
        (body.selectedItems !== undefined && !selectedItemsValue(body.selectedItems))) {
      return res.status(400).json({ error: 'STONE_POS_INPUT_INVALID' });
    }
    const input = { orderId: body.orderId.trim(), requestId: body.requestId.trim(), paymentMethod: body.paymentMethod || 'credit', terminalId: typeof body.terminalId === 'string' ? body.terminalId.trim() : undefined, ...(body.amountCents !== undefined ? { amountCents: body.amountCents } : {}), ...(body.payerName !== undefined ? { payerName: body.payerName.trim().slice(0, 80) } : {}), ...(body.selectedItems !== undefined ? { selectedItems: body.selectedItems as Record<string, number> } : {}) };
    try {
      // Successful/ambiguous retries remain readable even if the webhook has since closed the sale.
      const previous = await deps.service.store.getByRequestId(auth.tenantId, input.requestId);
      if (previous) {
        if (previous.orderId !== input.orderId || previous.paymentMethod !== input.paymentMethod) {
          return res.status(409).json({ error: 'STONE_POS_REQUEST_CONFLICT' });
        }
        await deps.onRequestStateChanged?.(auth.tenantId, previous);
        return res.json(publicStonePosRequest(previous));
      }
      const operator = { ...auth, role: auth.role || 'admin' as const };
      const prepared = await deps.prepare(auth.tenantId, input, operator);
      const result = await deps.service.send(prepared);
      await deps.onRequestStateChanged?.(auth.tenantId, result.request);
      const publicRequest = publicStonePosRequest(result.request);
      return res.status(publicRequest.state === 'UNKNOWN' ? 202 : result.created ? 201 : 200).json(publicRequest);
    } catch (error) { return fail(res, error); }
  });
  app.post('/api/payments/stone/orders/:orderId/cancel', async (req, res) => {
    const auth = await deps.authorize(req, res); if (!auth) return;
    if (!deps.service) return res.status(503).json({ error: 'STONE_STORE_UNAVAILABLE' });
    if (!reference(req.params.orderId)) return res.status(400).json({ error: 'STONE_REFERENCE_INVALID' });
    try {
      const request = await deps.service.cancel(auth.tenantId, req.params.orderId.trim());
      await deps.onRequestStateChanged?.(auth.tenantId, request);
      return res.json(publicStonePosRequest(request));
    } catch (error) { return fail(res, error); }
  });
  app.post('/api/payments/stone/orders/:orderId/close', async (req, res) => {
    const auth = await deps.authorize(req, res); if (!auth) return;
    if (!deps.service) return res.status(503).json({ error: 'STONE_STORE_UNAVAILABLE' });
    if (!reference(req.params.orderId)) return res.status(400).json({ error: 'STONE_REFERENCE_INVALID' });
    try {
      const request = await deps.service.close(auth.tenantId, req.params.orderId.trim());
      return res.json(publicStonePosRequest(request));
    } catch (error) { return fail(res, error); }
  });
  app.post('/api/payments/stone/orders/close', async (req, res) => {
    const auth = await deps.authorize(req, res); if (!auth) return;
    if (!deps.service) return res.status(503).json({ error: 'STONE_STORE_UNAVAILABLE' });
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        !Array.isArray(body.orderIds) || body.orderIds.length < 1 || body.orderIds.length > 200 ||
        body.orderIds.some((value: unknown) => !reference(value))) {
      return res.status(400).json({ error: 'STONE_POS_ORDER_IDS_INVALID' });
    }
    const orderIds: string[] = [...new Set<string>(body.orderIds.map((value: string) => value.trim()))];
    const requests: unknown[] = [];
    const errors: Array<{ orderId: string; error: string; message?: string }> = [];
    for (const orderId of orderIds) {
      try {
        const request = await deps.service.close(auth.tenantId, orderId);
        await deps.onRequestStateChanged?.(auth.tenantId, request);
        requests.push(publicStonePosRequest(request));
      } catch (error) {
        const code = errorCode(error);
        errors.push({ orderId, error: code, ...(error instanceof StoneApiError ? { message: error.message } : {}) });
      }
    }
    return res.json({ requests, errors });
  });
}
