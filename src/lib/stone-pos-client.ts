import { adminFetch } from './admin-http';

export type StoneOrderMode = 'listed' | 'direct';
export type StonePaymentMethod = 'credit' | 'debit';
export type StonePosRequestState = 'SENDING' | 'AWAITING_PAYMENT' | 'UNKNOWN' | 'FAILED' | 'CANCELED';

export interface StonePosOptions {
  enabled: boolean;
  configured: boolean;
  mode: StoneOrderMode;
  terminalConfigured: boolean;
  terminalSelectionRequired?: boolean;
  terminalChoices?: Array<{ id: string; name: string; serial: string; waiterName?: string }>;
  payerLabel?: string;
  terminalName?: string;
  terminalSerial?: string;
  terminalWaiterName?: string;
  missing: string[];
}

export interface StonePosPublicRequest {
  id: string;
  orderId: string;
  state: StonePosRequestState;
  paymentStatus: string;
  amountCents: number;
  externalOrderId: string | null;
  errorCode: string | null;
  updatedAt: string;
}

export interface StonePosClientOptions {
  signal?: AbortSignal;
  fetcher?: typeof adminFetch;
}

export interface CreateStonePosOrderInput {
  requestId: string;
  paymentMethod?: StonePaymentMethod;
  terminalId?: string;
  amountCents: number;
  payerName?: string;
  selectedItems?: Record<string, number>;
}

export class StonePosHttpError extends Error {
  readonly code: string;
  readonly status: number;
  readonly transport: boolean;

  constructor(code: string, status: number, message = code, transport = false) {
    super(message);
    this.name = 'StonePosHttpError';
    this.code = code;
    this.status = status;
    this.transport = transport;
  }
}

const OPTIONS_ENDPOINT = '/api/payments/stone/options';
const ORDERS_ENDPOINT = '/api/payments/stone/orders';
const STATES = new Set<StonePosRequestState>(['SENDING', 'AWAITING_PAYMENT', 'UNKNOWN', 'FAILED', 'CANCELED']);

function safeStoneCode(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^STONE_[A-Z0-9_]+$/.test(value) ? value : fallback;
}

function requestErrorFromTransport(error: unknown): StonePosHttpError {
  if (error instanceof StonePosHttpError) return error;
  if (error instanceof Error && /sessão administrativa|administração indisponível/i.test(error.message)) {
    return new StonePosHttpError('STONE_AUTH_REQUIRED', 401, 'Sessão administrativa indisponível.');
  }
  const aborted = typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError';
  return new StonePosHttpError(
    aborted ? 'STONE_TIMEOUT' : 'STONE_NETWORK_ERROR',
    0,
    aborted ? 'A consulta Stone expirou.' : 'Não foi possível consultar o pagamento Stone.',
    true,
  );
}

async function readJson(response: Response, fallbackCode: string): Promise<unknown> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    if (!response.ok) {
      throw new StonePosHttpError(fallbackCode, response.status, fallbackCode);
    }
    throw new StonePosHttpError('STONE_INVALID_RESPONSE', response.status, 'Resposta Stone inválida.');
  }

  if (!response.ok) {
    const code = safeStoneCode((body as { error?: unknown } | null)?.error, fallbackCode);
    throw new StonePosHttpError(code, response.status, code);
  }
  return body;
}

function normalizeOptions(payload: unknown): StonePosOptions {
  const value = payload as Partial<StonePosOptions> | null;
  if (!value || typeof value !== 'object' ||
      typeof value.enabled !== 'boolean' ||
      typeof value.configured !== 'boolean' ||
      (value.mode !== 'listed' && value.mode !== 'direct') ||
      typeof value.terminalConfigured !== 'boolean' ||
      !Array.isArray(value.missing) ||
      value.missing.some(item => typeof item !== 'string')) {
    throw new StonePosHttpError('STONE_INVALID_RESPONSE', 200, 'Opções Stone inválidas.');
  }
  return {
    enabled: value.enabled,
    configured: value.configured,
    mode: value.mode,
    terminalConfigured: value.terminalConfigured,
    terminalSelectionRequired: value.terminalSelectionRequired === true,
    terminalChoices: Array.isArray(value.terminalChoices) ? value.terminalChoices.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.serial === 'string') : [],
    payerLabel: typeof value.payerLabel === 'string' ? value.payerLabel : undefined,
    terminalName: typeof value.terminalName === 'string' ? value.terminalName : undefined,
    terminalSerial: typeof value.terminalSerial === 'string' ? value.terminalSerial : undefined,
    terminalWaiterName: typeof value.terminalWaiterName === 'string' ? value.terminalWaiterName : undefined,
    missing: value.missing,
  };
}

function normalizeRequest(payload: unknown): StonePosPublicRequest {
  const value = payload as Partial<StonePosPublicRequest> | null;
  if (!value || typeof value !== 'object' ||
      typeof value.id !== 'string' || !value.id ||
      typeof value.orderId !== 'string' || !value.orderId ||
      typeof value.state !== 'string' || !STATES.has(value.state as StonePosRequestState) ||
      typeof value.paymentStatus !== 'string' ||
      typeof value.amountCents !== 'number' || !Number.isInteger(value.amountCents) || value.amountCents < 0 ||
      (value.externalOrderId !== null && typeof value.externalOrderId !== 'string') ||
      (value.errorCode !== null && typeof value.errorCode !== 'string') ||
      typeof value.updatedAt !== 'string') {
    throw new StonePosHttpError('STONE_INVALID_RESPONSE', 200, 'Resposta Stone inválida.');
  }
  return {
    id: value.id,
    orderId: value.orderId,
    state: value.state as StonePosRequestState,
    paymentStatus: value.paymentStatus,
    amountCents: value.amountCents,
    externalOrderId: value.externalOrderId ?? null,
    errorCode: value.errorCode ?? null,
    updatedAt: value.updatedAt,
  };
}

function getFetcher(options?: StonePosClientOptions): typeof adminFetch {
  return options?.fetcher ?? adminFetch;
}

/** Reads the server-derived Stone capability; no credentials are returned. */
export async function getStoneOptions(orderId?: string | number, options?: StonePosClientOptions): Promise<StonePosOptions> {
  const fetcher = getFetcher(options);
  const normalizedOrderId = orderId === undefined ? '' : String(orderId).trim();
  const endpoint = normalizedOrderId ? `${OPTIONS_ENDPOINT}?orderId=${encodeURIComponent(normalizedOrderId)}` : OPTIONS_ENDPOINT;
  let response: Response;
  try {
    response = await fetcher(endpoint, { method: 'GET', signal: options?.signal });
  } catch (error) {
    throw requestErrorFromTransport(error);
  }
  return normalizeOptions(await readJson(response, 'STONE_OPTIONS_UNAVAILABLE'));
}

/** Reads the latest request for this order. A missing request is not an error. */
export async function getStoneOrder(orderId: string | number, options?: StonePosClientOptions): Promise<StonePosPublicRequest | null> {
  const normalizedOrderId = String(orderId).trim();
  if (!normalizedOrderId) throw new StonePosHttpError('STONE_INVALID_ORDER', 0, 'Comanda Stone inválida.');
  const fetcher = getFetcher(options);
  let response: Response;
  try {
    response = await fetcher(`${ORDERS_ENDPOINT}/${encodeURIComponent(normalizedOrderId)}`, {
      method: 'GET',
      signal: options?.signal,
    });
  } catch (error) {
    throw requestErrorFromTransport(error);
  }
  const payload = await readJson(response, 'STONE_ORDER_LOOKUP_FAILED') as Record<string, unknown> | null;
  if (payload && typeof payload === 'object' && 'request' in payload) {
    return payload.request === null ? null : normalizeRequest(payload.request);
  }
  // The private route returns the public request directly when one exists and
  // only uses { request: null } for the no-request case.
  return normalizeRequest(payload);
}

/** Sends exactly one explicit POST; callers must never replay it automatically. */
export async function createStonePosOrder(
  orderId: string | number,
  input: CreateStonePosOrderInput,
  options?: StonePosClientOptions,
): Promise<StonePosPublicRequest> {
  const normalizedOrderId = String(orderId).trim();
  const requestId = input?.requestId?.trim();
  if (!normalizedOrderId || !requestId) {
    throw new StonePosHttpError('STONE_INVALID_REQUEST', 0, 'Pedido Stone inválido.');
  }
  if (input.paymentMethod !== undefined && input.paymentMethod !== 'credit' && input.paymentMethod !== 'debit') {
    throw new StonePosHttpError('STONE_INVALID_REQUEST', 0, 'Forma de pagamento Stone inválida.');
  }

  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
    throw new StonePosHttpError('STONE_INVALID_AMOUNT', 0, 'Valor Stone inválido.');
  }
  const body: Record<string, string | number | Record<string, number>> = { orderId: normalizedOrderId, requestId, amountCents: input.amountCents };
  if (input.paymentMethod) body.paymentMethod = input.paymentMethod;
  if (input.terminalId?.trim()) body.terminalId = input.terminalId.trim();
  if (input.payerName?.trim()) body.payerName = input.payerName.trim().slice(0, 80);
  if (input.selectedItems && Object.keys(input.selectedItems).length > 0) body.selectedItems = input.selectedItems;

  const fetcher = getFetcher(options);
  let response: Response;
  try {
    response = await fetcher(ORDERS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: options?.signal,
    });
  } catch (error) {
    // A transport failure is deliberately distinct: the requestId remains
    // reusable and the caller must recover with GET, never replay this POST.
    throw requestErrorFromTransport(error);
  }
  return normalizeRequest(await readJson(response, 'STONE_ORDER_CREATE_FAILED'));
}

export async function cancelStonePosOrder(orderId: string | number, options?: StonePosClientOptions): Promise<StonePosPublicRequest> {
  const normalizedOrderId = String(orderId).trim();
  if (!normalizedOrderId) throw new StonePosHttpError('STONE_INVALID_ORDER', 0, 'Comanda Stone inválida.');
  const fetcher = getFetcher(options);
  let response: Response;
  try {
    response = await fetcher(`${ORDERS_ENDPOINT}/${encodeURIComponent(normalizedOrderId)}/cancel`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: options?.signal,
    });
  } catch (error) { throw requestErrorFromTransport(error); }
  return normalizeRequest(await readJson(response, 'STONE_ORDER_CANCEL_FAILED'));
}

export function isStonePaymentSettled(paymentStatus: string | null | undefined): boolean {
  const status = String(paymentStatus || '').trim().toUpperCase();
  return status === 'PAID' || status === 'REFUNDED';
}

export function isStoneRequestActive(request: StonePosPublicRequest | null | undefined): boolean {
  return !!request && (request.state === 'SENDING' || request.state === 'AWAITING_PAYMENT' || request.state === 'UNKNOWN');
}

export function createStoneRequestId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    // Fall through to a non-secret browser id when crypto is unavailable in a test webview.
  }
  return `stone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function stoneRequestStorageKey(tenantId: string | undefined, orderId: string | number): string {
  return `stone-pos-request:${String(tenantId || 'unknown').trim()}:${String(orderId).trim()}`;
}

export function readStoneRequestId(tenantId: string | undefined, orderId: string | number): string | null {
  try {
    return sessionStorage.getItem(stoneRequestStorageKey(tenantId, orderId));
  } catch {
    return null;
  }
}

export function rememberStoneRequestId(tenantId: string | undefined, orderId: string | number, requestId: string): void {
  try {
    sessionStorage.setItem(stoneRequestStorageKey(tenantId, orderId), requestId);
  } catch {
    // Session storage can be unavailable in private webviews; the caller still
    // retains the id for the current mounted panel.
  }
}

export function forgetStoneRequestId(tenantId: string | undefined, orderId: string | number): void {
  try {
    sessionStorage.removeItem(stoneRequestStorageKey(tenantId, orderId));
  } catch {
    // Best effort only; no payment data is stored here.
  }
}
