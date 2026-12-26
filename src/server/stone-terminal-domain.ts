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
 *
 * Versão 2 (roadmap do terminal): pizza multissabor, convidados, cancelamento
 * de item (`remove_item`), confirmação de entrega (`deliver_item`), pagamento
 * por itens (`pay_items` tipo `items`) e alertas de preparo/inatividade.
 */

import {
  getKitchenStage,
  isKitchenTracked,
  isPlaygroundItem,
  needsKitchenReadyForDelivery,
  resolveKitchenItemType,
} from '../lib/kitchenStatus.ts';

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
  pizzaSizes?: any[];
  pizzaFlavors?: any[];
  pizzaCrusts?: any[];
};

export const round2 = (value: number): number => Math.round((Number(value) || 0) * 100) / 100;

const text = (value: unknown, max: number): string => {
  const result = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
  return result.slice(0, max);
};

const sameId = (left: unknown, right: unknown): boolean =>
  left !== null && left !== undefined && right !== null && right !== undefined && String(left) === String(right);

const CLOSED_ORDER_STATUSES = new Set(['finalizada', 'paid', 'cancelada', 'cancelled']);

/** Estado persistido pelo Connect enquanto a cobrança ainda pode ser concluída. */
export const isStonePaymentInProgress = (order: any): boolean =>
  String(order?.paymentStatus || '').trim().toUpperCase() === 'STONE_PENDING';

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
      ...(requiresFlavorSelection ? {
        maxFlavors: pizzaMaxFlavors(item, state.pizzaSizes),
        requiresCrust: pizzaRequiresCrust(item, sub),
        basePrice: pizzaBasePrice(item, state.pizzaSizes),
      } : {}),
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
      // Bebidas: copos com gelo/limão e "junto com pedido" (como o app garçom web).
      drinkOptions: type === 'bebidas',
      // Lanches/porções com "Sem milho / Sem ervilha / Sem cebola".
      withoutOptions: category?.mostrarOpcionalMilhoCebola ? [...WITHOUT_OPTIONS] : [],
      subcategories: regularSubs.map((sub: any) => ({ id: String(sub.id), name: String(sub.name || '') })),
      items,
      adicionais,
    };
  }).filter((category: any) => category.name && (category.items.length > 0));
  return {
    categories,
    pizzaSizes: Array.isArray(state.pizzaSizes) ? state.pizzaSizes : [],
    pizzaFlavors: Array.isArray(state.pizzaFlavors) ? state.pizzaFlavors : [],
    pizzaCrusts: Array.isArray(state.pizzaCrusts) ? state.pizzaCrusts : [],
    // Formato normalizado para o terminal (sabores disponíveis e bordas).
    pizza: {
      flavors: pizzaFlavorList(state)
        .filter((flavor) => flavor.available)
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
      crusts: pizzaCrustList(state),
      maxCrusts: MAX_PIZZA_CRUSTS,
    },
  };
};

// ── Pizza multissabor (mesmas regras do app garçom web) ─────────────────────

export const MAX_PIZZA_CRUSTS = 2;

const sizeMatching = (item: any, pizzaSizes: unknown): any | null => {
  const name = String(item?.name || '').toLowerCase();
  if (!name || !Array.isArray(pizzaSizes)) return null;
  return pizzaSizes.find((size: any) => typeof size?.name === 'string' && size.name && name.includes(size.name.toLowerCase())) || null;
};

/** Cadastro do produto > tamanho correspondente > palavras-chave no nome. */
export const pizzaMaxFlavors = (item: any, pizzaSizes: unknown): number => {
  const clamp = (value: number) => Math.max(1, Math.min(8, Math.trunc(value)));
  const own = Number(item?.maxFlavors);
  if (Number.isFinite(own) && own > 0) return clamp(own);
  const size = sizeMatching(item, pizzaSizes);
  const sizeMax = Number(size?.maxFlavors);
  if (size && Number.isFinite(sizeMax) && sizeMax > 0) return clamp(sizeMax);
  const name = String(item?.name || '').toUpperCase();
  if (name.includes('METRO') && !name.includes('MEIO')) return 6;
  if (name.includes('MEIO METRO')) return 4;
  if (name.includes('GRANDE') || name.includes('GG')) return 4;
  if (name.includes('MÉDIA') || name.includes('MEDIA')) return 2;
  if (name.includes('PEQUENA') || name.includes('MINI')) return 2;
  return 1;
};

/** Subcategoria com "com" no nome (ex.: "Com borda") ou produto "com borda". */
export const pizzaRequiresCrust = (item: any, sub: any | null): boolean => sub
  ? String(sub?.name || '').toLowerCase().includes('com')
  : String(item?.name || '').toLowerCase().includes('com borda');

export const pizzaBasePrice = (item: any, pizzaSizes: unknown): number => {
  const own = Number(item?.price) || 0;
  if (own > 0) return round2(own);
  return round2(Number(sizeMatching(item, pizzaSizes)?.basePrice) || 0);
};

type PizzaFlavor = { name: string; price: number; ingredients: string | null; available: boolean };

const pizzaFlavorList = (state: TerminalStateView): PizzaFlavor[] =>
  (Array.isArray(state.pizzaFlavors) ? state.pizzaFlavors : [])
    .filter((flavor: any) => flavor && typeof flavor.name === 'string' && flavor.name.trim())
    .map((flavor: any) => ({
      name: String(flavor.name).trim(),
      price: round2(Number(flavor.price) || 0),
      ingredients: typeof flavor.ingredients === 'string' && flavor.ingredients.trim() ? flavor.ingredients.trim() : null,
      available: flavor.available !== false,
    }));

const pizzaCrustList = (state: TerminalStateView): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const crust of Array.isArray(state.pizzaCrusts) ? state.pizzaCrusts : []) {
    const name = typeof crust === 'string' ? crust.trim() : typeof crust?.name === 'string' ? crust.name.trim() : '';
    if (name && !seen.has(name)) {
      seen.add(name);
      result.push(name);
    }
  }
  return result;
};

const stringList = (value: unknown, max: number): string[] | null => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > max) return null;
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !entry.trim()) return null;
    result.push(entry.trim().slice(0, 120));
  }
  return result;
};

/** Monta a pizza como o app garçom web (`confirmPizzaSelection`). */
const pricePizza = (
  state: TerminalStateView,
  match: MenuMatch,
  row: TerminalItemInput,
  index: number,
): { name: string; unitPrice: number; flavors: string[]; crust: string | null; ingredients: string | undefined; observations: string } => {
  const menuItemId = String(match.item.id);
  const maxFlavors = pizzaMaxFlavors(match.item, state.pizzaSizes);
  const flavorNames = stringList(row?.flavors, 8);
  if (!flavorNames || flavorNames.length < 1 || flavorNames.length > maxFlavors) {
    throw new TerminalCommandError('STONE_PIZZA_FLAVORS_INVALID', `Escolha de 1 a ${maxFlavors} sabor(es).`, 400, { index, menuItemId, maxFlavors });
  }
  const catalog = pizzaFlavorList(state);
  const flavors = flavorNames.map((name) => {
    const flavor = catalog.find((candidate) => candidate.name === name);
    if (!flavor || !flavor.available) {
      throw new TerminalCommandError('STONE_PIZZA_FLAVOR_UNAVAILABLE', `Sabor indisponível: ${name}.`, 409, { index, flavor: name });
    }
    return flavor;
  });
  const requiresCrust = pizzaRequiresCrust(match.item, match.sub);
  const crustNames = stringList(row?.crusts, MAX_PIZZA_CRUSTS + 1);
  if (!crustNames || new Set(crustNames).size !== crustNames.length) {
    throw new TerminalCommandError('STONE_PIZZA_CRUSTS_INVALID', 'Bordas inválidas.', 400, { index, menuItemId });
  }
  if (requiresCrust && (crustNames.length < 1 || crustNames.length > MAX_PIZZA_CRUSTS)) {
    throw new TerminalCommandError('STONE_PIZZA_CRUSTS_INVALID', `Escolha de 1 a ${MAX_PIZZA_CRUSTS} bordas.`, 400, { index, menuItemId });
  }
  if (!requiresCrust && crustNames.length > 0) {
    throw new TerminalCommandError('STONE_PIZZA_CRUSTS_INVALID', 'Este produto não tem borda.', 400, { index, menuItemId });
  }
  const crustCatalog = pizzaCrustList(state);
  for (const crust of crustNames) {
    if (!crustCatalog.includes(crust)) {
      throw new TerminalCommandError('STONE_PIZZA_CRUST_UNAVAILABLE', `Borda indisponível: ${crust}.`, 409, { index, crust });
    }
  }
  const counts = new Map<string, number>();
  flavors.forEach((flavor) => counts.set(flavor.name, (counts.get(flavor.name) || 0) + 1));
  const flavorLabel = Array.from(counts.entries()).map(([name, count]) => (count > 1 ? `${count}x ${name}` : name)).join(' / ');
  const ingredients = Array.from(counts.keys())
    .map((name) => catalog.find((flavor) => flavor.name === name)?.ingredients)
    .filter((value): value is string => Boolean(value))
    .join(' + ');
  const unitPrice = round2(pizzaBasePrice(match.item, state.pizzaSizes) + flavors.reduce((sum, flavor) => sum + flavor.price, 0));
  const baseName = String(match.item.name || 'Pizza');
  return {
    name: `${baseName} (${flavorLabel})${crustNames.length > 0 ? ` + Borda ${crustNames.join(' / ')}` : ''}`,
    unitPrice,
    flavors: flavors.map((flavor) => flavor.name),
    crust: crustNames.length > 0 ? crustNames.join(' / ') : null,
    ingredients: ingredients || undefined,
    observations: [text(row?.crustObservations, 200), text(row?.observations, 200)].filter(Boolean).join(' | '),
  };
};

type MenuMatch = { category: any; item: any; sub: any | null };

const findMenuItem = (menu: any[], menuItemId: string): MenuMatch | null => {
  for (const category of menu) {
    if (!visible(category)) continue;
    for (const item of Array.isArray(category?.items) ? category.items : []) {
      if (item && sameId(item.id, menuItemId)) return visible(item) ? { category, item, sub: null } : null;
    }
    for (const sub of Array.isArray(category?.subcategories) ? category.subcategories : []) {
      if (sub?.isAdicional || !visible(sub)) continue;
      for (const item of Array.isArray(sub?.items) ? sub.items : []) {
        if (item && sameId(item.id, menuItemId)) return visible(item) ? { category, item, sub } : null;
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
  /** Pizza: nomes dos sabores, um por fatia escolhida (repetir = dobrar). */
  flavors?: unknown;
  /** Pizza "com borda": 1 ou 2 bordas. */
  crusts?: unknown;
  crustObservations?: unknown;
  /** Modo Convidados. */
  guestName?: unknown;
  /** Bebida: `{ servings: [{ cups, ice, lemon }], withOrder }`. */
  drink?: unknown;
  /** Opções "Sem ..." do produto (ex.: "Sem cebola"). */
  without?: unknown;
};

export const WITHOUT_OPTIONS = ['Sem milho', 'Sem ervilha', 'Sem cebola'] as const;
const MAX_DRINK_SERVINGS = 10;

/**
 * Monta a observação de bebida/opcionais exatamente como `confirmQuantitySelection`
 * do app web: "2 copos (Gelo+Limão) · 1 copo · Junto com pedido · Sem cebola · obs".
 */
const itemOptionsObservation = (category: any, row: TerminalItemInput, index: number): string => {
  const parts: string[] = [];
  const isBeverage = String(category?.type || '') === 'bebidas';
  if (row?.drink !== undefined && row?.drink !== null) {
    if (!isBeverage) throw new TerminalCommandError('STONE_ORDER_ITEMS_INVALID', 'Opções de copo só valem para bebidas.', 400, { index });
    const drink = row.drink as any;
    const servings = drink?.servings === undefined || drink?.servings === null ? [] : drink.servings;
    if (typeof drink !== 'object' || !Array.isArray(servings) || servings.length > MAX_DRINK_SERVINGS) {
      throw new TerminalCommandError('STONE_ORDER_ITEMS_INVALID', 'Opções de copo inválidas.', 400, { index });
    }
    for (const serving of servings) {
      const cups = Number(serving?.cups ?? 1);
      if (!Number.isInteger(cups) || cups < 1 || cups > 20) {
        throw new TerminalCommandError('STONE_ORDER_ITEMS_INVALID', 'Quantidade de copos inválida.', 400, { index });
      }
      const opts = [serving?.ice === true ? 'Gelo' : '', serving?.lemon === true ? 'Limão' : ''].filter(Boolean).join('+');
      parts.push(`${cups} copo${cups !== 1 ? 's' : ''}${opts ? ` (${opts})` : ''}`);
    }
    if (drink.withOrder === true) parts.push('Junto com pedido');
  }
  if (row?.without !== undefined && row?.without !== null) {
    const allowed: readonly string[] = category?.mostrarOpcionalMilhoCebola ? WITHOUT_OPTIONS : [];
    const without = stringList(row.without, WITHOUT_OPTIONS.length);
    if (!without || without.some((option) => !allowed.includes(option)) || new Set(without).size !== without.length) {
      throw new TerminalCommandError('STONE_ORDER_ITEMS_INVALID', 'Opção "sem" inválida para este produto.', 400, { index });
    }
    // Mesma ordem da tela do web.
    WITHOUT_OPTIONS.forEach((option) => { if (without.includes(option)) parts.push(option); });
  }
  const free = text(row?.observations, 200);
  if (free) parts.push(free);
  return parts.join(' · ');
};

export const GUEST_NAME_MAX = 40;
export const MAX_GUESTS = 30;

export const normalizeGuestName = (value: unknown): string | null => {
  const name = text(value, GUEST_NAME_MAX);
  return name || null;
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
    const guestName = normalizeGuestName(row?.guestName);
    if (type === 'pizzas') {
      if (Array.isArray(row?.adicionais) && row.adicionais.length > 0) {
        throw new TerminalCommandError('STONE_ORDER_ITEMS_INVALID', 'Pizza não aceita adicionais.', 400, { index });
      }
      const pizza = pricePizza(state, match, row, index);
      return {
        id: terminalItemId(options.requestId, index),
        menuItemId: String(match.item.id),
        name: pizza.name,
        type,
        flavors: pizza.flavors,
        size: 'G',
        crust: pizza.crust,
        extras: [],
        observations: pizza.observations,
        price: round2(pizza.unitPrice * quantity),
        quantity,
        ingredients: pizza.ingredients,
        ...(guestName ? { guestName } : {}),
        waiterName: options.waiterName,
        timestamp: new Date(options.now + index).toISOString(),
        source: 'stone_pos',
      };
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
    const observations = itemOptionsObservation(match.category, row, index);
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
      ...(guestName ? { guestName } : {}),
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

/** Lista de convidados sem repetição, preservando a ordem (máx. MAX_GUESTS). */
export const mergeGuests = (current: unknown, extra: unknown, items: any[] = []): string[] => {
  const result: string[] = [];
  const push = (value: unknown) => {
    const name = normalizeGuestName(value);
    if (name && !result.includes(name) && result.length < MAX_GUESTS) result.push(name);
  };
  (Array.isArray(current) ? current : []).forEach(push);
  (Array.isArray(extra) ? extra : []).forEach(push);
  items.forEach((item: any) => { if (item && !item.removed) push(item.guestName); });
  return result;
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
    /** Convidados informados no lançamento (somados aos nomes dos itens). */
    guests?: string[];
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
      if (isStonePaymentInProgress(existing)) {
        throw new TerminalCommandError('STONE_PAYMENT_IN_PROGRESS', 'Pagamento desta mesa está em andamento na Stone. Aguarde a finalização ou o cancelamento antes de lançar novos itens.', 409);
      }
      const existingIds = new Set((existing.items || []).map((item: any) => String(item.id)));
      const newItems = input.items.filter((item: any) => !existingIds.has(String(item.id)));
      if (newItems.length === 0) return { kind: 'already_applied', orderId: String(existing.id), status: String(existing.status || '') };
      const order = JSON.parse(JSON.stringify(existing));
      order.items = [...(order.items || []), ...newItems];
      if (observations) order.observations = order.observations ? `${order.observations} | ${observations}` : observations;
      const guests = mergeGuests(order.guests, input.guests, newItems);
      if (guests.length > 0) order.guests = guests;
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
  } as Record<string, any>;
  const guests = mergeGuests([], input.guests, input.items);
  if (guests.length > 0) order.guests = guests;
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
  const stonePaymentInProgress = isStonePaymentInProgress(order);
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
    stonePaymentInProgress,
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

const DELIVERY_ITEM_TYPES = new Set(['pizzas', 'lanches', 'lacarte', 'porcoes']);

/**
 * Item que o garçom ainda precisa levar à mesa (mesma regra do app web):
 * pratos de cozinha não entregues; já pagos só contam quando o KDS os acompanha.
 */
export const itemDeliveryFlags = (item: any, state: TerminalStateView | null) => {
  const menu = Array.isArray(state?.menu) ? state!.menu : [];
  const kdsEnabled = state?.pizzariaConfig?.kdsEnabled === true;
  if (!item || item.removed || item.deliveredAt || isPlaygroundItem(item)) {
    return { deliveryPending: false, readyForDelivery: false };
  }
  const type = resolveKitchenItemType(item, menu) || item.type;
  const tracked = isKitchenTracked(item, menu);
  const needsPhysicalDelivery = !item.paid || (kdsEnabled && tracked);
  const deliveryPending = needsPhysicalDelivery && DELIVERY_ITEM_TYPES.has(String(type || ''));
  return {
    deliveryPending,
    readyForDelivery: deliveryPending && !needsKitchenReadyForDelivery(item, kdsEnabled, menu),
  };
};

export const hasPartialPayment = (order: any): boolean =>
  (Array.isArray(order?.paymentLog) ? order.paymentLog : []).some((payment: any) => payment?.type === 'partial');

export const orderDetailView = (order: any, state: TerminalStateView | null = null) => {
  const totals = orderTotals(order);
  return {
    id: String(order.id),
    tableId: order.tableId === undefined || order.tableId === null ? null : String(order.tableId),
    isComanda: order.isComanda === true,
    status: String(order.status || ''),
    waiterName: typeof order.waiterName === 'string' ? order.waiterName : null,
    observations: typeof order.observations === 'string' ? order.observations : null,
    guests: mergeGuests(order.guests, [], Array.isArray(order.items) ? order.items : []),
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
      flavors: Array.isArray(item.flavors) ? item.flavors.filter((flavor: unknown) => typeof flavor === 'string') : [],
      crust: typeof item.crust === 'string' && item.crust ? item.crust : null,
      ...itemDeliveryFlags(item, state),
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
  const open = Boolean(order) && !CLOSED_ORDER_STATUSES.has(String(order?.status)) && order?.status !== 'aguardando_baixa';
  return {
    ...view,
    canAddItems: state.isCashRegisterOpen !== false && !view.stonePaymentInProgress && view.pdvStatus !== 'aguardando_baixa' && view.pdvStatus !== 'linked',
    canPay: config.waiterCanPay !== false && view.pdvStatus !== 'linked' && view.amount > 0.009,
    canCancelItems: config.waiterCanCancelItem === true && open && !hasPartialPayment(order),
    canEditGuests: open,
    order: order ? orderDetailView(order, state) : null,
  };
};

// ── Ações sobre itens de uma conta aberta ───────────────────────────────────

const findOpenOrder = (state: TerminalStateView, orderId: string): any => {
  const order = (state.orders || []).find((candidate: any) => sameId(candidate?.id, orderId));
  if (!order) throw new TerminalCommandError('STONE_ORDER_NOT_FOUND', 'Conta não encontrada.', 404);
  if (CLOSED_ORDER_STATUSES.has(String(order.status))) {
    throw new TerminalCommandError('STONE_ORDER_CLOSED', 'Esta conta já foi encerrada.', 409);
  }
  return order;
};

const findItem = (order: any, itemId: string): any => {
  const item = (Array.isArray(order.items) ? order.items : []).find((candidate: any) => sameId(candidate?.id, itemId));
  if (!item) throw new TerminalCommandError('STONE_ORDER_ITEM_NOT_FOUND', 'Item não encontrado nesta conta.', 404);
  return item;
};

const releaseEntities = (entities: any[] | undefined, orderId: unknown): any[] =>
  (entities || [])
    .filter((entity: any) => entity?.currentOrder !== undefined && entity?.currentOrder !== null && sameId(entity.currentOrder, orderId))
    .map((entity: any) => ({ ...entity, status: 'free', currentOrder: null, linkedTo: null, expectedCurrentOrder: entity.currentOrder }));

/** `set_order_guests`: substitui a lista de convidados da conta. */
export const stageOrderGuests = (state: TerminalStateView, orderId: string, guests: unknown): { order: any; changed: boolean } => {
  if (!Array.isArray(guests) || guests.length > MAX_GUESTS) {
    throw new TerminalCommandError('STONE_GUESTS_INVALID', `Informe até ${MAX_GUESTS} convidados.`, 400);
  }
  const current = findOpenOrder(state, orderId);
  const next = mergeGuests([], guests);
  const inUse = new Set<string>((current.items || []).filter((item: any) => !item?.removed && item?.guestName).map((item: any) => String(item.guestName)));
  const missing = Array.from(inUse).filter((name) => !next.includes(name));
  if (missing.length > 0) {
    throw new TerminalCommandError('STONE_GUEST_IN_USE', 'Há itens vinculados a este convidado. Desvincule-os antes de remover.', 409, { guests: missing });
  }
  const previous = Array.isArray(current.guests) ? current.guests : [];
  if (JSON.stringify(previous) === JSON.stringify(next)) return { order: current, changed: false };
  const order = JSON.parse(JSON.stringify(current));
  order.guests = next;
  return { order, changed: true };
};

/** `set_item_guest`: vincula (ou desvincula, com null) um item a um convidado. */
export const stageItemGuest = (state: TerminalStateView, orderId: string, itemId: string, guestName: unknown): { order: any; changed: boolean } => {
  const current = findOpenOrder(state, orderId);
  const currentItem = findItem(current, itemId);
  if (currentItem.removed) throw new TerminalCommandError('STONE_ORDER_ITEM_REMOVED', 'Item cancelado.', 409);
  const name = guestName === null || guestName === undefined || guestName === '' ? null : normalizeGuestName(guestName);
  if (guestName !== null && guestName !== undefined && guestName !== '' && !name) {
    throw new TerminalCommandError('STONE_GUESTS_INVALID', 'Nome do convidado inválido.', 400);
  }
  if ((currentItem.guestName || null) === name) return { order: current, changed: false };
  const order = JSON.parse(JSON.stringify(current));
  const item = findItem(order, itemId);
  if (name) item.guestName = name;
  else delete item.guestName;
  const guests = mergeGuests(order.guests, name ? [name] : [], []);
  if (guests.length > 0) order.guests = guests;
  return { order, changed: true };
};

export type StagedItemCancel =
  | { kind: 'already_applied'; order: any }
  | { kind: 'apply'; order: any; tables: any[]; comandas: any[]; released: boolean; itemName: string; quantity: number };

/**
 * `remove_item` do app garçom, com três proteções a mais:
 * só com `waiterCanCancelItem`, nunca item pago e reenvio idempotente pelo `requestId`.
 */
export const stageItemCancel = (
  state: TerminalStateView,
  input: { orderId: string; itemId: string; quantity?: unknown; reason?: unknown; actorName: string; requestId: string; now: number },
): StagedItemCancel => {
  if (state.pizzariaConfig?.waiterCanCancelItem !== true) {
    throw new TerminalCommandError('STONE_ITEM_CANCEL_DISABLED', 'Cancelamento de itens pelo garçom está desativado.', 403);
  }
  const orders = Array.isArray(state.orders) ? state.orders : [];
  const previous = orders.find((order: any) => (order?.items || []).some((item: any) => item?.removalRequestId === input.requestId));
  if (previous) return { kind: 'already_applied', order: previous };
  const current = findOpenOrder(state, input.orderId);
  if (current.status === 'aguardando_baixa') {
    throw new TerminalCommandError('STONE_ORDER_AWAITING_BAIXA', 'Conta aguardando baixa no caixa.', 409);
  }
  if (hasPartialPayment(current)) {
    throw new TerminalCommandError('STONE_ITEM_CANCEL_PARTIAL_PAYMENT', 'Não é possível remover itens de uma conta com pagamento parcial registrado.', 409);
  }
  const currentItem = findItem(current, input.itemId);
  if (currentItem.removed) throw new TerminalCommandError('STONE_ORDER_ITEM_REMOVED', 'Item já cancelado.', 409);
  if (currentItem.paid) throw new TerminalCommandError('STONE_ORDER_ITEM_PAID', 'Item já pago não pode ser cancelado.', 409);
  const currentQty = Math.max(1, Number(currentItem.quantity) || 1);
  const quantity = input.quantity === undefined || input.quantity === null || input.quantity === '' ? currentQty : Number(input.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > currentQty) {
    throw new TerminalCommandError('STONE_ITEM_CANCEL_QUANTITY_INVALID', `Quantidade deve ser de 1 a ${currentQty}.`, 400);
  }
  const reason = text(input.reason, 200);
  const order = JSON.parse(JSON.stringify(current));
  const item = findItem(order, input.itemId);
  const removal = {
    removed: true,
    removedBy: input.actorName,
    removalReason: reason,
    removedAt: new Date(input.now).toISOString(),
    removalRequestId: input.requestId,
  };
  if (quantity < currentQty) {
    const unitPrice = (Number(item.price) || 0) / currentQty;
    order.items.push({ ...item, id: `${String(item.id)}-cancel-${input.requestId}`, quantity, price: unitPrice * quantity, ...removal });
    item.quantity = currentQty - quantity;
    item.price = unitPrice * (currentQty - quantity);
  } else {
    Object.assign(item, removal);
  }
  const released = order.items.length > 0 && order.items.every((candidate: any) => candidate.removed === true);
  let tables: any[] = [];
  let comandas: any[] = [];
  if (released) {
    order.status = 'finalizada';
    order.forceReleased = true;
    tables = releaseEntities(state.tables, order.id);
    comandas = releaseEntities(state.comandas, order.id);
  }
  return { kind: 'apply', order, tables, comandas, released, itemName: String(item.name || 'Item'), quantity };
};

/** `deliver_item` (kitchen-core `applyDelivery`): confirma o item na mesa. */
export const stageItemDelivery = (
  state: TerminalStateView,
  input: { orderId: string; itemId: string; actorName: string; now: number },
): { kind: 'already_applied'; order: any; item: any } | { kind: 'apply'; order: any; item: any } => {
  const current = findOpenOrder(state, input.orderId);
  const currentItem = findItem(current, input.itemId);
  if (currentItem.removed) throw new TerminalCommandError('STONE_ORDER_ITEM_REMOVED', 'Item removido não pode ser entregue.', 409);
  if (isPlaygroundItem(currentItem)) {
    throw new TerminalCommandError('STONE_ITEM_DELIVERY_UNSUPPORTED', 'Parquinho não utiliza confirmação de entrega.', 409);
  }
  if (currentItem.deliveredAt) return { kind: 'already_applied', order: current, item: currentItem };
  const menu = Array.isArray(state.menu) ? state.menu : [];
  const kdsEnabled = state.pizzariaConfig?.kdsEnabled === true;
  if (needsKitchenReadyForDelivery(currentItem, kdsEnabled, menu) ||
    (kdsEnabled && isKitchenTracked(currentItem, menu) && getKitchenStage(currentItem) !== 'ready')) {
    throw new TerminalCommandError('STONE_ITEM_NOT_READY', 'Item ainda não está pronto para entrega.', 409);
  }
  const order = JSON.parse(JSON.stringify(current));
  const item = findItem(order, input.itemId);
  const deliveredAt = new Date(input.now).toISOString();
  const orderedAt = typeof item.timestamp === 'string' ? item.timestamp : null;
  item.deliveredAt = deliveredAt;
  item.deliveredBy = input.actorName;
  const deliveryLog = Array.isArray(order.deliveryLog) ? order.deliveryLog : [];
  if (!deliveryLog.some((record: any) => sameId(record?.itemId, item.id))) {
    deliveryLog.push({
      itemId: item.id,
      itemName: item.name,
      orderedAt,
      deliveredAt,
      durationMinutes: orderedAt ? Math.round((input.now - new Date(orderedAt).getTime()) / 60000) : null,
      tableId: order.tableId,
      isComanda: order.isComanda || false,
      waiterName: input.actorName,
    });
  }
  order.deliveryLog = deliveryLog;
  return { kind: 'apply', order, item };
};

// ── Pagamento ───────────────────────────────────────────────────────────────

export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  CREDIT: 'Crédito',
  DEBIT: 'Débito',
  PIX: 'PIX',
};

export const paymentRequestId = (paymentAttemptId: string): string => `stone-pos:${paymentAttemptId}`;

export type SelectedItems = Record<string, number>;

/**
 * Valida a seleção `{ itemId: quantidade }` (como `pay_items`) e calcula o valor
 * pelo preço efetivo do servidor. Retorna `null` se algum item não é mais pagável.
 */
export const priceSelectedItems = (order: any, selected: SelectedItems): number | null => {
  const items = Array.isArray(order?.items) ? order.items : [];
  let total = 0;
  for (const [itemId, rawQty] of Object.entries(selected)) {
    const item = items.find((candidate: any) => sameId(candidate?.id, itemId));
    const payQty = Number(rawQty);
    const currentQty = Math.max(1, Number(item?.quantity) || 1);
    if (!item || item.removed || item.paid || !Number.isInteger(payQty) || payQty < 1 || payQty > currentQty) return null;
    total += (effectiveItemPrice(item) / currentQty) * payQty;
  }
  return round2(total);
};

export const normalizeSelectedItems = (value: unknown): SelectedItems | null => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new TerminalCommandError('STONE_PAYMENT_ITEMS_INVALID', 'Seleção de itens inválida.', 400);
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0 || entries.length > 100) {
    throw new TerminalCommandError('STONE_PAYMENT_ITEMS_INVALID', 'Selecione de 1 a 100 itens.', 400);
  }
  const result: SelectedItems = {};
  for (const [itemId, rawQty] of entries) {
    const qty = Number(rawQty);
    if (!itemId || itemId.length > 160 || !Number.isInteger(qty) || qty < 1 || qty > 999) {
      throw new TerminalCommandError('STONE_PAYMENT_ITEMS_INVALID', 'Seleção de itens inválida.', 400, { itemId });
    }
    result[itemId] = qty;
  }
  return result;
};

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
  /** Pagamento por itens (divisão por item ou por convidado). */
  selectedItems?: SelectedItems | null;
  payerName?: string | null;
};

export type StagedTerminalPayment =
  | { kind: 'already_applied'; order: any }
  | { kind: 'apply'; order: any; tables: any[]; comandas: any[]; payment: any; fullyPaid: boolean; closed: boolean };

/**
 * Stages a confirmed Stone payment on the order exactly like `pay_items`:
 * with `selectedItems` the items are marked paid (type `items`, partial
 * quantities split off), otherwise it is a `partialAmount` payment (type
 * `partial`). If the selected items changed after the card was charged, the
 * money is still recorded as `partial` and flagged for reconciliation.
 * Delivery orders only receive the payment entry: their lifecycle is driven
 * by the delivery module.
 */
export const stageTerminalPayment = (state: TerminalStateView, order: any, input: TerminalPaymentInput): StagedTerminalPayment => {
  const requestId = paymentRequestId(input.paymentAttemptId);
  if ((order.paymentLog || []).some((payment: any) => String(payment?.requestId || '') === requestId)) {
    return { kind: 'already_applied', order };
  }
  const staged = JSON.parse(JSON.stringify(order));
  staged.paymentLog = Array.isArray(staged.paymentLog) ? staged.paymentLog : [];
  staged.items = Array.isArray(staged.items) ? staged.items : [];
  let paymentType: 'partial' | 'items' = 'partial';
  let itemsReconciliation: string | null = null;
  const selected = input.role !== 'delivery' && input.selectedItems && Object.keys(input.selectedItems).length > 0
    ? input.selectedItems
    : null;
  if (selected) {
    if (priceSelectedItems(staged, selected) === null) {
      itemsReconciliation = 'ITEMS_CHANGED_RECORDED_AS_PARTIAL';
    } else {
      paymentType = 'items';
      for (const [itemId, rawQty] of Object.entries(selected)) {
        const item = staged.items.find((candidate: any) => sameId(candidate?.id, itemId));
        const payQty = Number(rawQty);
        const currentQty = Math.max(1, Number(item.quantity) || 1);
        if (payQty < currentQty) {
          const unitPrice = (Number(item.price) || 0) / currentQty;
          staged.items.push({ ...item, id: `${String(item.id)}-paid-${input.paymentAttemptId}`, quantity: payQty, price: unitPrice * payQty, paid: true });
          item.quantity = currentQty - payQty;
          item.price = unitPrice * (currentQty - payQty);
        } else {
          item.paid = true;
        }
      }
    }
  }
  const payment: any = {
    amount: round2(input.amount),
    method: PAYMENT_METHOD_LABEL[input.paymentMethod] || input.paymentMethod || 'Não informado',
    timestamp: new Date(input.now).toISOString(),
    type: paymentType,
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
  const payer = normalizeGuestName(input.payerName);
  if (payer) payment.payer = payer;
  if (itemsReconciliation) payment.reconciliation = itemsReconciliation;
  if (input.role === 'delivery') payment.collectedByRider = input.operatorName;
  else payment.closedByWaiter = input.operatorName;
  staged.paymentLog.push(payment);

  const tables: any[] = [];
  const comandas: any[] = [];
  const totals = orderTotals(staged);
  const fullyPaid = round2(totals.paid) >= round2(totals.total) - 0.1;
  // O fluxo Connect pode ter deixado a mesa em STONE_PENDING antes de o
  // resultado do app garçom chegar. A aprovação do terminal precisa encerrar
  // esse bloqueio, inclusive quando a regra exige baixa posterior no caixa.
  staged.paymentProvider = 'STONE_POS_APP';
  staged.paymentStatus = fullyPaid ? 'PAID' : null;
  staged.paymentFinalized = fullyPaid;
  staged.paymentCompletedAt = fullyPaid ? payment.timestamp : null;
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

export type AlertAcks = ReadonlyMap<string, number>;

const tableKeyOf = (isComanda: boolean, id: unknown): string => `${isComanda ? 'c' : 't'}_${String(id)}`;
const ACTIVE_ALERT_EXCLUDED = new Set(['finalizada', 'aguardando_baixa', 'paid', 'cancelada', 'cancelled']);

/**
 * Alertas do salão para o terminal (polling):
 * - `waiter_called` e `bill_requested` (versão 1);
 * - `item_exceeded` e `table_idle` com as regras do Modo Alerta do app web
 *   (`pizzariaConfig.enabled` + `alertModeEnabled`, `redMinutes`, `inactivityMinutes`).
 * O `alertId` é o mesmo do app web; um OK (`alert:ack`) vale para todos os aparelhos.
 */
export const terminalAlerts = (
  state: TerminalStateView,
  waiterCalls: Array<{ tableId: number | string; timestamp: number }>,
  sinceMs: number,
  options: { now?: number; acks?: AlertAcks } = {},
) => {
  const now = options.now ?? Date.now();
  const acks = options.acks || new Map<string, number>();
  const billRequests = [
    ...(state.tables || []).filter((entity: any) => entity?.status === 'bill_requested').map((entity: any) => ({ kind: 'table', id: String(entity.id), isComanda: false })),
    ...(state.comandas || []).filter((entity: any) => entity?.status === 'bill_requested').map((entity: any) => ({ kind: 'command', id: String(entity.id), isComanda: true })),
  ].map(({ isComanda, ...entry }) => ({
    type: 'bill_requested',
    ...entry,
    alertId: `bill_${tableKeyOf(isComanda, entry.id)}`,
    message: 'Pediu a conta',
  }));
  const calls = waiterCalls
    .filter((call) => Number(call.timestamp) > sinceMs)
    .map((call) => ({
      type: 'waiter_called',
      kind: 'table',
      id: String(call.tableId),
      alertId: `call_${String(call.tableId)}_${Number(call.timestamp)}`,
      message: 'Chamou o garçom',
      timestamp: new Date(call.timestamp).toISOString(),
    }))
    .filter((alert) => !acks.has(alert.alertId));

  const config = state.pizzariaConfig || {};
  const timed: any[] = [];
  if (config.enabled === true && config.alertModeEnabled === true) {
    const redMs = (Number(config.redMinutes) > 0 ? Number(config.redMinutes) : 30) * 60_000;
    const idleMs = (Number(config.inactivityMinutes) > 0 ? Number(config.inactivityMinutes) : 30) * 60_000;
    const lastActivity = new Map<string, { at: number; isComanda: boolean; tableId: string }>();
    for (const order of Array.isArray(state.orders) ? state.orders : []) {
      if (!order || ACTIVE_ALERT_EXCLUDED.has(String(order.status)) || order.tableId === undefined || order.tableId === null) continue;
      const isComanda = order.isComanda === true;
      const key = tableKeyOf(isComanda, order.tableId);
      let last = new Date(order.timestamp || 0).getTime() || 0;
      for (const item of Array.isArray(order.items) ? order.items : []) {
        const at = item?.timestamp ? new Date(item.timestamp).getTime() : 0;
        if (at > last) last = at;
        if (!item || item.removed || item.paid || item.deliveredAt || !item.timestamp) continue;
        if (item.type !== 'pizzas' && item.type !== 'lanches') continue;
        const elapsed = now - at;
        if (!(elapsed >= redMs)) continue;
        const alertId = `item_${String(order.id)}_${String(item.id)}`;
        if (acks.has(alertId)) continue;
        timed.push({
          type: 'item_exceeded',
          kind: isComanda ? 'command' : 'table',
          id: String(order.tableId),
          alertId,
          orderId: String(order.id),
          itemId: String(item.id),
          message: `${String(item.name || 'Item')} (+${Math.round((elapsed - redMs) / 60_000)}min no preparo)`,
          timestamp: new Date(at + redMs).toISOString(),
        });
      }
      const previous = lastActivity.get(key);
      if (!previous || last > previous.at) lastActivity.set(key, { at: last, isComanda, tableId: String(order.tableId) });
    }
    for (const [key, entry] of lastActivity) {
      const alertId = `idle_${key}`;
      const base = Math.max(entry.at, acks.get(alertId) || 0);
      const elapsed = now - base;
      if (!(base > 0) || elapsed < idleMs) continue;
      timed.push({
        type: 'table_idle',
        kind: entry.isComanda ? 'command' : 'table',
        id: entry.tableId,
        alertId,
        message: `${Math.round(elapsed / 60_000)} min sem novo pedido`,
        timestamp: new Date(base + idleMs).toISOString(),
      });
    }
  }
  return { alerts: [...calls, ...billRequests, ...timed], serverTime: new Date(now).toISOString() };
};

const ALERT_ID_PATTERN = /^(item|idle|call|bill)_[A-Za-z0-9_.:-]{1,240}$/;

export const normalizeAlertAck = (body: any): { alertId: string; tableId: string; isComanda: boolean } => {
  const alertId = typeof body?.alertId === 'string' ? body.alertId.trim() : '';
  const kind = body?.kind === 'command' ? 'command' : body?.kind === 'table' ? 'table' : null;
  const id = typeof body?.id === 'string' || typeof body?.id === 'number' ? String(body.id).trim() : '';
  if (!ALERT_ID_PATTERN.test(alertId) || !kind || !id || id.length > 40) {
    throw new TerminalCommandError('STONE_ALERT_ACK_INVALID', 'Alerta inválido.', 400);
  }
  return { alertId, tableId: id, isComanda: kind === 'command' };
};
