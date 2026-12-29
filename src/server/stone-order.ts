import { stonePaymentRequestId } from './stone-core.ts';
import type { StoneAttempt, StoneEvent } from './stone-core.ts';

export interface StoneStageResult { order: any; tables: any[]; comandas: any[]; fullyPaid: boolean; alreadyApplied: boolean; }
export class StoneOrderError extends Error {
  readonly code: string; readonly status: number; readonly details?: unknown;
  constructor(code: string, message: string, status = 422, details?: unknown) {
    super(message); this.name = 'StoneOrderError'; this.code = code; this.status = status; this.details = details;
  }
}
const text = (v: unknown): string => String(v ?? '').trim();
const same = (a: unknown, b: unknown): boolean => a != null && b != null && text(a) === text(b);
const clone = <T>(v: T): T => v == null ? v : JSON.parse(JSON.stringify(v));
const closed = new Set(['finalizada', 'finalized', 'paid', 'cancelled', 'cancelada', 'canceled', 'aguardando_baixa']);
const dataOf = (event: any): any => event?.payload?.data ?? event?.data ?? event ?? {};
const metadataOf = (event: any): any => event?.metadata?.raw ?? event?.metadata ?? {};
const cents = (v: unknown): number => {
  const n = Number(v); if (!Number.isSafeInteger(n) || n <= 0) throw new StoneOrderError('STONE_AMOUNT_INVALID', 'Valor Stone inválido.', 422);
  return n;
};
function amountCents(event: any): number {
  // StoneEvent.amountCents is accepted only after stone-core/worker validation.
  if (event?.amountCents !== undefined) return cents(event.amountCents);
  if (event?.amountReais !== undefined) {
    const n = Number(event.amountReais); if (!Number.isFinite(n) || n <= 0) throw new StoneOrderError('STONE_AMOUNT_INVALID', 'Valor Stone inválido.');
    return Math.round(n * 100);
  }
  throw new StoneOrderError('STONE_AMOUNT_UNVERIFIED', 'Valor Stone normalizado ausente.', 422);
}
function localOrderId(attempt: StoneAttempt | any, event: StoneEvent | any): string {
  const id = text(attempt?.orderId ?? attempt?.localOrderId ?? event?.localOrderId);
  if (!id) throw new StoneOrderError('STONE_ORDER_ID_REQUIRED', 'Pedido local Stone ausente.');
  return id;
}
function findOrder(st: any, id: string): any {
  const order = (Array.isArray(st?.orders) ? st.orders : []).find((candidate: any) => same(candidate?.id, id));
  if (!order) throw new StoneOrderError('STONE_ORDER_NOT_FOUND', 'Pedido local Stone não encontrado.', 404);
  return order;
}
function ensureEnabled(st: any): void {
  if (st?.pizzariaConfig?.stoneConnectEnabled === false || st?.stoneConnectEnabled === false) {
    throw new StoneOrderError('STONE_DISABLED', 'Integração Stone desativada para este estabelecimento.', 409);
  }
}
function ensureActive(order: any): void {
  if (closed.has(text(order?.status).toLowerCase())) {
    const pendingStone = text(order?.paymentStatus).toUpperCase() === 'STONE_PENDING'
      && text(order?.paymentProvider).toUpperCase() === 'STONE_CONNECT';
    if (pendingStone) return;
    throw new StoneOrderError('STONE_ORDER_INACTIVE', 'Pedido não está ativo para pagamento Stone.', 409, { status: order?.status });
  }
}
function effectiveItemPrice(item: any): number {
  let price = Number(item?.price) || 0;
  if (item?.discount) price = item.discountType === 'percentage'
    ? price * (1 - Number(item.discount) / 100) : Math.max(0, price - Number(item.discount));
  return price;
}
function orderTotalCents(order: any): number {
  const base = (Array.isArray(order?.items) ? order.items : []).filter((i: any) => !i?.removed)
    .reduce((sum: number, i: any) => sum + effectiveItemPrice(i), 0);
  let total = base;
  if (order?.discount) {
    const discount = Number(order.discount) || 0;
    total = order.discountType === 'percentage' ? base * (1 - discount / 100) : Math.max(0, base - discount);
  }
  const result = Math.round(total * 100);
  if (result <= 0) throw new StoneOrderError('STONE_ORDER_TOTAL_INVALID', 'Total do pedido inválido.', 422);
  return result;
}
function paidCents(order: any): number {
  return (Array.isArray(order?.paymentLog) ? order.paymentLog : []).reduce((sum: number, p: any) =>
    text(p?.type).toLowerCase() === 'refund' ? sum : sum + Math.round((Number(p?.amount) || 0) * 100), 0);
}
export function getStoneOrderBalanceCents(order: any): number {
  ensureActive(order);
  const balance = orderTotalCents(order) - paidCents(order);
  if (!Number.isSafeInteger(balance) || balance <= 0) throw new StoneOrderError('STONE_AMOUNT_INVALID', 'Pedido sem saldo para envio à Stone.', 409);
  return balance;
}
function paymentMatch(payment: any, requestId: string, chargeId: string): boolean {
  if (text(payment?.requestId) === requestId) return true;
  // Compatibilidade apenas com registros antigos, criados antes da chave por
  // transação. Não usar chargeId isoladamente em novos pagamentos, pois uma
  // mesma cobrança pode conter mais de uma parcela/transação.
  return !text(payment?.transactionRef) && !text(payment?.externalEventId) &&
    !!chargeId && text(payment?.externalChargeId) === chargeId;
}
function stonePaymentMethodLabel(value: unknown): string {
  const normalized = text(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s-]+/g, '_');
  if (['credit', 'credit_card', 'card_credit', 'credito', 'cartao_credito'].includes(normalized)) return 'Crédito';
  if (['debit', 'debit_card', 'card_debit', 'debito', 'cartao_debito'].includes(normalized)) return 'Débito';
  if (['pix', 'instant_payment', 'instant'].includes(normalized)) return 'PIX';
  return 'Stone';
}
function stonePayment(attempt: StoneAttempt, event: StoneEvent, requestId: string): any {
  const meta = metadataOf(event);
  const attemptMeta = attempt?.metadata && typeof attempt.metadata === 'object' ? attempt.metadata : {};
  const raw = meta && typeof meta === 'object' ? meta : {};
  const selectedItems = attemptMeta.selectedItems && typeof attemptMeta.selectedItems === 'object' && !Array.isArray(attemptMeta.selectedItems)
    ? attemptMeta.selectedItems : null;
  // A tentativa é criada com a modalidade escolhida no envio para a Stone.
  // Alguns webhooks charge.paid não repetem esse campo; nesse caso, usar a
  // tentativa é mais confiável do que exibir dinheiro ou uma modalidade falsa.
  const resolvedPaymentMethod = text(event.paymentMethod) || text(attempt.paymentMethod);
  const p: any = {
    amount: amountCents(event) / 100, method: stonePaymentMethodLabel(resolvedPaymentMethod),
    type: selectedItems && Object.keys(selectedItems).length > 0 ? 'items' : 'partial',
    paymentMethod: resolvedPaymentMethod || undefined,
    timestamp: text(event.paidAt) || text(event?.createdAt) || new Date().toISOString(), requestId,
    provider: 'STONE_CONNECT', externalChargeId: text(event?.chargeId) || undefined,
    externalOrderId: text(event?.orderId) || text(attempt?.externalOrderId) || undefined,
    externalEventId: text(event?.externalEventId) || undefined,
    terminalSerial: text(event?.metadata?.terminalSerialNumber ?? raw.terminalSerial) || undefined,
    terminalName: text(raw.terminalName) || undefined,
    waiterId: text(raw.waiterId) || undefined,
    waiterName: text(raw.waiterName) || undefined,
    nsu: text(event.nsu ?? raw.nsu ?? raw.code) || undefined,
    authorization: text(event?.metadata?.authorizationCode ?? raw.authorization_code ?? raw.authorizationCode) || undefined,
    brand: text(event?.metadata?.schemeName ?? raw.scheme_name ?? raw.schemeName) || undefined,
    endToEndId: text(event?.metadata?.endToEndId ?? raw.end_to_end_id ?? raw.endToEndId ?? raw.e2e_id ?? raw.e2eId) || undefined,
    transactionRef: text(event?.metadata?.initiatorTransactionKey ?? raw.initiator_transaction_key ??
      raw.initiatorTransactionKey ?? event?.transactionId) || undefined,
  };
  const payer = text(attemptMeta.payerName);
  if (payer) p.payer = payer.slice(0, 80);
  return Object.fromEntries(Object.entries(p).filter(([, value]) => value !== undefined));
}

function applyGuestItems(order: any, attempt: StoneAttempt): { payerName?: string; reconciled: boolean } {
  const metadata = attempt?.metadata && typeof attempt.metadata === 'object' ? attempt.metadata : {};
  const payerName = text(metadata.payerName).slice(0, 80) || undefined;
  const selected = metadata.selectedItems && typeof metadata.selectedItems === 'object' && !Array.isArray(metadata.selectedItems)
    ? metadata.selectedItems as Record<string, unknown> : null;
  if (!selected || Object.keys(selected).length === 0) return { payerName, reconciled: false };

  const items = Array.isArray(order.items) ? order.items : [];
  for (const [itemId, rawQty] of Object.entries(selected)) {
    const item = items.find((candidate: any) => same(candidate?.id, itemId));
    const payQty = Number(rawQty);
    const currentQty = Number(item?.quantity) || 1;
    if (!item || item.removed || item.paid || !Number.isSafeInteger(payQty) || payQty <= 0 || payQty > currentQty) {
      return { payerName, reconciled: false };
    }
  }
  for (const [itemId, rawQty] of Object.entries(selected)) {
    const itemIndex = items.findIndex((candidate: any) => same(candidate?.id, itemId));
    const item = items[itemIndex];
    const payQty = Number(rawQty);
    const currentQty = Number(item.quantity) || 1;
    if (payQty < currentQty) {
      const unitPrice = (Number(item.price) || 0) / currentQty;
      items.push({ ...item, id: `${String(item.id)}-stone-paid-${text(attempt.id).slice(-12)}`, quantity: payQty, price: unitPrice * payQty, paid: true });
      item.quantity = currentQty - payQty;
      item.price = unitPrice * (currentQty - payQty);
    } else {
      item.paid = true;
    }
  }
  order.items = items;
  return { payerName, reconciled: true };
}
function matchingEntities(entities: any[], orderId: string): any[] {
  return (Array.isArray(entities) ? entities : []).filter((e: any) => same(e?.currentOrder, orderId)).map((e: any) => ({
    ...clone(e), status: 'free', currentOrder: null, linkedTo: null, expectedCurrentOrder: e.currentOrder,
  }));
}
function finalize(order: any, st: any): { order: any; tables: any[]; comandas: any[] } {
  const next = clone(order); const items = Array.isArray(next.items) ? next.items : [];
  if (items.some((i: any) => !i?.removed && i?.stockReturned)) {
    throw new StoneOrderError('STONE_STOCK_RECONCILIATION_REQUIRED', 'Reconcilie o estoque antes de fechar o pedido Stone.', 409);
  }
  items.forEach((i: any) => { if (!i.removed) i.paid = true; }); next.status = 'finalizada';
  return { order: next, tables: matchingEntities(st?.tables, text(order.id)), comandas: matchingEntities(st?.comandas, text(order.id)) };
}

export function stageStonePaid(st: any, attempt: StoneAttempt, event: StoneEvent): StoneStageResult {
  ensureEnabled(st); const id = localOrderId(attempt, event); const source = findOrder(st, id);
  const next = clone(source); next.paymentLog = Array.isArray(next.paymentLog) ? next.paymentLog : [];
  const requestId = stonePaymentRequestId(event);
  const existing = next.paymentLog.find((p: any) => paymentMatch(p, requestId, text(event?.chargeId)));
  if (!existing) ensureActive(source);
  const guestPayment = !existing ? applyGuestItems(next, attempt) : { payerName: undefined, reconciled: false };
  if (!existing) {
    const payment = stonePayment(attempt, event, requestId);
    if (guestPayment.reconciled) payment.guestItemsReconciled = true;
    next.paymentLog.push(payment);
  }
  const expected = orderTotalCents(next); const actual = paidCents(next);
  if (actual > expected) throw new StoneOrderError('STONE_PAYMENT_EXCESS', 'Pagamento Stone excede o total exato.', 409, { expected, actual });
  if (actual !== expected) {
    next.paymentStatus = null;
    next.paymentProvider = 'STONE_CONNECT';
    next.paymentFinalized = false;
    next.paymentCompletedAt = null;
    return { order: next, tables: [], comandas: [], fullyPaid: false, alreadyApplied: Boolean(existing) };
  }
  // Uma única transação Stone que quita todo o pedido não é pagamento parcial.
  // Mantemos `partial` nas várias parcelas para preservar o detalhamento.
  if (!existing && next.paymentLog.length === 1) next.paymentLog[0].type = 'full';
  const staged = finalize(next, st);
  staged.order.paymentStatus = 'PAID';
  staged.order.paymentProvider = 'STONE_CONNECT';
  staged.order.paymentFinalized = true;
  staged.order.paymentCompletedAt = text(event.paidAt) || text(event.createdAt) || new Date().toISOString();
  if (!staged.order.fiscalDecision) staged.order.fiscalDecision = 'PENDING_REVIEW';
  return { ...staged, fullyPaid: true, alreadyApplied: Boolean(existing) };
}

export function stageStoneRefunded(st: any, attempt: StoneAttempt, event: StoneEvent): StoneStageResult {
  ensureEnabled(st); const id = localOrderId(attempt, event); const source = findOrder(st, id);
  const next = clone(source); next.paymentLog = Array.isArray(next.paymentLog) ? next.paymentLog : [];
  const requestId = stonePaymentRequestId({ ...event, kind: 'paid' });
  const index = next.paymentLog.findIndex((p: any) => paymentMatch(p, requestId, text(event?.chargeId)));
  // Refund may arrive before Paid: the worker records REFUNDED on the attempt,
  // without creating an artificial payment or reopening a table.
  if (index < 0) return { order: next, tables: [], comandas: [], fullyPaid: false, alreadyApplied: false };
  const payment = next.paymentLog[index]; const ref = text(event?.refundReference ?? event?.transactionId ?? event?.chargeId);
  const refunds = Array.isArray(payment.refunds) ? payment.refunds : [];
  if (refunds.some((r: any) => text(r?.reference) === ref)) {
    return { order: next, tables: [], comandas: [], fullyPaid: false, alreadyApplied: true };
  }
  const refund: any = { reference: ref, at: text(event.refundedAt) || text(event?.createdAt) || new Date().toISOString() };
  if (event?.amountCents !== undefined) refund.amount = Number(event.amountCents) / 100;
  next.paymentLog[index] = { ...payment, refunded: true, refundedAt: refund.at, refundReference: ref,
    refunds: [...refunds, refund] };
  return { order: next, tables: [], comandas: [], fullyPaid: false, alreadyApplied: false };
}
