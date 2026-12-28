import { createHash, timingSafeEqual } from 'node:crypto';
import type { StoneVerifyResult } from './stone-core.ts';

export interface StoneApiEnvironment {
  STONE_ACCOUNT_KEYS_JSON?: string;
  STONE_SECRET_KEY?: string;
  STONE_ACCOUNT_ID?: string;
  STONE_WEBHOOK_USERNAME?: string;
  STONE_WEBHOOK_PASSWORD?: string;
  [key: string]: string | undefined;
}

export interface StoneFetchOptions {
  fetch?: typeof fetch;
  env?: StoneApiEnvironment;
}

export type StoneWebhookHeaders = Record<string, string | string[] | undefined>;
export interface StoneWebhookAuthenticator {
  verify(rawBody: string, headers: StoneWebhookHeaders): StoneWebhookVerificationResult;
}
export type StoneWebhookVerificationResult = StoneVerifyResult;

export class StoneApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;
  constructor(code: string, message: string, status = 502, details?: unknown) {
    super(message); this.name = 'StoneApiError'; this.code = code; this.status = status; this.details = details;
  }
}

const BASE = 'https://api.pagar.me/core/v5/orders';
const text = (v: unknown): string => String(v ?? '').trim();
const normalizedAccount = (v: unknown): string => {
  const account = text(v);
  return /^acc_[A-Za-z0-9_-]+$/.test(account) ? account.toLowerCase() : '';
};
const envValue = (env: StoneApiEnvironment | undefined, key: string): string => text((env ?? process.env)[key]);
function required(value: unknown, code: string, message: string): string {
  const result = text(value); if (!result) throw new StoneApiError(code, message, 503); return result;
}

export function getAccountKey(accountId: string, env?: StoneApiEnvironment): string {
  const account = required(accountId, 'STONE_ACCOUNT_REQUIRED', 'Account Stone obrigatória.');
  const mapped = envValue(env, 'STONE_ACCOUNT_KEYS_JSON');
  if (mapped) {
    let parsed: any;
    try { parsed = JSON.parse(mapped); } catch { throw new StoneApiError('STONE_ACCOUNT_KEYS_INVALID', 'Mapeamento de contas Stone inválido.', 503); }
    const normalized = normalizedAccount(account);
    const entry = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.entries(parsed as Record<string, unknown>).find(([configured]) => normalizedAccount(configured) === normalized)
      : undefined;
    const key = entry?.[1];
    if (typeof key !== 'string' || !key.trim()) throw new StoneApiError('STONE_ACCOUNT_NOT_CONFIGURED', 'Account Stone não configurada.', 503);
    return key.trim();
  }
  const configuredAccount = envValue(env, 'STONE_ACCOUNT_ID');
  const secret = envValue(env, 'STONE_SECRET_KEY');
  if (!configuredAccount || !secret) throw new StoneApiError('STONE_CREDENTIALS_MISSING', 'Credenciais Stone não configuradas no servidor.', 503);
  if (normalizedAccount(configuredAccount) !== normalizedAccount(account)) {
    throw new StoneApiError('STONE_ACCOUNT_MISMATCH', 'Account Stone não autorizada neste servidor.', 403);
  }
  return secret;
}

function authHeader(key: string): string {
  return `Basic ${Buffer.from(`${key}:`, 'utf8').toString('base64')}`;
}
async function responseJson(response: any): Promise<any> {
  try {
    if (typeof response?.text === 'function') {
      const raw = await response.text();
      if (!raw) return null;
      try { return JSON.parse(raw); } catch { throw new StoneApiError('STONE_RESPONSE_INVALID_JSON', 'Resposta Stone não é JSON válido.', 502, { body: raw.slice(0, 2000) }); }
    }
    if (typeof response?.json === 'function') return await response.json();
  } catch (error) {
    if (error instanceof StoneApiError) throw error;
    throw new StoneApiError('STONE_RESPONSE_INVALID_JSON', 'Resposta Stone não é JSON válido.', 502);
  }
  throw new StoneApiError('STONE_RESPONSE_INVALID', 'Resposta Stone inválida.', 502);
}
function assertOrderPayload(payload: any, orderId: string, requireClosed: boolean, expectedStatus = 'paid'): any {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || text(payload.id) !== orderId ||
      (requireClosed && (payload.closed !== true || payload.status !== expectedStatus))) {
    throw new StoneApiError('STONE_RESPONSE_INVALID', 'Stone não confirmou o pedido esperado.', 502,
      { expectedOrderId: orderId });
  }
  return payload;
}
async function requestOrder(accountId: string, orderId: string, method: 'GET' | 'PATCH', options: StoneFetchOptions, body?: any, expectedStatus = 'paid'): Promise<any> {
  const account = required(accountId, 'STONE_ACCOUNT_REQUIRED', 'Account Stone obrigatória.');
  const id = required(orderId, 'STONE_ORDER_ID_REQUIRED', 'Pedido Stone obrigatório.');
  const key = getAccountKey(account, options.env);
  const fetcher = options.fetch || globalThis.fetch;
  if (typeof fetcher !== 'function') throw new StoneApiError('STONE_FETCH_UNAVAILABLE', 'Cliente HTTP Stone indisponível.', 503);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetcher(`${BASE}/${encodeURIComponent(id)}${method === 'PATCH' ? '/closed' : ''}`, {
      method, redirect: 'error', signal: controller.signal,
      headers: { Authorization: authHeader(key), Accept: 'application/json', 'Content-Type': 'application/json' },
      ...(method === 'PATCH' ? { body: JSON.stringify(body || { status: 'paid' }) } : {}),
    });
    const statusCode = Number(response?.status) || 0;
    if (statusCode < 200 || statusCode >= 300) {
      let details: unknown;
      try { details = await responseJson(response); } catch (error) { details = error instanceof StoneApiError ? error.details : undefined; }
      const providerMessage = details && typeof details === 'object'
        ? text((details as any).message || (details as any).error || (details as any).code) : '';
      throw new StoneApiError('STONE_HTTP_ERROR', providerMessage || `Stone retornou HTTP ${statusCode}.`,
        statusCode >= 400 && statusCode < 600 ? statusCode : 502, details);
    }
    // Alguns endpoints de alteração de estado retornam 204 sem corpo. Para o
    // cancelamento, a ausência de corpo não desfaz o sucesso HTTP confirmado.
    if (statusCode === 204) return { id, closed: true, status: expectedStatus };
    const payload = await responseJson(response);
    return assertOrderPayload(payload, id, method === 'PATCH', expectedStatus);
  } catch (error: any) {
    if (error instanceof StoneApiError) throw error;
    if (error?.name === 'AbortError') throw new StoneApiError('STONE_TIMEOUT', 'Tempo limite Stone excedido.', 504);
    throw new StoneApiError('STONE_NETWORK_ERROR', 'Falha de rede ao comunicar com a Stone.', 502);
  } finally { clearTimeout(timer); }
}

export async function closeStoneOrder(accountId: string, orderId: string, options: StoneFetchOptions = {}): Promise<any> {
  try {
    return await requestOrder(accountId, orderId, 'PATCH', options, { status: 'paid' });
  } catch (error) {
    // O webhook pode ter fechado a mesma Order antes do clique no Dashboard.
    // Confirmamos o estado remoto sem enviar cancelamento nem repetir cobrança.
    if (!(error instanceof StoneApiError) || error.code !== 'STONE_HTTP_ERROR') throw error;
    const current = await requestOrder(accountId, orderId, 'GET', options);
    if (current?.closed === true) return current;
    throw error;
  }
}
export function cancelStoneOrder(accountId: string, orderId: string, options: StoneFetchOptions = {}): Promise<any> {
  return requestOrder(accountId, orderId, 'PATCH', options, { status: 'canceled' }, 'canceled');
}
export function getStoneOrder(accountId: string, orderId: string, options: StoneFetchOptions = {}): Promise<any> {
  return requestOrder(accountId, orderId, 'GET', options);
}

/** Dashboard webhook credentials, never the Account Secret Key or PDV login. */
export function verifyStoneWebhook(
  _rawBody: string,
  headers: StoneWebhookHeaders = {},
  env: StoneApiEnvironment = process.env,
): StoneWebhookVerificationResult {
  // Do not trim credentials: the Dashboard and server must use identical bytes.
  const username = env.STONE_WEBHOOK_USERNAME;
  const password = env.STONE_WEBHOOK_PASSWORD;
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password ||
      username.includes(':') || /[\x00-\x1f\x7f]/.test(username + password) ||
      Buffer.byteLength(username, 'utf8') > 256 || Buffer.byteLength(password, 'utf8') > 4096) {
    return { status: 'unconfigured', reason: 'STONE_WEBHOOK_AUTH_UNCONFIGURED' };
  }
  const invalid: StoneWebhookVerificationResult = { status: 'invalid', reason: 'STONE_WEBHOOK_AUTH_INVALID' };
  const authorization = Object.entries(headers).filter(([key]) => key.toLowerCase() === 'authorization');
  if (authorization.length !== 1) return invalid;
  const value = authorization[0][1];
  if (typeof value !== 'string' || value.length > 8192) return invalid;
  const match = /^[\t ]*Basic[\t ]+([A-Za-z0-9+/]+={0,2})[\t ]*$/i.exec(value);
  if (!match) return invalid;
  const decoded = Buffer.from(match[1], 'base64');
  if (decoded.toString('base64') !== match[1]) return invalid;
  const expected = Buffer.from(`${username}:${password}`, 'utf8');
  // Fixed-size digests avoid leaking credential length through the comparison.
  const actualHash = createHash('sha256').update(decoded).digest();
  const expectedHash = createHash('sha256').update(expected).digest();
  return timingSafeEqual(actualHash, expectedHash) ? { status: 'verified' } : invalid;
}

export interface StonePosOrderInput {
  amountCents: number;
  displayName: string;
  customerName: string;
  terminalSerial: string;
  mode: 'listed' | 'direct';
  paymentMethod: 'credit' | 'debit';
  serviceRefererName: string;
}

export function buildStonePosOrderPayload(input: StonePosOrderInput): Record<string, unknown> {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0 || input.amountCents > 2_147_483_647) {
    throw new StoneApiError('STONE_AMOUNT_INVALID', 'Saldo inválido para envio à Stone.', 400);
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(input.terminalSerial) || !['listed', 'direct'].includes(input.mode) ||
      !['credit', 'debit'].includes(input.paymentMethod) || !input.customerName.trim() || !input.displayName.trim()) {
    throw new StoneApiError('STONE_POS_INPUT_INVALID', 'Configuração do pedido Stone inválida.', 400);
  }
  return {
    customer: { name: input.customerName.trim().slice(0, 64) },
    items: [{ amount: input.amountCents, description: input.displayName.trim().slice(0, 64), quantity: 1 }],
    closed: false,
    poi_payment_settings: {
      visible: true, display_name: input.displayName.trim().slice(0, 64),
      print_order_receipt: false, devices_serial_number: [input.terminalSerial],
      ...(input.mode === 'direct' ? {
        payment_setup: { type: input.paymentMethod, installments: 1, installment_type: 'merchant' },
      } : {}),
    },
  };
}

/** Creates an external order. Never retry this POST automatically after uncertainty. */
export async function createStonePosOrder(
  accountId: string, input: StonePosOrderInput, options: StoneFetchOptions = {},
): Promise<{ id: string; amount: number; currency: string; closed: false }> {
  const payload = buildStonePosOrderPayload(input);
  const partner = required(input.serviceRefererName, 'STONE_SERVICE_REFERER_MISSING', 'Identificação do parceiro Stone não configurada.');
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(partner)) throw new StoneApiError('STONE_SERVICE_REFERER_INVALID', 'Identificação do parceiro Stone inválida.', 503);
  const key = getAccountKey(accountId, options.env);
  if (!/^sk_[A-Za-z0-9_-]+$/.test(key)) throw new StoneApiError('STONE_SECRET_KEY_INVALID', 'Chave secreta Stone inválida.', 503);
  if (/^sk_test_/i.test(key)) throw new StoneApiError('STONE_POS_TEST_KEY_UNSUPPORTED', 'O Sandbox não envia pedidos ao POS físico.', 503);
  const fetcher = options.fetch || globalThis.fetch;
  if (typeof fetcher !== 'function') throw new StoneApiError('STONE_FETCH_UNAVAILABLE', 'Cliente HTTP indisponível.', 503);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetcher(`${BASE}/`, {
      method: 'POST', redirect: 'error', signal: controller.signal,
      headers: {
        Authorization: authHeader(key), 'Content-Type': 'application/json', Accept: 'application/json',
        ServiceRefererName: partner,
      },
      body: JSON.stringify(payload),
    });
    if (response.status !== 200 && response.status !== 201) {
      // 408/409/429/5xx or redirect may hide an accepted order. Do not resend.
      const rejected = [400, 401, 403, 404, 405, 422].includes(response.status);
      throw new StoneApiError(rejected ? 'STONE_POS_REJECTED' : 'STONE_POS_RESULT_UNKNOWN',
        rejected ? 'Stone rejeitou a criação do pedido.' : 'Resultado do envio à Stone exige conferência.', rejected ? 422 : 502);
    }
    const result = await responseJson(response);
    const serials = result?.poi_payment_settings?.devices_serial_number;
    if (!result || !/^or_[A-Za-z0-9_-]{1,125}$/.test(text(result.id)) ||
        result.amount !== input.amountCents || result.currency !== 'BRL' || result.closed !== false ||
        (result.account?.id && result.account.id !== accountId) ||
        !Array.isArray(serials) || serials.length !== 1 || serials[0] !== input.terminalSerial) {
      throw new StoneApiError('STONE_POS_RESPONSE_MISMATCH', 'Resposta Stone não corresponde ao pedido.', 502);
    }
    return { id: result.id, amount: result.amount, currency: result.currency, closed: false };
  } catch (error: any) {
    if (error instanceof StoneApiError) throw error;
    throw new StoneApiError(error?.name === 'AbortError' ? 'STONE_POS_TIMEOUT' : 'STONE_POS_NETWORK_ERROR',
      'Resultado do envio à Stone exige conferência antes de nova tentativa.', 502);
  } finally { clearTimeout(timer); }
}
