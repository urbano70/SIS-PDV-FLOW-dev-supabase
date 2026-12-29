import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Table, PizzaItem, Order, MenuCategory, MenuSubcategory, PizzeriaConfig } from '../types';
import socket from '../lib/socket';
import { Plus, Send, ShoppingBasket, ChevronLeft, ChevronRight, X, Pizza, Sandwich, Beer, Wallet, Link, Clock, AlertCircle, Download, Users, UserPlus, BellRing, Receipt, Bluetooth, BluetoothSearching, Printer, BluetoothOff } from 'lucide-react';
import { usePWA } from '../hooks/usePWA';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'sonner';
import PaymentModal from './PaymentModal';
import { OrderTimer } from './OrderTimer';
import KitchenItemStatusBadge from './KitchenItemStatusBadge';
import { isKitchenTracked, resolveKitchenItemType, type ItemActionAck } from '../lib/kitchenStatus';
import {
  isBTAvailable, requestBTPrinter, connectBTPrinter, printBT, disconnectBT,
  buildOrderTicket, buildReceiptTicket, getConnectedDevice, type BTPrinterDevice,
} from '../lib/bluetoothPrinter';
import { isPlaygroundItem } from '../lib/playgroundClient';

interface WaiterTerminalProps {
  tables: Table[];
  comandas: Table[];
  orders: Order[];
  menu: MenuCategory[];
  pizzaFlavors: any[];
  pizzaCrusts: string[];
  pizzaSizes?: any[];
  isCashRegisterOpen: boolean;
  printerConfig: any;
  pizzariaConfig: PizzeriaConfig;
  shiftStartedAt?: string;
  clockOffset?: number;
  canSubmitOrder?: () => boolean;
}

export default function WaiterTerminal({ tables, comandas, orders, menu, pizzaFlavors, pizzaCrusts, pizzaSizes = [], isCashRegisterOpen, printerConfig, pizzariaConfig, shiftStartedAt, clockOffset = 0, canSubmitOrder = () => socket.connected }: WaiterTerminalProps) {
  const tenantId = (() => {
    try { return localStorage.getItem('waiter_tenant_id') || ''; } catch { return ''; }
  })() || new URLSearchParams(window.location.search).get('tenant') || 'default';

  const { canInstall, install } = usePWA('waiter');
  const [pendingDeliveryKey, setPendingDeliveryKey] = useState<string | null>(null);
  const [deliveryError, setDeliveryError] = useState<string | null>(null);
  const [deliveryErrorKey, setDeliveryErrorKey] = useState<string | null>(null);
  const deliveryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (deliveryTimeoutRef.current) clearTimeout(deliveryTimeoutRef.current);
  }, []);

  const confirmDelivery = useCallback((orderId: string | number | undefined, itemId: string) => {
    if (orderId === undefined || orderId === null) return;
    if (!canSubmitOrder()) {
      setDeliveryErrorKey(`${String(orderId)}:${itemId}`);
      setDeliveryError('Sem conexão com o servidor. A entrega não foi confirmada.');
      toast.error('Aguarde a conexão sincronizar antes de confirmar a entrega.');
      return;
    }
    const key = `${String(orderId)}:${itemId}`;
    if (pendingDeliveryKey) return;
    setPendingDeliveryKey(key);
    setDeliveryError(null);
    setDeliveryErrorKey(null);
    let settled = false;
    const settle = (ack?: ItemActionAck) => {
      if (settled) return;
      settled = true;
      if (deliveryTimeoutRef.current) clearTimeout(deliveryTimeoutRef.current);
      deliveryTimeoutRef.current = null;
      setPendingDeliveryKey(null);
      if (ack?.ok) {
        setDeliveryErrorKey(null);
        toast.success('Entrega confirmada.');
      } else {
        const message = ack?.message || 'O servidor não confirmou a entrega.';
        setDeliveryErrorKey(key);
        setDeliveryError(message);
        toast.error(message);
      }
    };
    socket.emit('deliver_item', { orderId, itemId }, settle);
    deliveryTimeoutRef.current = setTimeout(() => settle({ ok: false, message: 'O servidor não respondeu. A entrega continua pendente.' }), 8_000);
  }, [canSubmitOrder, pendingDeliveryKey]);

  // Modo Alerta — alertas de item/inatividade
  const [activeAlertTables, setActiveAlertTables] = useState<Map<string, { alertId: string; type: 'item_exceeded' | 'table_idle'; message: string; tableId: number; isComanda: boolean }>>(new Map());
  const [alertModal, setAlertModal] = useState<{ key: string; alertId: string; type: 'item_exceeded' | 'table_idle'; message: string; tableId: number; isComanda: boolean } | null>(null);
  const alertVibIntervalsRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  // HTMLAudioElement com priming — tocado mudo no primeiro toque, depois pode tocar sem gesto
  const alertAudioRef = useRef<HTMLAudioElement | null>(null);
  const alertActiveKeysRef = useRef<Set<string>>(new Set());
  // Detecção local — não depende do Dashboard estar aberto
  const alertedItemsRef = useRef<Set<string>>(new Set());
  const alertedIdleRef = useRef<Set<string>>(new Set());
  const waiterAckTimeRef = useRef<Map<string, number>>(new Map());
  const alertCheckCbRef = useRef<() => void>(() => {});
  const alertSeedDoneRef = useRef(false);

  useEffect(() => {
    const audio = new Audio('/sounds/alert-mode.wav');
    audio.loop = true;
    alertAudioRef.current = audio;

    // Priming: toca mudo e pausa imediatamente no primeiro gesto
    // Isso "desbloquia" o elemento para tocar sem gesto em qualquer momento futuro
    let primed = false;
    const prime = () => {
      if (primed) return;
      primed = true;
      audio.muted = true;
      audio.play().then(() => { audio.pause(); audio.currentTime = 0; audio.muted = false; }).catch(() => {});
    };
    document.addEventListener('touchstart', prime, { passive: true });
    document.addEventListener('pointerdown', prime, { passive: true });
    document.addEventListener('click', prime);

    return () => {
      document.removeEventListener('touchstart', prime);
      document.removeEventListener('pointerdown', prime);
      document.removeEventListener('click', prime);
      audio.pause();
    };
  }, []);

  // Seed dos refs na primeira vez que orders chegar — evita re-alertar itens antigos após atualização do app
  useEffect(() => {
    if (alertSeedDoneRef.current || orders.length === 0) return;
    alertSeedDoneRef.current = true;
    if (!pizzariaConfig?.alertModeEnabled) return;
    const now = Date.now();
    const red = (pizzariaConfig.redMinutes ?? 30) * 60_000;
    const idleMs = (pizzariaConfig.inactivityMinutes ?? 30) * 60_000;
    for (const order of orders) {
      for (const item of (order.items ?? [])) {
        if (item.removed || item.paid || !item.timestamp) continue;
        if (item.type !== 'pizzas' && item.type !== 'lanches') continue;
        if (now - new Date(item.timestamp).getTime() >= red) {
          alertedItemsRef.current.add(`${order.id}:${item.id}`);
        }
      }
    }
    const tableLastActivity = new Map<string, number>();
    for (const order of orders) {
      if (order.status === 'finalizada') continue;
      const tableKey = order.isComanda ? `c_${order.tableId}` : `t_${order.tableId}`;
      let lastAct = new Date(order.timestamp).getTime();
      for (const item of (order.items ?? [])) {
        const t = item.timestamp ? new Date(item.timestamp).getTime() : 0;
        if (t > lastAct) lastAct = t;
      }
      const prev = tableLastActivity.get(tableKey) ?? 0;
      if (lastAct > prev) tableLastActivity.set(tableKey, lastAct);
    }
    for (const [tableKey, lastAct] of tableLastActivity) {
      if (now - lastAct >= idleMs) alertedIdleRef.current.add(tableKey);
    }
  }, [orders, pizzariaConfig]);

  // Atualiza callback a cada render para ter closure fresca de orders/pizzariaConfig
  useEffect(() => {
    alertCheckCbRef.current = () => {
      if (!pizzariaConfig?.enabled || !pizzariaConfig?.alertModeEnabled) return;
      const now = Date.now();
      const red = (pizzariaConfig.redMinutes ?? 30) * 60_000;
      const idleMs = (pizzariaConfig.inactivityMinutes ?? 30) * 60_000;

      const triggerAlert = (tableKey: string, alertId: string, type: 'item_exceeded' | 'table_idle', message: string, tableId: number, isComanda: boolean) => {
        setActiveAlertTables(prev => { const n = new Map(prev); if (!n.has(tableKey)) n.set(tableKey, { alertId, type, message, tableId, isComanda }); return n; });
        // Toca som somente se ainda não está tocando; priming garante que play() funciona sem gesto
        const audio = alertAudioRef.current;
        if (audio && !alertActiveKeysRef.current.has(tableKey)) {
          alertActiveKeysRef.current.add(tableKey);
          if (alertActiveKeysRef.current.size === 1) {
            audio.currentTime = 0;
            audio.play().catch(() => {});
          }
        }
        if (navigator.vibrate && !alertVibIntervalsRef.current.has(tableKey)) {
          navigator.vibrate([300, 150, 300, 150, 300]);
          const vi = setInterval(() => { try { navigator.vibrate([300, 150, 300, 150, 300]); } catch {} }, 3500);
          alertVibIntervalsRef.current.set(tableKey, vi);
        }
      };

      // Alertas de item (pizzas e lanches)
      for (const order of orders) {
        for (const item of (order.items ?? [])) {
          if (item.removed || item.paid) continue;
          if (item.type !== 'pizzas' && item.type !== 'lanches') continue;
          if (!item.timestamp) continue;
          const elapsed = now - new Date(item.timestamp).getTime();
          if (elapsed < red) continue;
          const iKey = `${order.id}:${item.id}`;
          if (alertedItemsRef.current.has(iKey)) continue;
          alertedItemsRef.current.add(iKey);
          const tableKey = order.isComanda ? `c_${order.tableId}` : `t_${order.tableId}`;
          triggerAlert(tableKey, `item_${order.id}_${item.id}`, 'item_exceeded',
            `${item.name ?? 'Item'} (+${Math.round((elapsed - red) / 60_000)}min no preparo)`,
            Number(order.tableId), !!order.isComanda);
        }
      }

      // Alertas de inatividade
      const tableLastActivity = new Map<string, number>();
      for (const order of orders) {
        if (order.status === 'finalizada') continue;
        const tableKey = order.isComanda ? `c_${order.tableId}` : `t_${order.tableId}`;
        let lastAct = new Date(order.timestamp).getTime();
        for (const item of (order.items ?? [])) {
          if (!item.timestamp) continue;
          const t = new Date(item.timestamp).getTime(); if (t > lastAct) lastAct = t;
        }
        const prev = tableLastActivity.get(tableKey) ?? 0; if (lastAct > prev) tableLastActivity.set(tableKey, lastAct);
      }
      for (const [tableKey, lastItemAct] of tableLastActivity) {
        // Usar MAX(último item, hora do ACK) como base — reinicia contagem após ok do garçom
        const ackTime = waiterAckTimeRef.current.get(tableKey) ?? 0;
        const lastAct = Math.max(lastItemAct, ackTime);
        if (alertedIdleRef.current.has(tableKey)) continue;
        const elapsed = now - lastAct;
        if (elapsed < idleMs) continue;
        alertedIdleRef.current.add(tableKey);
        const isComanda = tableKey.startsWith('c_');
        const tableId = Number(tableKey.slice(2));
        triggerAlert(tableKey, `idle_${tableKey}`, 'table_idle',
          `${Math.round(elapsed / 60_000)} min sem novo pedido`,
          tableId, isComanda);
      }
    };
  });

  useEffect(() => {
    const timer = setInterval(() => alertCheckCbRef.current(), 60_000);
    return () => clearInterval(timer);
  }, []);

  // Fila de alertas "Chama Garçom" — suporta múltiplas mesas simultâneas
  const [callAlertQueue, setCallAlertQueue] = useState<{ tableId: number; id: string }[]>([]);
  const callAudiosRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const callVibIntervalsRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());

  // Fila de alertas "Pedir Conta"
  const [billAlertQueue, setBillAlertQueue] = useState<{ tableId: number; id: string }[]>([]);
  const billAudiosRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const billVibIntervalsRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());

  // Pool de áudios pré-primados para call-waiter — evita bloqueio de autoplay no Android
  const callWaiterPoolRef = useRef<HTMLAudioElement[]>([]);

  useEffect(() => {
    const POOL_SIZE = 5;
    const pool: HTMLAudioElement[] = Array.from({ length: POOL_SIZE }, () => {
      const a = new Audio('/sounds/call-waiter.mp3');
      a.loop = true;
      return a;
    });
    callWaiterPoolRef.current = pool;
    let primed = false;
    const prime = () => {
      if (primed) return;
      primed = true;
      pool.forEach(a => {
        a.muted = true;
        a.play().then(() => { a.pause(); a.currentTime = 0; a.muted = false; }).catch(() => {});
      });
    };
    document.addEventListener('touchstart', prime, { passive: true });
    document.addEventListener('pointerdown', prime, { passive: true });
    document.addEventListener('click', prime);
    return () => {
      document.removeEventListener('touchstart', prime);
      document.removeEventListener('pointerdown', prime);
      document.removeEventListener('click', prime);
      pool.forEach(a => a.pause());
    };
  }, []);

  const dismissBillAlert = useCallback((id: string) => {
    setBillAlertQueue(prev => prev.filter(a => a.id !== id));
    const audio = billAudiosRef.current.get(id);
    if (audio) { audio.pause(); audio.currentTime = 0; billAudiosRef.current.delete(id); }
    const vibInt = billVibIntervalsRef.current.get(id);
    if (vibInt !== undefined) { clearInterval(vibInt); billVibIntervalsRef.current.delete(id); }
    if (navigator.vibrate) navigator.vibrate(0);
  }, []);

  const dismissCallAlert = useCallback((id: string) => {
    setCallAlertQueue(prev => prev.filter(a => a.id !== id));
    const audio = callAudiosRef.current.get(id);
    if (audio) { audio.pause(); audio.currentTime = 0; callAudiosRef.current.delete(id); }
    const vibInt = callVibIntervalsRef.current.get(id);
    if (vibInt !== undefined) { clearInterval(vibInt); callVibIntervalsRef.current.delete(id); }
    if (navigator.vibrate) navigator.vibrate(0);
  }, []);

  useEffect(() => {
    const handler = ({ tableId }: { tableId: number }) => {
      const id = `call-${tableId}-${Date.now()}`;
      setCallAlertQueue(prev => [...prev, { tableId, id }]);
      if (navigator.vibrate) {
        navigator.vibrate([500, 200, 500, 200, 500]);
        const vibInt = setInterval(() => { try { navigator.vibrate([500, 200, 500, 200, 500]); } catch {} }, 1500);
        callVibIntervalsRef.current.set(id, vibInt);
      }
      const inUse = new Set([...callAudiosRef.current.values(), ...billAudiosRef.current.values()]);
      const audio = callWaiterPoolRef.current.find(a => !inUse.has(a)) ?? new Audio('/sounds/call-waiter.mp3');
      audio.currentTime = 0;
      audio.play().catch(() => {});
      callAudiosRef.current.set(id, audio);
    };
    socket.on('waiter_called', handler);
    return () => { socket.off('waiter_called', handler); };
  }, []);

  useEffect(() => {
    const handler = ({ tableId }: { tableId: number }) => {
      const id = `bill-${tableId}-${Date.now()}`;
      setBillAlertQueue(prev => [...prev, { tableId, id }]);
      if (navigator.vibrate) {
        navigator.vibrate([500, 200, 500, 200, 500]);
        const vibInt = setInterval(() => { try { navigator.vibrate([500, 200, 500, 200, 500]); } catch {} }, 1500);
        billVibIntervalsRef.current.set(id, vibInt);
      }
      const inUse = new Set([...callAudiosRef.current.values(), ...billAudiosRef.current.values()]);
      const audio = callWaiterPoolRef.current.find(a => !inUse.has(a)) ?? new Audio('/sounds/call-waiter.mp3');
      audio.currentTime = 0;
      audio.play().catch(() => {});
      billAudiosRef.current.set(id, audio);
    };
    socket.on('bill_requested', handler);
    return () => { socket.off('bill_requested', handler); };
  }, []);

  // ACK: um garçom confirma → todos os devices limpam o alerta
  useEffect(() => {
    const stopAlert = (key: string) => {
      alertActiveKeysRef.current.delete(key);
      const audio = alertAudioRef.current;
      if (audio && alertActiveKeysRef.current.size === 0) { audio.pause(); audio.currentTime = 0; }
      const vi = alertVibIntervalsRef.current.get(key);
      if (vi !== undefined) { clearInterval(vi); alertVibIntervalsRef.current.delete(key); }
    };
    const handleAck = (data: { alertId: string; tableId: number; isComanda?: boolean }) => {
      const tableKey = data.isComanda ? `c_${data.tableId}` : `t_${data.tableId}`;
      setActiveAlertTables(prev => { const n = new Map(prev); n.delete(tableKey); return n; });
      setAlertModal(prev => prev?.key === tableKey ? null : prev);
      stopAlert(tableKey);
      if (navigator.vibrate) navigator.vibrate(0);
      // Reinicia contagem de inatividade a partir do momento do OK
      if (data.alertId?.startsWith('idle_')) {
        alertedIdleRef.current.delete(tableKey);
        waiterAckTimeRef.current.set(tableKey, Date.now());
      }
    };
    socket.on('alert:ack', handleAck);
    return () => {
      socket.off('alert:ack', handleAck);
      alertActiveKeysRef.current.forEach(k => stopAlert(k));
    };
  }, [pizzariaConfig?.inactivityMinutes]);

  // Client-side first-seen tracking — avoids relying on potentially stale DB timestamps.
  // Key = item.id, value = ms when THIS client first received the item.
  // Key = "order:<orderId>", value = ms when this client first received ANY item for that order.
  const firstSeenRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const now = Date.now();
    orders.forEach((o: any) => {
      const orderKey = `order:${o.id}`;
      (o.items || []).forEach((item: any) => {
        const itemKey = String(item.id);
        if (itemKey && !firstSeenRef.current.has(itemKey)) {
          firstSeenRef.current.set(itemKey, now);
          // Mark order as active from the first time we see any of its items
          if (!firstSeenRef.current.has(orderKey)) {
            firstSeenRef.current.set(orderKey, now);
          }
        }
      });
    });
  }, [orders]);

  const [selectionType, setSelectionType] = useState<'tables' | 'comandas'>('tables');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [isComandaSelected, setIsComandaSelected] = useState(false);
  const [cart, setCart] = useState<PizzaItem[]>([]);
  const [activeCategory, setActiveCategory] = useState(() => menu.find(c => c.visible !== false)?.name || menu[0]?.name || '');
  const [activeSubcategoryId, setActiveSubcategoryId] = useState<string | null>(null);
  const [isAddingItems, setIsAddingItems] = useState(false);
  const [isObservationModalOpen, setIsObservationModalOpen] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentIntentOrderId, setPaymentIntentOrderId] = useState<string | null>(null);
  const openPaymentModal = (orderId: string | number) => {
    setPaymentIntentOrderId(String(orderId));
    setIsPaymentModalOpen(true);
  };
  const closePaymentModal = () => {
    setPaymentIntentOrderId(null);
    setIsPaymentModalOpen(false);
  };
  const [cartObservations, setCartObservations] = useState('');

  const [isCartExpanded, setIsCartExpanded] = useState(false);
  const [isCartPopupOpen, setIsCartPopupOpen] = useState(false);

  const maxTables = pizzariaConfig?.numTables ?? 40;
  const comandasEnabled = pizzariaConfig?.comandasEnabled ?? false;
  const visibleTables = [...tables].filter(t => t.id <= maxTables).sort((a, b) => a.id - b.id);
  const visibleComandas = [...comandas].sort((a, b) => a.id - b.id);

  const currentList = selectionType === 'tables' ? visibleTables : visibleComandas;
  const tableData = currentList.find(t => selectedId && t.id && String(t.id) === String(selectedId));

  // Smart currentOrder lookup: mirrors ADM's activeOrder logic.
  // If tableData.currentOrder points to an aguardando_baixa (all-paid) order,
  // fall back to the most recent pending order for this table with unpaid items.
  const currentOrder = useMemo(() => {
    if (!tableData || tableData.status === 'free') return undefined;

    if (tableData.currentOrder) {
      const byId = orders.find(
        o => o.id && String(o.id) === String(tableData.currentOrder) && o.status !== 'finalizada'
      );
      if (byId) {
        const hasUnpaid = (byId.items || []).some((i: any) => !i.removed && !i.paid);
        if (hasUnpaid || byId.status !== 'aguardando_baixa') return byId;
      }
    }

    // Fallback: most recent non-finalized order with unpaid items for this table
    const isComanda = selectionType === 'comandas';
    const activeForTable = orders.filter(
      o =>
        o.status !== 'finalizada' &&
        o.status !== 'aguardando_baixa' &&
        o.tableId && String(o.tableId) === String(selectedId) &&
        !!o.isComanda === isComanda &&
        (o.items || []).some((i: any) => !i.removed && !i.paid)
    );
    if (activeForTable.length > 0) {
      return activeForTable.sort(
        (a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()
      )[0];
    }

    // Last resort: return the currentOrder even if aguardando_baixa
    if (tableData.currentOrder) {
      return orders.find(
        o => o.id && String(o.id) === String(tableData.currentOrder) && o.status !== 'finalizada'
      );
    }

    return undefined;
  }, [orders, tableData, selectedId, selectionType]);

  const visibleCategories = menu.filter(cat => cat.visible !== false);
  const selectedCat = visibleCategories.find(c => c.name === activeCategory) || visibleCategories[0];
  const filteredSubcategories = (selectedCat?.subcategories || []).filter(s => s.visible !== false && !s.isAdicional);

  const [, forceInactivityUpdate] = useState(0);
  useEffect(() => {
    const id = setInterval(() => forceInactivityUpdate(n => n + 1), 1_000);
    return () => clearInterval(id);
  }, []);

  const [, setPizzeriaColorTick] = useState(0);
  useEffect(() => {
    if (!pizzariaConfig?.enabled) return;
    const id = setInterval(() => setPizzeriaColorTick(n => n + 1), 1_000);
    return () => clearInterval(id);
  }, [pizzariaConfig?.enabled]);

  const itemShouldTrackTime = (item: any): boolean => {
    if (item.type === 'pizzas' || item.type === 'lanches' || item.type === 'porcoes' || item.type === 'lacarte') return true;
    const cat = menu.find((c: any) => {
      if (c.items?.some((i: any) => i.id === item.menuItemId || i.name === item.name)) return true;
      return (c.subcategories || []).some((s: any) => s.items?.some((i: any) => i.id === item.menuItemId || i.name === item.name));
    });
    if (!cat) return false;
    if (cat.trackTime) return true;
    if (cat.type === 'pizzas' || cat.type === 'lanches' || cat.type === 'porcoes' || cat.type === 'lacarte') return true;
    const sub = (cat.subcategories || []).find((s: any) => s.items?.some((i: any) => i.id === item.menuItemId || i.name === item.name));
    return !!sub?.trackTime;
  };

  const getPizzeriaTableColor = (tableItem: Table): 'green' | 'yellow' | 'orange' | 'red' | null => {
    if (!pizzariaConfig?.enabled || tableItem.status === 'free') return null;
    const order = orders.find((o: any) =>
      tableItem.currentOrder && String(o.id) === String(tableItem.currentOrder) && o.status !== 'finalizada'
    );
    if (!order) return null;
    const pending = (order.items || []).filter(
      (i: any) => !i.removed && !i.paid && !i.deliveredAt && itemShouldTrackTime(i)
    );
    if (pending.length === 0) return null;
    const now = Date.now() - clockOffset;
    const shiftMs = shiftStartedAt ? new Date(shiftStartedAt).getTime() : 0;
    let oldest = Infinity;
    for (const i of pending) {
      const rawMs = i.timestamp ? new Date(i.timestamp).getTime() : 0;
      if (rawMs === 0) continue; // sem timestamp = sem contagem
      const startMs = shiftMs > 0 ? Math.max(rawMs, shiftMs) : rawMs;
      if (startMs < oldest) oldest = startMs;
    }
    if (!isFinite(oldest)) return 'green'; // sem timestamps válidos = verde (recém-iniciado)
    const elapsed = (now - oldest) / 60000;
    if (elapsed >= pizzariaConfig.redMinutes) return 'red';
    if (elapsed >= pizzariaConfig.orangeMinutes) return 'orange';
    if (elapsed >= pizzariaConfig.yellowMinutes) return 'yellow';
    return 'green';
  };

  const getInactivityMinutes = (tableItem: Table): number | null => {
    if (!pizzariaConfig?.enabled) return null;
    if (!isCashRegisterOpen) return null;
    if (tableItem.status === 'free' || !tableItem.currentOrder) return null;
    const order = orders.find(o => String(o.id) === String(tableItem.currentOrder));
    if (!order) return null;
    const activeItems = (order.items || []).filter((i: any) => !i.removed);
    if (activeItems.length === 0) return null;
    // Only count items added in the current shift. No timestamp = no timer.
    const shiftMs = shiftStartedAt ? new Date(shiftStartedAt).getTime() : 0;
    let latestMs = 0;
    for (const item of activeItems) {
      const ts = item.timestamp ? new Date(item.timestamp).getTime() : 0;
      if (ts > 0 && (shiftMs === 0 || ts >= shiftMs) && ts > latestMs) latestMs = ts;
    }
    if (latestMs === 0) return null;
    // MAX(último item, hora do ACK) — exibe contagem reiniciada após ok do garçom
    const ackTime = waiterAckTimeRef.current.get(`t_${tableItem.id}`) ?? 0;
    const baseMs = Math.max(latestMs, ackTime);
    return Math.floor(((Date.now() - clockOffset) - baseMs) / 60_000);
  };

  const formatInactivity = (minutes: number): string => {
    if (minutes < 60) return `${minutes} min`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  };
  
  // When table selection changes: sync guest list and auto-enable mode if table already has guests
  useEffect(() => {
    const guests = currentOrder?.guests ?? [];
    setGuestList(guests);
    setGuestModeActive(guests.length > 0);
    setSelectedGuestForItem('');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // When guests content changes on the same order (e.g. ADM added from another panel, or order cleared after baixa): re-sync
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    const guests = currentOrder?.guests ?? [];
    setGuestList(guests);
    setGuestModeActive(guests.length > 0);
  }, [JSON.stringify(currentOrder?.guests)]);

  // Keep activeCategory valid when menu changes
  useEffect(() => {
    const visible = menu.filter(c => c.visible !== false);
    if (visible.length > 0 && !visible.find(c => c.name === activeCategory)) {
      setActiveCategory(visible[0].name);
      setActiveSubcategoryId(null);
    }
  }, [menu]);
  
  // Multi-flavor selection state
  const [isFlavorModalOpen, setIsFlavorModalOpen] = useState(false);
  const [selectedPizzaItem, setSelectedPizzaItem] = useState<any>(null);
  const [selectedFlavors, setSelectedFlavors] = useState<any[]>([]);
  const [maxFlavors, setMaxFlavors] = useState(1);
  const [selectionStep, setSelectionStep] = useState<'flavors' | 'crust'>('flavors');
  const [selectedCrusts, setSelectedCrusts] = useState<string[]>([]);
  const [pizzaHasBorder, setPizzaHasBorder] = useState(false);
  const [pizzaObservations, setPizzaObservations] = useState('');
  const [flavorObservations, setFlavorObservations] = useState('');
  const [isFlavorObsOpen, setIsFlavorObsOpen] = useState(false);
  const [isQuantityModalOpen, setIsQuantityModalOpen] = useState(false);
  const [selectedQuantityItem, setSelectedQuantityItem] = useState<any>(null);
  const [selectedAdicionais, setSelectedAdicionais] = useState<{ name: string; price: number }[]>([]);
  const [adicionaisExpanded, setAdicionaisExpanded] = useState(false);
  const [cartAdModalIdx, setCartAdModalIdx] = useState<number | null>(null);
  const [cartAdModalSelected, setCartAdModalSelected] = useState<{ name: string; price: number }[]>([]);
  const [itemQuantity, setItemQuantity] = useState(1);
  const [itemObservations, setItemObservations] = useState('');
  const [drinkCups, setDrinkCups] = useState(0);
  const [drinkIce, setDrinkIce] = useState(false);
  const [drinkLemon, setDrinkLemon] = useState(false);
  const [drinkWithOrder, setDrinkWithOrder] = useState(false);
  const [drinkServings, setDrinkServings] = useState<{id: string; cups: number; ice: boolean; lemon: boolean}[]>([]);
  const [lancheSemOpcoes, setLancheSemOpcoes] = useState<string[]>([]);

  // ── Bluetooth printer state ───────────────────────────────────────────────
  const [btDevice, setBtDevice] = useState<BTPrinterDevice | null>(() => {
    try { const s = localStorage.getItem('bt_printer'); return s ? JSON.parse(s) : null; } catch { return null; }
  });
  const [btConnected, setBtConnected] = useState(false);
  const [btConnecting, setBtConnecting] = useState(false);
  const [btPrinting, setBtPrinting] = useState(false);
  const [btAutoPrint, setBtAutoPrint] = useState(() => {
    try { return localStorage.getItem('bt_auto_print') === 'true'; } catch { return false; }
  });
  const [btModalOpen, setBtModalOpen] = useState(false);

  const saveBtDevice = (d: BTPrinterDevice | null) => {
    setBtDevice(d);
    try { d ? localStorage.setItem('bt_printer', JSON.stringify(d)) : localStorage.removeItem('bt_printer'); } catch {}
  };

  const handleBtConnect = async () => {
    setBtConnecting(true);
    try {
      const dev = await requestBTPrinter();
      saveBtDevice(dev);
      await connectBTPrinter();
      setBtConnected(true);
      toast.success(`Impressora "${dev.name}" conectada!`);
    } catch (e: any) {
      toast.error('Falha ao conectar: ' + (e?.message || 'Erro desconhecido'));
    } finally {
      setBtConnecting(false);
    }
  };

  const handleBtReconnect = async () => {
    const raw = getConnectedDevice();
    if (!raw) { handleBtConnect(); return; }
    setBtConnecting(true);
    try {
      await connectBTPrinter(raw);
      setBtConnected(true);
      toast.success('Impressora reconectada!');
    } catch {
      toast.error('Não foi possível reconectar. Tente selecionar novamente.');
      setBtConnected(false);
    } finally {
      setBtConnecting(false);
    }
  };

  const handleBtDisconnect = () => {
    disconnectBT();
    setBtConnected(false);
    saveBtDevice(null);
    toast('Impressora desconectada.');
  };

  const doPrint = async (data: Uint8Array, label: string) => {
    if (!btConnected) {
      toast.error('Impressora não conectada.');
      return;
    }
    setBtPrinting(true);
    try {
      await printBT(data);
      toast.success(`${label} impresso!`);
    } catch (e: any) {
      setBtConnected(false);
      toast.error('Erro ao imprimir: ' + (e?.message || 'Tente reconectar'));
    } finally {
      setBtPrinting(false);
    }
  };

  const printOrder = (order: any) => {
    const data = buildOrderTicket(
      { ...order, items: order.items || [] },
      printerConfig?.establishmentName || 'ESTABELECIMENTO'
    );
    doPrint(data, 'Pedido');
  };

  const printReceipt = (order: any) => {
    const data = buildReceiptTicket({ ...order, items: order.items || [] }, printerConfig, pizzariaConfig);
    doPrint(data, 'Comprovante');
  };

  // ── Keyboard shortcuts ────────────────────────────────────────────────────
  // F2 → adicionar item | F4 → imprimir comprovante | F8 → pagamento | Esc → fechar modal
  const kbStateRef = useRef({
    selectedId, tableData, currentOrder, isCashRegisterOpen, btConnected, btPrinting,
    isAddingItems, isObservationModalOpen, isPaymentModalOpen, isFlavorModalOpen: false,
    isQuantityModalOpen: false, isCartPopupOpen, isCartExpanded, btModalOpen: false,
  });
  useEffect(() => {
    kbStateRef.current = {
      selectedId, tableData, currentOrder, isCashRegisterOpen, btConnected, btPrinting,
      isAddingItems, isObservationModalOpen, isPaymentModalOpen, isFlavorModalOpen: kbStateRef.current.isFlavorModalOpen,
      isQuantityModalOpen: kbStateRef.current.isQuantityModalOpen, isCartPopupOpen, isCartExpanded, btModalOpen: kbStateRef.current.btModalOpen,
    };
  });
  const kbSetRef = useRef({
    setIsAddingItems, setIsPaymentModalOpen, setIsObservationModalOpen,
    setIsFlavorModalOpen: (_: boolean) => {}, setIsQuantityModalOpen: (_: boolean) => {},
    setIsCartPopupOpen, setIsCartExpanded, setBtModalOpen: (_: boolean) => {},
  });
  useEffect(() => {
    kbSetRef.current = {
      setIsAddingItems, setIsPaymentModalOpen, setIsObservationModalOpen,
      setIsFlavorModalOpen: (v: boolean) => setIsFlavorModalOpen(v),
      setIsQuantityModalOpen: (v: boolean) => setIsQuantityModalOpen(v),
      setIsCartPopupOpen, setIsCartExpanded,
      setBtModalOpen: (v: boolean) => setBtModalOpen(v),
    };
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      const s = kbStateRef.current;
      const fn = kbSetRef.current;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (s.btModalOpen) { fn.setBtModalOpen(false); return; }
        if (s.isObservationModalOpen) { fn.setIsObservationModalOpen(false); return; }
        if (s.isFlavorModalOpen) { fn.setIsFlavorModalOpen(false); return; }
        if (s.isQuantityModalOpen) { fn.setIsQuantityModalOpen(false); return; }
        if (s.isPaymentModalOpen) { setPaymentIntentOrderId(null); fn.setIsPaymentModalOpen(false); return; }
        if (s.isCartPopupOpen) { fn.setIsCartPopupOpen(false); return; }
        if (s.isCartExpanded) { fn.setIsCartExpanded(false); return; }
        if (s.isAddingItems) { fn.setIsAddingItems(false); return; }
        return;
      }
      if (inInput) return;
      if (e.key === 'F2') {
        e.preventDefault();
        if (s.selectedId && s.isCashRegisterOpen && !s.isAddingItems) fn.setIsAddingItems(true);
        return;
      }
      if (e.key === 'F4') {
        e.preventDefault();
        if (s.currentOrder && s.btConnected && !s.btPrinting) printReceipt(s.currentOrder);
        return;
      }
      if (e.key === 'F8') {
        e.preventDefault();
        if (s.selectedId && s.currentOrder && !s.isPaymentModalOpen) {
          setPaymentIntentOrderId(String(s.currentOrder.id));
          fn.setIsPaymentModalOpen(true);
        }
        return;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  // Track flavor/quantity/bt modal open state via refs (they're declared later)
  const setIsFlavorModalOpenTracked = useCallback((v: boolean) => {
    kbStateRef.current.isFlavorModalOpen = v;
    setIsFlavorModalOpen(v);
  }, []);
  const setIsQuantityModalOpenTracked = useCallback((v: boolean) => {
    kbStateRef.current.isQuantityModalOpen = v;
    setIsQuantityModalOpen(v);
  }, []);
  const setBtModalOpenTracked = useCallback((v: boolean) => {
    kbStateRef.current.btModalOpen = v;
    setBtModalOpen(v);
  }, []);

  // Guest mode state
  const [guestModeActive, setGuestModeActive] = useState(false);
  const [guestList, setGuestList] = useState<string[]>([]);
  const [newGuestName, setNewGuestName] = useState('');
  const [selectedGuestForItem, setSelectedGuestForItem] = useState<string>('');
  const [guestFilterForPayment, setGuestFilterForPayment] = useState<string>('');
  // Inline new guest input inside item modals
  const [modalNewGuest, setModalNewGuest] = useState('');
  // Item-level guest assignment (for already-added items)
  const [assigningGuestToItemId, setAssigningGuestToItemId] = useState<string | null>(null);
  const [assignGuestInput, setAssignGuestInput] = useState('');

  const addGuestToList = (name: string, orderId?: number | string) => {
    const trimmed = name.trim();
    if (!trimmed || guestList.includes(trimmed)) return trimmed ? trimmed : null;
    const updated = [...guestList, trimmed];
    setGuestList(updated);
    if (orderId) socket.emit('set_order_guests', { orderId, guests: updated });
    else if (currentOrder) socket.emit('set_order_guests', { orderId: currentOrder.id, guests: updated });
    return trimmed;
  };

  const getMaxFlavors = (item: any) => {
    // Prioridade: valor cadastrado no produto > tamanho correspondente > palavras-chave
    if (item?.maxFlavors) return item.maxFlavors;
    const itemName = item?.name || item || '';
    const match = pizzaSizes.find((s: any) => itemName.toLowerCase().includes(s.name.toLowerCase()));
    if (match) return match.maxFlavors;
    const name = itemName.toUpperCase();
    if (name.includes('METRO') && !name.includes('MEIO')) return 6;
    if (name.includes('MEIO METRO')) return 4;
    if (name.includes('GRANDE') || name.includes('GG')) return 4;
    if (name.includes('MÉDIA') || name.includes('MEDIA')) return 2;
    if (name.includes('PEQUENA') || name.includes('MINI')) return 2;
    return 1;
  };

  const addToCart = (pizza: any) => {
    // Busca categoria incluindo subcategorias
    const category = menu.find(cat =>
      cat.items?.some((i: any) => i.id === pizza.id || i.name === pizza.name) ||
      (cat.subcategories || []).some((sub: any) => sub.items?.some((i: any) => i.id === pizza.id || i.name === pizza.name))
    );
    const fromSubcat = pizza._subcategoryName
      ? { name: pizza._subcategoryName }
      : category && (category.subcategories || []).find((sub: any) =>
          sub.items?.some((i: any) => i.id === pizza.id || i.name === pizza.name)
        );
    const isPizza = pizza.type === 'pizzas' || category?.type === 'pizzas';
    const isSnackOrDrink = !isPizza;

    if (isPizza && !isFlavorModalOpen) {
      const hasBorder = fromSubcat
        ? fromSubcat.name.toLowerCase().includes('com')
        : pizza.name.toLowerCase().includes('com borda');
      setSelectedPizzaItem(pizza);
      setMaxFlavors(getMaxFlavors(pizza));
      setSelectedFlavors([]);
      setSelectedCrusts([]);
      setPizzaHasBorder(hasBorder);
      setPizzaObservations('');
      setFlavorObservations('');
      setIsFlavorObsOpen(false);
      setSelectionStep(hasBorder ? 'crust' : 'flavors');
      setIsFlavorModalOpenTracked(true);
      return;
    }

    if (isSnackOrDrink && !isQuantityModalOpen) {
      setSelectedQuantityItem(pizza);
      setItemQuantity(1);
      setItemObservations('');
      setDrinkCups(1);
      setDrinkIce(false);
      setDrinkLemon(false);
      setDrinkWithOrder(false);
      setDrinkServings([]);
      setLancheSemOpcoes([]);
      setIsQuantityModalOpenTracked(true);
      return;
    }

    const qty = pizza.quantity || 1;
    const newItem: PizzaItem = {
      id: Math.random().toString(36).substr(2, 9),
      menuItemId: pizza.id,
      name: pizza.name,
      type: pizza.type || category?.type,
      flavors: pizza.flavors || [pizza.name],
      size: 'G',
      crust: pizza.crust,
      extras: [],
      observations: (pizza.observations || '').trim(),
      price: pizza.price * qty,
      quantity: qty,
      ingredients: pizza.ingredients,
      guestName: guestModeActive && pizza.guestName ? pizza.guestName : undefined,
      adicionais: pizza.adicionais,
    };

    // Merge existing items in cart if identical
    setCart(prevCart => {
      const existingItemIndex = prevCart.findIndex(item =>
        item.name === newItem.name &&
        item.crust === newItem.crust &&
        JSON.stringify(item.flavors) === JSON.stringify(newItem.flavors) &&
        item.observations === newItem.observations &&
        JSON.stringify((item as any).adicionais) === JSON.stringify(newItem.adicionais)
      );

      if (existingItemIndex !== -1) {
        const updatedCart = [...prevCart];
        const existingItem = updatedCart[existingItemIndex];
        const newQty = (existingItem.quantity || 1) + (newItem.quantity || 1);
        const unitPrice = existingItem.price / (existingItem.quantity || 1);
        
        updatedCart[existingItemIndex] = {
          ...existingItem,
          quantity: newQty,
          price: unitPrice * newQty
        };
        return updatedCart;
      }
      return [...prevCart, newItem];
    });

    setIsFlavorModalOpenTracked(false);
  };

  const confirmQuantitySelection = () => {
    if (!selectedQuantityItem) return;

    const category = menu.find(cat =>
      cat.items?.some((i: any) => i.id === selectedQuantityItem.id || i.name === selectedQuantityItem.name) ||
      (cat.subcategories || []).some((s: any) => s.items?.some((i: any) => i.id === selectedQuantityItem.id || i.name === selectedQuantityItem.name))
    );

    const adicionaisTotal = selectedAdicionais.reduce((s, a) => s + a.price, 0);
    const itemToAdd = {
      ...selectedQuantityItem,
      type: selectedQuantityItem.type || category?.type,
      price: selectedQuantityItem.price + adicionaisTotal,
      adicionais: selectedAdicionais.length > 0 ? [...selectedAdicionais] : undefined,
      observations: (() => {
        const isBeverage = (selectedQuantityItem?.type || category?.type) === 'bebidas';
        const parts: string[] = [];
        if (isBeverage && drinkServings.length > 0) {
          drinkServings.forEach(s => {
            const opts = [s.ice ? 'Gelo' : '', s.lemon ? 'Limão' : ''].filter(Boolean).join('+');
            parts.push(`${s.cups} copo${s.cups !== 1 ? 's' : ''}${opts ? ` (${opts})` : ''}`);
          });
        }
        if (isBeverage && drinkWithOrder) parts.push('Junto com pedido');
        lancheSemOpcoes.forEach(o => parts.push(o));
        if (itemObservations) parts.push(itemObservations);
        return parts.join(' · ');
      })(),
      quantity: itemQuantity,
      guestName: guestModeActive && selectedGuestForItem ? selectedGuestForItem : undefined,
    };

    addToCart(itemToAdd);
    setIsQuantityModalOpenTracked(false);
    setSelectedQuantityItem(null);
    setSelectedAdicionais([]);
    setAdicionaisExpanded(false);
    setSelectedGuestForItem('');
    setModalNewGuest('');
  };

  const confirmFlavorSelection = () => {
    if (selectedFlavors.length === 0) return;
    confirmPizzaSelection();
  };

  const confirmPizzaSelection = () => {
    // Build flavor name with quantity prefix when same flavor chosen multiple times
    const flavorCountMap = new Map<string, number>();
    selectedFlavors.forEach(f => flavorCountMap.set(f.name, (flavorCountMap.get(f.name) || 0) + 1));
    const uniqueFlavors = Array.from(flavorCountMap.entries());
    const flavorNames = uniqueFlavors.map(([name, count]) => count > 1 ? `${count}x ${name}` : name).join(' / ');
    const flavorIngredients = selectedFlavors.filter((f, i, arr) => arr.findIndex(x => x.name === f.name) === i).map(f => f.ingredients).join(' + ');

    // Acréscimo: cada slot de sabor com preço extra soma seu valor integralmente
    const extraFlavorPrice = selectedFlavors.reduce((acc, f) => acc + (f.price || 0), 0);
    const menuItemPrice = selectedPizzaItem.price || 0;
    const matchedSize = pizzaSizes.find((s: any) =>
      selectedPizzaItem.name && selectedPizzaItem.name.toLowerCase().includes(s.name.toLowerCase())
    );
    const basePizzaPrice = menuItemPrice > 0
      ? menuItemPrice
      : (matchedSize?.basePrice ?? 0);
    const unitPrice = basePizzaPrice + extraFlavorPrice;
    const qty = itemQuantity || 1;
    const itemWithDetails = {
      ...selectedPizzaItem,
      price: unitPrice,
      quantity: qty,
      name: `${selectedPizzaItem.name} (${flavorNames})${selectedCrusts.length > 0 ? ` + Borda ${selectedCrusts.join(' / ')}` : ''}`,
      type: 'pizzas',
      flavors: selectedFlavors.map(f => f.name),
      ingredients: flavorIngredients,
      crust: selectedCrusts.length > 0 ? selectedCrusts.join(' / ') : null,
      observations: [pizzaObservations, flavorObservations].filter(Boolean).join(' | '),
      guestName: guestModeActive && selectedGuestForItem ? selectedGuestForItem : undefined,
    };

    addToCart(itemWithDetails);
    setSelectedGuestForItem('');
    setModalNewGuest('');
  };

  const submitOrder = async () => {
    if (!canSubmitOrder()) { toast.error('Aguarde a conexão sincronizar. Seu carrinho foi mantido.'); return; }
    if (!isCashRegisterOpen) {
      toast.error('O caixa está fechado. Peça ao gerente para abrir o caixa.');
      return;
    }
    const selectedItem = (isComandaSelected ? comandas : tables).find(t => t.id === selectedId);
    if (selectedItem?.status === 'aguardando_baixa') {
      toast.error('Esta mesa está aguardando baixa. O gerente precisa liberar antes de adicionar itens.');
      return;
    }
    if (selectedId === null || cart.length === 0) return;
    
    let waiterName = '';
    try {
      const saved = localStorage.getItem('waiter_credentials');
      if (saved) waiterName = JSON.parse(saved).name || '';
    } catch {}
    if (!waiterName) waiterName = 'Garçom';

    // Check if there's already an active order for this table/comanda
    const activeOrder = orders.find(o =>
      selectedId && o.tableId && String(o.tableId) === String(selectedId) &&
      o.isComanda === isComandaSelected &&
      o.status !== 'finalizada'
    );

    // Send order to socket (for production/alerts)
    if (activeOrder) {
      // Send all cart items in a single new_order emit instead of one per item
      socket.emit('new_order', {
        tableId: selectedId,
        isComanda: isComandaSelected,
        items: cart,
        observations: cartObservations.trim(),
        waiterName,
        guests: guestModeActive && guestList.length > 0 ? guestList : undefined,
      });
    } else {
      socket.emit('new_order', {
        tableId: selectedId,
        isComanda: isComandaSelected,
        items: cart,
        observations: cartObservations.trim(),
        waiterName,
        guests: guestModeActive && guestList.length > 0 ? guestList : undefined,
      });
    }
    if (guestModeActive && guestList.length > 0 && activeOrder) {
      socket.emit('set_order_guests', { orderId: activeOrder.id, guests: guestList });
    }

    toast.success('Pedido enviado com sucesso!');

    // Auto-print via Bluetooth if enabled and connected
    if (btAutoPrint && btConnected) {
      const ticket = buildOrderTicket(
        {
          id: activeOrder?.id || '',
          tableId: selectedId ?? undefined,
          isComanda: isComandaSelected,
          waiterName,
          observations: cartObservations.trim(),
          items: cart.map(i => ({
            name: i.name,
            price: i.price,
            quantity: (i as any).quantity || 1,
            obs: (i as any).obs ?? (i as any).observations,
            flavors: (i as any).flavors,
            crust: (i as any).crust,
            type: (i as any).type,
            guestName: (i as any).guestName,
          })),
        },
        printerConfig?.establishmentName || 'ESTABELECIMENTO'
      );
      doPrint(ticket, 'Pedido');
    }

    setCart([]);
    setCartObservations('');
    setIsAddingItems(false);
  };

  const handlePaymentComplete = (selectedItems: Record<string, number>, partialAmount?: number, paymentMethod?: string, payerName?: string) => {
    if (!currentOrder) return;
    // Auto-print receipt via Bluetooth
    if (btAutoPrint && btConnected) {
      printReceipt(currentOrder);
    }
    socket.emit('pay_items', {
      orderId: currentOrder.id,
      selectedItems,
      partialAmount,
      paymentMethod,
      payerName
    });
  };

  const handleApplyDiscount = (orderId: number | string, itemId: string | null, discount: number, discountType: 'percentage' | 'value') => {
    socket.emit('apply_discount', { orderId, itemId, discount, discountType });
  };

  const orderTotal = currentOrder?.items
    .filter(i => !i.removed)
    .reduce((acc, i) => acc + i.price, 0) || 0;

  const pendingAmount = React.useMemo(() => {
    if (!currentOrder) return 0;
    // Itens pagos por convidado podem ter `paid=true`, mas o mesmo valor
    // também está no paymentLog. Calcular apenas itens não pagos e depois
    // descontar o log duplica a baixa e bloqueia a próxima cobrança.
    const activeItems = (currentOrder.items || []).filter((i: any) => !i.removed);
    const itemsTotal = activeItems.reduce((acc: number, i: any) => {
      let price = i.price;
      if (i.discount) {
        if (i.discountType === 'percentage') price *= (1 - i.discount / 100);
        else price = Math.max(0, price - i.discount);
      }
      return acc + price;
    }, 0);
    let finalTotal = itemsTotal;
    if (currentOrder.discount) {
      if ((currentOrder as any).discountType === 'percentage') finalTotal *= (1 - (currentOrder as any).discount / 100);
      else finalTotal = Math.max(0, finalTotal - (currentOrder as any).discount);
    }
    const paid = (currentOrder.paymentLog || [])
      .reduce((acc: number, p: any) => acc + Number(p.amount || 0), 0);
    return Math.max(0, finalTotal - paid);
  }, [currentOrder]);
  const paymentInProgress = String(currentOrder?.paymentStatus || '').toUpperCase() === 'STONE_PENDING' ||
    (!!currentOrder && String(currentOrder.id) === String(paymentIntentOrderId));

  return (
    <div className="h-screen flex flex-col bg-gray-50">
      {/* Modal de alerta Modo Alerta — aparece ao tocar na mesa com alerta ativo */}
      {alertModal && (
        <dialog
          ref={dialog => { if (dialog && !dialog.open) dialog.showModal(); }}
          onCancel={() => setAlertModal(null)}
          aria-labelledby="waiter-alert-heading"
          aria-describedby="waiter-alert-kind waiter-alert-message"
          className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-3xl bg-stone-950 p-0 text-stone-50 shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-sm"
        >
          <div className={`h-2 ${alertModal.type === 'table_idle' ? 'bg-amber-400' : 'bg-rose-400'}`} />
          <div className="space-y-6 p-5 sm:p-7">
            <div>
              <p id="waiter-alert-kind" className={`mb-3 flex items-center gap-2 text-base font-semibold ${alertModal.type === 'table_idle' ? 'text-amber-300' : 'text-rose-300'}`}>
                <Clock size={20} aria-hidden="true" className="shrink-0" />
                {alertModal.type === 'table_idle' ? 'Alerta de inatividade' : 'Tempo de preparo excedido'}
              </p>
              <h2 id="waiter-alert-heading" className="break-words text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">
                {alertModal.isComanda ? 'Comanda' : 'Mesa'} {alertModal.tableId}
              </h2>
              <p id="waiter-alert-message" className="mt-2 break-words text-2xl font-semibold leading-snug text-stone-100">
                {alertModal.message}
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                onClick={() => {
                  setAlertModal(null);
                  setSelectedId(alertModal.tableId);
                  setIsComandaSelected(alertModal.isComanda);
                  setIsAddingItems(false);
                }}
                className="min-h-12 flex-[1_1_8rem] rounded-xl bg-stone-100 px-3 py-3 text-lg font-bold leading-tight text-stone-950 hover:bg-stone-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
              >
                {alertModal.isComanda ? 'Ver comanda' : 'Ver mesa'}
              </button>
              <button
                onClick={() => {
                  const { key, alertId, tableId, isComanda } = alertModal;
                  setAlertModal(null);
                  setActiveAlertTables(prev => { const n = new Map(prev); n.delete(key); return n; });
                  const vibInt = alertVibIntervalsRef.current.get(key);
                  if (vibInt !== undefined) { clearInterval(vibInt); alertVibIntervalsRef.current.delete(key); }
                  if (navigator.vibrate) navigator.vibrate(0);
                  socket.emit('alert:ack', { alertId, tableId, isComanda, tenantId });
                }}
                className="min-h-12 flex-[1_1_8rem] rounded-xl border border-stone-500 bg-stone-900 px-3 py-3 text-lg font-bold leading-tight text-stone-100 hover:bg-stone-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
              >
                Entendido
              </button>
            </div>
          </div>
        </dialog>
      )}

      {/* Fila de alertas Pedir Conta — card verde, acima do garçom */}
      {billAlertQueue.length > 0 && (() => {
        const current = billAlertQueue[0];
        const remaining = billAlertQueue.length - 1;
        return (
          <div className="fixed top-3 right-3 z-[601] animate-bounce-once">
            <div className="bg-green-600 text-white rounded-2xl px-4 py-3 flex items-center gap-3 shadow-2xl border border-green-500/40 min-w-[180px]">
              <Receipt size={22} className="animate-pulse shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-widest opacity-80 leading-none mb-0.5">Pedir conta</p>
                <p className="text-3xl font-black leading-none">{current.tableId}</p>
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                {remaining > 0 && (
                  <span className="bg-white text-green-600 text-[10px] font-black px-1.5 py-0.5 rounded-full leading-none">
                    +{remaining}
                  </span>
                )}
                <button
                  onClick={() => dismissBillAlert(current.id)}
                  className="bg-white/20 hover:bg-white/35 active:scale-95 text-white text-[10px] font-black px-2.5 py-1 rounded-lg uppercase transition-all"
                >
                  OK
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Fila de alertas Chama Garçom — card flutuante no canto superior direito */}
      {callAlertQueue.length > 0 && (() => {
        const current = callAlertQueue[0];
        const remaining = callAlertQueue.length - 1;
        return (
          <div className="fixed top-14 right-3 z-[600] animate-bounce-once">
            <div className="bg-orange-500 text-white rounded-2xl px-4 py-3 flex items-center gap-3 shadow-2xl border border-orange-400/40 min-w-[180px]">
              <BellRing size={22} className="animate-pulse shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-widest opacity-80 leading-none mb-0.5">Mesa chamando</p>
                <p className="text-3xl font-black leading-none">{current.tableId}</p>
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                {remaining > 0 && (
                  <span className="bg-white text-orange-500 text-[10px] font-black px-1.5 py-0.5 rounded-full leading-none">
                    +{remaining}
                  </span>
                )}
                <button
                  onClick={() => dismissCallAlert(current.id)}
                  className="bg-white/20 hover:bg-white/35 active:scale-95 text-white text-[10px] font-black px-2.5 py-1 rounded-lg uppercase transition-all"
                >
                  OK
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      <header className="bg-[#141414] text-[#E4E3E0] p-3 flex justify-between items-center shrink-0">
        <h1 className="font-serif italic text-xl">Terminal Garçom</h1>
        <div className="flex items-center space-x-2">
          {canInstall && (
            <button
              onClick={install}
              className="flex items-center gap-1.5 bg-orange-500 hover:bg-orange-600 text-white text-[10px] font-bold uppercase px-2.5 py-1.5 rounded-lg transition-colors"
              title="Instalar app na tela inicial"
            >
              <Download size={12} />
              Instalar app
            </button>
          )}
          {isBTAvailable() && (
            <button
              onClick={() => setBtModalOpenTracked(true)}
              title="Impressora Bluetooth"
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase transition-colors ${btConnected ? 'bg-blue-500 text-white' : 'bg-white/10 text-[#E4E3E0]/70 hover:bg-white/20'}`}
            >
              {btConnected ? <Bluetooth size={12} /> : <BluetoothOff size={12} />}
              {btConnected ? 'BT' : 'BT'}
            </button>
          )}
          <div className="flex items-center space-x-2">
            <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
            <span className="text-[10px] uppercase tracking-widest font-bold">Online</span>
          </div>
        </div>
      </header>

      {!isCashRegisterOpen && (
        <div className="bg-red-50 border-b border-red-200 p-3 text-center">
          <p className="text-xs text-red-600 font-bold flex items-center justify-center">
            <AlertCircle size={14} className="mr-2" />
            O caixa está fechado. Operações de pedido desativadas.
          </p>
        </div>
      )}

      <main className="flex-1 overflow-hidden p-3 flex flex-col min-h-0">
        {selectedId === null ? (
          <div className="flex-1 overflow-y-auto min-h-0 space-y-6">
            <div className="flex bg-white p-1 rounded-2xl border border-[#141414]/10">
              <button
                onClick={() => setSelectionType('tables')}
                className={`flex-1 py-3 rounded-xl text-xs font-bold uppercase transition-all ${selectionType === 'tables' ? 'bg-[#141414] text-white shadow-lg' : 'text-[#141414]/50'}`}
              >
                Mesas ({visibleTables.length})
              </button>
              {comandasEnabled && (
                <button
                  onClick={() => setSelectionType('comandas')}
                  className={`flex-1 py-3 rounded-xl text-xs font-bold uppercase transition-all ${selectionType === 'comandas' ? 'bg-[#141414] text-white shadow-lg' : 'text-[#141414]/50'}`}
                >
                  Comandas
                </button>
              )}
            </div>

            <div className="grid grid-cols-5 gap-4">
              {currentList.map(item => {
                const alertKey = selectionType === 'comandas' ? `c_${item.id}` : `t_${item.id}`;
                const hasAlert = activeAlertTables.has(alertKey);
                return (
                <button
                  key={item.id}
                  onClick={() => {
                    if (hasAlert) {
                      const alertData = activeAlertTables.get(alertKey)!;
                      setAlertModal({ key: alertKey, ...alertData });
                      return;
                    }
                    setSelectedId(item.id);
                    setIsComandaSelected(selectionType === 'comandas');
                    setIsAddingItems(false);
                  }}
                  className={`aspect-square rounded-2xl border-2 flex flex-col items-center justify-center transition-all relative ${(() => {
                    if (hasAlert) return 'border-red-600 bg-red-600 text-white animate-pulse ring-2 ring-red-400 ring-offset-1';
                    const pc = getPizzeriaTableColor(item);
                    if (pc === 'green') return 'border-green-500 bg-green-500 text-white';
                    if (pc === 'yellow') return 'border-yellow-400 bg-yellow-400 text-[#141414]';
                    if (pc === 'orange') return 'border-orange-500 bg-orange-500 text-white';
                    if (pc === 'red') return 'border-red-500 bg-red-500 text-white';
                    if (item.status === 'free') return 'border-[#141414]/10 bg-white';
                    if (item.status === 'linked') return 'border-blue-500 bg-blue-50 text-blue-700';
                    if (item.status === 'aguardando_baixa') return 'border-purple-500 bg-gradient-to-b from-purple-500 to-purple-600 text-white animate-pulse';
                    return 'border-[#141414] bg-[#141414] text-[#E4E3E0]';
                  })()}`}
                >
                  {hasAlert && (
                    <span className="absolute -top-1 -right-1 text-base leading-none">🔔</span>
                  )}
                  {!hasAlert && item.status === 'linked' && (
                    <div className="absolute top-2 right-2">
                      <Link size={12} />
                    </div>
                  )}
                  <span className="text-[10px] uppercase opacity-50">{selectionType === 'tables' ? 'Mesa' : 'Comanda'}</span>
                  <div className="flex items-center space-x-1">
                    <span className="text-2xl font-bold">{item.id}</span>
                    {item.status === 'linked' && (
                      <span className="text-[10px] font-bold">→ {item.linkedTo}</span>
                    )}
                  </div>
                  {item.status !== 'free' && (() => {
                    const mins = getInactivityMinutes(item);
                    if (mins === null) return null;
                    return (
                      <div className={`flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded-full ${
                        mins >= (pizzariaConfig?.inactivityMinutes ?? 30)
                          ? 'bg-amber-500 text-white animate-pulse'
                          : 'opacity-40'
                      }`}>
                        <Clock size={mins >= (pizzariaConfig?.inactivityMinutes ?? 30) ? 11 : 9} />
                        <span className={`font-bold ${mins >= (pizzariaConfig?.inactivityMinutes ?? 30) ? 'text-[11px]' : 'text-[9px]'}`}>{formatInactivity(mins)}</span>
                      </div>
                    );
                  })()}
                </button>
                );
              })}
            </div>
          </div>
        ) : !isAddingItems ? (
          /* ── TABLE OVERVIEW: shows order (if occupied) or empty state (if free) + "Adicionar Item" button ── */
          <div className="flex flex-col flex-1 min-h-0">
            <div className="flex items-center justify-between shrink-0 mb-3">
              <button onClick={() => { setSelectedId(null); setIsComandaSelected(false); }} className="flex items-center gap-1 bg-[#141414] text-[#E4E3E0] px-4 py-2.5 rounded-xl font-bold text-sm">
                <ChevronLeft size={18} /> Voltar
              </button>
              <h2 className="font-serif italic text-2xl">{isComandaSelected ? 'Comanda' : 'Mesa'} {selectedId}</h2>
              <div className="flex flex-col items-end space-y-1">
                <span className={`text-[9px] uppercase font-bold px-2 py-1 rounded-full ${
                  tableData?.status === 'free' ? 'bg-gray-100 text-gray-500'
                  : tableData?.status === 'aguardando_baixa' ? 'bg-purple-100 text-purple-700 animate-pulse'
                  : tableData?.status === 'linked' ? 'bg-blue-100 text-blue-700'
                  : 'bg-amber-100 text-amber-700'
                }`}>
                  {tableData?.status === 'free' ? 'Livre'
                    : tableData?.status === 'aguardando_baixa' ? 'Ag. Baixa no Caixa'
                    : tableData?.status === 'linked' ? `Juntou c/ Mesa ${tableData.linkedTo}`
                    : 'Ocupada'}
                </span>
                {tableData && (() => {
                  const mins = getInactivityMinutes(tableData);
                  if (mins === null) return null;
                  return (
                    <div className={`flex items-center space-x-1 ${mins >= (pizzariaConfig?.inactivityMinutes ?? 30) ? 'text-amber-500' : 'text-[#141414]/30'}`}>
                      <Clock size={10} />
                      <span className="text-[9px] font-bold">{formatInactivity(mins)} sem pedido</span>
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Guest Mode Section */}
            <div className="mb-3 shrink-0">
              <button
                onClick={() => setGuestModeActive(v => !v)}
                className={`w-full flex items-center justify-between px-4 py-2.5 rounded-xl border-2 font-bold text-sm transition-all ${
                  guestModeActive
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : 'bg-white border-[#141414]/15 text-[#141414]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Users size={16} />
                  <span>Modo Convidados</span>
                  {guestModeActive && guestList.length > 0 && (
                    <span className="bg-white/25 text-white text-[10px] font-black px-1.5 py-0.5 rounded-full">{guestList.length}</span>
                  )}
                </div>
                <span className="text-[10px] uppercase opacity-60">{guestModeActive ? 'Ativo' : 'Inativo'}</span>
              </button>
              {guestModeActive && (
                <div className="mt-2 bg-indigo-50 border border-indigo-200 rounded-xl p-3 space-y-2">
                  <div className="flex flex-wrap gap-2">
                    {guestList.map(g => (
                      <span key={g} className="flex items-center gap-1 bg-indigo-600 text-white text-xs font-bold px-2.5 py-1 rounded-full">
                        {g}
                        <button onClick={() => {
                            const updated = guestList.filter(x => x !== g);
                            setGuestList(updated);
                            if (currentOrder) socket.emit('set_order_guests', { orderId: currentOrder.id, guests: updated });
                            if (updated.length === 0) setGuestModeActive(false);
                          }} className="opacity-70 hover:opacity-100">
                          <X size={11} />
                        </button>
                      </span>
                    ))}
                    {guestList.length === 0 && (
                      <p className="text-xs text-indigo-500 italic">Nenhum convidado adicionado.</p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={newGuestName}
                      onChange={e => setNewGuestName(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && newGuestName.trim()) {
                          const name = newGuestName.trim();
                          if (!guestList.includes(name)) {
                            const updated = [...guestList, name];
                            setGuestList(updated);
                            if (currentOrder) socket.emit('set_order_guests', { orderId: currentOrder.id, guests: updated });
                          }
                          setNewGuestName('');
                        }
                      }}
                      placeholder="Nome do convidado..."
                      className="flex-1 text-sm px-3 py-2 border border-indigo-200 rounded-lg focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      onClick={() => {
                        const name = newGuestName.trim();
                        if (name && !guestList.includes(name)) {
                          const updated = [...guestList, name];
                          setGuestList(updated);
                          if (currentOrder) socket.emit('set_order_guests', { orderId: currentOrder.id, guests: updated });
                        }
                        setNewGuestName('');
                      }}
                      className="bg-indigo-600 text-white px-3 py-2 rounded-lg font-bold hover:bg-indigo-700 transition-colors"
                    >
                      <UserPlus size={16} />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Scrollable content */}
            <div className="flex-1 overflow-y-auto min-h-0">
            {tableData?.status !== 'free' && currentOrder ? (
              <div className="bg-white rounded-2xl border border-[#141414]/10 p-4 space-y-4">
                  <h3 className="font-bold text-base border-b pb-2">Pedidos em Aberto</h3>
                  <div className="space-y-3">
                    {currentOrder.items.map((item) => {
                      const kdsEnabled = pizzariaConfig?.kdsEnabled ?? false;
                      const DELIVERY_TYPES = new Set(['pizzas', 'lanches', 'lacarte', 'porcoes']);
                      const itemType = (item as any).type || (menu.find((c: any) =>
                        c.items?.some((i: any) => i.id === (item as any).menuItemId || i.name === item.name) ||
                        (c.subcategories || []).some((s: any) => s.items?.some((i: any) => i.id === (item as any).menuItemId || i.name === item.name))
                      )?.type) || '';
                      const effectiveDeliveryType = resolveKitchenItemType(item, menu) || itemType;
                      const needsPhysicalDelivery = !item.paid || (kdsEnabled && isKitchenTracked(item, menu));
                      const pendingDelivery = !item.removed && needsPhysicalDelivery && !item.deliveredAt && DELIVERY_TYPES.has(effectiveDeliveryType);
                      const deliveryKey = `${String(currentOrder.id)}:${item.id}`;
                      const deliveryBusy = pendingDeliveryKey === deliveryKey;
                      return (
                      <div key={item.id} className={`flex justify-between items-start text-sm rounded-xl transition-colors ${item.removed ? 'opacity-40' : ''} ${item.paid ? 'bg-green-50 p-3 border border-green-100' : ''} ${pendingDelivery ? 'bg-green-50 p-3 border-2 border-green-400' : (item as any).kitchenStatus === 'preparing' ? 'bg-amber-50 p-3 border border-amber-200' : ''}`}>
                        <div className="flex-1 pr-4">
                          <div className="flex items-center space-x-2">
                            <p className={`font-bold ${item.removed ? 'line-through' : ''} ${item.paid ? 'text-green-700' : ''}`}>
                              {item.quantity && item.quantity > 1 ? `${item.quantity}x ` : ''}{item.name}
                            </p>
                            {!item.removed && !item.paid && itemShouldTrackTime(item) && !item.deliveredAt && item.timestamp && (
                              <OrderTimer
                                timestamp={item.timestamp}
                                clockOffset={clockOffset}
                                redMinutes={pizzariaConfig?.alertModeEnabled ? (pizzariaConfig?.redMinutes ?? undefined) : undefined}
                              />
                            )}
                            {!item.removed && (
                              <KitchenItemStatusBadge item={item} enabled={kdsEnabled} menu={menu} />
                            )}
                            {item.paid && <span className="text-[8px] bg-green-600 text-white px-1 rounded uppercase font-bold">pago</span>}
                          </div>
                          {(item as any).adicionais?.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {(item as any).adicionais.map((ad: any) => (
                                <span key={ad.name} className="text-[9px] font-bold bg-orange-100 text-orange-700 px-1.5 py-0.5 rounded-full">
                                  +{ad.name}
                                </span>
                              ))}
                            </div>
                          )}
                          <div className="flex flex-wrap gap-x-2 text-[10px] opacity-70 font-medium mt-1">
                            {((item as any).source === 'parquinho' || (item as any).isParquinho === true) && (
                              <span className="text-violet-700 font-bold">Criança: {(item as any).childName?.trim() || 'Não informado'}</span>
                            )}
                            {item.type === 'pizzas' ? (
                              item.observations && <span className="uppercase font-bold text-blue-700 italic">{item.observations}</span>
                            ) : (
                              <>
                                {item.ingredients && <span className="uppercase font-bold text-[#141414] opacity-60">{item.ingredients}</span>}
                                <span>{item.flavors.join(' / ')}</span>
                              </>
                            )}
                            <span>•</span>
                            <span>{((item as any).source === 'parquinho' || (item as any).isParquinho) ? 'Op.' : 'Garçom'}: {((item as any).operatorName || item.waiterName || 'Desconhecido').split(' ')[0]}</span>
                            {!item.removed && !item.paid && guestModeActive && (
                              assigningGuestToItemId === item.id ? (
                                <div className="flex items-center gap-1 ml-1" onClick={e => e.stopPropagation()}>
                                  <select
                                    autoFocus
                                    value={assignGuestInput}
                                    onChange={e => setAssignGuestInput(e.target.value)}
                                    className="text-[10px] border border-indigo-300 rounded px-1 py-0.5 bg-white text-indigo-700 font-bold focus:outline-none"
                                  >
                                    <option value="">Nenhum</option>
                                    {guestList.map(g => <option key={g} value={g}>{g}</option>)}
                                    <option value="__new__">+ Novo...</option>
                                  </select>
                                  {assignGuestInput === '__new__' ? (
                                    <input
                                      autoFocus
                                      placeholder="Nome..."
                                      className="text-[10px] border border-indigo-300 rounded px-1 py-0.5 w-20 focus:outline-none"
                                      onKeyDown={e => {
                                        if (e.key === 'Enter') {
                                          const val = (e.target as HTMLInputElement).value.trim();
                                          if (val) {
                                            addGuestToList(val);
                                            socket.emit('set_item_guest', { orderId: currentOrder!.id, itemId: item.id, guestName: val });
                                          }
                                          setAssigningGuestToItemId(null);
                                          setAssignGuestInput('');
                                        }
                                      }}
                                    />
                                  ) : (
                                    <button
                                      onClick={() => {
                                        socket.emit('set_item_guest', { orderId: currentOrder!.id, itemId: item.id, guestName: assignGuestInput || null });
                                        setAssigningGuestToItemId(null);
                                        setAssignGuestInput('');
                                      }}
                                      className="text-[9px] bg-indigo-600 text-white px-1.5 py-0.5 rounded font-bold"
                                    >
                                      OK
                                    </button>
                                  )}
                                  <button onClick={() => { setAssigningGuestToItemId(null); setAssignGuestInput(''); }} className="text-red-400"><X size={10} /></button>
                                </div>
                              ) : (
                                <button
                                  onClick={() => { setAssigningGuestToItemId(item.id); setAssignGuestInput((item as any).guestName || ''); }}
                                  className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded-full font-bold text-[9px] ml-1 transition-colors ${(item as any).guestName ? 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200' : 'bg-gray-100 text-gray-500 hover:bg-indigo-50 hover:text-indigo-600'}`}
                                >
                                  <Users size={8} />
                                  {(item as any).guestName || 'Vincular'}
                                </button>
                              )
                            )}
                            {(item.removed || item.paid) && (item as any).guestName && (
                              <span className="flex items-center gap-0.5 bg-indigo-100 text-indigo-700 px-1.5 py-0.5 rounded-full font-bold text-[9px] ml-1">
                                <Users size={8} />{(item as any).guestName}
                              </span>
                            )}
                          </div>
                          {item.removed && (
                            <p className="text-[10px] text-red-600 font-bold mt-1">
                              Removido por: {item.removedBy}
                              {item.removalReason && <span className="block italic opacity-90 font-bold">Motivo: {item.removalReason}</span>}
                            </p>
                          )}
                          {pendingDelivery && (
                            <button
                              onClick={() => confirmDelivery(currentOrder?.id, item.id)}
                              disabled={deliveryBusy}
                              className="mt-2 w-full flex items-center justify-center gap-2 bg-orange-500 active:bg-orange-600 text-white py-2 rounded-xl font-bold text-xs uppercase tracking-wide active:scale-95 transition-transform disabled:opacity-50 disabled:cursor-wait"
                            >
                              <span className="w-2 h-2 bg-white rounded-full animate-pulse shrink-0" />
                              {deliveryBusy ? 'Aguardando confirmação...' : 'Confirmar Entrega'}
                            </button>
                          )}
                          {deliveryError && deliveryErrorKey === deliveryKey && (
                            <p className="mt-1 text-[10px] font-semibold text-red-600" role="alert">{deliveryError}</p>
                          )}
                        </div>
                        <div className="flex flex-col items-end space-y-1">
                          <span className={`font-mono font-bold ${item.removed ? 'line-through' : ''} ${item.paid ? 'text-green-700' : ''}`}>
                            R$ {item.price.toFixed(2)}
                          </span>
                          {(pizzariaConfig?.waiterCanCancelItem ?? false) && !item.removed && !item.paid && (
                            <button
                              onClick={() => {
                                if (confirm(`Cancelar "${item.name}"?`)) {
                                  socket.emit('remove_item', { orderId: currentOrder?.id, itemId: item.id, removedBy: 'Garçom' });
                                }
                              }}
                              className="flex items-center gap-1 text-[9px] font-bold text-red-500 bg-red-50 hover:bg-red-100 px-2 py-0.5 rounded-lg transition-colors active:scale-95"
                            >
                              <X size={9} />
                              Cancelar
                            </button>
                          )}
                        </div>
                      </div>
                      );
                    })}
                    {currentOrder.observations && (
                      <div className="mt-4 p-3 bg-blue-50 border border-blue-100 rounded-xl">
                        <p className="text-[10px] uppercase font-bold text-blue-800 opacity-50 mb-1">Observações Gerais</p>
                        <p className="text-xs text-blue-700 italic">{currentOrder.observations}</p>
                      </div>
                    )}
                    {currentOrder.items.length === 0 && (
                      <p className="text-center py-10 opacity-30 italic text-sm">Nenhum item registrado.</p>
                    )}
                  </div>
                </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="w-16 h-16 rounded-full border-2 border-[#141414]/10 flex items-center justify-center mx-auto mb-3">
                  <Pizza size={28} className="opacity-20" />
                </div>
                <p className="text-sm font-bold opacity-30 uppercase tracking-widest">Mesa Livre</p>
                <p className="text-xs opacity-20 italic">Nenhum pedido em aberto</p>
              </div>
            )}

            {tableData?.status === 'aguardando_baixa' && (
              <div className="mt-3 bg-purple-50 border-2 border-purple-300 rounded-2xl p-4 text-center space-y-1">
                <p className="text-purple-700 font-black text-sm uppercase tracking-wide">Aguardando Baixa no Caixa</p>
                <p className="text-purple-500 text-xs">Pagamento registrado. O caixa precisa dar baixa para liberar a mesa.</p>
              </div>
            )}
            </div>{/* end scrollable content */}

            {/* Sticky footer — always visible */}
            <div className="shrink-0 pt-3 space-y-3">
              {paymentInProgress && currentOrder && (
                <div className="mb-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-center text-xs font-bold text-amber-900">
                  Realizando pagamento · Garçom pagador
                </div>
              )}
              {tableData?.status !== 'free' && currentOrder && (
                <div className="bg-[#141414] text-[#E4E3E0] p-4 rounded-2xl space-y-2 shadow-xl">
                  <div className="flex justify-between items-center opacity-50 text-[10px] font-bold uppercase tracking-widest">
                    <span>Total Consumido</span>
                    <span>R$ {(currentOrder.items || []).filter(i => !i.removed).reduce((acc, i) => acc + i.price, 0).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between items-center text-green-400 text-[10px] font-bold uppercase tracking-widest">
                    <span>Total Pago</span>
                    <span>- R$ {(currentOrder.paymentLog || []).reduce((acc: number, p: any) => acc + Number(p.amount || 0), 0).toFixed(2)}</span>
                  </div>
                  {(currentOrder.paymentLog || []).length > 0 && (
                    <div className="space-y-1 border-t border-white/10 pt-2">
                      {(currentOrder.paymentLog as any[]).map((p: any, idx: number) => (
                        <div key={idx} className="flex justify-between gap-2 text-[9px] text-white/70">
                          <div className="flex min-w-0 flex-col">
                            <span className="font-bold text-green-300">Parte {idx + 1} · {p.method || 'Não informado'}</span>
                            {p.terminalName && <span>Maquininha: {p.terminalName}</span>}
                            {p.waiterName && <span>Garçom: {p.waiterName}</span>}
                            {p.timestamp && <span>{new Date(p.timestamp).toLocaleString('pt-BR')}</span>}
                          </div>
                          <span className="shrink-0 font-bold text-green-300">R$ {Number(p.amount || 0).toFixed(2)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="pt-2 border-t border-white/10 flex justify-between items-center">
                    <span className="font-bold uppercase text-[10px] tracking-widest opacity-50">Restante a Pagar</span>
                    <span className="text-2xl font-bold text-white">R$ {(() => {
                      const itemsTotal = (currentOrder.items || []).filter(i => !i.removed).reduce((acc, i) => {
                        let price = i.price;
                        if (i.discount) {
                          if (i.discountType === 'percentage') price *= (1 - i.discount / 100);
                          else price = Math.max(0, price - i.discount);
                        }
                        return acc + price;
                      }, 0);
                      let finalTotal = itemsTotal;
                      if (currentOrder.discount) {
                        if (currentOrder.discountType === 'percentage') finalTotal *= (1 - currentOrder.discount / 100);
                        else finalTotal = Math.max(0, finalTotal - currentOrder.discount);
                      }
                      const paid = (currentOrder.paymentLog || []).reduce((acc: number, p: any) => acc + Number(p.amount || 0), 0);
                      return Math.max(0, finalTotal - paid).toFixed(2);
                    })()}</span>
                  </div>
                </div>
              )}

              {tableData?.status === 'free' ? (
                <button
                  onClick={() => setIsAddingItems(true)}
                  disabled={!isCashRegisterOpen}
                  className="w-full py-5 bg-[#141414] text-[#E4E3E0] rounded-3xl font-bold text-base flex items-center justify-center space-x-2 active:scale-95 transition-transform disabled:opacity-40"
                >
                  <Plus size={20} />
                  <span>Iniciar Nova Comanda</span>
                </button>
              ) : tableData?.status === 'aguardando_baixa' ? null : (
                <div className="flex space-x-3">
                  <button
                    onClick={() => setIsAddingItems(true)}
                    disabled={!isCashRegisterOpen || tableData?.status === 'linked'}
                    className="flex-1 py-4 bg-[#141414] text-[#E4E3E0] rounded-3xl font-bold text-base flex items-center justify-center space-x-2 active:scale-95 transition-transform disabled:opacity-40"
                  >
                    <Plus size={20} />
                    <span>Adicionar Item</span>
                  </button>
                  {(pizzariaConfig?.waiterCanPay ?? true) && (
                    <button
                      onClick={() => {
                        if (tableData?.status === 'linked') {
                          toast.warning(`Mesa vinculada. Realize o pagamento na Mesa ${tableData.linkedTo}.`);
                          return;
                        }
                        currentOrder && openPaymentModal(currentOrder.id);
                      }}
                      disabled={tableData?.status !== 'linked' && (!currentOrder || pendingAmount <= 0.01)}
                      className="flex-1 py-4 bg-[#141414] rounded-3xl font-bold text-base flex items-center justify-center space-x-2 active:scale-95 transition-transform disabled:opacity-40"
                    >
                      <Wallet size={20} className="text-green-400" />
                      <span className="text-green-400">Pagar</span>
                    </button>
                  )}
                </div>
              )}
              {/* Print buttons — only when BT connected and order exists */}
              {btConnected && currentOrder && (
                <div className="flex gap-2">
                  <button
                    onClick={() => printOrder(currentOrder)}
                    disabled={btPrinting}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 bg-blue-600 text-white rounded-2xl font-bold text-xs uppercase active:scale-95 transition-transform disabled:opacity-50"
                  >
                    <Printer size={14} />
                    {btPrinting ? 'Imprimindo...' : 'Imprimir Pedido'}
                  </button>
                  <button
                    onClick={() => printReceipt(currentOrder)}
                    disabled={btPrinting}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 bg-indigo-600 text-white rounded-2xl font-bold text-xs uppercase active:scale-95 transition-transform disabled:opacity-50"
                  >
                    <Printer size={14} />
                    {btPrinting ? 'Imprimindo...' : 'Comprovante'}
                  </button>
                </div>
              )}
            </div>{/* end sticky footer */}
          </div>
        ) : (
          /* ── ITEM SELECTION ── */
          <div className="flex flex-col flex-1 min-h-0 gap-3">
            <div className="flex items-center justify-between shrink-0">
              <button onClick={() => { setIsAddingItems(false); setCart([]); }} className="flex items-center gap-1 bg-[#141414] text-[#E4E3E0] px-4 py-2.5 rounded-xl font-bold text-sm">
                <ChevronLeft size={18} /> Voltar
              </button>
              <h2 className="font-serif italic text-2xl">{isComandaSelected ? 'Comanda' : 'Mesa'} {selectedId}</h2>
              <div className="w-10" />
            </div>

            {false && cart.length > 0 && (
              <div className="max-h-32 overflow-y-auto min-h-0 bg-amber-50 rounded-xl border border-amber-200 p-3 shrink-0">
                <p className="text-[9px] font-bold uppercase text-amber-600 mb-2">Itens a Enviar · {cart.length}</p>
                <div className="space-y-1.5">
                  {cart.map((item, idx) => (
                    <div key={idx} className="flex justify-between items-center text-[10px]">
                      <span className="flex-1 pr-2 font-bold">
                        {item.quantity && item.quantity > 1 ? `${item.quantity}x ` : ''}{item.name}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono font-bold">R$ {item.price.toFixed(2)}</span>
                        <button onClick={() => setCart(cart.filter((_, i) => i !== idx))} className="text-red-400 hover:text-red-600 transition-colors">
                          <X size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Dynamic category buttons — grid 4 por linha */}
            <div className="grid grid-cols-4 gap-2 shrink-0">
              {visibleCategories.map(cat => (
                <button
                  key={cat.name}
                  onClick={() => { setActiveCategory(cat.name); setActiveSubcategoryId(null); setSelectedFlavors([]); }}
                  className={`rounded-xl text-xs font-extrabold uppercase tracking-wide transition-all border-2 px-2 py-3 text-center leading-tight min-h-[52px] flex items-center justify-center ${
                    selectedCat?.name === cat.name
                      ? 'bg-[#141414] text-[#E4E3E0] border-[#141414] shadow-md'
                      : 'bg-white border-[#141414]/20 text-[#141414] hover:border-[#141414]/50'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            {/* Subcategory pills — sem "Todos" */}
            {filteredSubcategories.length > 0 && (
              <div className="flex flex-wrap gap-2 shrink-0">
                {filteredSubcategories.map(sub => (
                  <button
                    key={sub.id}
                    onClick={() => setActiveSubcategoryId(activeSubcategoryId === sub.id ? null : sub.id)}
                    className={`shrink-0 px-4 py-2 rounded-lg text-xs font-extrabold tracking-wide transition-colors ${
                      activeSubcategoryId === sub.id ? 'bg-[#141414] text-[#E4E3E0]' : 'bg-white border-2 border-[#141414]/20 text-[#141414]'
                    }`}
                  >
                    {sub.name}
                  </button>
                ))}
              </div>
            )}

            <div className="flex-1 overflow-y-auto min-h-0 flex flex-col pb-2 divide-y divide-[#141414]/8">
              {(() => {
                if (!selectedCat) return [] as any[];
                const catType = selectedCat.type;
                if (activeSubcategoryId) {
                  const sub = filteredSubcategories.find(s => s.id === activeSubcategoryId);
                  return (sub?.items || []).filter((i: any) => i.visible !== false && !isPlaygroundItem(i)).map((i: any) => ({ ...i, _fromSubcategory: true, _subcategoryName: sub?.name, type: catType }));
                }
                const direct = (selectedCat.items || []).filter((i: any) => i.visible !== false && !isPlaygroundItem(i)).map((i: any) => ({ ...i, type: catType })) as any[];
                const subItems = filteredSubcategories.flatMap(s => s.items.filter((i: any) => i.visible !== false && !isPlaygroundItem(i)).map((i: any) => ({ ...i, _fromSubcategory: true, _subcategoryName: s.name, type: catType })));
                return [...direct, ...subItems];
              })().map((item, idx) => (
                  <button
                    key={item.id}
                    onClick={() => addToCart(item)}
                    className={`w-full px-3 py-2 transition-all flex justify-between items-center active:scale-[0.99] ${
                      idx % 2 === 0 ? 'bg-white' : 'bg-[#F5F4F1]'
                    }`}
                  >
                    <div className="text-left flex-1 min-w-0 mr-3">
                      <p className="font-extrabold text-lg leading-tight tracking-tight">{item.name}</p>
                      {item.ingredients && (
                        <p className="text-base opacity-55 leading-tight truncate">{item.ingredients}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-lg font-extrabold font-mono">R$ {item.price.toFixed(2)}</span>
                      <Plus size={18} className="opacity-40" />
                    </div>
                  </button>
                ))}
            </div>

            {/* Cart bar — inline, no overlap */}
            <AnimatePresence>
              {cart.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 16 }}
                  className="shrink-0 bg-white border-t-2 border-[#141414] rounded-2xl shadow-lg"
                >
                  <div className="p-3 space-y-2">
                    <div className="flex justify-between items-center">
                      <div className="flex items-center space-x-2">
                        <ShoppingBasket size={16} />
                        <span className="font-bold text-sm">{cart.reduce((acc, i) => acc + (i.quantity || 1), 0)} {cart.reduce((acc, i) => acc + (i.quantity || 1), 0) === 1 ? 'item' : 'itens'}</span>
                        {cartObservations && (
                          <span className="text-[10px] bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-bold">Com Obs</span>
                        )}
                      </div>
                      <button
                        onClick={() => setIsCartPopupOpen(true)}
                        className="bg-amber-500 hover:bg-amber-600 active:scale-95 text-white font-black text-sm px-4 py-1.5 rounded-xl transition-all shadow-md"
                      >
                        Ver Itens
                      </button>
                      <span className="text-xl font-bold">R$ {cart.reduce((acc, i) => acc + i.price, 0).toFixed(2)}</span>
                    </div>
                    <div className="flex space-x-2">
                      <button
                        onClick={() => setIsObservationModalOpen(true)}
                        className="px-4 py-2.5 bg-gray-100 text-[#141414] rounded-2xl font-bold text-xs flex items-center justify-center hover:bg-gray-200 transition-colors"
                      >
                        Observação
                      </button>
                      <button
                        onClick={submitOrder}
                        disabled={(isComandaSelected ? comandas : tables).find(t => t.id === selectedId)?.status === 'aguardando_baixa'}
                        className="flex-1 bg-[#141414] text-[#E4E3E0] py-2.5 rounded-2xl font-bold text-base flex items-center justify-center active:scale-95 transition-transform disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        Enviar Pedido <Send size={16} className="ml-2" />
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </main>

        {isFlavorModalOpen && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="bg-[#E4E3E0] rounded-3xl p-6 w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl"
            >
              <div className="flex justify-between items-center mb-6">
                <div>
                  <h3 className="text-xl font-bold">{selectedPizzaItem?.name}</h3>
                  <p className="text-sm opacity-60">
                    {selectionStep === 'crust'
                      ? 'Escolha até 2 bordas'
                      : `Selecione até ${maxFlavors} sabor${maxFlavors > 1 ? 'es (toque 2x para dobrar)' : ''}`}
                  </p>
                </div>
                <button 
                  onClick={() => setIsFlavorModalOpenTracked(false)}
                  className="p-2 hover:bg-black/5 rounded-full transition-colors"
                >
                  <X size={24} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto pr-2 mb-6">
                {selectionStep === 'crust' ? (
                  <div className="space-y-6">
                    <p className="text-xs text-[#141414]/50 font-semibold">Selecione até 2 bordas ({selectedCrusts.length}/2)</p>
                    <div className="grid grid-cols-1 gap-3">
                      {pizzaCrusts.map((crust, idx) => {
                        const isSelected = selectedCrusts.includes(crust);
                        return (
                          <button
                            key={idx}
                            onClick={() => {
                              if (isSelected) {
                                setSelectedCrusts(selectedCrusts.filter(c => c !== crust));
                              } else if (selectedCrusts.length < 2) {
                                setSelectedCrusts([...selectedCrusts, crust]);
                              }
                            }}
                            className={`flex items-center justify-between p-4 rounded-xl border transition-all text-left font-bold ${
                              isSelected
                                ? 'border-[#141414] bg-[#141414] text-[#E4E3E0]'
                                : selectedCrusts.length >= 2 ? 'border-[#141414]/10 opacity-40 cursor-not-allowed' : 'border-[#141414]/10 hover:bg-white'
                            }`}
                          >
                            {crust}
                            {isSelected && (
                              <span className="w-5 h-5 rounded-full bg-white/20 border border-white/40 flex items-center justify-center text-[10px] font-black">✓</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-bold opacity-60 uppercase tracking-wider">Observações da Borda</label>
                      <textarea
                        value={pizzaObservations}
                        onChange={(e) => setPizzaObservations(e.target.value)}
                        placeholder="Ex: Borda bem assada..."
                        className="w-full h-20 p-4 bg-white border border-[#141414]/10 rounded-2xl focus:outline-none focus:border-[#141414] transition-colors text-sm resize-none"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3">
                    {[...pizzaFlavors].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')).map((flavor, idx) => {
                      const flavorCount = selectedFlavors.filter(f => f.name === flavor.name).length;
                      const isSelected = flavorCount > 0;
                      return (
                        <button
                          key={idx}
                          onClick={() => {
                            const totalSelected = selectedFlavors.length;
                            if (isSelected) {
                              // adiciona só se há espaço no total E este sabor ainda não atingiu o limite
                              if (flavorCount < maxFlavors && totalSelected < maxFlavors) {
                                setSelectedFlavors([...selectedFlavors, flavor]);
                              } else {
                                // remove todas as ocorrências deste sabor
                                setSelectedFlavors(selectedFlavors.filter(f => f.name !== flavor.name));
                              }
                            } else if (totalSelected < maxFlavors) {
                              setSelectedFlavors([...selectedFlavors, flavor]);
                            }
                          }}
                          className={`flex items-center justify-between p-4 rounded-xl border transition-all text-left ${
                            isSelected
                              ? 'border-[#141414] bg-[#141414] text-[#E4E3E0]'
                              : 'border-[#141414]/10 hover:bg-white'
                          }`}
                        >
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="font-bold text-sm">{flavor.name}</p>
                              {flavor.price > 0 && (
                                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${isSelected ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-700'}`}>
                                  +R$ {flavor.price.toFixed(2).replace('.', ',')}
                                </span>
                              )}
                            </div>
                            <p className={`text-[10px] uppercase ${isSelected ? 'opacity-70' : 'opacity-50'}`}>
                              {flavor.ingredients}
                            </p>
                          </div>
                          {isSelected && (
                            <span className="ml-3 shrink-0 w-8 h-8 rounded-full bg-white/20 border border-white/40 flex items-center justify-center text-sm font-black">
                              {flavorCount}x
                            </span>
                          )}
                        </button>
                      );
                    })}
                    {guestModeActive && (
                      <div className="space-y-2 mt-4">
                        <label className="text-sm font-bold opacity-60 uppercase tracking-wider">Vincular a Convidado</label>
                        <div className="flex flex-wrap gap-2">
                          <button
                            onClick={() => setSelectedGuestForItem('')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold border-2 transition-all ${!selectedGuestForItem ? 'bg-[#141414] text-white border-[#141414]' : 'border-[#141414]/20 text-[#141414]'}`}
                          >
                            Nenhum
                          </button>
                          {guestList.map(g => (
                            <button
                              key={g}
                              onClick={() => setSelectedGuestForItem(g)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold border-2 transition-all ${selectedGuestForItem === g ? 'bg-indigo-600 text-white border-indigo-600' : 'border-indigo-200 text-indigo-700 bg-indigo-50'}`}
                            >
                              {g}
                            </button>
                          ))}
                        </div>
                        <div className="flex gap-2">
                          <input
                            value={modalNewGuest}
                            onChange={e => setModalNewGuest(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter' && modalNewGuest.trim()) {
                                const name = addGuestToList(modalNewGuest) || modalNewGuest.trim();
                                setSelectedGuestForItem(name);
                                setModalNewGuest('');
                              }
                            }}
                            placeholder="Novo convidado..."
                            className="flex-1 text-xs px-3 py-2 border border-indigo-200 rounded-lg focus:outline-none focus:border-indigo-500 bg-indigo-50"
                          />
                          <button
                            onClick={() => {
                              if (!modalNewGuest.trim()) return;
                              const name = addGuestToList(modalNewGuest) || modalNewGuest.trim();
                              setSelectedGuestForItem(name);
                              setModalNewGuest('');
                            }}
                            className="bg-indigo-600 text-white px-3 py-2 rounded-lg text-xs font-bold hover:bg-indigo-700 transition-colors flex items-center gap-1"
                          >
                            <UserPlus size={13} /> Adicionar
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {selectionStep === 'flavors' && (
                <div className="mb-3">
                  {isFlavorObsOpen ? (
                    <div className="bg-white rounded-2xl border border-[#141414]/10 p-3">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-bold opacity-50 uppercase tracking-wider">Obs. dos Sabores</span>
                        <button onClick={() => setIsFlavorObsOpen(false)} className="text-xs opacity-40 hover:opacity-70">✕</button>
                      </div>
                      <textarea
                        autoFocus
                        value={flavorObservations}
                        onChange={e => setFlavorObservations(e.target.value)}
                        placeholder="Ex: Sem cebola, mais molho..."
                        rows={2}
                        className="w-full p-2 bg-[#F5F4F1] rounded-xl border border-[#141414]/10 focus:outline-none focus:border-[#141414] transition-colors text-sm resize-none"
                      />
                    </div>
                  ) : (
                    <button
                      onClick={() => setIsFlavorObsOpen(true)}
                      className="w-full py-2.5 rounded-2xl border border-dashed border-[#141414]/20 text-sm text-[#141414]/50 hover:border-[#141414]/40 hover:text-[#141414]/70 transition-all flex items-center justify-center gap-2"
                    >
                      <span className="text-base leading-none">＋</span>
                      {flavorObservations ? `Obs: ${flavorObservations.slice(0, 30)}${flavorObservations.length > 30 ? '…' : ''}` : 'Adicionar observação'}
                    </button>
                  )}
                </div>
              )}
              <div className="flex space-x-3">
                {selectionStep === 'flavors' && pizzaHasBorder && (
                  <button
                    onClick={() => setSelectionStep('crust')}
                    className="flex-1 py-4 rounded-2xl border border-[#141414] font-bold hover:bg-black/5 transition-colors"
                  >
                    Voltar
                  </button>
                )}
                <button
                  onClick={selectionStep === 'crust' ? () => setSelectionStep('flavors') : confirmFlavorSelection}
                  disabled={(selectionStep === 'flavors' && selectedFlavors.length === 0) || (selectionStep === 'crust' && selectedCrusts.length === 0)}
                  className="flex-1 py-4 rounded-2xl bg-[#141414] text-[#E4E3E0] font-bold hover:bg-black/90 transition-colors disabled:opacity-50"
                >
                  {selectionStep === 'crust'
                    ? 'Próximo'
                    : `Confirmar (${selectedFlavors.length}/${maxFlavors})`}
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {/* Quantity Modal */}
        <AnimatePresence>
          {isQuantityModalOpen && (
            <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[110] p-4">
              <motion.div 
                initial={{ scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.9, opacity: 0 }}
                className="bg-white rounded-3xl p-8 w-full max-w-sm shadow-2xl border-2 border-[#141414] space-y-6"
              >
                <div className="text-center">
                  <h3 className="text-2xl font-bold mb-1">{selectedQuantityItem?.name}</h3>
                  <p className="text-sm opacity-50 uppercase tracking-widest">Selecione a quantidade</p>
                </div>

                <div className="flex items-center justify-center space-x-8">
                  <button 
                    onClick={() => setItemQuantity(Math.max(1, itemQuantity - 1))}
                    className="w-12 h-12 rounded-full border-2 border-[#141414] flex items-center justify-center text-2xl font-bold hover:bg-gray-50 transition-colors"
                  >
                    -
                  </button>
                  <span className="text-4xl font-bold w-12 text-center">{itemQuantity}</span>
                  <button 
                    onClick={() => setItemQuantity(itemQuantity + 1)}
                    className="w-12 h-12 rounded-full border-2 border-[#141414] flex items-center justify-center text-2xl font-bold hover:bg-gray-50 transition-colors"
                  >
                    +
                  </button>
                </div>

                {(selectedQuantityItem?.type === 'bebidas' || (menu.find(c => c.items?.some((i:any) => i.id === selectedQuantityItem?.id))?.type === 'bebidas')) ? (
                  <div className="space-y-3">
                    {/* Configurador de copo */}
                    <div className="bg-gray-50 rounded-2xl p-3 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold">Copos</span>
                        <div className="flex items-center gap-3">
                          <button
                            onClick={() => setDrinkCups(Math.max(1, drinkCups - 1))}
                            className="w-8 h-8 rounded-full border-2 border-[#141414] flex items-center justify-center font-bold text-lg hover:bg-gray-100 transition-colors"
                          >-</button>
                          <span className="text-lg font-bold w-6 text-center">{drinkCups}</span>
                          <button
                            onClick={() => setDrinkCups(drinkCups + 1)}
                            className="w-8 h-8 rounded-full border-2 border-[#141414] flex items-center justify-center font-bold text-lg hover:bg-gray-100 transition-colors"
                          >+</button>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => setDrinkIce(!drinkIce)}
                          className={`flex-1 py-2 rounded-xl border-2 font-bold text-sm transition-all ${drinkIce ? 'bg-[#141414] text-[#E4E3E0] border-[#141414]' : 'border-[#141414]/20 text-[#141414]/60'}`}
                        >🧊 Gelo</button>
                        <button
                          onClick={() => setDrinkLemon(!drinkLemon)}
                          className={`flex-1 py-2 rounded-xl border-2 font-bold text-sm transition-all ${drinkLemon ? 'bg-[#141414] text-[#E4E3E0] border-[#141414]' : 'border-[#141414]/20 text-[#141414]/60'}`}
                        >🍋 Limão</button>
                        <button
                          onClick={() => {
                            const id = Math.random().toString(36).substr(2, 6);
                            setDrinkServings(prev => [...prev, { id, cups: drinkCups, ice: drinkIce, lemon: drinkLemon }]);
                            setDrinkCups(1);
                            setDrinkIce(false);
                            setDrinkLemon(false);
                          }}
                          className="px-4 py-2 rounded-xl bg-[#141414] text-[#E4E3E0] font-bold text-sm transition-all hover:bg-black/80"
                        >OK</button>
                      </div>
                    </div>

                    {/* Servings gravados */}
                    {drinkServings.length > 0 && (
                      <div className="space-y-2">
                        {drinkServings.map(s => {
                          const opts = [s.ice ? 'Gelo' : '', s.lemon ? 'Limão' : ''].filter(Boolean).join(' + ');
                          return (
                            <div key={s.id} className="flex items-center justify-between bg-white border border-[#141414]/10 rounded-xl px-3 py-2">
                              <span className="text-sm font-bold">
                                {s.cups} copo{s.cups !== 1 ? 's' : ''}{opts ? ` · ${opts}` : ''}
                              </span>
                              <button
                                onClick={() => setDrinkServings(prev => prev.filter(x => x.id !== s.id))}
                                className="text-[#141414]/30 hover:text-red-500 transition-colors ml-3"
                              >✕</button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <button
                      onClick={() => setDrinkWithOrder(!drinkWithOrder)}
                      className={`w-full py-2.5 rounded-2xl border-2 font-bold text-sm transition-all ${drinkWithOrder ? 'bg-[#141414] text-[#E4E3E0] border-[#141414]' : 'border-[#141414]/20 text-[#141414]/60'}`}
                    >🍽️ Junto com pedido</button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {(() => {
                      const selCat = menu.find((c: any) =>
                        c.items?.some((i: any) => i.id === selectedQuantityItem?.id || i.name === selectedQuantityItem?.name) ||
                        (c.subcategories || []).some((s: any) => s.items?.some((i: any) => i.id === selectedQuantityItem?.id || i.name === selectedQuantityItem?.name))
                      );
                      if (!selCat?.mostrarOpcionalMilhoCebola) return null;
                      return (
                        <div className="space-y-2">
                          <label className="text-[10px] uppercase font-bold opacity-40 block px-1">Ingredientes</label>
                          <div className="flex flex-col gap-2">
                            {(['Sem milho', 'Sem ervilha', 'Sem cebola'] as const).map(opt => (
                              <label key={opt} className="flex items-center gap-2.5 cursor-pointer">
                                <input type="checkbox" className="w-4 h-4 accent-[#141414]" checked={lancheSemOpcoes.includes(opt)} onChange={e => setLancheSemOpcoes(prev => e.target.checked ? [...prev, opt] : prev.filter(x => x !== opt))} />
                                <span className="text-sm font-semibold">{opt}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      );
                    })()}
                    <div className="space-y-2">
                      <label className="text-[10px] uppercase font-bold opacity-40 block px-1">Observações</label>
                      <textarea
                        value={itemObservations}
                        onChange={(e) => setItemObservations(e.target.value)}
                        placeholder="Ex: Sem cebola..."
                        className="w-full p-4 bg-gray-50 border border-[#141414]/10 rounded-2xl focus:outline-none focus:border-[#141414] transition-colors text-sm resize-none"
                        rows={2}
                      />
                    </div>
                  </div>
                )}

                {/* Adicionais section */}
                {(() => {
                  const selCat = menu.find((c: any) =>
                    c.items?.some((i: any) => i.id === selectedQuantityItem?.id || i.name === selectedQuantityItem?.name) ||
                    (c.subcategories || []).some((s: any) => s.items?.some((i: any) => i.id === selectedQuantityItem?.id || i.name === selectedQuantityItem?.name))
                  );
                  const adSubs = (selCat?.subcategories || []).filter((s: any) => s.isAdicional && (s.items?.length ?? 0) > 0);
                  if (adSubs.length === 0) return null;
                  const allAdItems = adSubs.flatMap((s: any) => s.items || []);
                  return (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => setAdicionaisExpanded(v => !v)}
                        className={`w-full flex items-center justify-between py-2.5 px-4 rounded-2xl border-2 font-bold text-sm transition-all ${adicionaisExpanded || selectedAdicionais.length > 0 ? 'bg-orange-500 text-white border-orange-500' : 'border-orange-200 text-orange-700 bg-orange-50'}`}
                      >
                        <span>Adicionais{selectedAdicionais.length > 0 ? ` (${selectedAdicionais.length})` : ''}</span>
                        <span className="text-xs">{adicionaisExpanded ? '▲' : '▼'}</span>
                      </button>
                      {adicionaisExpanded && (
                        <div className="bg-orange-50 border border-orange-200 rounded-2xl p-3 space-y-2">
                          {allAdItems.map((adItem: any) => {
                            const sel = selectedAdicionais.some(a => a.name === adItem.name);
                            return (
                              <label key={adItem.id || adItem.name} className="flex items-center justify-between cursor-pointer gap-2">
                                <div className="flex items-center gap-2.5">
                                  <input
                                    type="checkbox"
                                    checked={sel}
                                    onChange={e => setSelectedAdicionais(prev =>
                                      e.target.checked
                                        ? [...prev, { name: adItem.name, price: adItem.price }]
                                        : prev.filter(a => a.name !== adItem.name)
                                    )}
                                    className="w-4 h-4 accent-orange-500 shrink-0"
                                  />
                                  <span className="text-sm font-semibold">{adItem.name}</span>
                                </div>
                                <span className="text-sm font-bold text-orange-600 shrink-0">+R$ {adItem.price.toFixed(2)}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {guestModeActive && (
                  <div className="space-y-2">
                    <label className="text-[10px] uppercase font-bold opacity-40 block px-1">Vincular a Convidado</label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => setSelectedGuestForItem('')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border-2 transition-all ${!selectedGuestForItem ? 'bg-[#141414] text-white border-[#141414]' : 'border-[#141414]/20 text-[#141414]'}`}
                      >
                        Nenhum
                      </button>
                      {guestList.map(g => (
                        <button
                          key={g}
                          onClick={() => setSelectedGuestForItem(g)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border-2 transition-all ${selectedGuestForItem === g ? 'bg-indigo-600 text-white border-indigo-600' : 'border-indigo-200 text-indigo-700 bg-indigo-50'}`}
                        >
                          {g}
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-2 pt-1">
                      <input
                        value={modalNewGuest}
                        onChange={e => setModalNewGuest(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter' && modalNewGuest.trim()) {
                            const name = addGuestToList(modalNewGuest) || modalNewGuest.trim();
                            setSelectedGuestForItem(name);
                            setModalNewGuest('');
                          }
                        }}
                        placeholder="Novo convidado..."
                        className="flex-1 text-xs px-3 py-2 border border-indigo-200 rounded-lg focus:outline-none focus:border-indigo-500 bg-indigo-50"
                      />
                      <button
                        onClick={() => {
                          if (!modalNewGuest.trim()) return;
                          const name = addGuestToList(modalNewGuest) || modalNewGuest.trim();
                          setSelectedGuestForItem(name);
                          setModalNewGuest('');
                        }}
                        className="bg-indigo-600 text-white px-3 py-2 rounded-lg text-xs font-bold hover:bg-indigo-700 transition-colors flex items-center gap-1"
                      >
                        <UserPlus size={13} /> Adicionar
                      </button>
                    </div>
                  </div>
                )}

                <div className="pt-4 border-t border-[#141414]/10">
                  <div className="flex justify-between items-center mb-6">
                    <span className="text-sm font-bold opacity-50 uppercase">Total do Item</span>
                    <span className="text-2xl font-bold">R$ {(((selectedQuantityItem?.price || 0) + selectedAdicionais.reduce((s, a) => s + a.price, 0)) * itemQuantity).toFixed(2)}</span>
                  </div>
                  <div className="flex space-x-3">
                    <button
                      onClick={() => {
                        setIsQuantityModalOpenTracked(false);
                        setSelectedQuantityItem(null);
                        setSelectedAdicionais([]);
                        setAdicionaisExpanded(false);
                      }}
                      className="flex-1 py-4 rounded-2xl border border-[#141414] font-bold hover:bg-black/5 transition-colors"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={confirmQuantitySelection}
                      className="flex-1 py-4 rounded-2xl bg-[#141414] text-[#E4E3E0] font-bold hover:bg-black/90 transition-colors"
                    >
                      Adicionar
                    </button>
                  </div>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>


      {/* Cart Popup */}
      <AnimatePresence>
        {isCartPopupOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 backdrop-blur-sm p-4"
            onClick={() => setIsCartPopupOpen(false)}
          >
            <motion.div
              initial={{ y: 60, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 60, opacity: 0 }}
              onClick={e => e.stopPropagation()}
              className="w-full max-w-md bg-white rounded-3xl shadow-2xl border-2 border-[#141414] overflow-hidden"
            >
              <div className="bg-[#141414] px-5 py-4 flex items-center gap-3">
                <button
                  onClick={() => setIsCartPopupOpen(false)}
                  className="flex items-center gap-1.5 bg-white/15 hover:bg-white/25 active:scale-95 text-white font-black text-sm px-4 py-2 rounded-xl transition-all"
                >
                  <ChevronLeft size={16} /> Voltar
                </button>
                <h3 className="font-serif italic text-xl text-white flex-1 text-center pr-16">Itens a Enviar</h3>
              </div>
              <div className="max-h-72 overflow-y-auto">
                {cart.map((item, idx) => (
                  <div key={idx} className={`px-5 py-3 ${idx % 2 === 0 ? 'bg-white' : 'bg-gray-50'}`}>
                    <div className="flex justify-between items-center">
                      <span className="flex-1 pr-3 font-bold text-sm">
                        {item.quantity && item.quantity > 1 ? `${item.quantity}x ` : ''}{item.name}
                      </span>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono font-bold text-sm">R$ {item.price.toFixed(2)}</span>
                        <button
                          onClick={() => { setCart(cart.filter((_, i) => i !== idx)); if (cart.length === 1) setIsCartPopupOpen(false); }}
                          className="text-red-400 hover:text-red-600 transition-colors"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </div>
                    {/* Adicionais chips */}
                    {(item as any).adicionais?.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1 items-center">
                        {(item as any).adicionais.map((ad: any) => (
                          <span key={ad.name} className="inline-flex items-center gap-1 bg-orange-100 text-orange-700 text-[10px] font-bold px-2 py-0.5 rounded-full">
                            {ad.name} +R${ad.price.toFixed(2)}
                            <button
                              onClick={() => setCart(prev => prev.map((ci, i) => {
                                if (i !== idx) return ci;
                                const qty = ci.quantity || 1;
                                const newAds = (ci as any).adicionais?.filter((a: any) => a.name !== ad.name);
                                return { ...ci, price: ci.price - ad.price * qty, adicionais: newAds?.length ? newAds : undefined };
                              }))}
                              className="text-orange-500 hover:text-red-500 transition-colors"
                            >
                              <X size={9} />
                            </button>
                          </span>
                        ))}
                        <button
                          onClick={() => { setCartAdModalSelected((item as any).adicionais || []); setCartAdModalIdx(idx); }}
                          className="inline-flex items-center gap-0.5 bg-orange-500 text-white text-[10px] font-bold px-2 py-0.5 rounded-full hover:bg-orange-600 transition-colors"
                        >
                          <Plus size={9} /> mais
                        </button>
                      </div>
                    )}
                    {/* Botão adicionar adicionais quando item ainda não tem */}
                    {!(item as any).adicionais?.length && (() => {
                      const cat = menu.find((c: any) =>
                        c.items?.some((i: any) => i.id === item.menuItemId || i.name === item.name) ||
                        (c.subcategories || []).some((s: any) => s.items?.some((i: any) => i.id === item.menuItemId || i.name === item.name))
                      );
                      const hasAds = (cat?.subcategories || []).some((s: any) => s.isAdicional && (s.items?.length ?? 0) > 0);
                      if (!hasAds) return null;
                      return (
                        <button
                          onClick={() => { setCartAdModalSelected([]); setCartAdModalIdx(idx); }}
                          className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-orange-600 bg-orange-50 hover:bg-orange-100 px-2 py-0.5 rounded-full transition-colors"
                        >
                          <Plus size={9} /> Adicionais
                        </button>
                      );
                    })()}
                  </div>
                ))}
              </div>
              <div className="px-5 py-4 border-t-2 border-[#141414]/10 flex justify-between items-center bg-gray-50">
                <span className="text-xs font-bold uppercase tracking-widest opacity-50">Total</span>
                <span className="text-2xl font-bold">R$ {cart.reduce((acc, i) => acc + i.price, 0).toFixed(2)}</span>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Cart Adicionais Edit Modal */}
      <AnimatePresence>
        {cartAdModalIdx !== null && (() => {
          const cartItem = cart[cartAdModalIdx];
          if (!cartItem) return null;
          const cat = menu.find((c: any) =>
            c.items?.some((i: any) => i.id === cartItem.menuItemId || i.name === cartItem.name) ||
            (c.subcategories || []).some((s: any) => s.items?.some((i: any) => i.id === cartItem.menuItemId || i.name === cartItem.name))
          );
          const adSubs = (cat?.subcategories || []).filter((s: any) => s.isAdicional && (s.items?.length ?? 0) > 0);
          const allAdItems = adSubs.flatMap((s: any) => s.items || []);
          return (
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/50"
              onClick={() => setCartAdModalIdx(null)}
            >
              <motion.div
                initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }}
                onClick={e => e.stopPropagation()}
                className="bg-white rounded-3xl p-6 w-full max-w-sm shadow-2xl border-2 border-orange-200 space-y-4"
              >
                <div className="flex justify-between items-center">
                  <h3 className="font-bold text-base">Adicionais — {cartItem.name}</h3>
                  <button onClick={() => setCartAdModalIdx(null)} className="opacity-50 hover:opacity-100"><X size={18} /></button>
                </div>
                <div className="space-y-2">
                  {allAdItems.map((adItem: any) => {
                    const sel = cartAdModalSelected.some(a => a.name === adItem.name);
                    return (
                      <label key={adItem.id || adItem.name} className="flex items-center justify-between cursor-pointer gap-2 py-1">
                        <div className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={sel}
                            onChange={e => setCartAdModalSelected(prev =>
                              e.target.checked
                                ? [...prev, { name: adItem.name, price: adItem.price }]
                                : prev.filter(a => a.name !== adItem.name)
                            )}
                            className="w-4 h-4 accent-orange-500 shrink-0"
                          />
                          <span className="text-sm font-semibold">{adItem.name}</span>
                        </div>
                        <span className="text-sm font-bold text-orange-600 shrink-0">+R$ {adItem.price.toFixed(2)}</span>
                      </label>
                    );
                  })}
                </div>
                <div className="flex gap-3 pt-2">
                  <button
                    onClick={() => setCartAdModalIdx(null)}
                    className="flex-1 py-3 rounded-2xl border border-[#141414] font-bold text-sm"
                  >Cancelar</button>
                  <button
                    onClick={() => {
                      setCart(prev => prev.map((ci, i) => {
                        if (i !== cartAdModalIdx) return ci;
                        const qty = ci.quantity || 1;
                        const oldAds: { name: string; price: number }[] = (ci as any).adicionais || [];
                        const oldTotal = oldAds.reduce((s, a) => s + a.price, 0);
                        const newTotal = cartAdModalSelected.reduce((s, a) => s + a.price, 0);
                        const baseUnitPrice = ci.price / qty - oldTotal;
                        return {
                          ...ci,
                          price: (baseUnitPrice + newTotal) * qty,
                          adicionais: cartAdModalSelected.length > 0 ? cartAdModalSelected : undefined,
                        };
                      }));
                      setCartAdModalIdx(null);
                    }}
                    className="flex-1 py-3 rounded-2xl bg-orange-500 text-white font-bold text-sm hover:bg-orange-600 transition-colors"
                  >Confirmar</button>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Observation Modal */}
      <AnimatePresence>
        {isObservationModalOpen && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-black/50 backdrop-blur-sm"
          >
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-white w-full max-w-sm rounded-3xl p-6 shadow-2xl space-y-4"
            >
              <div className="flex justify-between items-center">
                <h3 className="font-serif italic text-xl">Adicionar Observação</h3>
                <button onClick={() => setIsObservationModalOpen(false)} className="opacity-50">
                  <X size={20} />
                </button>
              </div>
              <textarea 
                value={cartObservations}
                onChange={(e) => setCartObservations(e.target.value)}
                placeholder="Ex: Sem cebola, bem passado..."
                className="w-full h-32 p-4 bg-gray-50 border border-[#141414]/10 rounded-2xl focus:outline-none focus:border-[#141414] transition-colors text-sm resize-none"
                autoFocus
              />
              <div className="flex space-x-2">
                <button 
                  onClick={() => {
                    setCartObservations('');
                    setIsObservationModalOpen(false);
                  }}
                  className="flex-1 py-3 rounded-xl font-bold text-sm border border-[#141414]/10"
                >
                  Limpar
                </button>
                <button 
                  onClick={() => setIsObservationModalOpen(false)}
                  className="flex-1 bg-[#141414] text-[#E4E3E0] py-3 rounded-xl font-bold text-sm"
                >
                  OK
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Payment Modal */}
      {currentOrder && (
        <PaymentModal
          isOpen={isPaymentModalOpen}
          onClose={closePaymentModal}
          order={currentOrder}
          onPaymentComplete={handlePaymentComplete}
          onApplyDiscount={handleApplyDiscount}
          infiniteTapEnabled={pizzariaConfig?.infiniteTapEnabled ?? false}
          infiniteTapHandle={pizzariaConfig?.infiniteTapHandle}
          infiniteTapDocument={pizzariaConfig?.infiniteTapDocument}
          pixEnabled={pizzariaConfig?.pixEnabled ?? false}
          pixHandle={pizzariaConfig?.infiniteTapHandle}
          pixApiKey={pizzariaConfig?.pixApiKey}
          tenantId={tenantId}
          stoneConnectEnabled={pizzariaConfig?.stoneConnectEnabled ?? false}
          paymentDisplayMode={pizzariaConfig?.paymentDisplayMode || 'all'}
          canMutate={() => canSubmitOrder()}
          canMutateMessage="Aguarde a conexão do garçom sincronizar antes de enviar para a Stone."
        />
      )}

      {/* Bluetooth Printer Modal */}
      <AnimatePresence>
        {btModalOpen && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[500] flex items-end justify-center bg-black/50 backdrop-blur-sm p-4"
            onClick={() => setBtModalOpenTracked(false)}
          >
            <motion.div
              initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 60, opacity: 0 }}
              transition={{ type: 'spring', damping: 28 }}
              onClick={e => e.stopPropagation()}
              className="bg-white rounded-3xl w-full max-w-sm p-6 space-y-5"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Bluetooth size={18} className="text-blue-500" />
                  <h2 className="font-bold text-base">Impressora Bluetooth</h2>
                </div>
                <button onClick={() => setBtModalOpenTracked(false)} className="p-1.5 hover:bg-gray-100 rounded-full"><X size={16} /></button>
              </div>

              {!isBTAvailable() ? (
                <p className="text-sm text-red-500 bg-red-50 rounded-xl p-3">Web Bluetooth não disponível neste dispositivo ou browser. Use Chrome/Edge no Android ou desktop.</p>
              ) : (
                <>
                  {/* Status */}
                  <div className={`flex items-center gap-3 rounded-2xl p-3 ${btConnected ? 'bg-blue-50 border border-blue-200' : 'bg-gray-50 border border-gray-200'}`}>
                    <div className={`w-2.5 h-2.5 rounded-full shrink-0 ${btConnected ? 'bg-blue-500 animate-pulse' : 'bg-gray-300'}`} />
                    <div className="flex-1 min-w-0">
                      <p className="text-[10px] font-black uppercase tracking-wider opacity-50">Status</p>
                      <p className="text-sm font-bold truncate">{btConnected ? btDevice?.name || 'Conectado' : btDevice?.name ? `${btDevice.name} (desconectado)` : 'Nenhuma impressora'}</p>
                    </div>
                  </div>

                  {/* Connect / Reconnect / Disconnect */}
                  <div className="flex flex-col gap-2">
                    {!btConnected ? (
                      <>
                        <button
                          onClick={handleBtConnect}
                          disabled={btConnecting}
                          className="w-full py-3 bg-blue-600 text-white rounded-2xl font-bold text-sm flex items-center justify-center gap-2 active:scale-95 transition-transform disabled:opacity-50"
                        >
                          {btConnecting ? <BluetoothSearching size={16} className="animate-pulse" /> : <Bluetooth size={16} />}
                          {btConnecting ? 'Procurando...' : 'Selecionar Impressora'}
                        </button>
                        {btDevice && (
                          <button
                            onClick={handleBtReconnect}
                            disabled={btConnecting}
                            className="w-full py-2.5 border border-blue-300 text-blue-600 rounded-2xl font-bold text-sm disabled:opacity-50"
                          >
                            Reconectar "{btDevice.name}"
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        onClick={handleBtDisconnect}
                        className="w-full py-2.5 border border-red-200 text-red-500 rounded-2xl font-bold text-sm"
                      >
                        Desconectar
                      </button>
                    )}
                  </div>

                  {/* Auto-print toggle */}
                  <div className="flex items-center justify-between rounded-2xl border border-gray-200 px-4 py-3">
                    <div>
                      <p className="text-sm font-bold">Impressão automática</p>
                      <p className="text-[10px] opacity-50 leading-tight">Imprime ao enviar pedido e ao registrar pagamento</p>
                    </div>
                    <button
                      onClick={() => {
                        const next = !btAutoPrint;
                        setBtAutoPrint(next);
                        try { localStorage.setItem('bt_auto_print', String(next)); } catch {}
                      }}
                      className={`relative h-6 w-11 rounded-full transition-colors shrink-0 ml-3 ${btAutoPrint ? 'bg-blue-500' : 'bg-gray-200'}`}
                    >
                      <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${btAutoPrint ? 'translate-x-5' : ''}`} />
                    </button>
                  </div>

                  {/* Manual print buttons */}
                  {btConnected && currentOrder && (
                    <div className="flex gap-2">
                      <button onClick={() => { printOrder(currentOrder); setBtModalOpenTracked(false); }} disabled={btPrinting} className="flex-1 py-2.5 bg-blue-600 text-white rounded-2xl font-bold text-xs uppercase disabled:opacity-50">Pedido</button>
                      <button onClick={() => { printReceipt(currentOrder); setBtModalOpenTracked(false); }} disabled={btPrinting} className="flex-1 py-2.5 bg-indigo-600 text-white rounded-2xl font-bold text-xs uppercase disabled:opacity-50">Comprovante</button>
                    </div>
                  )}

                  <p className="text-[9px] opacity-40 text-center leading-relaxed">
                    Requer impressora BLE (Bluetooth Low Energy). Funciona em Chrome/Edge. Safari iOS não suporta Web Bluetooth.
                  </p>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
