import { scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { TerminalCommandError, round2 } from './stone-terminal-domain.ts';

/**
 * Perfil entregador do terminal Stone POS.
 *
 * Os entregadores e as entregas pertencem ao módulo `fechaconta-delivery`, que
 * usa o mesmo Supabase do PDV:
 * - `public.delivery_riders`: PIN de 4 dígitos em `pin_hash` (`scrypt$salt$hex`);
 * - `public.delivery_orders`: extensão 1:1 de `public.orders`, com `rider_id`,
 *   `total`, `payment_method`, `payment_status` e `collected_amount`.
 *
 * O formato do hash espelha `api/_lib/riderAuth.ts` do fechaconta-delivery.
 */

const scrypt = promisify(scryptCallback);
const PIN_PATTERN = /^\d{4}$/;

export const verifyRiderPin = async (pin: unknown, encoded: unknown): Promise<boolean> => {
  if (!PIN_PATTERN.test(String(pin ?? '')) || typeof encoded !== 'string') return false;
  const [algorithm, salt, expectedHex] = encoded.split('$');
  if (algorithm !== 'scrypt' || !salt || !expectedHex || !/^[a-f0-9]+$/i.test(expectedHex) || expectedHex.length % 2 !== 0) {
    return false;
  }
  try {
    const actual = (await scrypt(String(pin), salt, expectedHex.length / 2)) as Buffer;
    const expected = Buffer.from(expectedHex, 'hex');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
};

export type DeliveryRider = { id: string; name: string };

export type DeliveryWorkItem = {
  deliveryOrderId: string;
  orderId: string;
  customerName: string | null;
  customerPhone: string | null;
  address: string | null;
  neighborhood: string | null;
  reference: string | null;
  notes: string | null;
  amount: number;
  amountCents: number;
  cardKind: 'credit' | 'debit' | null;
  deliveryStatus: string;
  paymentStatus: string;
  createdAt: string | null;
  currency: 'BRL';
  /** pix | card_delivery | cash | online_marketplace */
  paymentMethod: string;
  /** Cartão na entrega ainda não pago: cobrar na maquininha. */
  canCharge: boolean;
  /** Dinheiro na entrega: o entregador recebe em espécie (sem maquininha). */
  mustCollectCash: boolean;
  cashChangeFor: number | null;
  /** Pode confirmar "entregue" agora (saiu para entrega e nada a cobrar no cartão). */
  canConfirmDelivered: boolean;
};

export type DeliveryConfirmation = { orderId: string; alreadyDelivered: boolean };

export interface StoneTerminalDeliveryPort {
  findRidersByPin(tenantId: string, pin: string): Promise<DeliveryRider[]>;
  getRider(tenantId: string, riderId: string): Promise<DeliveryRider | null>;
  listRiderDeliveries(tenantId: string, riderId: string): Promise<DeliveryWorkItem[]>;
  getRiderDelivery(tenantId: string, riderId: string, orderId: string): Promise<DeliveryWorkItem | null>;
  /** Idempotent: returns true when the delivery is (now) paid by this attempt. */
  markDeliveryPaid(tenantId: string, deliveryOrderId: string, input: { amount: number; paymentAttemptId: string }): Promise<boolean>;
  /**
   * Marks the rider's delivery as delivered through the delivery module's
   * `delivery_transition_status` (which also closes the PDV order). Null when
   * the delivery is not assigned to this rider.
   */
  confirmDelivered(tenantId: string, rider: DeliveryRider, deliveryOrderId: string): Promise<DeliveryConfirmation | null>;
}

const ACTIVE_DELIVERY_STATUSES = ['pending', 'accepted', 'preparing', 'ready', 'dispatched'];
const COLLECTABLE_PAYMENT_STATUSES = ['pending', 'collect_on_delivery'];
const CONFIRMABLE_DELIVERY_STATUSES = ['ready', 'dispatched'];
const DELIVERY_COLUMNS = 'id, order_id, customer_name, customer_phone, address_street, address_number, address_complement, address_neighborhood, address_reference, notes, total, card_kind, delivery_status, payment_status, payment_method, must_collect_on_delivery, cash_change_for, created_at';

const isCollectableCard = (row: any): boolean =>
  row?.payment_method === 'card_delivery' && COLLECTABLE_PAYMENT_STATUSES.includes(String(row?.payment_status || ''));

const optionalText = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null;
  const result = value.trim();
  return result ? result.slice(0, max) : null;
};

export const deliveryRowToWorkItem = (row: any): DeliveryWorkItem => {
  const street = [optionalText(row?.address_street, 160), optionalText(row?.address_number, 20)].filter(Boolean).join(', ');
  const address = [street, optionalText(row?.address_complement, 80)].filter(Boolean).join(' - ');
  const amount = round2(Number(row?.total) || 0);
  return {
    deliveryOrderId: String(row?.id ?? ''),
    orderId: String(row?.order_id ?? ''),
    customerName: optionalText(row?.customer_name, 120),
    customerPhone: optionalText(row?.customer_phone, 32),
    address: address || null,
    neighborhood: optionalText(row?.address_neighborhood, 120),
    reference: optionalText(row?.address_reference, 160),
    notes: optionalText(row?.notes, 300),
    amount,
    amountCents: Math.round(amount * 100),
    cardKind: row?.card_kind === 'credit' || row?.card_kind === 'debit' ? row.card_kind : null,
    deliveryStatus: String(row?.delivery_status || ''),
    paymentStatus: String(row?.payment_status || ''),
    createdAt: row?.created_at ? new Date(row.created_at).toISOString() : null,
    currency: 'BRL',
    paymentMethod: String(row?.payment_method || ''),
    canCharge: isCollectableCard(row) && amount > 0,
    mustCollectCash: row?.payment_method === 'cash' && (row?.must_collect_on_delivery === true || COLLECTABLE_PAYMENT_STATUSES.includes(String(row?.payment_status || ''))),
    cashChangeFor: row?.cash_change_for === null || row?.cash_change_for === undefined ? null : round2(Number(row.cash_change_for) || 0),
    canConfirmDelivered: CONFIRMABLE_DELIVERY_STATUSES.includes(String(row?.delivery_status || '')) && !isCollectableCard(row),
  };
};

/** Supabase implementation. Without Supabase (DATABASE_URL mode) the port is not offered. */
export class SupabaseStoneTerminalDelivery implements StoneTerminalDeliveryPort {
  constructor(private readonly supabase: any) {}

  async findRidersByPin(tenantId: string, pin: string): Promise<DeliveryRider[]> {
    const { data, error } = await this.supabase
      .from('delivery_riders')
      .select('id, name, active, pin_hash')
      .eq('tenant_id', tenantId)
      .eq('active', true)
      .limit(500);
    if (error) throw new Error('STONE_DELIVERY_UNAVAILABLE');
    const matches: DeliveryRider[] = [];
    for (const rider of data || []) {
      if (await verifyRiderPin(pin, rider.pin_hash)) {
        matches.push({ id: String(rider.id), name: String(rider.name || 'Entregador') });
      }
    }
    return matches;
  }

  async getRider(tenantId: string, riderId: string): Promise<DeliveryRider | null> {
    const { data, error } = await this.supabase
      .from('delivery_riders')
      .select('id, name, active')
      .eq('tenant_id', tenantId)
      .eq('id', riderId)
      .maybeSingle();
    if (error) throw new Error('STONE_DELIVERY_UNAVAILABLE');
    return data && data.active ? { id: String(data.id), name: String(data.name || 'Entregador') } : null;
  }

  private collectableQuery(tenantId: string, riderId: string) {
    return this.supabase
      .from('delivery_orders')
      .select(DELIVERY_COLUMNS)
      .eq('tenant_id', tenantId)
      .eq('rider_id', riderId)
      .eq('payment_method', 'card_delivery')
      .in('delivery_status', ACTIVE_DELIVERY_STATUSES)
      .in('payment_status', COLLECTABLE_PAYMENT_STATUSES);
  }

  /** Every active delivery of the rider (any payment method); `canCharge` marks the card ones. */
  async listRiderDeliveries(tenantId: string, riderId: string): Promise<DeliveryWorkItem[]> {
    const { data, error } = await this.supabase
      .from('delivery_orders')
      .select(DELIVERY_COLUMNS)
      .eq('tenant_id', tenantId)
      .eq('rider_id', riderId)
      .in('delivery_status', ACTIVE_DELIVERY_STATUSES)
      .order('created_at', { ascending: true })
      .limit(100);
    if (error) throw new Error('STONE_DELIVERY_UNAVAILABLE');
    return (data || []).map(deliveryRowToWorkItem);
  }

  async getRiderDelivery(tenantId: string, riderId: string, orderId: string): Promise<DeliveryWorkItem | null> {
    const { data, error } = await this.collectableQuery(tenantId, riderId).eq('order_id', orderId).maybeSingle();
    if (error) throw new Error('STONE_DELIVERY_UNAVAILABLE');
    return data ? deliveryRowToWorkItem(data) : null;
  }

  async confirmDelivered(tenantId: string, rider: DeliveryRider, deliveryOrderId: string): Promise<DeliveryConfirmation | null> {
    const { data: row, error } = await this.supabase
      .from('delivery_orders')
      .select('id, order_id, delivery_status, payment_status, payment_method')
      .eq('tenant_id', tenantId)
      .eq('id', deliveryOrderId)
      .eq('rider_id', rider.id)
      .maybeSingle();
    if (error) throw new Error('STONE_DELIVERY_UNAVAILABLE');
    if (!row) return null;
    const orderId = String(row.order_id ?? '');
    if (row.delivery_status === 'delivered') return { orderId, alreadyDelivered: true };
    if (!CONFIRMABLE_DELIVERY_STATUSES.includes(String(row.delivery_status || ''))) {
      throw new TerminalCommandError('STONE_DELIVERY_STATUS_INVALID', 'Esta entrega ainda não saiu para entrega ou foi encerrada.', 409, { deliveryStatus: String(row.delivery_status || '') });
    }
    if (isCollectableCard(row)) {
      throw new TerminalCommandError('STONE_DELIVERY_PAYMENT_PENDING', 'Cobre o cartão na maquininha antes de confirmar a entrega.', 409);
    }
    const { error: rpcError } = await this.supabase.rpc('delivery_transition_status', {
      p_tenant_id: tenantId,
      p_delivery_order_id: deliveryOrderId,
      p_new_status: 'delivered',
      p_actor: `entregador:${rider.name}`.slice(0, 120),
      p_reason: null,
      p_rider_id: rider.id,
    });
    if (rpcError) throw new Error('STONE_DELIVERY_UNAVAILABLE');
    return { orderId, alreadyDelivered: false };
  }

  async markDeliveryPaid(tenantId: string, deliveryOrderId: string, input: { amount: number; paymentAttemptId: string }): Promise<boolean> {
    const { data, error } = await this.supabase
      .from('delivery_orders')
      .update({ payment_status: 'paid', collected_amount: round2(input.amount), payment_attempt_id: input.paymentAttemptId })
      .eq('tenant_id', tenantId)
      .eq('id', deliveryOrderId)
      .in('payment_status', COLLECTABLE_PAYMENT_STATUSES)
      .select('id')
      .maybeSingle();
    if (error) throw new Error('STONE_DELIVERY_UNAVAILABLE');
    if (data) return true;
    const { data: current, error: readError } = await this.supabase
      .from('delivery_orders')
      .select('payment_status, payment_attempt_id')
      .eq('tenant_id', tenantId)
      .eq('id', deliveryOrderId)
      .maybeSingle();
    if (readError) throw new Error('STONE_DELIVERY_UNAVAILABLE');
    return current?.payment_status === 'paid' && String(current?.payment_attempt_id || '') === input.paymentAttemptId;
  }
}
