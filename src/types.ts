export interface PizzaItem {
  id: string;
  menuItemId?: string;
  name: string;
  type?: 'pizzas' | 'lanches' | 'bebidas' | 'porcoes' | 'lacarte' | 'outros';
  source?: 'parquinho' | string;
  childName?: string | null;
  operatorId?: string;
  operatorName?: string;
  parquinhoEntryId?: string;
  unitPrice?: number;
  flavors: string[];
  size: 'P' | 'M' | 'G';
  crust?: string;
  extras: string[];
  observations: string;
  price: number;
  quantity?: number;
  removed?: boolean;
  removedBy?: string; // Waiter name
  removalReason?: string;
  paid?: boolean;
  waiterName?: string; // Waiter who added the item
  ingredients?: string;
  timestamp?: string; // ISO string for order tracking
  discount?: number;
  discountType?: 'percentage' | 'value';
  deliveredAt?: string; // ISO string when item was marked as delivered
  deliveredBy?: string; // Waiter who marked as delivered
  kitchenStatus?: 'waiting' | 'preparing' | 'oven' | 'ready';
  guestName?: string; // Guest name when guest mode is active
  adicionais?: { name: string; price: number }[];
}

export interface DeliveryRecord {
  itemId: string;
  itemName: string;
  orderedAt?: string;
  deliveredAt: string;
  durationMinutes: number | null;
  tableId: number | string;
  isComanda?: boolean;
  waiterName?: string;
}

export type StoneTerminalRole = 'waiter' | 'delivery' | 'cashier';

export interface StoneTerminalConfig {
  id: string;
  name: string;
  serial: string;
  role: StoneTerminalRole;
  /** Garçom responsável por este terminal, quando houver. */
  waiterId?: string;
  active?: boolean;
}

export interface StoneTerminalAssignment {
  userId?: string;
  role?: StoneTerminalRole;
  terminalId: string;
}

export interface PizzeriaConfig {
  enabled: boolean;
  yellowMinutes: number;
  orangeMinutes: number;
  redMinutes: number;
  inactivityMinutes: number;
  kdsEnabled?: boolean;
  servicoGarcomAtivo?: boolean;
  taxaServico?: number;
  waiterCanPay?: boolean;
  waiterCanPayAndClose?: boolean;
  numTables?: number;
  comandasEnabled?: boolean;
  numComandas?: number;
  maxWaiters?: number;
  waiterCanCancelItem?: boolean;
  clientSessionTimeoutMin?: number;
  cashRegisters?: { id: string; name: string; password?: string }[];
  logoUrl?: string;
  establishmentName?: string;
  /** Modo Parquinho: authoritative values are persisted by the backend config event. */
  parquinhoEnabled?: boolean;
  parquinhoChildNameRequired?: boolean;
  parquinhoPrice?: number | null;
  parquinhoProductId?: string;
  kdsScanToken?: string;
  infiniteTapEnabled?: boolean;
  infiniteTapHandle?: string;
  infiniteTapDocument?: string;
  /** STONE_CONNECT: credentials remain on the server. */
  stoneConnectEnabled?: boolean;
  stoneTerminalSerial?: string;
  /** Terminais Connect adicionais. O serial legado continua como fallback. */
  stoneTerminals?: StoneTerminalConfig[];
  /** Associação server-side: usuário tem prioridade sobre o perfil. */
  stoneTerminalAssignments?: StoneTerminalAssignment[];
  stoneOrderMode?: 'listed' | 'direct';
  pixEnabled?: boolean;
  pixApiKey?: string;
  paymentDisplayMode?: 'all' | 'cash_stone';
  alertModeEnabled?: boolean;
}

export interface Order {
  id: number | string;
  tableId: number;
  items: PizzaItem[];
  status: 'pending' | 'preparing' | 'ready' | 'aguardando_baixa' | 'finalizada';
  paymentFinalized?: boolean;
  timestamp: string; // ISO string
  waiterId: string;
  waiterName?: string;
  observations?: string;
  isComanda?: boolean;
  discount?: number;
  discountType?: 'percentage' | 'value';
  partialPayments?: { amount: number, method: string, timestamp: string }[];
  paymentLog?: { amount: number, method: string, timestamp: string, type: 'partial' | 'items' | 'full', payer?: string, provider?: string, guestItemsReconciled?: boolean, requestId?: string }[];
  deliveryLog?: DeliveryRecord[];
  guests?: string[];
}

export interface Table {
  id: number;
  status: 'free' | 'occupied' | 'bill_requested' | 'aguardando_baixa' | 'linked';
  currentOrder: number | string | null;
  linkedTo?: number | null;
}

export interface Waiter {
  id: string; // This will be the socketId
  socketId: string;
  name: string;
  password?: string;
  phone?: string;
  cpf?: string;
  birthDate?: string;
  status: 'pending' | 'approved' | 'inactive';
}

export interface StockItem {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  minQuantity: number;
}

export interface MenuItem {
  id: string;
  name: string;
  price: number;
  source?: 'parquinho' | string;
  isParquinho?: boolean;
  ingredients?: string;
  trackStock?: boolean;
  visible?: boolean;
  imageUrl?: string;
  videoUrl?: string;
  originalPrice?: number;
  available?: boolean;
  maxFlavors?: number;
  ncm?: string;
  cfop?: string;
  csosn?: string;
  cst?: string;
  unidade?: string;
  origem?: string;
  pisCofinsCst?: string;
}

export interface MenuSubcategory {
  id: string;
  name: string;
  position: number;
  visible: boolean;
  trackTime?: boolean;
  isAdicional?: boolean;
  items: MenuItem[];
}

export interface MenuCategory {
  name: string;
  type: string;
  visible: boolean;
  trackTime?: boolean;
  mostrarOpcionalMilhoCebola?: boolean;
  position?: number;
  subcategories: MenuSubcategory[];
  items: MenuItem[];
}
