import { createHash } from 'node:crypto';
import { cancelStoneOrder, closeStoneOrder, createStonePosOrder, getStoneOrder, StoneApiError, type StoneFetchOptions, type StonePosOrderInput } from './stone-api.ts';
import type { StonePosRequest, SupabaseStonePosStore } from './stone-pos-store.ts';

export class StonePosError extends Error {
  constructor(readonly code: string, readonly status = 409) { super(code); this.name = 'StonePosError'; }
}
export type StonePosPublicRequest = Pick<StonePosRequest,
  'id' | 'orderId' | 'state' | 'paymentStatus' | 'amountCents' | 'externalOrderId' | 'errorCode' | 'updatedAt' | 'createdAt' | 'terminalSerial' | 'mode' | 'paymentMethod' | 'posClosedAt'>;
export type StonePosPrepared = StonePosOrderInput & {
  tenantId: string;
  orderId: string;
  accountId: string;
  requestId: string;
  terminalId?: string;
  terminalName?: string;
  waiterId?: string;
  waiterName?: string;
  payerName?: string;
  selectedItems?: Record<string, number>;
};
export type StonePosStore = Pick<SupabaseStonePosStore, 'list' | 'reserve' | 'finish' | 'getLatest' | 'getByRequestId' | 'cancel' | 'close' | 'closeByExternalOrderId'>;

export function publicStonePosRequest(request: StonePosRequest): StonePosPublicRequest {
  const stale = request.state === 'SENDING' && Date.now() - Date.parse(request.createdAt) > 45_000;
  return {
    id: request.id, orderId: request.orderId, state: stale ? 'UNKNOWN' : request.state,
    paymentStatus: request.paymentStatus, amountCents: request.amountCents,
    externalOrderId: request.externalOrderId, errorCode: request.errorCode || (stale ? 'STONE_POS_RESULT_UNKNOWN' : null),
    updatedAt: request.updatedAt, createdAt: request.createdAt, terminalSerial: request.terminalSerial,
    mode: request.mode, paymentMethod: request.paymentMethod,
    posClosedAt: request.posClosedAt,
  };
}

export function stonePosFingerprint(input: StonePosPrepared): string {
  return createHash('sha256').update(JSON.stringify([
    input.tenantId, input.orderId, input.accountId, input.amountCents,
    input.terminalSerial, input.mode, input.paymentMethod, input.serviceRefererName,
  ])).digest('hex');
}

export class StonePosService {
  constructor(readonly store: StonePosStore, private readonly options: StoneFetchOptions = {}) {}

  async send(input: StonePosPrepared): Promise<{ request: StonePosRequest; created: boolean }> {
    // Em pagamentos por convidado, o pedido local continua aberto após uma
    // operação PAID. Antes de criar a próxima Order, garanta que a Order
    // anterior já foi fechada remotamente e marcada como removida do POS.
    // Isso evita STONE_POS_ORDER_PAYMENT_ACTIVE_OR_FINALIZED quando o webhook
    // de fechamento ainda está sendo processado em paralelo.
    const previous = await this.store.getLatest(input.tenantId, input.orderId);
    if (previous && previous.paymentStatus.toUpperCase() === 'PAID' && previous.externalOrderId && !previous.posClosedAt) {
      await this.close(input.tenantId, input.orderId);
    }
    const reserved = await this.store.reserve({
      tenantId: input.tenantId, orderId: input.orderId, accountId: input.accountId,
      amountCents: input.amountCents, requestId: input.requestId, fingerprint: stonePosFingerprint(input),
      terminalSerial: input.terminalSerial, mode: input.mode, paymentMethod: input.paymentMethod,
      metadata: {
        ...(input.payerName ? { payerName: input.payerName } : {}),
        ...(input.selectedItems ? { selectedItems: input.selectedItems } : {}),
      },
    });
    if (!reserved.shouldSend) return { request: reserved.request, created: false };
    let externalOrderId: string;
    try {
      const response = await createStonePosOrder(input.accountId, input, this.options);
      externalOrderId = response.id;
    } catch (error) {
      // Only an explicit provider rejection establishes that a new order was not accepted.
      const rejected = error instanceof StoneApiError && error.code === 'STONE_POS_REJECTED';
      const code = error instanceof StoneApiError ? error.code : 'STONE_POS_RESULT_UNKNOWN';
      try {
        const request = await this.store.finish({ tenantId: input.tenantId, id: reserved.request.id,
          state: rejected ? 'FAILED' : 'UNKNOWN', errorCode: code });
        return { request, created: true };
      } catch { throw new StonePosError('STONE_POS_PERSISTENCE_UNKNOWN', 503); }
    }
    try {
      const request = await this.store.finish({ tenantId: input.tenantId, id: reserved.request.id,
        state: 'AWAITING_PAYMENT', externalOrderId });
      return { request, created: true };
    } catch {
      // Preserve SENDING/UNKNOWN as a durable barrier even if a link could not be saved.
      // Retain the known remote ID when possible, but never risk a second external POST.
      try {
        await this.store.finish({ tenantId: input.tenantId, id: reserved.request.id,
          state: 'UNKNOWN', externalOrderId, errorCode: 'STONE_POS_LINK_PERSISTENCE_UNKNOWN' });
      } catch { /* The original reservation still prevents duplicate creation after restart. */ }
      throw new StonePosError('STONE_POS_LINK_PERSISTENCE_UNKNOWN', 503);
    }
  }

  async cancel(tenantId: string, orderId: string): Promise<StonePosRequest> {
    const current = await this.store.getLatest(tenantId, orderId);
    if (!current) throw new StonePosError('STONE_POS_REQUEST_NOT_FOUND', 404);
    if (current.state === 'CANCELED') return current;
    if (current.paymentStatus.toUpperCase() === 'PAID' || current.paymentStatus.toUpperCase() === 'REFUNDED') {
      throw new StonePosError('STONE_POS_PAYMENT_ALREADY_SETTLED', 409);
    }
    if (!['SENDING', 'AWAITING_PAYMENT', 'UNKNOWN'].includes(current.state) || !current.externalOrderId) {
      throw new StonePosError('STONE_POS_REQUEST_NOT_CANCELABLE', 409);
    }
    let accountId = current.accountId;
    try {
      await cancelStoneOrder(accountId, current.externalOrderId, this.options);
    } catch (error) {
      // Em caso de timeout/rede, não marcamos como cancelado: a cobrança permanece
      // bloqueada e deve ser consultada, evitando uma segunda cobrança.
      throw error;
    }
    try {
      return await this.store.cancel(tenantId, current.id);
    } catch (error: any) {
      const code = typeof error?.message === 'string' && /^STONE_POS_[A-Z0-9_]+$/.test(error.message)
        ? error.message : null;
      if (code) {
        const status = code === 'STONE_POS_REQUEST_NOT_FOUND' ? 404
          : code === 'STONE_POS_PAYMENT_ALREADY_SETTLED' || code === 'STONE_POS_REQUEST_NOT_CANCELABLE'
            ? 409 : 503;
        throw new StonePosError(code, status);
      }
      throw new StonePosError('STONE_POS_CANCEL_PERSISTENCE_UNKNOWN', 503);
    }
  }

  /** Fecha novamente uma Order já liquidada, removendo-a da fila do POS sem estornar. */
  async close(tenantId: string, orderId: string): Promise<StonePosRequest> {
    const current = await this.store.getLatest(tenantId, orderId);
    if (!current) throw new StonePosError('STONE_POS_REQUEST_NOT_FOUND', 404);
    const paymentStatus = current.paymentStatus.toUpperCase();
    if (paymentStatus !== 'PAID') {
      throw new StonePosError('STONE_POS_PAYMENT_NOT_PAID', 409);
    }
    if (!current.externalOrderId) {
      throw new StonePosError('STONE_POS_EXTERNAL_ORDER_REQUIRED', 409);
    }
    if (current.posClosedAt) return current;
    // O fechamento da Stone é idempotente para uma Order já fechada. Não
    // alteramos a projeção local nem o status financeiro nesta operação.
    await closeStoneOrder(current.accountId, current.externalOrderId, this.options);
    try {
      return await this.store.close(tenantId, current.id);
    } catch {
      throw new StonePosError('STONE_POS_CLOSE_PERSISTENCE_UNKNOWN', 503);
    }
  }

  async closeByExternalOrderId(tenantId: string, externalOrderId: string): Promise<StonePosRequest | null> {
    return this.store.closeByExternalOrderId(tenantId, externalOrderId);
  }

  async inspectOrphan(accountId: string, externalOrderId: string): Promise<Record<string, unknown>> {
    const payload = await getStoneOrder(accountId, externalOrderId, this.options);
    const status = String(payload?.status || '').toLowerCase();
    const closed = payload?.closed === true;
    const state = closed && status === 'canceled' ? 'canceled'
      : closed && status === 'paid' ? 'paid'
      : ['paid', 'authorized', 'captured'].includes(status) ? 'paid'
      : ['canceled', 'cancelled', 'refunded'].includes(status) ? 'canceled'
      : 'pending';
    return {
      externalOrderId,
      state,
      status: payload?.status ?? null,
      closed,
      amount: payload?.amount ?? null,
      createdAt: payload?.created_at ?? payload?.createdAt ?? null,
    };
  }

  async cancelOrphan(accountId: string, externalOrderId: string): Promise<Record<string, unknown>> {
    const current = await this.inspectOrphan(accountId, externalOrderId);
    if (current.state === 'paid') throw new StonePosError('STONE_ORPHAN_ALREADY_PAID', 409);
    if (current.state === 'canceled') return current;
    const canceled = await cancelStoneOrder(accountId, externalOrderId, this.options);
    return {
      ...current,
      state: 'canceled',
      status: canceled?.status ?? 'canceled',
      closed: canceled?.closed === true,
    };
  }

  async closeOrphan(accountId: string, externalOrderId: string): Promise<Record<string, unknown>> {
    const current = await this.inspectOrphan(accountId, externalOrderId);
    if (current.state !== 'paid') throw new StonePosError('STONE_ORPHAN_PAYMENT_NOT_PAID', 409);
    if (current.closed) return { ...current, state: 'removed' };
    const closed = await closeStoneOrder(accountId, externalOrderId, this.options);
    return { ...current, state: 'removed', status: closed?.status ?? 'paid', closed: closed?.closed === true };
  }
}
