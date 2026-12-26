import { randomUUID } from 'node:crypto';
import type {
  StoneAttempt,
  StoneAttemptRegistration,
  StoneEffectClaim,
  StoneEffectKind,
  StoneEvent,
  StoneIngestResult,
  StoneStorePort,
  StoneWebhookIngress,
  StoneWebhookLease,
} from './stone-core.ts';
import { STONE_PROVIDER } from './stone-core.ts';

export class StoneStorageUnavailableError extends Error {
  readonly status = 503;
  constructor(message = 'STONE_CONNECT_STORAGE_UNAVAILABLE') {
    super(message);
    this.name = 'StoneStorageUnavailableError';
  }
}

type SupabaseLike = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data?: unknown; error?: any }>;
  from: (table: string) => any;
};

const text = (value: unknown): string => String(value ?? '').trim();
const jsonObject = (value: unknown): Record<string, any> | null => {
  if (Array.isArray(value)) return jsonObject(value[0]);
  return value && typeof value === 'object' ? value as Record<string, any> : null;
};
const jsonRows = (value: unknown): Record<string, any>[] => {
  if (Array.isArray(value)) return value.filter(row => row && typeof row === 'object') as Record<string, any>[];
  const object = jsonObject(value);
  return object ? [object] : [];
};
const nullable = (value: unknown): string | null => text(value) || null;

const mapAttempt = (row: Record<string, any>): StoneAttempt => ({
  id: text(row.id),
  tenantId: text(row.tenant_id ?? row.tenantId),
  orderId: text(row.order_id ?? row.orderId),
  provider: text(row.provider) as StoneAttempt['provider'],
  status: text(row.status),
  amountCents: Number(row.amount_cents ?? row.amountCents),
  paymentMethod: nullable(row.payment_method ?? row.paymentMethod),
  idempotencyKey: text(row.idempotency_key ?? row.idempotencyKey),
  accountId: nullable(row.account_id ?? row.accountId),
  externalChargeId: nullable(row.external_charge_id ?? row.externalChargeId),
  externalOrderId: nullable(row.external_order_id ?? row.externalOrderId),
  externalReference: nullable(row.external_reference ?? row.externalReference),
  metadata: (row.metadata && typeof row.metadata === 'object' ? row.metadata : null),
  responseData: (row.response_data && typeof row.response_data === 'object' ? row.response_data : null),
});

const mapEvent = (row: Record<string, any>): StoneEvent | undefined => {
  const value = row.normalized_payload ?? row.normalizedPayload;
  return value && typeof value === 'object' ? value as StoneEvent : undefined;
};

const mapLease = (row: Record<string, any>): StoneWebhookLease => ({
  id: text(row.id),
  externalEventId: text(row.external_event_id ?? row.externalEventId),
  rawPayload: text(row.raw_payload ?? row.rawPayload),
  rawSha256: text(row.raw_sha256 ?? row.rawSha256),
  verificationStatus: text(row.verification_status ?? row.verificationStatus) as any,
  status: text(row.status),
  event: mapEvent(row),
  attemptCount: Number(row.attempt_count ?? row.attemptCount ?? 0),
  effectResult: row.effect_result ?? row.effectResult ?? null,
  leaseOwner: text(row.lease_owner ?? row.leaseOwner),
  leaseUntil: nullable(row.lease_until ?? row.leaseUntil) || undefined,
});

const mapEffect = (value: unknown, fallbackRequestId: string): StoneEffectClaim => {
  const row = jsonObject(value) || {};
  const rawStatus = text(row.status || row.effect_status);
  const status = rawStatus === 'done' || rawStatus === 'failed' || rawStatus === 'reconciliation'
    ? rawStatus
    : 'claimed';
  return {
    status,
    requestId: text(row.request_id ?? row.requestId) || fallbackRequestId,
    result: row.result && typeof row.result === 'object' ? row.result : null,
  } as StoneEffectClaim;
};

const normalizedEventForStorage = (event: StoneEvent | undefined): Record<string, unknown> | null => {
  if (!event) return null;
  const { rawPayload: _rawPayload, ...withoutRaw } = event;
  const { raw: _metadataRaw, ...safeMetadata } = event.metadata;
  return { ...withoutRaw, metadata: safeMetadata };
};

const safeEffectResult = (
  result: Record<string, unknown> | null | undefined,
  event: StoneEvent,
): Record<string, unknown> => {
  const safe: Record<string, unknown> = {};
  if (typeof result?.fullyPaid === 'boolean') safe.fullyPaid = result.fullyPaid;
  if (typeof result?.error === 'string' && /^[A-Z][A-Z0-9_:-]{0,79}$/.test(result.error)) safe.error = result.error;
  const eventFields: Record<string, unknown> = {
    paymentMethod: event.paymentMethod,
    nsu: event.nsu,
    authorizationCode: event.metadata.authorizationCode,
    brand: event.metadata.schemeName,
    chargeId: event.chargeId,
    externalOrderId: event.orderId,
    transactionId: event.transactionId,
    paidAt: event.paidAt,
    refundedAt: event.refundedAt,
    refundReference: event.refundReference,
    amountCents: event.amountCents,
  };
  for (const [key, value] of Object.entries(eventFields)) {
    if (value !== null && value !== undefined && value !== '') safe[key] = value;
  }
  return safe;
};

const rpcValue = async (db: SupabaseLike, name: string, args: Record<string, unknown>): Promise<unknown> => {
  const result = await db.rpc(name, args);
  if (result?.error) throw result.error;
  return result?.data ?? null;
};

export class SupabaseStoneStore implements StoneStorePort {
  constructor(private readonly db: SupabaseLike) {}

  async registerAttempt(input: StoneAttemptRegistration): Promise<StoneAttempt> {
    if (!input.tenantId || !input.orderId || !input.idempotencyKey || !Number.isSafeInteger(input.amountCents) || input.amountCents < 0) {
      throw new Error('STONE_ATTEMPT_INPUT_INVALID');
    }
    const row = await rpcValue(this.db, 'stone_register_attempt', {
      p_id: input.id || randomUUID(),
      p_tenant_id: input.tenantId,
      p_order_id: input.orderId,
      p_amount_cents: input.amountCents,
      p_idempotency_key: input.idempotencyKey,
      p_account_id: input.accountId || null,
      p_external_charge_id: input.externalChargeId || null,
      p_external_order_id: input.externalOrderId || null,
      p_external_reference: input.externalReference || null,
      p_payment_method: input.paymentMethod || null,
      p_installments: input.installments || 1,
      p_metadata: input.metadata || {},
    });
    const object = jsonObject(row);
    if (!object) throw new Error('STONE_ATTEMPT_REGISTER_EMPTY');
    return mapAttempt(object);
  }

  async ingestWebhook(input: StoneWebhookIngress): Promise<StoneIngestResult> {
    const event = input.event;
    const row = await rpcValue(this.db, 'stone_ingest_webhook', {
      p_external_event_id: input.externalEventId,
      p_raw_payload: input.rawPayload,
      p_raw_sha256: input.rawSha256,
      p_verification_status: input.verificationStatus,
      p_verification_reason: input.verificationReason || null,
      p_ingress_status: input.ingressStatus,
      p_event_type: event?.type || null,
      p_account_id: event?.accountId || null,
      p_external_charge_id: event?.chargeId || null,
      p_external_order_id: event?.orderId || null,
      p_external_reference: event?.externalReference || null,
      p_amount_cents: event?.amountCents ?? null,
      p_currency: event?.currency || null,
      p_normalized_payload: normalizedEventForStorage(event),
    });
    const object = jsonObject(row) || {};
    return {
      id: text(object.id),
      externalEventId: text(object.external_event_id ?? object.externalEventId) || input.externalEventId,
      status: text(object.status) || input.ingressStatus,
      duplicate: object.duplicate === true,
      conflict: object.conflict === true || text(object.status) === 'conflict',
      receiptCount: Number(object.receipt_count ?? object.receiptCount ?? 1),
    };
  }

  async claimWebhook(workerId: string, leaseSeconds = 60): Promise<StoneWebhookLease | null> {
    const value = await rpcValue(this.db, 'stone_claim_webhook', {
      p_worker_id: workerId,
      p_lease_seconds: Math.max(5, Math.min(900, Math.trunc(leaseSeconds))),
    });
    const object = jsonObject(value);
    return object ? mapLease(object) : null;
  }

  async findAttempt(input: {
    accountId: string;
    chargeId: string;
    orderId: string;
    externalReference?: string | null;
  }): Promise<StoneAttempt | null> {
    const value = await rpcValue(this.db, 'stone_find_attempt', {
      p_account_id: input.accountId,
      p_external_charge_id: input.chargeId,
      p_external_order_id: input.orderId,
      p_external_reference: input.externalReference || null,
    });
    const object = jsonObject(value);
    return object ? mapAttempt(object) : null;
  }

  async claimEffect(input: {
    tenantId: string;
    attemptId: string;
    orderId: string;
    effect: StoneEffectKind;
    requestId: string;
  }): Promise<StoneEffectClaim> {
    const value = await rpcValue(this.db, 'stone_claim_effect', {
      p_tenant_id: input.tenantId,
      p_payment_attempt_id: input.attemptId,
      p_order_id: input.orderId,
      p_effect: input.effect,
      p_request_id: input.requestId,
    });
    return mapEffect(value, input.requestId);
  }

  async finishEffect(input: {
    tenantId: string;
    attemptId: string;
    orderId: string;
    effect: StoneEffectKind;
    requestId: string;
    status: 'done' | 'failed' | 'reconciliation';
    result?: Record<string, unknown> | null;
    event: StoneEvent;
  }): Promise<void> {
    await rpcValue(this.db, 'stone_finish_effect', {
      p_tenant_id: input.tenantId,
      p_payment_attempt_id: input.attemptId,
      p_order_id: input.orderId,
      p_effect: input.effect,
      p_request_id: input.requestId,
      p_status: input.status,
      p_result: safeEffectResult(input.result, input.event),
      p_event_kind: input.event.kind,
      p_refund_reference: input.event.refundReference || null,
    });
  }

  async finishWebhook(input: {
    id: string;
    status: 'applied' | 'failed' | 'pending_reconciliation' | 'quarantined';
    error?: string | null;
  }): Promise<void> {
    await rpcValue(this.db, 'stone_finish_webhook', {
      p_id: input.id,
      p_status: input.status,
      p_error: input.error || null,
    });
  }

  async requeueLinkedWebhooks(): Promise<number> {
    const value = await rpcValue(this.db, 'stone_requeue_all_linked_webhooks', {});
    const object = jsonObject(value);
    if (typeof value === 'number') return value;
    return Number(object?.count ?? object?.requeued ?? 0);
  }

  async recoverFailedAccountMismatch(): Promise<number> {
    const value = await rpcValue(this.db, 'stone_recover_failed_account_mismatch', {});
    const object = jsonObject(value);
    if (typeof value === 'number') return value;
    return Number(object?.count ?? object?.recovered ?? 0);
  }

  async recoverInactiveOrderFailures(): Promise<number> {
    const value = await rpcValue(this.db, 'stone_recover_inactive_order_failures', {});
    const object = jsonObject(value);
    if (typeof value === 'number') return value;
    return Number(object?.count ?? object?.recovered ?? 0);
  }

  async deferUnmatchedWebhook(inboxId: string): Promise<boolean> {
    const value = await rpcValue(this.db, 'stone_defer_unmatched_webhook', {
      p_inbox_id: text(inboxId),
    });
    return value === true || jsonObject(value)?.deferred === true;
  }

  async isEnabled(tenantId: string): Promise<boolean> {
    const query = this.db.from('payment_integrations')
      .select('enabled,provider')
      .eq('tenant_id', tenantId)
      .eq('provider', STONE_PROVIDER)
      .maybeSingle();
    const result = await query;
    if (result?.error) throw result.error;
    return result?.data?.enabled === true;
  }
}

export const createSupabaseStoneStore = (db: SupabaseLike): SupabaseStoneStore =>
  new SupabaseStoneStore(db);

export const getSupabaseStoneStore = createSupabaseStoneStore;

export const createStoneStore = (options: {
  supabase?: SupabaseLike | null;
  usePostgres?: boolean;
}): SupabaseStoneStore => {
  if (options.usePostgres) {
    throw new StoneStorageUnavailableError('STONE_CONNECT_REQUIRES_SUPABASE_SERVICE_STORAGE');
  }
  if (!options.supabase) throw new StoneStorageUnavailableError();
  return new SupabaseStoneStore(options.supabase);
};
