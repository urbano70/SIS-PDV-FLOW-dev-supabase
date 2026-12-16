/**
 * Regras do terminal Stone POS (APK FechaConta POS) sobre o estado do tenant.
 *
 * Funções puras: recebem o estado em memória e devolvem o que deve ser
 * persistido. Não fazem I/O, não fazem broadcast e não alteram o estado
 * recebido. As rotas HTTP (`stone-terminal-routes.ts`) fazem o commit crítico
 * e só então aplicam o resultado ao estado em memória.
 *
 * O lançamento espelha o comando de socket `new_order` e o pagamento espelha o
 * comando `pay_items` (tipo `partial`), com duas diferenças deliberadas:
 * - o preço vem do cardápio do servidor, nunca do terminal;
 * - os IDs dos itens derivam do `requestId`, o que torna o reenvio idempotente.
 */

export class TerminalCommandError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, status = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = 'TerminalCommandError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export type SalonKind = 'table' | 'command';

export type TerminalStateView = {
  menu?: any[];
  tables?: any[];
  comandas?: any[];
  orders?: any[];
  waiters?: any[];
  pizzariaConfig?: Record<string, any> | null;
  isCashRegisterOpen?: boolean;
  dailyCounter?: number;
  lastOrderDate?: string;
};

export const round2 = (value: number): number => Math.round((Number(value) || 0) * 100) / 100;

const text = (value: unknown, max: number): string => {
  const result = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
  return result.slice(0, max);
};

const sameId = (left: unknown, right: unknown): boolean =>
  left !== null && left !== undefined && right !== null && right !== undefined && String(left) === String(right);

const CLOSED_ORDER_STATUSES = new Set(['finalizada', 'paid', 'cancelada', 'cancelled']);

// ── Preço efetivo e saldo (mesmas regras do pay_items) ──────────────────────

export const effectiveItemPrice = (item: any): number => {
  let price = Number(item?.price) || 0;
  if (item?.discount) {
    if (item.discountType === 'percentage') price *= (1 - Number(item.discount) / 100);
    else price = Math.max(0, price - Number(item.discount));
  }
  return price;
};

export type OrderTotals = {
  consumed: number;
  discounts: number;
  total: number;
  paid: number;
  balance: number;
};

export const orderTotals = (order: any): OrderTotals => {
  const activeItems = (Array.isArray(order?.items) ? order.items : []).filter((item: any) => !item?.removed);
  const consumed = activeItems.reduce((sum: number, item: any) => sum + (Number(item?.price) || 0), 0);
  let total = activeItems.reduce((sum: number, item: any) => sum + effectiveItemPrice(item), 0);
  if (order?.discount) {
    const discount = Number(order.discount) || 0;
    total = order.discountType === 'percentage' ? total * (1 - discount / 100) : Math.max(0, total - discount);
  }
  const paid = (Array.isArray(order?.paymentLog) ? order.paymentLog : [])
    .reduce((sum: number, payment: any) => sum + (Number(payment?.amount) || 0), 0);
  return {
    consumed: round2(consumed),
    discounts: round2(Math.max(0, consumed - total)),
    total: round2(total),
    paid: round2(paid),
    balance: Math.max(0, round2(total - paid)),
  };
};

// ── Cardápio ────────────────────────────────────────────────────────────────

export type ReservedItemPredicate = (item: any) => boolean;

const visible = (entry: any): boolean => entry?.visible !== false;

export const terminalMenu = (state: TerminalStateView, isReserved: ReservedItemPredicate = () => false) => {
  const categories = (Array.isArray(state.menu) ? state.menu : []).filter(visible).map((category: any) => {
    const type = String(category?.type || 'outros');
    const requiresFlavorSelection = type === 'pizzas';
    const subcategories = (Array.isArray(category?.subcategories) ? category.subcategories : []).filter(visible);
    const regularSubs = subcategories.filter((sub: any) => !sub?.isAdicional);
    const adicionalSubs = subcategories.filter((sub: any) => sub?.isAdicional);
    const mapItem = (item: any, sub: any | null) => ({
      id: String(item.id),
      name: String(item.name || 'Item'),
      price: round2(Number(item.price) || 0),
      ingredients: typeof item.ingredients === 'string' ? item.ingredients : null,
      available: item.available !== false,
      subcategoryId: sub ? String(sub.id) : null,
      requiresFlavorSelection,
    });
    const items = [
      ...(Array.isArray(category?.items) ? category.items : [])
        .filter((item: any) => item && visible(item) && !isReserved(item))
        .map((item: any) => mapItem(item, null)),
      ...regularSubs.flatMap((sub: any) => (Array.isArray(sub?.items) ? sub.items : [])
        .filter((item: any) => item && visible(item) && !isReserved(item))
        .map((item: any) => mapItem(item, sub))),
    ];
    const adicionais = adicionalSubs.flatMap((sub: any) => (Array.isArray(sub?.items) ? sub.items : [])
      .filter((item: any) => item && visible(item) && !isReserved(item))
      .map((item: any) => ({
        id: String(item.id),
        name: String(item.name || 'Adicional'),
        price: round2(Number(item.price) || 0),
        groupId: String(sub.id),
        groupName: String(sub.name || 'Adicionais'),
      })));
    return {
      name: String(category?.name || ''),
      type,
      requiresFlavorSelection,
      subcategories: regularSubs.map((sub: any) => ({ id: String(sub.id), name: String(sub.name || '') })),
      items,
      adicionais,
    };
  }).filter((category: any) => category.name && (category.items.length > 0));
  return {
    categories,
    pizzaSizes: Array.isArray((state as any).pizzaSizes) ? (state as any).pizzaSizes : [],
    pizzaFlavors: Array.isArray((state as any).pizzaFlavors) ? (state as any).pizzaFlavors : [],
    pizzaCrusts: Array.isArray((state as any).pizzaCrusts) ? (state as any).pizzaCrusts : [],
  };
};

type MenuMatch = { category: any; item: any };

const findMenuItem = (menu: any[], menuItemId: string): MenuMatch | null => {
  for (const category of menu) {
    if (!visible(category)) continue;
    for (const item of Array.isArray(category?.items) ? category.items : []) {
      if (item && sameId(item.id, menuItemId)) return visible(item) ? { category, item } : null;
    }
    for (const sub of Array.isArray(category?.subcategories) ? category.subcategories : []) {
      if (sub?.isAdicional || !visible(sub)) continue;
      for (const item of Array.isArray(sub?.items) ? sub.items : []) {
        if (item && sameId(item.id, menuItemId)) return visible(item) ? { category, item } : null;
      }
    }
  }
  return null;
};

const findAdicional = (category: any, adicionalId: string): any | null => {
  for (const sub of Array.isArray(category?.subcategories) ? category.subcategories : []) {
    if (!sub?.isAdicional || !visible(sub)) continue;
    for (const item of Array.isArray(sub?.items) ? sub.items : []) {
      if (item && visible(item) && sameId(item.id, adicionalId)) return item;
    }
  }
  return null;
};

// ── Lançamento de itens ─────────────────────────────────────────────────────

export type TerminalItemInput = {
  menuItemId?: unknown;
  quantity?: unknown;
  adicionais?: unknown;
  observations?: unknown;
};

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_.:-]{8,120}$/;

export const normalizeRequestId = (value: unknown): string => {
  const requestId = typeof value === 'string' ? value.trim() : '';
  if (!REQUEST_ID_PATTERN.test(requestId)) {
    throw new TerminalCommandError('STONE_ORDER_REQUEST_ID_INVALID', 'requestId obrigatório (8 a 120 caracteres: letras, números, _ . : -).');
  }
  return requestId;
};

export const terminalItemId = (requestId: string, index: number): string => `pos-${requestId}-${index}`;

/** Prices the requested items from the server menu. The terminal never sets a price. */
export const priceTerminalItems = (
  state: TerminalStateView,
  input: unknown,
  options: { requestId: string; waiterName: string; now: number; isReserved?: ReservedItemPredicate },
): any[] => {
  const rows = Array.isArray(input) ? input as TerminalItemInput[] : [];
  if (rows.length === 0 || rows.length > 50) {
    throw new TerminalCommandError('STONE_ORDER_ITEMS_INVALID', 'Informe de 1 a 50 itens.');
  }
  const menu = Array.isArray(state.menu) ? state.menu : [];
  const isReserved = options.isReserved || (() => false);
  return rows.map((row, index) => {
    const menuItemId = typeof row?.menuItemId === 'string' || typeof row?.menuItemId === 'number' ? String(row.menuItemId).trim() : '';
    const quantity = Number(row?.quantity ?? 1);
    if (!menuItemId || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      throw new TerminalCommandError('STONE_ORDER_ITEMS_INVALID', 'Item ou quantidade inválida.', 400, { index });
    }
    const match = findMenuItem(menu, menuItemId);
    if (!match || isReserved(match.item)) {
      throw new TerminalCommandError('STONE_MENU_ITEM_UNAVAILABLE', 'Produto não encontrado no cardápio atual.', 409, { index, menuItemId });
    }
    if (match.item.available === false) {
      throw new TerminalCommandError('STONE_MENU_ITEM_UNAVAILABLE', 'Produto indisponível no momento.', 409, { index, menuItemId });
    }
    const type = String(match.category?.type || 'outros');
    if (type === 'pizzas') {
      throw new TerminalCommandError('STONE_PIZZA_FLAVOR_SELECTION_UNSUPPORTED', 'Pizza com escolha de sabores ainda não é lançada pelo terminal.', 422, { index, menuItemId });
    }
    const adicionalIds = Array.isArray(row?.adicionais) ? row.adicionais : [];
    if (adicionalIds.length > 20) throw new TerminalCommandError('STONE_ORDER_ITEMS_INVALID', 'Adicionais demais em um item.', 400, { index });
    const adicionais = adicionalIds.map((rawId: unknown) => {
      const adicional = findAdicional(match.category, String(rawId ?? '').trim());
      if (!adicional || isReserved(adicional)) {
        throw new TerminalCommandError('STONE_MENU_ITEM_UNAVAILABLE', 'Adicional não encontrado para este produto.', 409, { index, adicionalId: String(rawId ?? '') });
      }
      return { name: String(adicional.name || 'Adicional'), price: round2(Number(adicional.price) || 0) };
    });
    const unitPrice = round2((Number(match.item.price) || 0) + adicionais.reduce((sum: number, ad: any) => sum + ad.price, 0));
    const observations = text(row?.observations, 200);
    return {
      id: terminalItemId(options.requestId, index),
      menuItemId: String(match.item.id),
      name: String(match.item.name || 'Item'),
      type,
      flavors: [String(match.item.name || 'Item')],
      size: 'G',
      extras: [],
      observations,
      price: round2(unitPrice * quantity),
      quantity,
      ingredients: typeof match.item.ingredients === 'string' ? match.item.ingredients : undefined,
      adicionais: adicionais.length > 0 ? adicionais : undefined,
      waiterName: options.waiterName,
      timestamp: new Date(options.now + index).toISOString(),
      source: 'stone_pos',
    };
  });
};

export type StagedTerminalOrder =
  | { kind: 'already_applied'; orderId: string; status: string }
  | {
      kind: 'append';
      order: any;
      newItems: any[];
    }
  | {
      kind: 'create';
      order: any;
      tables: any[];
      comandas: any[];
      counter: { dailyCounter: number; lastOrderDate: string };
    };

const entityList = (state: TerminalStateView, kind: SalonKind): any[] =>
  (kind === 'command' ? state.comandas : state.tables) || [];

const followLinks = (list: any[], entity: any): any => {
  let current = entity;
  const visited = new Set([String(current.id)]);
  while (current?.status === 'linked' && current.linkedTo !== undefined && current.linkedTo !== null) {
    const next = list.find((candidate: any) => sameId(candidate.id, current.linkedTo));
    if (!next || visited.has(String(next.id))) break;
    current = next;
    visited.add(String(current.id));
  }
  return current;
};

const orderDateKey = (date: Date): string =>
  date.getDate().toString().padStart(2, '0') + (date.getMonth() + 1).toString().padStart(2, '0') + date.getFullYear().toString();

export const stageTerminalOrder = (
  state: TerminalStateView,
  input: {
    kind: SalonKind;
    targetId: string;
    items: any[];
    observations?: string;
    waiterName: string;
    waiterId: string;
    requestId: string;
    now: number;
  },
): StagedTerminalOrder => {
  const orders = Array.isArray(state.orders) ? state.orders : [];
  const firstItemId = terminalItemId(input.requestId, 0);
  const previous = orders.find((order: any) => (order?.items || []).some((item: any) => String(item?.id) === firstItemId));
  if (previous) return { kind: 'already_applied', orderId: String(previous.id), status: String(previous.status || '') };

  if (state.isCashRegisterOpen === false) {
    throw new TerminalCommandError('STONE_CASH_REGISTER_CLOSED', 'O caixa está fechado. Peça ao gerente para abrir o caixa.', 409);
  }
  const isComanda = input.kind === 'command';
  const list = entityList(state, input.kind);
  const requested = list.find((entity: any) => sameId(entity?.id, input.targetId));
  if (!requested) {
    throw new TerminalCommandError('STONE_SALON_TARGET_NOT_FOUND', isComanda ? 'Comanda não encontrada.' : 'Mesa não encontrada.', 404);
  }
  const target = followLinks(list, requested);
  if (target.status === 'aguardando_baixa') {
    throw new TerminalCommandError('STONE_ORDER_AWAITING_BAIXA', 'Pedido aguardando baixa no caixa. Não é possível adicionar itens.', 409);
  }
  const observations = text(input.observations, 300);

  if ((target.status === 'occupied' || target.status === 'bill_requested') && target.currentOrder) {
    const existing = orders.find((order: any) => sameId(order?.id, target.currentOrder) &&
      order.status !== 'finalizada' && order.status !== 'aguardando_baixa');
    if (existing) {
      const existingIds = new Set((existing.items || []).map((item: any) => String(item.id)));
      const newItems = input.items.filter((item: any) => !existingIds.has(String(item.id)));
      if (newItems.length === 0) return { kind: 'already_applied', orderId: String(existing.id), status: String(existing.status || '') };
      const order = JSON.parse(JSON.stringify(existing));
      order.items = [...(order.items || []), ...newItems];
      if (observations) order.observations = order.observations ? `${order.observations} | ${observations}` : observations;
      return { kind: 'append', order, newItems };
    }
  }

  const date = new Date(input.now);
  const dateKey = orderDateKey(date);
  const nextCounter = dateKey === state.lastOrderDate ? (Number(state.dailyCounter) || 0) + 1 : 1;
  const order = {
    tableId: target.id,
    isComanda,
    items: input.items,
    observations,
    waiterName: input.waiterName,
    waiterId: input.waiterId,
    id: `${dateKey}${nextCounter.toString().padStart(4, '0')}`,
    status: 'pending',
    timestamp: date.toISOString(),
    source: 'stone_pos',
  };
  const staged: any[] = [];
  list.forEach((entity: any) => {
    if (sameId(entity.id, target.id) || sameId(entity.linkedTo, target.id)) {
      staged.push({
        ...entity,
        status: sameId(entity.id, target.id) ? 'occupied' : 'linked',
        currentOrder: order.id,
        expectedCurrentOrder: entity.currentOrder ?? null,
      });
    }
  });
  return {
    kind: 'create',
    order,
    tables: isComanda ? [] : staged,
    comandas: isComanda ? staged : [],
    counter: { dailyCounter: nextCounter, lastOrderDate: dateKey },
  };
};

// ── Salão: mesas, comandas e detalhe ────────────────────────────────────────

const activeOrderForEntity = (state: TerminalStateView, entity: any, kind: SalonKind): any | null => {
  const orders = Array.isArray(state.orders) ? state.orders : [];
  const isComanda = kind === 'command';
  if (entity?.currentOrder !== undefined && entity?.currentOrder !== null) {
    const byId = orders.find((order: any) => sameId(order?.id, entity.currentOrder) && !CLOSED_ORDER_STATUSES.has(String(order?.status)));
    if (byId) return byId;
  }
  const candidates = orders.filter((order: any) =>
    sameId(order?.tableId, entity?.id) &&
    Boolean(order?.isComanda) === isComanda &&
    !CLOSED_ORDER_STATUSES.has(String(order?.status)) &&
    orderTotals(order).balance > 0);
  if (candidates.length === 0) return null;
  return candidates.sort((a: any, b: any) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime())[0];
};

const waiterNameOf = (entity: any, order: any): string | null => {
  for (const value of [order?.waiterName, order?.garcomName, entity?.waiterName]) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
};

export const salonEntityView = (state: TerminalStateView, entity: any, kind: SalonKind) => {
  const id = String(entity?.id ?? entity?.tableId ?? '');
  const order = id ? activeOrderForEntity(state, entity, kind) : null;
  const rawStatus = String(entity?.status || 'free');
  const pdvStatus = rawStatus === 'free' && order ? 'occupied' : rawStatus;
  const totals = order ? orderTotals(order) : null;
  const itemsCount = order
    ? (order.items || []).filter((item: any) => !item?.removed)
      .reduce((sum: number, item: any) => sum + Math.max(1, Number(item?.quantity ?? item?.qty) || 1), 0)
    : 0;
  const fallbackName = kind === 'command' ? `Comanda ${id}` : `Mesa ${id}`;
  return {
    id,
    kind,
    name: String(entity?.name ?? entity?.label ?? fallbackName),
    number: entity?.number ?? entity?.tableNumber ?? null,
    status: pdvStatus === 'free' ? 'free' : 'occupied',
    pdvStatus,
    linkedTo: entity?.linkedTo === undefined || entity?.linkedTo === null ? null : String(entity.linkedTo),
    waiterId: order?.waiterId ? String(order.waiterId) : null,
    waiterName: waiterNameOf(entity, order),
    orderId: order ? String(order.id) : null,
    itemsCount,
    amount: totals ? totals.balance : 0,
    consumed: totals ? totals.consumed : 0,
    currency: 'BRL',
  };
};

export const salonList = (state: TerminalStateView, kind: SalonKind) => {
  const maxTables = Number(state.pizzariaConfig?.numTables);
  const list = entityList(state, kind)
    .filter((entity: any) => entity && String(entity.id ?? '') !== '')
    .filter((entity: any) => kind !== 'table' || !Number.isFinite(maxTables) || maxTables <= 0 || Number(entity.id) <= maxTables || Number.isNaN(Number(entity.id)))
    .map((entity: any) => salonEntityView(state, entity, kind))
    .sort((a: any, b: any) => (Number(a.id) - Number(b.id)) || a.id.localeCompare(b.id));
  const occupied = list.filter((entry: any) => entry.status === 'occupied').length;
  return { items: list, summary: { total: list.length, occupied, free: Math.max(0, list.length - occupied) } };
};

export const orderDetailView = (order: any) => {
  const totals = orderTotals(order);
  return {
    id: String(order.id),
    tableId: order.tableId === undefined || order.tableId === null ? null : String(order.tableId),
    isComanda: order.isComanda === true,
    status: String(order.status || ''),
    waiterName: typeof order.waiterName === 'string' ? order.waiterName : null,
    observations: typeof order.observations === 'string' ? order.observations : null,
    guests: Array.isArray(order.guests) ? order.guests.filter((guest: unknown) => typeof guest === 'string') : [],
    items: (Array.isArray(order.items) ? order.items : []).map((item: any) => ({
      id: String(item.id),
      menuItemId: item.menuItemId === undefined || item.menuItemId === null ? null : String(item.menuItemId),
      name: String(item.name || 'Item'),
      type: item.type ? String(item.type) : null,
      quantity: Number(item.quantity) || 1,
      price: round2(Number(item.price) || 0),
      effectivePrice: round2(effectiveItemPrice(item)),
      observations: typeof item.observations === 'string' && item.observations ? item.observations : null,
      adicionais: Array.isArray(item.adicionais)
        ? item.adicionais.map((ad: any) => ({ name: String(ad?.name || ''), price: round2(Number(ad?.price) || 0) }))
        : [],
      paid: item.paid === true,
      removed: item.removed === true,
      removedBy: item.removed ? (item.removedBy ? String(item.removedBy) : null) : null,
      removalReason: item.removed ? (item.removalReason ? String(item.removalReason) : null) : null,
      guestName: typeof item.guestName === 'string' && item.guestName ? item.guestName : null,
      waiterName: typeof item.waiterName === 'string' ? item.waiterName : null,
      kitchenStatus: typeof item.kitchenStatus === 'string' ? item.kitchenStatus : null,
      deliveredAt: typeof item.deliveredAt === 'string' ? item.deliveredAt : null,
      timestamp: typeof item.timestamp === 'string' ? item.timestamp : null,
    })),
    payments: (Array.isArray(order.paymentLog) ? order.paymentLog : []).map((payment: any) => ({
      amount: round2(Number(payment?.amount) || 0),
      method: String(payment?.method || ''),
      type: String(payment?.type || ''),
      timestamp: typeof payment?.timestamp === 'string' ? payment.timestamp : null,
      payer: typeof payment?.payer === 'string' ? payment.payer : null,
    })),
    discount: order.discount ? { value: Number(order.discount) || 0, type: order.discountType === 'percentage' ? 'percentage' : 'value' } : null,
    totals,
    amount: totals.balance,
    currency: 'BRL',
  };
};

export const salonEntityDetail = (state: TerminalStateView, kind: SalonKind, id: string) => {
  const entity = entityList(state, kind).find((candidate: any) => sameId(candidate?.id, id));
  if (!entity) return null;
  const view = salonEntityView(state, entity, kind);
  const order = view.orderId ? (state.orders || []).find((candidate: any) => sameId(candidate?.id, view.orderId)) : null;
  const config = state.pizzariaConfig || {};
  return {
    ...view,
    canAddItems: state.isCashRegisterOpen !== false && view.pdvStatus !== 'aguardando_baixa' && view.pdvStatus !== 'linked',
    canPay: config.waiterCanPay !== false && view.pdvStatus !== 'linked' && view.amount > 0.009,
    order: order ? orderDetailView(order) : null,
  };
};

// ── Pagamento ───────────────────────────────────────────────────────────────

export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  CREDIT: 'Crédito',
  DEBIT: 'Débito',
  PIX: 'PIX',
};

export const paymentRequestId = (paymentAttemptId: string): string => `stone-pos:${paymentAttemptId}`;

export type TerminalPaymentInput = {
  paymentAttemptId: string;
  amount: number;
  paymentMethod: string;
  operatorName: string;
  role: 'waiter' | 'delivery';
  terminalId: string;
  installments?: number;
  stone: {
    atk?: string | null;
    itk?: string | null;
    authorizationCode?: string | null;
    brand?: string | null;
  };
  now: number;
};

export type StagedTerminalPayment =
  | { kind: 'already_applied'; order: any }
  | { kind: 'apply'; order: any; tables: any[]; comandas: any[]; payment: any; fullyPaid: boolean; closed: boolean };

/**
 * Stages a confirmed Stone payment on the order exactly like `pay_items`
 * with `partialAmount` (type `partial`). Delivery orders only receive the
 * payment entry: their lifecycle is driven by the delivery module.
 */
export const stageTerminalPayment = (state: TerminalStateView, order: any, input: TerminalPaymentInput): StagedTerminalPayment => {
  const requestId = paymentRequestId(input.paymentAttemptId);
  if ((order.paymentLog || []).some((payment: any) => String(payment?.requestId || '') === requestId)) {
    return { kind: 'already_applied', order };
  }
  const staged = JSON.parse(JSON.stringify(order));
  staged.paymentLog = Array.isArray(staged.paymentLog) ? staged.paymentLog : [];
  const payment: any = {
    amount: round2(input.amount),
    method: PAYMENT_METHOD_LABEL[input.paymentMethod] || input.paymentMethod || 'Não informado',
    timestamp: new Date(input.now).toISOString(),
    type: 'partial',
    requestId,
    provider: 'STONE_POS_APP',
    stone: {
      paymentAttemptId: input.paymentAttemptId,
      terminalId: input.terminalId,
      atk: input.stone.atk || null,
      itk: input.stone.itk || null,
      authorizationCode: input.stone.authorizationCode || null,
      brand: input.stone.brand || null,
      installments: input.installments || 1,
    },
  };
  if (input.role === 'delivery') payment.collectedByRider = input.operatorName;
  else payment.closedByWaiter = input.operatorName;
  staged.paymentLog.push(payment);

  const tables: any[] = [];
  const comandas: any[] = [];
  const totals = orderTotals(staged);
  const fullyPaid = round2(totals.paid) >= round2(totals.total) - 0.1;
  let closed = false;
  if (input.role !== 'delivery' && fullyPaid && staged.status !== 'finalizada') {
    const stage = (entities: any[], target: any[], nextStatus: string, release: boolean) => {
      entities.forEach((entity: any) => {
        if (entity?.currentOrder && sameId(entity.currentOrder, order.id)) {
          target.push({
            ...entity,
            status: release ? 'free' : nextStatus,
            currentOrder: release ? null : entity.currentOrder,
            linkedTo: release ? null : entity.linkedTo,
            expectedCurrentOrder: entity.currentOrder,
          });
        }
      });
    };
    if (state.pizzariaConfig?.waiterCanPayAndClose === true) {
      staged.status = 'finalizada';
      closed = true;
      stage(state.tables || [], tables, 'free', true);
      stage(state.comandas || [], comandas, 'free', true);
    } else {
      staged.status = 'aguardando_baixa';
      stage(state.tables || [], tables, 'aguardando_baixa', false);
      stage(state.comandas || [], comandas, 'aguardando_baixa', false);
    }
  }
  return { kind: 'apply', order: staged, tables, comandas, payment, fullyPaid, closed };
};

// ── Alertas ─────────────────────────────────────────────────────────────────

export const terminalAlerts = (
  state: TerminalStateView,
  waiterCalls: Array<{ tableId: number | string; timestamp: number }>,
  sinceMs: number,
) => {
  const billRequests = [
    ...(state.tables || []).filter((entity: any) => entity?.status === 'bill_requested').map((entity: any) => ({ kind: 'table', id: String(entity.id) })),
    ...(state.comandas || []).filter((entity: any) => entity?.status === 'bill_requested').map((entity: any) => ({ kind: 'command', id: String(entity.id) })),
  ].map((entry) => ({ type: 'bill_requested', ...entry }));
  const calls = waiterCalls
    .filter((call) => Number(call.timestamp) > sinceMs)
    .map((call) => ({ type: 'waiter_called', kind: 'table', id: String(call.tableId), timestamp: new Date(call.timestamp).toISOString() }));
  return { alerts: [...calls, ...billRequests], serverTime: new Date().toISOString() };
};
