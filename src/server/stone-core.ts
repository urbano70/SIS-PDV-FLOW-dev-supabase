import { createHash, randomUUID } from 'node:crypto';

export const STONE_PROVIDER = 'STONE_CONNECT' as const;
export const STONE_PAID = 'paid' as const;
export const STONE_REFUNDED = 'refunded' as const;

export type StoneEventKind = typeof STONE_PAID | typeof STONE_REFUNDED;
export type StoneVerificationStatus = 'verified' | 'unconfigured' | 'invalid';
export type StoneIngressStatus = 'received' | 'quarantined';
export type StoneEffectKind = 'payment' | 'refund' | 'fiscal' | 'close_order';
export type StoneEffectStatus = 'started' | 'done' | 'failed' | 'reconciliation';

export type StoneHeaders = Record<string, string | string[] | undefined>;
export type StoneVerifyResult = {
  status: StoneVerificationStatus;
  reason?: string;
};
export type StoneVerifier = (
  raw: string,
  headers: StoneHeaders,
) => StoneVerifyResult | Promise<StoneVerifyResult>;

export interface StoneMetadata {
  raw: Record<string, unknown>;
  schemeName?: string | null;
  authorizationCode?: string | null;
  terminalSerialNumber?: string | null;
  initiatorTransactionKey?: string | null;
  installmentQuantity?: number | null;
  installmentType?: string | null;
  endToEndId?: string | null;
}

export interface StoneEvent {
  provider: typeof STONE_PROVIDER;
  externalEventId: string;
  type: 'charge.paid' | 'charge.refunded';
  kind: StoneEventKind;
  createdAt: string;
  accountId: string;
  chargeId: string;
  amountCents: number;
  currency: string;
  nsu: string | null;
  orderId: string;
  orderCode: string | null;
  externalReference: string | null;
  transactionId: string | null;
  paymentMethod: string | null;
  dataStatus: string;
  paidAt: string | null;
  refundedAt: string | null;
  refundReference: string | null;
  metadata: StoneMetadata;
  rawPayload: string;
  rawSha256: string;
}

export interface StoneParseResult {
  ok: boolean;
  externalEventId: string;
  rawPayload: string;
  rawSha256: string;
  verification: StoneVerifyResult;
  ingressStatus: StoneIngressStatus;
  event?: StoneEvent;
  reason?: string;
}

export interface StoneAttempt {
  id: string;
  tenantId: string;
  orderId: string;
  provider: typeof STONE_PROVIDER;
  status: string;
  amountCents: number;
  paymentMethod?: string | null;
  idempotencyKey: string;
  accountId?: string | null;
  externalChargeId?: string | null;
  externalOrderId?: string | null;
  externalReference?: string | null;
  metadata?: Record<string, unknown> | null;
  responseData?: Record<string, unknown> | null;
}

export interface StoneAttemptRegistration {
  id?: string;
  tenantId: string;
  orderId: string;
  amountCents: number;
  idempotencyKey: string;
  accountId?: string | null;
  externalChargeId?: string | null;
  externalOrderId?: string | null;
  externalReference?: string | null;
  paymentMethod?: string | null;
  installments?: number;
  metadata?: Record<string, unknown>;
}

export interface StoneWebhookIngress {
  externalEventId: string;
  rawPayload: string;
  rawSha256: string;
  verificationStatus: StoneVerificationStatus;
  verificationReason?: string;
  ingressStatus: StoneIngressStatus;
  event?: StoneEvent;
}

export interface StoneIngestResult {
  id: string;
  externalEventId: string;
  status: string;
  duplicate: boolean;
  conflict: boolean;
  receiptCount?: number;
}

export interface StoneWebhookRecord {
  id: string;
  externalEventId: string;
  rawPayload: string;
  rawSha256: string;
  verificationStatus: StoneVerificationStatus;
  status: string;
  event?: StoneEvent;
  attemptCount?: number;
  effectResult?: Record<string, unknown> | null;
}

export interface StoneWebhookLease extends StoneWebhookRecord {
  leaseOwner: string;
  leaseUntil?: string;
}

export type StoneEffectClaim =
  | { status: 'claimed'; requestId: string; result?: Record<string, unknown> | null }
  | { status: 'done'; requestId: string; result?: Record<string, unknown> | null }
  | { status: 'failed'; requestId: string; result?: Record<string, unknown> | null }
  | { status: 'reconciliation'; requestId: string; result?: Record<string, unknown> | null };

export interface StoneStorePort {
  registerAttempt(input: StoneAttemptRegistration): Promise<StoneAttempt>;
  ingestWebhook(input: StoneWebhookIngress): Promise<StoneIngestResult>;
  claimWebhook(workerId: string, leaseSeconds?: number): Promise<StoneWebhookLease | null>;
  findAttempt(input: {
    accountId: string;
    chargeId: string;
    orderId: string;
    externalReference?: string | null;
  }): Promise<StoneAttempt | null>;
  claimEffect(input: {
    tenantId: string;
    attemptId: string;
    orderId: string;
    effect: StoneEffectKind;
    requestId: string;
  }): Promise<StoneEffectClaim>;
  finishEffect(input: {
    tenantId: string;
    attemptId: string;
    orderId: string;
    effect: StoneEffectKind;
    requestId: string;
    status: Exclude<StoneEffectStatus, 'started'>;
    result?: Record<string, unknown> | null;
    event: StoneEvent;
  }): Promise<void>;
  finishWebhook(input: {
    id: string;
    status: 'applied' | 'failed' | 'pending_reconciliation' | 'quarantined';
    error?: string | null;
  }): Promise<void>;
  requeueLinkedWebhooks?(): Promise<number>;
  recoverFailedAccountMismatch?(): Promise<number>;
  recoverInactiveOrderFailures?(): Promise<number>;
  deferUnmatchedWebhook?(inboxId: string): Promise<boolean>;
  isEnabled(tenantId: string): Promise<boolean>;
}

export interface StoneWorkerDeps {
  applyPayment: (
    tenantId: string,
    attempt: StoneAttempt,
    event: StoneEvent,
  ) => Promise<{ fullyPaid: boolean }>;
  issueFiscal: (
    tenantId: string,
    orderId: string,
    paymentMethod: string | null,
  ) => Promise<void>;
  shouldIssueFiscal?: (tenantId: string, paymentMethod?: string | null) => Promise<boolean>;
  closeStoneOrder: (attempt: StoneAttempt, event: StoneEvent) => Promise<void>;
  isEnabled: (tenantId: string) => Promise<boolean>;
}

const text = (value: unknown): string => String(value ?? '').trim();
const nonEmpty = (value: unknown): string | null => text(value) || null;
const isoOrNull = (value: unknown): string | null => {
  const candidate = nonEmpty(value);
  return candidate && !Number.isNaN(Date.parse(candidate)) ? candidate : null;
};
const isObject = (value: unknown): value is Record<string, any> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));

const alias = (object: Record<string, any>, ...keys: string[]): unknown => {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(object, key) && object[key] !== undefined) return object[key];
  }
  return undefined;
};

const asInteger = (value: unknown, field: string): number => {
  if (value === null || value === undefined || value === '') throw new Error(`STONE_${field.toUpperCase()}_MISSING`);
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new Error(`STONE_${field.toUpperCase()}_INVALID`);
  return parsed;
};

export const rawText = (raw: string | Uint8Array): string =>
  typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8');

export const sha256 = (raw: string): string => createHash('sha256').update(raw, 'utf8').digest('hex');

export const stableExternalEventId = (raw: string, parsedId?: unknown): string => {
  const id = nonEmpty(parsedId);
  return id || `sha256:${sha256(raw)}`;
};

const normalizeVerification = (value: StoneVerifyResult | undefined): StoneVerifyResult => {
  if (!value || value.status === 'unconfigured') return { status: 'unconfigured', reason: value?.reason || 'STONE_WEBHOOK_VERIFY_UNCONFIGURED' };
  if (value.status === 'verified') return value;
  return { status: 'invalid', reason: value.reason || 'STONE_WEBHOOK_VERIFY_INVALID' };
};

const normalizedMetadata = (value: unknown): StoneMetadata => {
  const raw = isObject(value) ? value : {};
  const installment = alias(raw, 'installment_quantity', 'installmentQuantity');
  const parsedInstallment = installment === null || installment === undefined || installment === ''
    ? null
    : Number(installment);
  return {
    raw,
    schemeName: nonEmpty(alias(raw, 'scheme_name', 'schemeName')),
    authorizationCode: nonEmpty(alias(raw, 'authorization_code', 'authorizationCode')),
    terminalSerialNumber: nonEmpty(alias(raw, 'terminal_serial_number', 'terminalSerialNumber')),
    initiatorTransactionKey: nonEmpty(alias(raw, 'initiator_transaction_key', 'initiatorTransactionKey')),
    installmentQuantity: parsedInstallment === null || !Number.isFinite(parsedInstallment) ? null : parsedInstallment,
    installmentType: nonEmpty(alias(raw, 'installment_type', 'installmentType')),
    endToEndId: nonEmpty(alias(raw, 'end_to_end_id', 'endToEndId', 'e2e_id', 'e2eId')),
  };
};

export const parseStoneWebhook = async (
  raw: string | Uint8Array,
  headers: StoneHeaders = {},
  verify?: StoneVerifier,
): Promise<StoneParseResult> => {
  const rawPayload = rawText(raw);
  const rawSha256 = sha256(rawPayload);
  let parsed: Record<string, any> | null = null;
  try {
    const candidate = JSON.parse(rawPayload);
    if (isObject(candidate)) parsed = candidate;
  } catch {
    // Keep the exact body in quarantine; never log it or attempt a financial effect.
  }

  const verification = normalizeVerification(verify ? await verify(rawPayload, headers) : undefined);
  const parsedEventId = nonEmpty(parsed?.id);
  const externalEventId = stableExternalEventId(rawPayload, parsedEventId);
  const quarantined: StoneParseResult = {
    ok: false,
    externalEventId,
    rawPayload,
    rawSha256,
    verification,
    ingressStatus: 'quarantined',
  };
  if (!parsed) return { ...quarantined, reason: 'STONE_WEBHOOK_JSON_INVALID' };

  try {
    const type = text(parsed.type).toLowerCase();
    if (type !== 'charge.paid' && type !== 'charge.refunded') {
      return { ...quarantined, reason: 'STONE_WEBHOOK_TYPE_UNSUPPORTED' };
    }
    const data = isObject(parsed.data) ? parsed.data : null;
    const account = isObject(parsed.account) ? parsed.account : null;
    const order = data && isObject(alias(data, 'order')) ? alias(data, 'order') as Record<string, any> : null;
    const transaction = data && isObject(alias(data, 'last_transaction', 'lastTransaction'))
      ? alias(data, 'last_transaction', 'lastTransaction') as Record<string, any>
      : null;
    if (!data || !account || !order) return { ...quarantined, reason: 'STONE_WEBHOOK_ENVELOPE_INCOMPLETE' };

    const accountId = nonEmpty(alias(account, 'id'));
    const chargeId = nonEmpty(alias(data, 'id'));
    const orderId = nonEmpty(alias(order, 'id'));
    const createdAt = nonEmpty(alias(parsed, 'created_at', 'createdAt'));
    const currency = text(alias(data, 'currency')).toUpperCase();
    const dataStatus = text(alias(data, 'status')).toLowerCase();
    if (!parsedEventId) return { ...quarantined, reason: 'STONE_WEBHOOK_EVENT_ID_MISSING' };
    if (!accountId || !chargeId || !orderId || !createdAt || !currency || !dataStatus) {
      return { ...quarantined, reason: 'STONE_WEBHOOK_REQUIRED_FIELD_MISSING' };
    }
    if (Number.isNaN(Date.parse(createdAt))) return { ...quarantined, reason: 'STONE_WEBHOOK_CREATED_AT_INVALID' };
    if (currency !== 'BRL') return { ...quarantined, reason: 'STONE_WEBHOOK_CURRENCY_UNSUPPORTED' };
    if (type === 'charge.paid' && dataStatus !== 'paid') return { ...quarantined, reason: 'STONE_WEBHOOK_PAID_STATUS_INVALID' };
    if (type === 'charge.refunded' && !['canceled', 'cancelled', 'refunded'].includes(dataStatus)) {
      return { ...quarantined, reason: 'STONE_WEBHOOK_REFUND_STATUS_INVALID' };
    }

    const metadata = normalizedMetadata(alias(data, 'metadata'));
    const amountValue = type === 'charge.refunded'
      ? alias(data, 'canceled_amount', 'canceledAmount', 'amount', 'paid_amount', 'paidAmount')
      : alias(data, 'paid_amount', 'paidAmount', 'amount');
    const amountCents = asInteger(amountValue, 'amount');
    const orderCode = nonEmpty(alias(order, 'code'));
    const nsu = nonEmpty(alias(data, 'code'));
    const transactionId = nonEmpty(transaction && alias(transaction, 'id'));
    const externalReference = orderCode || metadata.initiatorTransactionKey || nonEmpty(alias(data, 'code'));
    const rawPaymentMethod = nonEmpty(alias(data, 'payment_method', 'paymentMethod', 'payment_type', 'paymentType'))
      || nonEmpty(transaction && alias(transaction, 'payment_method', 'paymentMethod', 'payment_type', 'paymentType', 'transaction_type', 'transactionType'))
      || nonEmpty(alias(metadata.raw, 'payment_method', 'paymentMethod', 'payment_type', 'paymentType', 'transaction_type', 'transactionType'));
    // Cash não é um resultado válido de uma cobrança Stone Connect. Alguns
    // payloads legados usavam cash como fallback quando o tipo não vinha.
    const paymentMethod = ['cash', 'money', 'dinheiro'].includes(rawPaymentMethod.toLowerCase()) ? null : rawPaymentMethod;
    const refundReference = type === 'charge.refunded'
      ? transactionId || nonEmpty(alias(data, 'code')) || chargeId
      : null;
    const event: StoneEvent = {
      provider: STONE_PROVIDER,
      externalEventId,
      type: type as StoneEvent['type'],
      kind: type === 'charge.paid' ? STONE_PAID : STONE_REFUNDED,
      createdAt,
      accountId,
      chargeId,
      amountCents,
      currency,
      nsu,
      orderId,
      orderCode,
      externalReference,
      transactionId,
      paymentMethod,
      dataStatus,
      paidAt: isoOrNull(alias(data, 'paid_at', 'paidAt')),
      refundedAt: isoOrNull(alias(data, 'canceled_at', 'canceledAt', 'refunded_at', 'refundedAt')),
      refundReference,
      metadata,
      rawPayload,
      rawSha256,
    };
    return {
      ok: verification.status === 'verified',
      externalEventId,
      rawPayload,
      rawSha256,
      verification,
      ingressStatus: verification.status === 'verified' ? 'received' : 'quarantined',
      event,
      reason: verification.status === 'verified' ? undefined : verification.reason,
    };
  } catch (error: any) {
    return { ...quarantined, reason: error?.message || 'STONE_WEBHOOK_SCHEMA_INVALID' };
  }
};

export const ingressFromParse = (parsed: StoneParseResult): StoneWebhookIngress => ({
  // An unauthenticated sender must not reserve the provider's trusted event ID.
  // The original ID remains in the raw/normalized event for restricted audit.
  externalEventId: parsed.verification.status === 'verified'
    ? parsed.externalEventId : `unverified:${parsed.rawSha256}`,
  rawPayload: parsed.rawPayload,
  rawSha256: parsed.rawSha256,
  verificationStatus: parsed.verification.status,
  verificationReason: parsed.verification.reason || parsed.reason,
  ingressStatus: parsed.ingressStatus,
  event: parsed.event,
});

export const amountMatchesAttempt = (event: StoneEvent, attempt: StoneAttempt): boolean =>
  // Uma tentativa pode ser capturada em mais de uma transação. Cada evento
  // precisa ser positivo e não pode ultrapassar o valor reservado; o acumulado
  // é validado por stageStonePaid antes de finalizar o pedido.
  Number.isSafeInteger(attempt.amountCents) && Number.isSafeInteger(event.amountCents) &&
  event.amountCents > 0 && event.amountCents <= attempt.amountCents;

export const stonePaymentRequestId = (event: StoneEvent): string =>
  // transactionId/eventId diferencia parcelas da mesma charge e mantém o
  // mesmo requestId quando o provedor reenvia exatamente o mesmo webhook.
  `stone:${event.chargeId}:${event.transactionId || event.externalEventId || event.kind}`;

export const isAmbiguousStoneError = (error: unknown): boolean => {
  const candidate = error as any;
  if (candidate?.ambiguous === true) return true;
  const code = text(candidate?.code).toUpperCase();
  const message = text(candidate?.message || error).toLowerCase();
  return ['TIMEOUT', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'UNKNOWN_RESULT', 'AMBIGUOUS'].includes(code) ||
    /timeout|timed out|connection reset|unknown result|ambiguous|socket hang up/.test(message);
};

const errorText = (error: unknown): string => {
  const candidate = text((error as any)?.code).toUpperCase();
  return /^[A-Z][A-Z0-9_:-]{0,79}$/.test(candidate) ? candidate : 'STONE_WORKER_FAILED';
};

export interface StoneProcessResult {
  status: 'applied' | 'quarantined' | 'failed' | 'pending_reconciliation';
  reason?: string;
  tenantId?: string;
  attemptId?: string;
}

type StoneEffectRunResult = {
  status: Exclude<StoneEffectStatus, 'started'> | 'done';
  result?: Record<string, unknown> | null;
  reason?: string;
};

const runStoneEffectOnce = async <T extends Record<string, unknown> | void>(
  store: StoneStorePort,
  input: {
    tenantId: string;
    attemptId: string;
    orderId: string;
    effect: StoneEffectKind;
    requestId: string;
    event: StoneEvent;
  },
  callback: () => Promise<T>,
): Promise<StoneEffectRunResult> => {
  let claim: StoneEffectClaim;
  try {
    claim = await store.claimEffect(input);
  } catch (error) {
    return { status: 'reconciliation', reason: errorText(error) };
  }
  if (claim.status === 'done') return { status: 'done', result: claim.result };
  if (claim.status === 'failed') return { status: 'failed', result: claim.result, reason: 'STONE_EFFECT_ALREADY_FAILED' };
  if (claim.status === 'reconciliation') {
    return { status: 'reconciliation', result: claim.result, reason: 'STONE_EFFECT_REQUIRES_RECONCILIATION' };
  }
  try {
    const value = await callback();
    const result = (value && typeof value === 'object' ? value : null) as Record<string, unknown> | null;
    await store.finishEffect({ ...input, status: 'done', result, event: input.event });
    return { status: 'done', result };
  } catch (error) {
    const status: Exclude<StoneEffectStatus, 'started'> = isAmbiguousStoneError(error) ? 'reconciliation' : 'failed';
    const reason = errorText(error);
    await store.finishEffect({ ...input, status, result: { error: reason }, event: input.event });
    return { status, result: { error: reason }, reason };
  }
};

export const processStoneWebhook = async (
  store: StoneStorePort,
  deps: StoneWorkerDeps,
  lease: StoneWebhookLease,
): Promise<StoneProcessResult> => {
  const event = lease.event;
  const quarantine = async (reason: string): Promise<StoneProcessResult> => {
    await store.finishWebhook({ id: lease.id, status: 'quarantined', error: reason });
    return { status: 'quarantined', reason };
  };
  if (!event || lease.verificationStatus !== 'verified') {
    return quarantine(lease.verificationStatus === 'verified' ? 'STONE_EVENT_UNPARSED' : 'STONE_WEBHOOK_NOT_VERIFIED');
  }

  let attempt: StoneAttempt | null;
  try {
    attempt = await store.findAttempt({
      accountId: event.accountId,
      chargeId: event.chargeId,
      orderId: event.orderId,
      externalReference: event.externalReference,
    });
  } catch (error) {
    const reason = errorText(error);
    await store.finishWebhook({ id: lease.id, status: 'pending_reconciliation', error: reason });
    return { status: 'pending_reconciliation', reason };
  }
  if (!attempt) {
    if (store.deferUnmatchedWebhook) {
      try {
        if (await store.deferUnmatchedWebhook(lease.id)) {
          return { status: 'pending_reconciliation', reason: 'STONE_ATTEMPT_NOT_FOUND_DEFERRED' };
        }
      } catch (error) {
        const reason = errorText(error);
        await store.finishWebhook({ id: lease.id, status: 'pending_reconciliation', error: reason });
        return { status: 'pending_reconciliation', reason };
      }
    }
    return quarantine('STONE_ATTEMPT_NOT_FOUND');
  }
  if (attempt.provider !== STONE_PROVIDER || !amountMatchesAttempt(event, attempt)) {
    return quarantine('STONE_ATTEMPT_AMOUNT_OR_PROVIDER_MISMATCH');
  }
  if (text(attempt.externalChargeId) && text(attempt.externalChargeId) !== event.chargeId) {
    return quarantine('STONE_EXTERNAL_CHARGE_MISMATCH');
  }
  if (text(attempt.externalOrderId) && text(attempt.externalOrderId) !== event.orderId) {
    return quarantine('STONE_EXTERNAL_ORDER_MISMATCH');
  }
  const expectedTerminal = text(
    attempt.metadata?.terminalSerial ?? attempt.metadata?.terminal_serial,
  );
  const observedTerminal = text(event.metadata.terminalSerialNumber);
  if (observedTerminal && expectedTerminal && observedTerminal !== expectedTerminal) {
    return quarantine('STONE_TERMINAL_SERIAL_MISMATCH');
  }
  if (event.kind === STONE_PAID && text(attempt.status).toUpperCase() === 'REFUNDED') {
    return quarantine('STONE_PAID_AFTER_REFUND_IGNORED');
  }
  if (text(attempt.status).toUpperCase() === 'CANCELED') {
    return quarantine('STONE_PAYMENT_AFTER_CANCEL_IGNORED');
  }
  if (!(await deps.isEnabled(attempt.tenantId))) return quarantine('STONE_CONNECT_DISABLED');

  const paymentEffect: Extract<StoneEffectKind, 'payment' | 'refund'> = event.kind === STONE_REFUNDED ? 'refund' : 'payment';
  const paymentRequestId = stonePaymentRequestId(event);
  const payment = await runStoneEffectOnce(
    store,
    {
      tenantId: attempt.tenantId,
      attemptId: attempt.id,
      orderId: attempt.orderId,
      effect: paymentEffect,
      requestId: paymentRequestId,
      event,
    },
    async () => deps.applyPayment(attempt!.tenantId, attempt!, event),
  );

  if (payment.status !== 'done') {
    const status = payment.status === 'reconciliation' ? 'pending_reconciliation' : 'failed';
    await store.finishWebhook({ id: lease.id, status, error: payment.reason || 'STONE_PAYMENT_EFFECT_FAILED' });
    return { status, reason: payment.reason || 'STONE_PAYMENT_EFFECT_FAILED', tenantId: attempt.tenantId, attemptId: attempt.id };
  }
  if (event.kind === STONE_REFUNDED) {
    await store.finishWebhook({ id: lease.id, status: 'applied' });
    return { status: 'applied', tenantId: attempt.tenantId, attemptId: attempt.id };
  }

  // Close this provider operation immediately after it is confirmed.
  // `fullyPaid` refers to the local restaurant order, not to this individual
  // Stone operation. A guest payment may be partial for the restaurant order
  // and must still disappear from the terminal so the next guest can pay.
  const close = await runStoneEffectOnce(
    store,
    {
      tenantId: attempt.tenantId,
      attemptId: attempt.id,
      orderId: attempt.orderId,
      effect: 'close_order',
      requestId: `stone:${event.chargeId}:close_order`,
      event,
    },
    async () => { await deps.closeStoneOrder(attempt!, event); },
  );

  const outcomes = [close];
  if (close.status === 'done' && deps.shouldIssueFiscal && await deps.shouldIssueFiscal(attempt.tenantId, event.paymentMethod)) {
    const fiscal = await runStoneEffectOnce(
      store,
      {
        tenantId: attempt.tenantId,
        attemptId: attempt.id,
        orderId: attempt.orderId,
        effect: 'fiscal',
        requestId: `stone:${event.chargeId}:fiscal`,
        event,
      },
      async () => {
        await deps.issueFiscal(attempt!.tenantId, attempt!.orderId, event.paymentMethod);
      },
    );
    outcomes.push(fiscal);
  }
  const status: StoneProcessResult['status'] = outcomes.some(item => item.status === 'reconciliation')
    ? 'pending_reconciliation'
    : outcomes.some(item => item.status === 'failed') ? 'failed' : 'applied';
  const reason = outcomes.find(item => item.status !== 'done')?.reason;
  await store.finishWebhook({ id: lease.id, status, error: reason || null });
  return { status, reason, tenantId: attempt.tenantId, attemptId: attempt.id };
};

export const runStoneWorkerOnce = async (
  store: StoneStorePort,
  deps: StoneWorkerDeps,
  workerId = `stone-worker:${randomUUID()}`,
  leaseSeconds = 60,
): Promise<StoneProcessResult | null> => {
  const lease = await store.claimWebhook(workerId, leaseSeconds);
  return lease ? processStoneWebhook(store, deps, lease) : null;
};
