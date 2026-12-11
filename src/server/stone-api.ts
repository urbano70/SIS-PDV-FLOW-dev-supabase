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
    const key = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed[account] : undefined;
    if (typeof key !== 'string' || !key.trim()) throw new StoneApiError('STONE_ACCOUNT_NOT_CONFIGURED', 'Account Stone não configurada.', 503);
    return key.trim();
  }
  const configuredAccount = envValue(env, 'STONE_ACCOUNT_ID');
  const secret = envValue(env, 'STONE_SECRET_KEY');
  if (!configuredAccount || !secret) throw new StoneApiError('STONE_CREDENTIALS_MISSING', 'Credenciais Stone não configuradas no servidor.', 503);
  if (configuredAccount !== account) throw new StoneApiError('STONE_ACCOUNT_MISMATCH', 'Account Stone não autorizada neste servidor.', 403);
  return secret;
}

function authHeader(key: string): string {
  return `Basic ${Buffer.from(`${key}:`, 'utf8').toString('base64')}`;
}
async function responseJson(response: any): Promise<any> {
  try {
    if (typeof response?.json === 'function') return await response.json();
    if (typeof response?.text === 'function') {
      const raw = await response.text(); return raw ? JSON.parse(raw) : null;
    }
  } catch { throw new StoneApiError('STONE_RESPONSE_INVALID_JSON', 'Resposta Stone não é JSON válido.', 502); }
  throw new StoneApiError('STONE_RESPONSE_INVALID', 'Resposta Stone inválida.', 502);
}
function assertOrderPayload(payload: any, orderId: string, requireClosed: boolean): any {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || text(payload.id) !== orderId ||
      (requireClosed && (payload.closed !== true || payload.status !== 'paid'))) {
    throw new StoneApiError('STONE_RESPONSE_INVALID', 'Stone não confirmou o pedido esperado.', 502,
      { expectedOrderId: orderId });
  }
  return payload;
}
async function requestOrder(accountId: string, orderId: string, method: 'GET' | 'PATCH', options: StoneFetchOptions, body?: any): Promise<any> {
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
      ...(method === 'PATCH' ? { body: JSON.stringify({ status: 'paid' }) } : {}),
    });
    if (response?.status !== 200) {
      throw new StoneApiError('STONE_HTTP_ERROR', `Stone retornou HTTP ${Number(response?.status) || 0}.`,
        Number(response?.status) >= 400 && Number(response?.status) < 600 ? Number(response.status) : 502);
    }
    const payload = await responseJson(response);
    return assertOrderPayload(payload, id, method === 'PATCH');
  } catch (error: any) {
    if (error instanceof StoneApiError) throw error;
    if (error?.name === 'AbortError') throw new StoneApiError('STONE_TIMEOUT', 'Tempo limite Stone excedido.', 504);
    throw new StoneApiError('STONE_NETWORK_ERROR', 'Falha de rede ao comunicar com a Stone.', 502);
  } finally { clearTimeout(timer); }
}

export function closeStoneOrder(accountId: string, orderId: string, options: StoneFetchOptions = {}): Promise<any> {
  return requestOrder(accountId, orderId, 'PATCH', options, { status: 'paid' });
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
