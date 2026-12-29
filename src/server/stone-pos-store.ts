import { randomUUID } from 'node:crypto';

export type StonePosMode = 'listed' | 'direct';
export type StonePosPaymentMethod = 'credit' | 'debit';
export type StonePosState = 'SENDING' | 'AWAITING_PAYMENT' | 'UNKNOWN' | 'FAILED' | 'CANCELED';

export interface SupabaseLike {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data?: unknown; error?: any }>;
}

export interface StonePosRequest {
  id: string;
  tenantId: string;
  orderId: string;
  accountId: string;
  amountCents: number;
  requestId: string;
  fingerprint: string;
  terminalSerial: string;
  mode: StonePosMode;
  paymentMethod: StonePosPaymentMethod;
  state: StonePosState;
  attemptId: string;
  externalOrderId: string | null;
  errorCode: string | null;
  paymentStatus: string;
  posClosedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

type StonePosReserveInput = {
  tenantId: string;
  orderId: string;
  accountId: string;
  amountCents: number;
  requestId: string;
  fingerprint: string;
  terminalSerial: string;
  mode: StonePosMode;
  paymentMethod: StonePosPaymentMethod;
  metadata?: Record<string, unknown>;
};

type StonePosFinishInput = {
  tenantId: string;
  id: string;
  state: Exclude<StonePosState, 'SENDING'>;
  externalOrderId?: string;
  errorCode?: string;
};

const text = (value: unknown): string => String(value ?? '').trim();
const nullable = (value: unknown): string | null => text(value) || null;

const jsonObject = (value: unknown): Record<string, any> | null => {
  if (Array.isArray(value)) return jsonObject(value[0]);
  return value && typeof value === 'object' ? value as Record<string, any> : null;
};

const mapRequest = (row: Record<string, any>): StonePosRequest => {
  const state = text(row.state) as StonePosState;
  const mode = text(row.mode) as StonePosMode;
  const paymentMethod = text(row.payment_method ?? row.paymentMethod) as StonePosPaymentMethod;
  if (!['SENDING', 'AWAITING_PAYMENT', 'UNKNOWN', 'FAILED', 'CANCELED'].includes(state)) {
    throw new Error('STONE_POS_REQUEST_STATE_INVALID');
  }
  if (!['listed', 'direct'].includes(mode) || !['credit', 'debit'].includes(paymentMethod)) {
    throw new Error('STONE_POS_REQUEST_MODE_INVALID');
  }
  return {
    id: text(row.id),
    tenantId: text(row.tenant_id ?? row.tenantId),
    orderId: text(row.order_id ?? row.orderId),
    accountId: text(row.account_id ?? row.accountId),
    amountCents: Number(row.amount_cents ?? row.amountCents),
    requestId: text(row.request_id ?? row.requestId),
    fingerprint: text(row.fingerprint),
    terminalSerial: text(row.terminal_serial ?? row.terminalSerial),
    mode,
    paymentMethod,
    state,
    attemptId: text(row.attempt_id ?? row.attemptId),
    externalOrderId: nullable(row.external_order_id ?? row.externalOrderId),
    errorCode: nullable(row.error_code ?? row.errorCode),
    paymentStatus: text(row.payment_status ?? row.paymentStatus),
    posClosedAt: nullable(row.pos_closed_at ?? row.posClosedAt),
    createdAt: text(row.created_at ?? row.createdAt),
    updatedAt: text(row.updated_at ?? row.updatedAt),
  };
};

const rpcValue = async (
  db: SupabaseLike,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> => {
  const result = await db.rpc(name, args);
  if (result?.error) throw result.error;
  return result?.data ?? null;
};

const required = (value: unknown, code: string): string => {
  const result = text(value);
  if (!result) throw new Error(code);
  return result;
};

export class SupabaseStonePosStore {
  constructor(private readonly db: SupabaseLike) {}

  async list(tenantId: string, limit = 100): Promise<StonePosRequest[]> {
    const safeLimit = Math.min(200, Math.max(1, Math.trunc(limit || 100)));
    const value = await rpcValue(this.db, 'stone_pos_list', {
      p_tenant_id: required(tenantId, 'STONE_POS_TENANT_REQUIRED'),
      p_limit: safeLimit,
    });
    const rows = Array.isArray(value) ? value : (jsonObject(value)?.items || []);
    return rows.map((row: any) => mapRequest(row));
  }

  async reserve(input: StonePosReserveInput): Promise<{ request: StonePosRequest; shouldSend: boolean }> {
    const tenantId = required(input.tenantId, 'STONE_POS_TENANT_REQUIRED');
    const orderId = required(input.orderId, 'STONE_POS_ORDER_REQUIRED');
    const accountId = required(input.accountId, 'STONE_POS_ACCOUNT_REQUIRED');
    const requestId = required(input.requestId, 'STONE_POS_REQUEST_ID_REQUIRED');
    const fingerprint = required(input.fingerprint, 'STONE_POS_FINGERPRINT_REQUIRED');
    const terminalSerial = required(input.terminalSerial, 'STONE_POS_TERMINAL_REQUIRED');
    if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
      throw new Error('STONE_POS_AMOUNT_INVALID');
    }
    if (input.mode !== 'listed' && input.mode !== 'direct') throw new Error('STONE_POS_MODE_INVALID');
    if (input.paymentMethod !== 'credit' && input.paymentMethod !== 'debit') {
      throw new Error('STONE_POS_PAYMENT_METHOD_INVALID');
    }

    const value = await rpcValue(this.db, 'stone_pos_reserve', {
      p_id: randomUUID(),
      p_tenant_id: tenantId,
      p_order_id: orderId,
      p_account_id: accountId,
      p_amount_cents: input.amountCents,
      p_request_id: requestId,
      p_fingerprint: fingerprint,
      p_terminal_serial: terminalSerial,
      p_mode: input.mode,
      p_payment_method: input.paymentMethod,
      p_metadata: input.metadata || {},
    });
    const result = jsonObject(value);
    const row = jsonObject(result?.request);
    if (!row) throw new Error('STONE_POS_RESERVE_EMPTY');
    return {
      request: mapRequest(row),
      shouldSend: result?.should_send === true || result?.shouldSend === true,
    };
  }

  async getLatest(tenantId: string, orderId: string): Promise<StonePosRequest | null> {
    const value = await rpcValue(this.db, 'stone_pos_get_latest', {
      p_tenant_id: required(tenantId, 'STONE_POS_TENANT_REQUIRED'),
      p_order_id: required(orderId, 'STONE_POS_ORDER_REQUIRED'),
    });
    const row = jsonObject(value);
    return row ? mapRequest(row) : null;
  }

  async getByRequestId(tenantId: string, requestId: string): Promise<StonePosRequest | null> {
    const value = await rpcValue(this.db, 'stone_pos_get_by_request_id', {
      p_tenant_id: required(tenantId, 'STONE_POS_TENANT_REQUIRED'),
      p_request_id: required(requestId, 'STONE_POS_REQUEST_ID_REQUIRED'),
    });
    const row = jsonObject(value);
    return row ? mapRequest(row) : null;
  }

  async finish(input: StonePosFinishInput): Promise<StonePosRequest> {
    const value = await rpcValue(this.db, 'stone_pos_finish', {
      p_tenant_id: required(input.tenantId, 'STONE_POS_TENANT_REQUIRED'),
      p_id: required(input.id, 'STONE_POS_ID_REQUIRED'),
      p_state: input.state,
      p_external_order_id: nullable(input.externalOrderId),
      p_error_code: nullable(input.errorCode),
    });
    const row = jsonObject(value);
    if (!row) throw new Error('STONE_POS_FINISH_EMPTY');
    return mapRequest(row);
  }

  async cancel(tenantId: string, id: string): Promise<StonePosRequest> {
    let value: unknown;
    try {
      value = await rpcValue(this.db, 'stone_pos_cancel', {
        p_tenant_id: required(tenantId, 'STONE_POS_TENANT_REQUIRED'),
        p_id: required(id, 'STONE_POS_ID_REQUIRED'),
      });
    } catch (error: any) {
      const message = String(error?.message || error?.details || '').toLowerCase();
      const code = message.includes('already_settled') ? 'STONE_POS_PAYMENT_ALREADY_SETTLED'
        : message.includes('not_cancelable') ? 'STONE_POS_REQUEST_NOT_CANCELABLE'
        : message.includes('not_found') ? 'STONE_POS_REQUEST_NOT_FOUND'
        : message.includes('external_order_required') ? 'STONE_POS_EXTERNAL_ORDER_REQUIRED'
        : 'STONE_POS_CANCEL_STORAGE_UNAVAILABLE';
      throw new Error(code);
    }
    const row = jsonObject(value);
    if (!row) throw new Error('STONE_POS_CANCEL_EMPTY');
    return mapRequest(row);
  }

  async close(tenantId: string, id: string): Promise<StonePosRequest> {
    const value = await rpcValue(this.db, 'stone_pos_close', {
      p_tenant_id: required(tenantId, 'STONE_POS_TENANT_REQUIRED'),
      p_id: required(id, 'STONE_POS_ID_REQUIRED'),
    });
    const row = jsonObject(value);
    if (!row) throw new Error('STONE_POS_CLOSE_EMPTY');
    return mapRequest(row);
  }

  async closeByExternalOrderId(tenantId: string, externalOrderId: string): Promise<StonePosRequest | null> {
    const value = await rpcValue(this.db, 'stone_pos_close_by_external_order', {
      p_tenant_id: required(tenantId, 'STONE_POS_TENANT_REQUIRED'),
      p_external_order_id: required(externalOrderId, 'STONE_POS_EXTERNAL_ORDER_REQUIRED'),
    });
    const row = jsonObject(value);
    return row ? mapRequest(row) : null;
  }
}

export const createSupabaseStonePosStore = (db: SupabaseLike): SupabaseStonePosStore =>
  new SupabaseStonePosStore(db);
