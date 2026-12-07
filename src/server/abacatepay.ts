import crypto from 'node:crypto';
import type { PaymentPublicConfig } from '../lib/planCatalog';
import {
  BILLING_DUE_DAY,
  MIN_PRORATA_CENTS,
  VALIDATION_CHARGE_CENTS,
  formatCellphone,
  formatTaxId,
} from '../lib/billingMath';

export interface AbacatePayCustomerInput {
  name: string;
  email: string;
  cellphone: string;
  taxId: string;
}

export interface AbacatePayTransparentPixInput {
  amount: number;
  expiresIn?: number;
  description: string;
  externalId: string;
  customer: AbacatePayCustomerInput;
  metadata?: Record<string, string>;
}

export interface AbacatePayTransparentCardInput {
  amount: number;
  token?: string;
  cardToken?: string;
  installmentCount?: number;
  description: string;
  externalId: string;
  customer: AbacatePayCustomerInput;
  metadata?: Record<string, string>;
}

export interface AbacatePayChargeResult {
  id: string;
  status: string;
  amount: number;
  devMode: boolean;
  brCode?: string;
  brCodeBase64?: string;
  expiresAt?: string;
  cardToken?: string;
  brand?: string;
  lastFour?: string;
  customerId?: string;
  raw: Record<string, any>;
}

export class AbacatePayError extends Error {
  status: number;
  details?: unknown;
  constructor(message: string, status = 502, details?: unknown) {
    super(message);
    this.name = 'AbacatePayError';
    this.status = status;
    this.details = details;
  }
}

function getApiBase(): string {
  return (process.env.ABACATEPAY_API_BASE || 'https://api.abacatepay.com/v2').replace(/\/$/, '');
}

export function getAbacatePayApiKey(): string {
  return (process.env.ABACATEPAY_API_KEY || '').trim();
}

export function getAbacatePayPublicKey(): string {
  return (process.env.ABACATEPAY_PUBLIC_KEY || process.env.VITE_ABACATEPAY_PUBLIC_KEY || '').trim();
}

export function isAbacatePayDevMode(): boolean {
  const key = getAbacatePayApiKey();
  if (!key) return true;
  return key.startsWith('abc_dev_');
}

export function getAbacatePayClientConfig(): PaymentPublicConfig {
  const apiKey = getAbacatePayApiKey();
  const publicKey = getAbacatePayPublicKey();
  const enabled = Boolean(apiKey);
  return {
    enabled,
    devMode: isAbacatePayDevMode(),
    publicKey,
    pixEnabled: enabled,
    cardEnabled: enabled && Boolean(publicKey),
    billingDueDay: BILLING_DUE_DAY,
    minProrataCents: MIN_PRORATA_CENTS,
    validationCents: VALIDATION_CHARGE_CENTS,
  };
}

function extractApiError(payload: any, fallback: string): string {
  if (!payload) return fallback;
  if (typeof payload.error === 'string' && payload.error.trim()) return payload.error;
  if (payload.error && typeof payload.error.message === 'string') return payload.error.message;
  if (typeof payload.message === 'string' && payload.message.trim()) return payload.message;
  return fallback;
}

async function abacateRequest(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: Record<string, any> } = {}
): Promise<any> {
  const apiKey = getAbacatePayApiKey();
  if (!apiKey) {
    throw new AbacatePayError(
      'Integração AbacatePay não configurada no servidor (ABACATEPAY_API_KEY ausente).',
      503
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const res = await fetch(`${getApiBase()}${path}`, {
      method: options.method || 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal,
    });

    const text = await res.text();
    let payload: any = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = { raw: text };
    }

    if (!res.ok || payload?.success === false) {
      throw new AbacatePayError(
        extractApiError(payload, `AbacatePay retornou HTTP ${res.status}`),
        res.status >= 400 && res.status < 500 ? res.status : 502,
        payload
      );
    }

    return payload?.data ?? payload;
  } catch (err: any) {
    if (err instanceof AbacatePayError) throw err;
    if (err?.name === 'AbortError') {
      throw new AbacatePayError('Tempo limite excedido ao comunicar com a AbacatePay.', 504);
    }
    throw new AbacatePayError(err?.message || 'Falha de rede ao comunicar com a AbacatePay.', 502);
  } finally {
    clearTimeout(timer);
  }
}

function normalizeChargeResult(data: any): AbacatePayChargeResult {
  const obj = data?.transparent || data || {};
  return {
    id: String(obj.id || ''),
    status: String(obj.status || 'PENDING').toUpperCase(),
    amount: Number(obj.amount ?? 0),
    devMode: Boolean(obj.devMode ?? isAbacatePayDevMode()),
    brCode: obj.brCode ? String(obj.brCode) : undefined,
    brCodeBase64: obj.brCodeBase64 ? String(obj.brCodeBase64) : undefined,
    expiresAt: obj.expiresAt ? String(obj.expiresAt) : undefined,
    cardToken: obj.cardToken ? String(obj.cardToken) : undefined,
    brand: obj.brand ? String(obj.brand) : obj.card?.brand ? String(obj.card.brand) : undefined,
    lastFour: obj.lastFour
      ? String(obj.lastFour)
      : obj.card?.lastFour
        ? String(obj.card.lastFour)
        : undefined,
    customerId: obj.customerId
      ? String(obj.customerId)
      : obj.customer?.id
        ? String(obj.customer.id)
        : undefined,
    raw: obj,
  };
}

function formatCustomerPayload(customer: AbacatePayCustomerInput) {
  return {
    name: customer.name.trim(),
    email: customer.email.trim().toLowerCase(),
    cellphone: formatCellphone(customer.cellphone),
    taxId: formatTaxId(customer.taxId),
  };
}

export async function createTransparentPix(
  input: AbacatePayTransparentPixInput
): Promise<AbacatePayChargeResult> {
  const data = await abacateRequest('/transparents/create', {
    method: 'POST',
    body: {
      method: 'PIX',
      data: {
        amount: Math.round(input.amount),
        expiresIn: input.expiresIn ?? 1800,
        description: input.description.slice(0, 140),
        externalId: input.externalId,
        customer: formatCustomerPayload(input.customer),
        ...(input.metadata ? { metadata: input.metadata } : {}),
      },
    },
  });
  return normalizeChargeResult(data);
}

export async function createTransparentCard(
  input: AbacatePayTransparentCardInput
): Promise<AbacatePayChargeResult> {
  if (!input.token && !input.cardToken) {
    throw new AbacatePayError('Token do cartão obrigatório para cobrança transparente.', 400);
  }
  const data = await abacateRequest('/transparents/create', {
    method: 'POST',
    body: {
      method: 'CARD',
      data: {
        amount: Math.round(input.amount),
        ...(input.token ? { token: input.token } : {}),
        ...(input.cardToken ? { cardToken: input.cardToken } : {}),
        installmentCount: input.installmentCount ?? 1,
        description: input.description.slice(0, 140),
        externalId: input.externalId,
        customer: formatCustomerPayload(input.customer),
        ...(input.metadata ? { metadata: input.metadata } : {}),
      },
    },
  });
  return normalizeChargeResult(data);
}

export async function checkTransparentCharge(id: string): Promise<AbacatePayChargeResult> {
  const encoded = encodeURIComponent(id);
  if (id.startsWith('card_')) {
    const data = await abacateRequest(`/transparents/get?id=${encoded}`, { method: 'GET' });
    return normalizeChargeResult(data);
  }
  try {
    const data = await abacateRequest(`/transparents/check?id=${encoded}`, { method: 'GET' });
    return normalizeChargeResult({ id, ...data });
  } catch {
    const data = await abacateRequest(`/transparents/get?id=${encoded}`, { method: 'GET' });
    return normalizeChargeResult(data);
  }
}

export async function simulateTransparentPixPayment(id: string): Promise<AbacatePayChargeResult> {
  if (!isAbacatePayDevMode()) {
    throw new AbacatePayError('Simulação de Pix só é permitida no Modo Teste (abc_dev_).', 403);
  }
  const encoded = encodeURIComponent(id);
  const data = await abacateRequest(`/transparents/simulate-payment?id=${encoded}`, {
    method: 'POST',
    body: { metadata: { simulatedBy: 'fechaconta_dev_checkout' } },
  });
  return normalizeChargeResult(data);
}

export function isAbacatePayStatusPaid(status: string | undefined | null): boolean {
  const normalized = String(status || '').toUpperCase();
  return normalized === 'PAID' || normalized === 'APPROVED' || normalized === 'COMPLETED';
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyAbacatePayWebhook(params: {
  querySecret?: string;
  headerSecret?: string;
  signatureHeader?: string;
  rawBody?: Buffer | string;
}): { ok: boolean; status: number; reason?: string } {
  const expectedSecret = (process.env.ABACATEPAY_WEBHOOK_SECRET || '').trim();
  if (!expectedSecret) {
    return {
      ok: false,
      status: 503,
      reason: 'ABACATEPAY_WEBHOOK_SECRET não configurado no servidor.',
    };
  }

  const providedSecret = (params.querySecret || params.headerSecret || '').trim();
  if (!providedSecret || !timingSafeEqualStr(providedSecret, expectedSecret)) {
    return { ok: false, status: 401, reason: 'Webhook secret inválido.' };
  }

  const hmacKey = (process.env.ABACATEPAY_WEBHOOK_PUBLIC_KEY || '').trim();
  const signature = (params.signatureHeader || '').trim();
  if (hmacKey && signature && params.rawBody) {
    const rawBuffer = Buffer.isBuffer(params.rawBody)
      ? params.rawBody
      : Buffer.from(params.rawBody, 'utf8');
    const digestBase64 = crypto.createHmac('sha256', hmacKey).update(rawBuffer).digest('base64');
    const digestHex = crypto.createHmac('sha256', hmacKey).update(rawBuffer).digest('hex');
    const cleanSig = signature.replace(/^sha256=/i, '');
    if (!timingSafeEqualStr(cleanSig, digestBase64) && !timingSafeEqualStr(cleanSig, digestHex)) {
      return { ok: false, status: 401, reason: 'Assinatura HMAC do webhook inválida.' };
    }
  }

  return { ok: true, status: 200 };
}

function getCheckoutCipherKey(): Buffer {
  const seed =
    process.env.CHECKOUT_ENCRYPTION_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.ABACATEPAY_WEBHOOK_SECRET ||
    'fechaconta-dev-ephemeral-key';
  return crypto.createHash('sha256').update(seed, 'utf8').digest();
}

export function encryptCheckoutSecret(plainText: string): string {
  const key = getCheckoutCipherKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptCheckoutSecret(payload: string): string {
  const parts = String(payload || '').split('.');
  if (parts.length !== 3) {
    throw new Error('Credencial temporária de checkout inválida.');
  }
  const key = getCheckoutCipherKey();
  const iv = Buffer.from(parts[0], 'base64');
  const tag = Buffer.from(parts[1], 'base64');
  const encrypted = Buffer.from(parts[2], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}
