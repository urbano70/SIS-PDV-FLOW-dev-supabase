import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { PizzaItem, Order } from '../types';
import { X, ArrowLeft, Check, CreditCard, Banknote, QrCode, Wallet, Users, Smartphone } from 'lucide-react';
import { buildInfiniteTapUrl, openInfiniteTap, toBRL } from '../lib/infinitetap';
import { createPixCharge } from '../lib/infinitepay-pix';
import { useDeepLink } from '../hooks/useDeepLink';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'sonner';
import { createOrderRequestId } from '../lib/order-command';
import { QRCodeSVG } from 'qrcode.react';
import socket from '../lib/socket';
import StonePaymentPanel from './StonePaymentPanel';

interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  order: Order;
  onPaymentComplete: (selectedItems: Record<string, number>, partialAmount?: number, paymentMethod?: string, payerName?: string, requestId?: string) => Promise<boolean | void> | boolean | void;
  onApplyDiscount: (orderId: number | string, itemId: string | null, discount: number, discountType: 'percentage' | 'value') => void;
  infiniteTapEnabled?: boolean;
  infiniteTapHandle?: string;
  infiniteTapDocument?: string;
  pixEnabled?: boolean;
  pixHandle?: string;
  pixApiKey?: string;
  tenantId?: string;
  stoneConnectEnabled?: boolean;
  paymentDisplayMode?: 'all' | 'cash_stone';
  canMutate?: () => boolean;
  canMutateMessage?: string;
}

type PaymentMethod = 'Crédito' | 'Débito' | 'PIX' | 'Dinheiro' | 'InfiniteTap';

interface PaymentState {
  method: PaymentMethod;
  enabled: boolean;
  amount: number;
  received?: number;
}

export default function PaymentModal({ isOpen, onClose, order, onPaymentComplete, onApplyDiscount, infiniteTapEnabled, infiniteTapHandle, infiniteTapDocument, pixEnabled, pixHandle, pixApiKey, tenantId = 'default', stoneConnectEnabled = false, paymentDisplayMode = 'all', canMutate = () => false, canMutateMessage }: PaymentModalProps) {
  const showPaymentMethods = paymentDisplayMode !== 'cash_stone';
  const PAYMENT_METHODS: PaymentMethod[] = showPaymentMethods
    ? ['Crédito', 'Débito', 'PIX', 'Dinheiro']
    : ['Dinheiro'];
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });
  const stoneBeforeCloseRef = useRef<(() => Promise<boolean>) | null>(null);

  // O webhook é aplicado no servidor antes de o evento ser emitido. O
  // Dashboard já reage a ele, mas o modal precisa fechar por conta própria;
  // caso contrário, fica aberto mesmo com a mesa já liberada. Pagamentos
  // parciais não fecham o modal porque paymentFinalized permanece falso.
  useEffect(() => {
    if (!isOpen || !stoneConnectEnabled) return;
    const handler = (data: any) => {
      if (String(data?.orderId) !== String(order.id)) return;
      if (String(data?.status || '').toUpperCase() !== 'PAID' || data.paymentFinalized !== true) return;
      setStonePaymentSettled(true);
      setErrorMessage(null);
      onCloseRef.current();
    };
    socket.on('stone_payment_updated', handler);
    return () => { socket.off('stone_payment_updated', handler); };
  }, [isOpen, order.id, stoneConnectEnabled]);

  const confirmPopupRef = useRef<HTMLDivElement>(null);
  const dinheiroCardRef = useRef<HTMLDivElement>(null);
  const finalizarBtnRef = useRef<HTMLButtonElement>(null);
  const pagarAgoraBtnRef = useRef<HTMLButtonElement>(null);
  const simBtnRef = useRef<HTMLButtonElement>(null);
  const naoBtnRef = useRef<HTMLButtonElement>(null);
  const [kbdMethodIdx, setKbdMethodIdx] = useState(0);
  const [step, setStep] = useState<'selection' | 'methods'>('selection');
  const [selectedItems, setSelectedItems] = useState<Record<string, number>>({});
  const [isConfirming, setIsConfirming] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [stonePaymentSettled, setStonePaymentSettled] = useState(false);
  const isSubmittingRef = useRef(false);
  const paymentRequestIdRef = useRef<string | null>(null);
  const paymentIntentRef = useRef<string | null>(null);
  const currentOrderIdRef = useRef(String(order.id));
  useEffect(() => { currentOrderIdRef.current = String(order.id); }, [order.id]);

  const requestClose = () => {
    if (isSubmittingRef.current) return;
    const closeStone = stoneBeforeCloseRef.current;
    if (closeStone) {
      void closeStone().then(canClose => { if (canClose) onCloseRef.current(); });
      return;
    }
    onCloseRef.current();
  };

  // Dismiss mobile keyboard when confirmation popup appears by focusing a non-input element
  // (must be declared AFTER isConfirming useState to avoid TDZ error)
  useEffect(() => {
    if (isConfirming) {
      (document.activeElement as HTMLElement)?.blur();
      setTimeout(() => { confirmPopupRef.current?.focus(); simBtnRef.current?.focus(); }, 50);
    }
  }, [isConfirming]);

  // Focus "Pagar Agora" when modal opens at selection step
  useEffect(() => {
    if (isOpen && step === 'selection') {
      setTimeout(() => pagarAgoraBtnRef.current?.focus(), 100);
    }
  }, [isOpen, step]);

  // Focus first payment method when moving to methods step
  useEffect(() => {
    if (step === 'methods') {
      setKbdMethodIdx(0);
    }
  }, [step]);

  useEffect(() => {
    const update = () => {
      const keyboardH = Math.max(0, window.innerHeight - (window.visualViewport?.height ?? window.innerHeight));
      document.documentElement.style.setProperty('--keyboard-height', `${keyboardH}px`);
    };
    update();
    window.visualViewport?.addEventListener('resize', update);
    window.addEventListener('resize', update);
    return () => {
      window.visualViewport?.removeEventListener('resize', update);
      window.removeEventListener('resize', update);
      document.documentElement.style.removeProperty('--keyboard-height');
    };
  }, []);

  const [isQuantitySelectOpen, setIsQuantitySelectOpen] = useState(false);
  const [itemToSelectQuantity, setItemToSelectQuantity] = useState<PizzaItem | null>(null);
  const [tempQuantity, setTempQuantity] = useState(1);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [isDiscountModalOpen, setIsDiscountModalOpen] = useState(false);
  const [discountTarget, setDiscountTarget] = useState<{ itemId: string | null, name: string } | null>(null);
  const [discountValue, setDiscountValue] = useState(0);
  const [discountType, setDiscountType] = useState<'percentage' | 'value'>('percentage');

  const [payments, setPayments] = useState<Record<PaymentMethod, PaymentState>>({
    'Crédito': { method: 'Crédito', enabled: false, amount: 0 },
    'Débito': { method: 'Débito', enabled: false, amount: 0 },
    'PIX': { method: 'PIX', enabled: false, amount: 0 },
    'Dinheiro': { method: 'Dinheiro', enabled: false, amount: 0, received: 0 },
  });

  const [isCashModalOpen, setIsCashModalOpen] = useState(false);
  const [cashReceivedStr, setCashReceivedStr] = useState('');
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [guestFilter, setGuestFilter] = useState<string>('');

  const [isSplitModalOpen, setIsSplitModalOpen] = useState(false);
  const [splitPeople, setSplitPeople] = useState(2);
  const [splitCustomAmount, setSplitCustomAmount] = useState(0);

  useEffect(() => {
    if (isSplitModalOpen) {
      setSplitCustomAmount(0);
      setSplitPeople(2);
    }
  }, [isSplitModalOpen]);

  const [isSplitPayment, setIsSplitPayment] = useState(false);
  const [splitAmount, setSplitAmount] = useState(0);
  const [payerName, setPayerName] = useState('');
  const [infiniteTapStep, setInfiniteTapStep] = useState<'idle' | 'waiting' | 'confirmed'>('idle');
  const [infiniteTapResult, setInfiniteTapResult] = useState<{ nsu?: string; aut?: string; cardBrand?: string } | null>(null);

  const [pixStep, setPixStep] = useState<'idle' | 'loading' | 'waiting' | 'confirmed'>('idle');
  const [pixChargeUrl, setPixChargeUrl] = useState<string | null>(null);
  const pixOrderIdRef = useRef<string | null>(null);

  // Only 'partial' payments need deduction — 'items' payments already mark items as paid: true,
  // removing them from activeItems, so subtracting their amount again would double-count.
  const existingPartialPaid = useMemo(() =>
    (order.paymentLog || []).filter(p => p.type === 'partial' && p.guestItemsReconciled !== true).reduce((acc, p) => acc + p.amount, 0),
    [order.paymentLog]
  );

  const activeItems = useMemo(() =>
    order.items.filter(i => !i.removed && !i.paid),
    [order.items]
  );

  const calculateItemPrice = useCallback((item: PizzaItem) => {
    let price = item.price;
    if (item.discount) {
      if (item.discountType === 'percentage') {
        price = price * (1 - item.discount / 100);
      } else {
        price = Math.max(0, price - item.discount);
      }
    }
    return price;
  }, []);

  const applyOrderDiscount = useCallback((total: number) => {
    if (order.discount) {
      if (order.discountType === 'percentage') {
        return total * (1 - order.discount / 100);
      } else {
        return Math.max(0, total - order.discount);
      }
    }
    return total;
  }, [order.discount, order.discountType]);

  const orderTotal = useMemo(() =>
    activeItems.reduce((acc, i) => acc + calculateItemPrice(i), 0),
    [activeItems, calculateItemPrice]
  );

  const finalOrderTotal = useMemo(() => applyOrderDiscount(orderTotal), [applyOrderDiscount, orderTotal]);
  // A cobrança por convidado marca os itens pagos e também registra o valor
  // no paymentLog. Para decidir se o modal ainda pode abrir, não podemos usar
  // apenas activeItems nem somente pagamentos `partial`: isso fazia o modal
  // fechar imediatamente quando ainda havia outro convidado pendente.
  const remainingOrderTotal = useMemo(() => {
    const allActiveItemsTotal = order.items
      .filter(i => !i.removed)
      .reduce((acc, item) => acc + calculateItemPrice(item), 0);
    const finalTotal = applyOrderDiscount(allActiveItemsTotal);
    const paidTotal = (order.paymentLog || [])
      .reduce((acc, payment) => acc + Number(payment.amount || 0), 0);
    return Math.max(0, finalTotal - paidTotal);
  }, [applyOrderDiscount, calculateItemPrice, order.items, order.paymentLog]);

  const selectedTotal = useMemo(() => {
    if (isSplitPayment) return splitAmount;
    return order.items
      .filter(i => selectedItems[i.id] !== undefined)
      .reduce((acc, i) => {
        const qty = selectedItems[i.id] || 0;
        const unitPrice = calculateItemPrice(i) / (i.quantity || 1);
        return acc + (unitPrice * qty);
      }, 0);
  }, [isSplitPayment, splitAmount, order.items, selectedItems, calculateItemPrice]);

  const finalSelectedTotal = useMemo(() =>
    isSplitPayment ? splitAmount : applyOrderDiscount(selectedTotal),
    [isSplitPayment, splitAmount, applyOrderDiscount, selectedTotal]
  );

  const totalPaid = useMemo(() =>
    (Object.values(payments) as PaymentState[]).filter(p => p.enabled && (showPaymentMethods || p.method === 'Dinheiro')).reduce((acc, p) => acc + p.amount, 0),
    [payments, showPaymentMethods]
  );

  const returnToGuestSelection = useCallback(() => {
    const nextSelectedItems: Record<string, number> = {};
    activeItems.forEach(item => {
      nextSelectedItems[item.id] = item.quantity || 1;
    });
    setStonePaymentSettled(false);
    setErrorMessage(null);
    setGuestFilter('');
    setIsSplitPayment(false);
    setSplitAmount(0);
    setSelectedItems(nextSelectedItems);
    setStep('selection');
  }, [activeItems]);

  const remaining = useMemo(() =>
    Math.max(0, finalSelectedTotal - (isSplitPayment ? 0 : existingPartialPaid) - totalPaid),
    [finalSelectedTotal, isSplitPayment, existingPartialPaid, totalPaid]
  );

  useEffect(() => {
    if (isOpen) {
      if (activeItems.length === 0 || remainingOrderTotal < 0.01) {
        toast.error('Esta comanda/mesa não possui valores pendentes de pagamento!');
        onCloseRef.current();
        return;
      }
      setStep('selection');
      setStonePaymentSettled(false);
      setIsSplitPayment(false);
      setSplitAmount(0);
      const initialSelected: Record<string, number> = {};
      activeItems.forEach(i => {
        initialSelected[i.id] = i.quantity || 1;
      });
      setSelectedItems(initialSelected);
      setGuestFilter('');
      setPayments({
        'Crédito': { method: 'Crédito', enabled: false, amount: 0 },
        'Débito': { method: 'Débito', enabled: false, amount: 0 },
        'PIX': { method: 'PIX', enabled: false, amount: 0 },
        'Dinheiro': { method: 'Dinheiro', enabled: false, amount: 0, received: 0 },
      });
      setIsConfirming(false);
      setIsSubmitting(false);
      isSubmittingRef.current = false;
      paymentRequestIdRef.current = null;
      paymentIntentRef.current = null;
      setInfiniteTapStep('idle');
      setInfiniteTapResult(null);
      setPixStep('idle');
      setPixChargeUrl(null);
      pixOrderIdRef.current = null;
      setPayerName('');
      setErrorMessage(null);
    }
  }, [isOpen, order.id]); // onClose excluded — stabilized via onCloseRef to avoid stale closure re-runs

  useEffect(() => {
    setKbdMethodIdx(0);
    if (showPaymentMethods) return;
    // Clear only unsent manual choices. Never cancel Stone or an external
    // PIX/InfiniteTap payment already sent; their confirmation listeners remain.
    setPayments(prev => ({
      ...prev,
      'Crédito': { ...prev['Crédito'], enabled: false, amount: 0 },
      'Débito': { ...prev['Débito'], enabled: false, amount: 0 },
      'PIX': { ...prev['PIX'], enabled: false, amount: 0 },
    }));
    setIsConfirming(false);
  }, [showPaymentMethods]);

  const toggleItem = (item: PizzaItem) => {
    if (existingPartialPaid > 0) return; // Forced selection when partial payment exists
    if (selectedItems[item.id] !== undefined) {
      setSelectedItems(prev => {
        const newState = { ...prev };
        delete newState[item.id];
        return newState;
      });
    } else {
      if (item.quantity && item.quantity > 1) {
        setItemToSelectQuantity(item);
        setTempQuantity(item.quantity);
        setIsQuantitySelectOpen(true);
      } else {
        setSelectedItems(prev => ({ ...prev, [item.id]: 1 }));
      }
    }
  };

  const confirmItemQuantity = () => {
    if (itemToSelectQuantity) {
      setSelectedItems(prev => ({ ...prev, [itemToSelectQuantity.id]: tempQuantity }));
      setIsQuantitySelectOpen(false);
      setItemToSelectQuantity(null);
    }
  };

  const toggleAll = () => {
    if (existingPartialPaid > 0) return; // Forced selection when partial payment exists
    if (Object.keys(selectedItems).length === activeItems.length) {
      setSelectedItems({});
    } else {
      const allSelected: Record<string, number> = {};
      activeItems.forEach(i => {
        allSelected[i.id] = i.quantity || 1;
      });
      setSelectedItems(allSelected);
    }
  };

  const handlePaymentToggle = (method: PaymentMethod) => {
    if (!PAYMENT_METHODS.includes(method)) return;
    if (method === 'Dinheiro') {
      const isEnabling = !payments['Dinheiro'].enabled;
      if (isEnabling) {
        const amountToFill = Math.max(0, remaining);
        setCashReceivedStr(amountToFill.toFixed(2));
        setCashNumpadActive(false);
        setIsCashModalOpen(true);
        return;
      } else {
        setPayments(prev => ({
          ...prev,
          'Dinheiro': { ...prev['Dinheiro'], enabled: false, amount: 0, received: 0 }
        }));
        setIsInputFocused(false);
        return;
      }
    }
    setPayments(prev => {
      const isEnabling = !prev[method].enabled;
      const newState = {
        ...prev,
        [method]: { ...prev[method], enabled: isEnabling }
      };
      if (isEnabling) {
        const amountToFill = Math.max(0, remaining);
        newState[method] = { ...newState[method], amount: Number(amountToFill.toFixed(2)) };
      } else {
        newState[method] = { ...newState[method], amount: 0 };
        setIsInputFocused(false);
      }
      return newState;
    });
  };

  const cashAmountDue = Math.max(0, remaining + (payments['Dinheiro'].enabled ? payments['Dinheiro'].amount : 0));
  const cashReceivedNum = parseFloat(cashReceivedStr) || 0;
  const cashChange = Math.max(0, cashReceivedNum - cashAmountDue);

  const [cashNumpadActive, setCashNumpadActive] = useState(false);

  const handleCashNumpad = (key: string) => {
    setCashReceivedStr(prev => {
      // Primeira tecla após abrir o modal zera o valor pré-preenchido
      const base = cashNumpadActive ? prev : '';
      const cur = base || '0';
      if (key === '⌫') {
        const r = cur.length > 1 ? cur.slice(0, -1) : '0';
        return r;
      }
      if (key === '.' && cur.includes('.')) return cur;
      if (key === '.' && cur === '0') return '0.';
      if (cur === '0' && key !== '.') return key;
      const next = cur + key;
      const parts = next.split('.');
      if (parts[1] && parts[1].length > 2) return cur;
      return next;
    });
    setCashNumpadActive(true);
  };

  const handleCashConfirm = () => {
    const amountDue = cashAmountDue;
    const received = cashReceivedNum;
    setPayments(prev => ({
      ...prev,
      'Dinheiro': { method: 'Dinheiro', enabled: true, amount: Number(amountDue.toFixed(2)), received: Number(received.toFixed(2)) }
    }));
    setIsCashModalOpen(false);
    // Se o valor recebido cobre o total, avança direto para confirmação
    setTimeout(() => {
      const newTotalPaid = Number(amountDue.toFixed(2));
      if (newTotalPaid >= finalSelectedTotal - 0.01) {
        setIsConfirming(true);
      }
    }, 50);
  };

  const handleAmountChange = (method: PaymentMethod, val: number) => {
    setPayments(prev => ({
      ...prev,
      [method]: { ...prev[method], amount: val }
    }));
  };

  const handleReceivedChange = (val: number) => {
    setPayments(prev => ({
      ...prev,
      'Dinheiro': { ...prev['Dinheiro'], received: val }
    }));
  };

  const handleSplitEqually = (people: number) => {
    setSelectedItems({});
    setIsSplitPayment(true);
    setSplitAmount(Number((remainingOrderTotal / people).toFixed(2)));
    setIsSplitModalOpen(false);
    setStep('methods');
  };

  const handleSplitByAmount = (amount: number) => {
    setSelectedItems({});
    setIsSplitPayment(true);
    setSplitAmount(Number(amount.toFixed(2)));
    setIsSplitModalOpen(false);
    setStep('methods');
  };

  const resolvePaymentPayer = (items: Record<string, number>): string | undefined => {
    if (payerName.trim()) return payerName.trim();
    if (!guestFilter.trim()) return undefined;
    const selectedIds = Object.keys(items).filter(id => items[id] > 0);
    // Only persist the explicit guest selection when every paid item belongs to it.
    // Split amounts, "Todos" and mixed selections must not imply a guest by value.
    return selectedIds.length > 0 && selectedIds.every(id =>
      activeItems.some(item => item.id === id && item.guestName === guestFilter)
    ) ? guestFilter.trim() : undefined;
  };

  const paymentIntent = (items: Record<string, number>, amount: number, method?: PaymentMethod) =>
    JSON.stringify({
      orderId: String(order.id),
      items,
      amount: Number(amount.toFixed(2)),
      method: method || null,
      payerName: resolvePaymentPayer(items) || '',
    });

  const submitPayment = async (
    items: Record<string, number>,
    amount: number,
    method?: PaymentMethod,
  ): Promise<boolean> => {
    if (isSubmittingRef.current) return false;
    const scopeOrderId = String(order.id);
    const intent = paymentIntent(items, amount, method);
    if (paymentIntentRef.current !== intent || !paymentRequestIdRef.current) {
      paymentIntentRef.current = intent;
      paymentRequestIdRef.current = createOrderRequestId('payment');
    }
    const requestId = paymentRequestIdRef.current;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      const result = await onPaymentComplete(items, amount, method, resolvePaymentPayer(items), requestId || undefined);
      // undefined is intentionally treated as success for the synchronous
      // WaiterTerminal-era callback contract; only false means rejection.
      if (result === false) {
        setErrorMessage('Pagamento não confirmado. Confira o pedido antes de tentar novamente.');
        return false;
      }
      // Never close a newly scoped order after an old callback resolves.
      if (currentOrderIdRef.current !== scopeOrderId) {
        setErrorMessage('A conta mudou enquanto o pagamento era confirmado. Confira o pedido atual.');
        return false;
      }
      setIsConfirming(false);
      // Internal close after a confirmed result is allowed while the lock is
      // still held; user-initiated close remains blocked until finally.
      onCloseRef.current();
      return true;
    } catch (error: any) {
      setErrorMessage(error?.message || 'Pagamento não confirmado. Confira o pedido antes de tentar novamente.');
      return false;
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleFinishPayment = async () => {
    if (isSubmittingRef.current) return;
    const method = PAYMENT_METHODS.find(m => payments[m].enabled && payments[m].amount > 0);

    if (isSplitPayment) {
      if (remaining > 0.01 && totalPaid > 0) {
        // Partial of the partial? Let's just use totalPaid
        await confirmFinal();
        return;
      }
      if (Math.abs(remaining) > 0.01 && totalPaid === 0) {
        setErrorMessage('Informe o valor pago para finalizar.');
        setTimeout(() => setErrorMessage(null), 3000);
        return;
      }
      setIsConfirming(true);
      return;
    }

    // If we have a remaining balance, we adjust the selection to match what was actually paid.
    // Items fully covered by the payment keep their whole quantity; any "leftover" that would
    // require a fractional quantity is passed as a pure partialAmount (empty selectedItems) to
    // avoid storing confusing decimals like 0.1666× in the order history.
    if (remaining > 0.01 && totalPaid > 0) {
      const adjustedSelected: Record<string, number> = {};
      let amountToCover = totalPaid;
      let needsFractional = false;

      const selectedItemIds = Object.keys(selectedItems);
      for (const id of selectedItemIds) {
        if (amountToCover <= 0.005) break;

        const item = activeItems.find(i => i.id === id);
        if (!item) continue;

        const selectedQty = selectedItems[id];
        const unitPrice = item.price / (item.quantity || 1);
        const itemSelectedTotal = unitPrice * selectedQty;

        if (amountToCover >= itemSelectedTotal - 0.005) {
          adjustedSelected[id] = selectedQty;
          amountToCover -= itemSelectedTotal;
        } else {
          // Amount covers only part of this item — would require a fractional quantity.
          needsFractional = true;
          break;
        }
      }

      if (needsFractional || Object.keys(adjustedSelected).length === 0) {
        // Fall back to partial-amount mode (no item splitting) to keep quantities whole.
        await submitPayment({}, totalPaid, method);
      } else {
        await submitPayment(adjustedSelected, totalPaid, method);
      }
      return;
    }

    if (Math.abs(remaining) > 0.01 && totalPaid === 0) {
      setErrorMessage('Informe o valor pago para finalizar.');
      setTimeout(() => setErrorMessage(null), 3000);
      return;
    }
    
    setIsConfirming(true);
  };

  const handleApplyDiscount = () => {
    onApplyDiscount(order.id, discountTarget?.itemId || null, discountValue, discountType);
    setIsDiscountModalOpen(false);
    setDiscountValue(0);
  };

  const openDiscountModal = (itemId: string | null, name: string) => {
    setDiscountTarget({ itemId, name });
    if (itemId) {
      const item = activeItems.find(i => i.id === itemId);
      if (item) {
        setDiscountValue(item.discount || 0);
        setDiscountType(item.discountType || 'percentage');
      }
    } else {
      setDiscountValue(order.discount || 0);
      setDiscountType(order.discountType || 'percentage');
    }
    setIsDiscountModalOpen(true);
  };

  // Auto-confirma pagamento ao receber callback do InfinitePay via deep link
  useDeepLink((data) => {
    if (!isOpen || infiniteTapStep !== 'waiting') return;
    if (paymentRequestIdRef.current && data.orderId !== paymentRequestIdRef.current) return;

    if (data.status === 'approved') {
      setInfiniteTapResult({ nsu: data.nsu, aut: data.aut, cardBrand: data.cardBrand });
      setInfiniteTapStep('confirmed');
      const amount = isSplitPayment ? splitAmount : finalSelectedTotal;
      void submitPayment(isSplitPayment ? {} : selectedItems, amount, 'InfiniteTap')
        .catch(e => setErrorMessage(e?.message || 'Erro ao confirmar pagamento InfiniteTap.'));
    } else {
      setInfiniteTapStep('idle');
      setErrorMessage(`Pagamento InfiniteTap não aprovado (${data.status ?? 'sem status'}). Tente novamente.`);
      setTimeout(() => setErrorMessage(null), 5000);
    }
  }, !!(isOpen && infiniteTapEnabled && infiniteTapStep === 'waiting'));

  const handleGeneratePixQR = async () => {
    if (!showPaymentMethods) return;
    if (!pixHandle) { setErrorMessage('Configure o InfiniteTag (handle) nas Configurações → InfiniteTap.'); return; }
    if (!pixApiKey) { setErrorMessage('Configure a Chave de API InfinitePay nas Configurações → PIX.'); return; }
    const amountReais = isSplitPayment ? splitAmount : finalSelectedTotal;
    const amountCents = toBRL(amountReais);
    if (amountCents < 100) { setErrorMessage('Valor mínimo para PIX é R$ 1,00.'); setTimeout(() => setErrorMessage(null), 3000); return; }
    pixOrderIdRef.current = createOrderRequestId('pix');
    setPixStep('loading');
    try {
      const result = await createPixCharge({ handle: pixHandle, amount: amountCents, orderId: pixOrderIdRef.current, tenantId, apiKey: pixApiKey });
      setPixChargeUrl(result.url);
      setPixStep('waiting');
    } catch (err: any) {
      setErrorMessage(err?.message || 'Erro ao gerar QR Code PIX.');
      setTimeout(() => setErrorMessage(null), 5000);
      setPixStep('idle');
      pixOrderIdRef.current = null;
    }
  };

  const handlePixConfirm = async () => {
    const amount = isSplitPayment ? splitAmount : finalSelectedTotal;
    await submitPayment(isSplitPayment ? {} : selectedItems, amount, 'PIX');
  };

  // Socket listener: auto-confirma quando InfinitePay sinaliza pix:paid
  useEffect(() => {
    if (!isOpen || !pixEnabled || pixStep !== 'waiting') return;
    const handler = (data: { orderId: string }) => {
      if (data.orderId !== pixOrderIdRef.current) return;
      setPixStep('confirmed');
      const amount = isSplitPayment ? splitAmount : finalSelectedTotal;
      void submitPayment(isSplitPayment ? {} : selectedItems, amount, 'PIX')
        .catch(e => setErrorMessage(e?.message || 'Erro ao confirmar pagamento PIX.'));
    };
    socket.on('pix:paid', handler);
    return () => { socket.off('pix:paid', handler); };
  }, [isOpen, pixEnabled, pixStep]);


  const handleOpenInfiniteTap = () => {
    if (!showPaymentMethods) return;
    const amountReais = isSplitPayment ? splitAmount : finalSelectedTotal;
    const amountCents = toBRL(amountReais);
    if (amountCents < 100) {
      setErrorMessage('Valor mínimo para InfiniteTap é R$ 1,00.');
      setTimeout(() => setErrorMessage(null), 3000);
      return;
    }
    if (!paymentRequestIdRef.current) {
      paymentRequestIdRef.current = createOrderRequestId('itap');
    }
    const url = buildInfiniteTapUrl({
      amount: amountCents,
      orderId: paymentRequestIdRef.current,
      resultUrl: 'fechaconta://payment/tap-result',
      handle: infiniteTapHandle || undefined,
      docNumber: infiniteTapDocument || undefined,
      afForceDeeplink: true,
    });
    // DEBUG temporário — remover após homologação
    console.log('[InfiniteTap] deep link URL:', url);
    toast.message('URL InfiniteTap (debug)', { description: url, duration: 30000 });
    openInfiniteTap(url);
    setInfiniteTapStep('waiting');
  };

  const handleInfiniteTapConfirm = async () => {
    const amount = isSplitPayment ? splitAmount : finalSelectedTotal;
    await submitPayment(isSplitPayment ? {} : selectedItems, amount, 'InfiniteTap');
  };

  const confirmFinal = async () => {
    if (isSubmittingRef.current) return;
    const method = PAYMENT_METHODS.find(m => payments[m].enabled && payments[m].amount > 0);
    if (!method || totalPaid <= 0) {
      setErrorMessage('Selecione uma forma de pagamento disponível e informe o valor pago.');
      return;
    }
    await submitPayment(isSplitPayment ? {} : selectedItems, totalPaid, method);
  };

  // Keyboard navigation handler for the payment flow
  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      // Confirmation popup keyboard navigation
      if (isConfirming) {
        if (e.key === 'Enter') {
          e.preventDefault();
          const focused = document.activeElement;
          if (focused === naoBtnRef.current) { setIsConfirming(false); }
          else { void confirmFinal().catch(err => setErrorMessage(err?.message || 'Pagamento não confirmado.')); }
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          if (document.activeElement === simBtnRef.current) naoBtnRef.current?.focus();
          else simBtnRef.current?.focus();
          return;
        }
        return;
      }

      if (isInput || isCashModalOpen || isSplitModalOpen || isDiscountModalOpen) return;

      if (step === 'selection') {
        if (e.key === 'Enter') {
          e.preventDefault();
          pagarAgoraBtnRef.current?.click();
        }
        return;
      }

      // step === 'methods'
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const cols = PAYMENT_METHODS.length;
        const delta = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 1 : -1;
        setKbdMethodIdx(prev => (prev + delta + cols) % cols);
        return;
      }

      if (e.key === 'Enter') {
        e.preventDefault();
        if (document.activeElement === finalizarBtnRef.current) {
          finalizarBtnRef.current?.click();
          return;
        }
        // Toggle the highlighted payment method then focus Finalizar
        handlePaymentToggle(PAYMENT_METHODS[kbdMethodIdx % PAYMENT_METHODS.length]);
        setTimeout(() => finalizarBtnRef.current?.focus(), 50);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen, step, isConfirming, kbdMethodIdx, isCashModalOpen, isSplitModalOpen, isDiscountModalOpen, showPaymentMethods, payments]);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15, ease: 'easeOut' }}
        className="fixed inset-0 z-[100] flex flex-col justify-end md:items-center md:justify-center md:p-4 bg-black/60"
        style={{ paddingBottom: 'var(--keyboard-height, 0px)' }}
      >
        <motion.div
          initial={{ y: '100%', opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '100%', opacity: 0 }}
          transition={{ duration: 0.22, ease: 'easeOut' }}
          className={`bg-[#E4E3E0] w-full ${step === 'methods' ? 'md:max-w-2xl' : 'md:max-w-4xl'} rounded-t-2xl md:rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90dvh] md:max-h-[95dvh]`}
        >
          <header className="px-4 py-2.5 md:px-5 bg-[#141414] text-[#E4E3E0] flex justify-between items-center shrink-0">
            <div>
              <h2 className="font-serif italic text-xl leading-none">Pagamento</h2>
              <p className="text-[11px] uppercase tracking-wider opacity-60 mt-1">{order.isComanda ? `Comanda ${order.tableId}` : `Mesa ${order.tableId}`}</p>
            </div>
            <button onClick={requestClose} disabled={isSubmitting} aria-label="Fechar pagamento" className="min-h-11 min-w-11 flex items-center justify-center hover:bg-white/10 rounded-xl transition-colors disabled:opacity-40 disabled:cursor-wait">
              <X size={18} />
            </button>
          </header>

          {/* Quantity Selection Modal for Payment */}
          <AnimatePresence>
            {isQuantitySelectOpen && (
              <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/40">
                <motion.div
                  initial={{ scale: 0.93, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.93, opacity: 0 }}
                  transition={{ duration: 0.15, ease: 'easeOut' }}
                  className="bg-white rounded-3xl p-8 w-full max-w-sm shadow-2xl border-2 border-[#141414] space-y-6"
                >
                  <div className="text-center">
                    <h3 className="text-2xl font-bold mb-1">{itemToSelectQuantity?.name}</h3>
                    <p className="text-sm opacity-50 uppercase tracking-widest">Pagar quantas unidades?</p>
                  </div>

                  <div className="flex items-center justify-center space-x-8">
                    <button 
                      onClick={() => setTempQuantity(Math.max(1, tempQuantity - 1))}
                      className="w-12 h-12 rounded-full border-2 border-[#141414] flex items-center justify-center text-2xl font-bold"
                    >
                      -
                    </button>
                    <span className="text-4xl font-bold w-12 text-center">{tempQuantity}</span>
                    <button 
                      onClick={() => setTempQuantity(Math.min(itemToSelectQuantity?.quantity || 1, tempQuantity + 1))}
                      className="w-12 h-12 rounded-full border-2 border-[#141414] flex items-center justify-center text-2xl font-bold"
                    >
                      +
                    </button>
                  </div>

                  <div className="pt-4 border-t border-[#141414]/10">
                    <div className="flex justify-between items-center mb-6">
                      <span className="text-sm font-bold opacity-50 uppercase">Subtotal</span>
                      <span className="text-2xl font-bold">
                        R$ {((itemToSelectQuantity?.price || 0) / (itemToSelectQuantity?.quantity || 1) * tempQuantity).toFixed(2)}
                      </span>
                    </div>
                    <div className="flex space-x-3">
                      <button 
                        onClick={() => setIsQuantitySelectOpen(false)}
                        className="flex-1 py-4 rounded-2xl border border-[#141414] font-bold"
                      >
                        Cancelar
                      </button>
                      <button 
                        onClick={confirmItemQuantity}
                        className="flex-1 py-4 rounded-2xl bg-[#141414] text-[#E4E3E0] font-bold"
                      >
                        Confirmar
                      </button>
                    </div>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>

          {/* Discount Modal */}
          <AnimatePresence>
            {isDiscountModalOpen && (() => {
              const targetItem = discountTarget?.itemId ? activeItems.find(i => i.id === discountTarget.itemId) : null;
              const baseValue = targetItem ? targetItem.price : selectedTotal;
              const discountAmount = discountType === 'percentage' 
                ? (baseValue * (discountValue / 100)) 
                : discountValue;
              const finalValue = Math.max(0, baseValue - discountAmount);

              return (
                <div className="fixed inset-0 z-[140] flex items-center justify-center p-4 bg-black/40">
                  <motion.div
                    initial={{ scale: 0.93, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.93, opacity: 0 }}
                    transition={{ duration: 0.15, ease: 'easeOut' }}
                    className="bg-white rounded-3xl p-8 w-full max-w-sm shadow-2xl border-2 border-[#141414] space-y-6"
                  >
                    <div className="text-center">
                      <h3 className="text-2xl font-bold mb-1">Aplicar Desconto</h3>
                      <p className="text-sm opacity-50 uppercase tracking-widest">
                        {discountTarget?.itemId ? `Item: ${discountTarget.name}` : 'Desconto no Total'}
                      </p>
                    </div>

                    <div className="bg-gray-50 rounded-2xl p-4 border border-[#141414]/5 space-y-3">
                      <div className="flex justify-between items-center">
                        <span className="text-[10px] uppercase font-bold opacity-40">
                          {targetItem ? 'Valor do Item' : 'Total Selecionado'}
                        </span>
                        <span className="font-bold">R$ {baseValue.toFixed(2)}</span>
                      </div>
                      
                      <div className="space-y-4">
                        <div className="flex bg-gray-200/50 p-1 rounded-xl">
                          <button 
                            onClick={() => setDiscountType('percentage')}
                            className={`flex-1 py-2 rounded-lg text-xs font-bold transition-all ${discountType === 'percentage' ? 'bg-white shadow-sm' : 'opacity-50'}`}
                          >
                            Porcentagem (%)
                          </button>
                          <button 
                            onClick={() => setDiscountType('value')}
                            className={`flex-1 py-2 rounded-lg text-xs font-bold transition-all ${discountType === 'value' ? 'bg-white shadow-sm' : 'opacity-50'}`}
                          >
                            Valor Fixo (R$)
                          </button>
                        </div>

                        <div className="flex items-center bg-white border border-[#141414]/20 rounded-xl px-4 py-3 focus-within:border-[#141414] transition-colors">
                          <span className="opacity-40 mr-2 font-bold">{discountType === 'percentage' ? '%' : 'R$'}</span>
                          <input 
                            type="number"
                            value={discountValue || ''}
                            onChange={(e) => setDiscountValue(parseFloat(e.target.value) || 0)}
                            placeholder="0,00"
                            className="w-full font-bold focus:outline-none text-xl"
                            autoFocus
                          />
                        </div>
                      </div>

                      <div className="pt-3 border-t border-[#141414]/10 flex justify-between items-center">
                        <span className="text-[10px] uppercase font-bold text-green-600">Valor com Desconto</span>
                        <span className="text-xl font-bold text-green-600">R$ {finalValue.toFixed(2)}</span>
                      </div>
                    </div>

                    <div className="flex space-x-3 pt-2">
                      <button 
                        onClick={() => setIsDiscountModalOpen(false)}
                        className="flex-1 py-4 rounded-2xl border border-[#141414] font-bold text-sm"
                      >
                        Cancelar
                      </button>
                      <button 
                        onClick={handleApplyDiscount}
                        className="flex-1 py-4 rounded-2xl bg-[#141414] text-[#E4E3E0] font-bold text-sm"
                      >
                        Aplicar
                      </button>
                    </div>
                  </motion.div>
                </div>
              );
            })()}
          </AnimatePresence>

          <AnimatePresence>
            {isSplitModalOpen && (
              <div className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/40">
                <motion.div
                  initial={{ scale: 0.93, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.93, opacity: 0 }}
                  transition={{ duration: 0.15, ease: 'easeOut' }}
                  className="bg-white rounded-3xl p-8 w-full max-w-md shadow-2xl border-2 border-[#141414] space-y-6"
                >
                  <div className="text-center">
                    <h3 className="text-2xl font-bold mb-1">PAGAMENTO PARCIAL</h3>
                    <div className="mb-4 p-3 bg-blue-50 rounded-2xl border border-blue-100">
                      <p className="text-[10px] font-bold uppercase text-blue-600 opacity-70">Valor Restante do Pedido</p>
                      <p className="text-2xl font-black text-blue-900">R$ {remainingOrderTotal.toFixed(2)}</p>
                    </div>
                    <p className="text-sm opacity-50 uppercase tracking-widest">Como deseja dividir a conta?</p>
                  </div>

                  <div className="space-y-6">
                    <div className="p-4 bg-gray-50 rounded-2xl border border-[#141414]/5">
                      <p className="text-[10px] font-bold uppercase opacity-50 mb-3">Dividir igualmente</p>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-4">
                          <button 
                            onClick={() => setSplitPeople(Math.max(2, splitPeople - 1))}
                            className="w-10 h-10 rounded-full border border-[#141414] flex items-center justify-center font-bold"
                          >
                            -
                          </button>
                          <span className="text-xl font-bold w-8 text-center">{splitPeople}</span>
                          <button 
                            onClick={() => setSplitPeople(splitPeople + 1)}
                            className="w-10 h-10 rounded-full border border-[#141414] flex items-center justify-center font-bold"
                          >
                            +
                          </button>
                        </div>
                        <div className="text-right">
                          <p className="text-[10px] uppercase opacity-40">Cada parte</p>
                          <p className="text-xl font-bold">R$ {(remainingOrderTotal / splitPeople).toFixed(2)}</p>
                        </div>
                      </div>
                      <button 
                        onClick={() => handleSplitEqually(splitPeople)}
                        className="w-full mt-4 py-3 bg-[#141414] text-white rounded-xl font-bold text-sm"
                      >
                        Selecionar 1 parte
                      </button>
                    </div>

                    <div className="p-4 bg-gray-50 rounded-2xl border border-[#141414]/5">
                      <p className="text-[10px] font-bold uppercase opacity-50 mb-3">Valor avulso</p>
                      <div className="flex items-center space-x-3">
                        <div className="flex-1 flex items-center bg-white border border-[#141414]/20 rounded-xl px-3 py-2">
                          <span className="opacity-40 mr-2">R$</span>
                          <input
                            type="number"
                            value={splitCustomAmount || ''}
                            onChange={(e) => setSplitCustomAmount(parseFloat(e.target.value) || 0)}
                            placeholder="0,00"
                            className="w-full font-bold focus:outline-none"
                          />
                        </div>
                        <button 
                          disabled={!splitCustomAmount || splitCustomAmount > remainingOrderTotal}
                          onClick={() => handleSplitByAmount(splitCustomAmount)}
                          className="px-6 py-3 bg-[#141414] text-white rounded-xl font-bold text-sm disabled:opacity-30"
                        >
                          Ok
                        </button>
                      </div>
                    </div>
                  </div>

                  <button 
                    onClick={() => setIsSplitModalOpen(false)}
                    className="w-full py-3 text-sm font-bold opacity-50 uppercase tracking-widest"
                  >
                    Fechar
                  </button>
                </motion.div>
              </div>
            )}
          </AnimatePresence>

          <div className="flex-1 overflow-hidden flex flex-col p-3 md:p-4">
            {step === 'selection' ? (
              <div className="flex flex-col flex-1 min-h-0 space-y-4">
                <div className="flex justify-between items-end shrink-0">
                  <h3 className="text-xl font-bold leading-tight">
                    {isSplitPayment ? 'Pagamento Parcial Ativo' : 'Selecione os itens'}
                  </h3>
                  {!isSplitPayment && existingPartialPaid <= 0 && (
                    <button 
                      onClick={toggleAll}
                      className="text-[10px] font-bold uppercase tracking-widest border-b border-[#141414] pb-0.5"
                    >
                      {Object.keys(selectedItems).length === activeItems.length ? 'Desmarcar Todos' : 'Marcar Todos'}
                    </button>
                  )}
                  {existingPartialPaid > 0 && (
                    <span className="text-[10px] font-bold uppercase tracking-widest text-blue-600 bg-blue-50 px-2 py-1 rounded-md">
                      Itens bloqueados (Pagamento Parcial)
                    </span>
                  )}
                </div>

                {/* Guest Filter */}
                {(() => {
                  const guests = order.guests || [];
                  const guestNames = guests.length > 0 ? guests : Array.from(new Set(activeItems.map((i: any) => i.guestName).filter(Boolean)));
                  if (guestNames.length === 0) return null;
                  return (
                    <div className="shrink-0 flex flex-wrap gap-2 pb-1">
                      <button
                        onClick={() => {
                          setGuestFilter('');
                          const allSelected: Record<string, number> = {};
                          activeItems.forEach(i => { allSelected[i.id] = i.quantity || 1; });
                          setSelectedItems(allSelected);
                        }}
                        className={`flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold border-2 transition-all ${!guestFilter ? 'bg-indigo-600 text-white border-indigo-600' : 'border-indigo-200 text-indigo-700 bg-indigo-50'}`}
                      >
                        <Users size={12} /> Todos
                      </button>
                      {guestNames.map(g => (
                        <button
                          key={g}
                          onClick={() => {
                            setGuestFilter(g === guestFilter ? '' : g);
                            const filtered = activeItems.filter((i: any) => i.guestName === g);
                            const sel: Record<string, number> = {};
                            filtered.forEach(i => { sel[i.id] = i.quantity || 1; });
                            setSelectedItems(sel);
                          }}
                          className={`px-3 py-1.5 rounded-full text-xs font-bold border-2 transition-all ${guestFilter === g ? 'bg-indigo-600 text-white border-indigo-600' : 'border-indigo-200 text-indigo-700 bg-indigo-50'}`}
                        >
                          {g}
                        </button>
                      ))}
                    </div>
                  );
                })()}

                <div className="flex-1 overflow-y-auto pr-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 content-start">
                  {isSplitPayment ? (
                    <div className="col-span-full bg-blue-50 border border-blue-100 rounded-3xl p-8 text-center space-y-6">
                      <div className="w-16 h-16 bg-blue-600 text-white rounded-full flex items-center justify-center mx-auto shadow-lg">
                        <Wallet size={32} />
                      </div>
                      <div>
                        <h4 className="text-xl font-bold text-blue-900">Pagamento Parcial Ativo</h4>
                        <p className="text-sm text-blue-700 opacity-70">Você está pagando uma parte do total restante da conta.</p>
                      </div>
                      <div className="grid grid-cols-2 gap-4 max-w-md mx-auto pt-4 border-t border-blue-200/50">
                        <div className="text-center border-r border-blue-200/50">
                          <p className="text-[10px] uppercase font-bold text-blue-600 opacity-70">Valor Restante do Pedido</p>
                          <p className="text-xl font-bold text-blue-900">R$ {remainingOrderTotal.toFixed(2)}</p>
                        </div>
                        <div className="text-center">
                          <p className="text-[10px] uppercase font-bold text-blue-600 opacity-70">Valor Deste Pagamento</p>
                          <p className="text-xl font-bold text-blue-900">R$ {splitAmount.toFixed(2)}</p>
                        </div>
                      </div>
                      <div className="text-3xl font-black text-blue-900">
                        R$ {splitAmount.toFixed(2)}
                      </div>
                    </div>
                  ) : activeItems.filter((item: any) => !guestFilter || item.guestName === guestFilter).map(item => {
                    const isSelected = selectedItems[item.id] !== undefined;
                    const selectedQty = selectedItems[item.id] || 0;
                    const unitPrice = calculateItemPrice(item) / (item.quantity || 1);
                    const displayPrice = isSelected ? unitPrice * selectedQty : calculateItemPrice(item);

                    return (
                      <div key={item.id} className="relative group">
                        <button 
                          onClick={() => toggleItem(item)}
                          disabled={existingPartialPaid > 0}
                          className={`w-full p-4 rounded-2xl border-2 transition-all flex justify-between items-center text-left ${
                            isSelected 
                              ? 'border-[#141414] bg-white shadow-md' 
                              : 'border-[#141414]/10 bg-white/50 opacity-60'
                          } ${existingPartialPaid > 0 ? 'cursor-default' : ''}`}
                        >
                          <div className="flex items-center space-x-3">
                            <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${
                              isSelected ? 'bg-[#141414] border-[#141414]' : 'border-[#141414]/20'
                            }`}>
                              {isSelected && <Check size={12} className="text-white" />}
                            </div>
                            <div>
                              <p className="font-bold text-sm">
                                {isSelected && item.quantity && item.quantity > 1 ? `${selectedQty}/${item.quantity}x ` : (item.quantity && item.quantity > 1 ? `${item.quantity}x ` : '')}
                                {item.name}
                              </p>
                              <p className="text-[9px] opacity-50 uppercase tracking-tighter">Garçom: {item.waiterName}</p>
                              {(item as any).guestName && (
                                <span className="inline-flex items-center gap-0.5 bg-indigo-100 text-indigo-700 px-1.5 py-0.5 rounded-full font-bold text-[9px] mt-0.5">
                                  <Users size={8} />{(item as any).guestName}
                                </span>
                              )}
                              {item.observations && <p className="text-[9px] text-blue-700 italic font-bold">Obs: {item.observations}</p>}
                              {(item as any).adicionais?.length > 0 && <p className="text-[9px] text-orange-600 font-bold">+ {(item as any).adicionais.map((a: any) => `${a.name} (+R$ ${(+(a.price ?? 0)).toFixed(2)})`).join(' | ')}</p>}
                              {item.discount ? (
                                <div className="flex items-center space-x-2 mt-0.5">
                                  <p className="text-[9px] text-green-600 font-bold uppercase">
                                    Desconto: {item.discountType === 'percentage' ? `${item.discount}%` : `R$ ${item.discount.toFixed(2)}`}
                                  </p>
                                  <button 
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openDiscountModal(item.id, item.name);
                                    }}
                                    className="text-[8px] font-bold uppercase text-blue-600 hover:underline"
                                  >
                                    Editar
                                  </button>
                                  <button 
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onApplyDiscount(order.id, item.id, 0, 'value');
                                    }}
                                    className="text-[8px] font-bold uppercase text-red-600 hover:underline"
                                  >
                                    Remover
                                  </button>
                                </div>
                              ) : (
                                <button 
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openDiscountModal(item.id, item.name);
                                  }}
                                  className="text-[8px] font-bold uppercase text-blue-600 hover:underline mt-0.5"
                                >
                                  Adicionar Desconto
                                </button>
                              )}
                            </div>
                          </div>
                          <span className="font-mono font-bold text-base">R$ {displayPrice.toFixed(2)}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-4 border-t border-[#141414]/10 flex justify-between items-center shrink-0">
                  <div className="flex flex-col">
                    <p className="text-[10px] uppercase font-bold opacity-50">
                      {existingPartialPaid > 0 ? 'Resumo do Pagamento' : 'Total Selecionado'}
                    </p>
                    
                    {existingPartialPaid > 0 && !isSplitPayment ? (
                      <div className="space-y-1 mt-1">
                        <div className="flex justify-between items-center space-x-4">
                          <span className="text-[10px] uppercase opacity-40">Total da Venda:</span>
                          <span className="text-xs font-bold">R$ {finalSelectedTotal.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between items-center space-x-4 text-blue-600">
                          <span className="text-[10px] uppercase opacity-60 font-bold">Total pago:</span>
                          <span className="text-xs font-bold">- R$ {existingPartialPaid.toFixed(2)}</span>
                        </div>
                        {order.paymentLog?.some(p => p.type === 'partial') && (
                          <div className="space-y-0.5 pl-4 border-l border-blue-200 ml-1">
                            {order.paymentLog.filter(p => p.type === 'partial').map((p, idx) => (
                              <div key={idx} className="flex justify-between items-center text-[9px] text-blue-500/70 italic">
                                <span>parcial ({p.method}){p.payer ? ` — ${p.payer}` : ''}:</span>
                                <span>- R$ {p.amount.toFixed(2)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="flex justify-between items-center space-x-4 pt-1 border-t border-[#141414]/5">
                          <span className="text-[10px] uppercase font-bold text-green-600">Restante:</span>
                          <span className="text-2xl font-bold text-green-600">R$ {finalSelectedTotal.toFixed(2)}</span>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-baseline space-x-3">
                        {order.discount ? (
                          <>
                            <p className="text-xl font-bold leading-none line-through opacity-30">R$ {selectedTotal.toFixed(2)}</p>
                            <p className="text-3xl font-bold leading-none text-green-600">R$ {finalSelectedTotal.toFixed(2)}</p>
                          </>
                        ) : (
                          <p className="text-3xl font-bold leading-none">R$ {selectedTotal.toFixed(2)}</p>
                        )}
                      </div>
                    )}

                    {order.discount && (existingPartialPaid <= 0 || isSplitPayment) ? (
                      <div className="flex items-center space-x-2 mt-1">
                        <p className="text-[10px] text-green-600 font-bold uppercase">
                          Desconto no Total: {order.discountType === 'percentage' ? `${order.discount}%` : `R$ ${order.discount.toFixed(2)}`}
                        </p>
                        <button 
                          onClick={() => openDiscountModal(null, 'Total')}
                          className="text-[8px] font-bold uppercase text-blue-600 hover:underline"
                        >
                          Editar
                        </button>
                        <button 
                          onClick={() => onApplyDiscount(order.id, null, 0, 'value')}
                          className="text-[8px] font-bold uppercase text-red-600 hover:underline"
                        >
                          Remover
                        </button>
                      </div>
                    ) : (!order.discount && (existingPartialPaid <= 0 || isSplitPayment)) ? (
                      <button 
                        onClick={() => openDiscountModal(null, 'Total')}
                        className="text-[10px] font-bold uppercase text-green-600 hover:underline mt-1"
                      >
                        Aplicar Desconto Total
                      </button>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isSplitPayment ? (
                      <button
                        onClick={() => {
                          setIsSplitPayment(false);
                          setSplitAmount(0);
                          const allSelected: Record<string, number> = {};
                          activeItems.forEach(i => { allSelected[i.id] = i.quantity || 1; });
                          setSelectedItems(allSelected);
                        }}
                        className="border-2 border-red-400 text-red-600 px-5 py-3 rounded-2xl font-bold text-sm active:scale-95 transition-all"
                      >
                        Cancelar
                      </button>
                    ) : (
                      <button
                        onClick={() => setIsSplitModalOpen(true)}
                        className="border-2 border-[#141414] text-[#141414] px-5 py-3 rounded-2xl font-bold text-base active:scale-95 transition-all"
                      >
                        Parcial
                      </button>
                    )}
                    <button
                      ref={pagarAgoraBtnRef}
                      disabled={!isSplitPayment && Object.keys(selectedItems).length === 0}
                      onClick={() => setStep('methods')}
                      className="bg-[#141414] text-[#E4E3E0] px-8 py-3 rounded-2xl font-bold text-base shadow-lg disabled:opacity-30 disabled:cursor-not-allowed active:scale-95 transition-all"
                    >
                      Pagar Agora
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col flex-1 min-h-0">
                <div className="flex-1 overflow-y-auto min-h-0 flex flex-col gap-2.5 pb-1">
                <div className={`flex flex-wrap justify-between items-start gap-2 shrink-0 overflow-hidden transition-all duration-200 ${isInputFocused ? 'max-h-0 opacity-0 mb-0' : 'max-h-40 opacity-100'}`}>
                  <button onClick={() => setStep('selection')} className="min-h-11 text-xs font-semibold flex items-center gap-1 text-[#141414]/65 hover:text-[#141414]">
                    <ArrowLeft size={14} /> Voltar para seleção
                  </button>
                  <div className="flex flex-col md:flex-row md:items-center gap-2 text-right">
                    {(isSplitPayment || existingPartialPaid > 0) && (
                      <div className="flex items-center space-x-4 text-xs bg-white/50 border border-[#141414]/5 rounded-2xl px-4 py-2">
                        <div>
                          <p className="text-[9px] uppercase font-bold opacity-40">Total da Venda</p>
                          <p className="font-bold">R$ {finalOrderTotal.toFixed(2)}</p>
                        </div>
                        <div className="border-l border-[#141414]/15 pl-4">
                          <p className="text-[9px] uppercase font-bold text-blue-600 opacity-70">Total Pago</p>
                          <p className="font-bold text-blue-600">R$ {existingPartialPaid.toFixed(2)}</p>
                        </div>
                        <div className="border-l border-[#141414]/15 pl-4">
                          <p className="text-[9px] uppercase font-bold text-green-600 opacity-70">Restante</p>
                          <p className="font-bold text-green-600">R$ {remainingOrderTotal.toFixed(2)}</p>
                        </div>
                      </div>
                    )}

                    <div className="text-right flex flex-col items-end">
                      <p className="text-[10px] uppercase font-bold opacity-50">
                        {isSplitPayment ? 'Valor Parcial a Pagar' : (existingPartialPaid > 0 ? 'Restante a Pagar' : 'Valor a Pagar')}
                      </p>
                      <div className="flex items-baseline justify-end space-x-3">
                        {isSplitPayment ? (
                          <p className="text-2xl font-bold leading-tight text-blue-600">R$ {splitAmount.toFixed(2)}</p>
                        ) : existingPartialPaid > 0 ? (
                          <p className="text-2xl font-bold leading-tight text-green-600">R$ {finalSelectedTotal.toFixed(2)}</p>
                        ) : order.discount ? (
                          <>
                            <p className="text-xl font-bold leading-none line-through opacity-30">R$ {selectedTotal.toFixed(2)}</p>
                            <p className="text-2xl font-bold leading-tight text-green-600">R$ {finalSelectedTotal.toFixed(2)}</p>
                          </>
                        ) : (
                          <p className="text-2xl font-bold leading-tight">R$ {finalSelectedTotal.toFixed(2)}</p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className={`bg-white rounded-2xl border border-[#141414]/10 p-3 shadow-sm ${!showPaymentMethods && stoneConnectEnabled ? 'grid grid-cols-1 gap-x-3 sm:grid-cols-[minmax(0,1fr)_10rem]' : 'flex flex-col'}`}>
                  <div className="col-span-full pb-2 border-b border-[#141414]/5 shrink-0">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#141414]/60">Formas de Pagamento</span>
                  </div>

                  <div className={`pt-2.5 grid gap-2 ${showPaymentMethods ? 'grid-cols-2 md:grid-cols-4' : stoneConnectEnabled ? 'grid-cols-1 justify-items-center' : 'grid-cols-1 justify-items-start'} ${!showPaymentMethods && stoneConnectEnabled ? 'order-2 min-w-0 self-stretch content-center sm:col-start-2 sm:row-start-2' : ''}`}>
                    {PAYMENT_METHODS.map((method, methodIdx) => {
                      const Icon = method === 'Crédito' || method === 'Débito' ? CreditCard : method === 'PIX' ? QrCode : Banknote;
                      const state = payments[method];
                      const isKbdActive = kbdMethodIdx === methodIdx && step === 'methods';
                      const cfg = {
                        'Crédito': { border: state.enabled ? 'border-blue-500' : 'border-blue-200', bg: state.enabled ? 'bg-blue-50' : 'bg-blue-50/40', iconBg: state.enabled ? 'bg-blue-500 text-white' : 'bg-blue-100 text-blue-400', label: state.enabled ? 'text-blue-700' : 'text-blue-400', hover: 'hover:border-blue-400 hover:bg-blue-50/70' },
                        'Débito':  { border: state.enabled ? 'border-violet-500' : 'border-violet-200', bg: state.enabled ? 'bg-violet-50' : 'bg-violet-50/40', iconBg: state.enabled ? 'bg-violet-500 text-white' : 'bg-violet-100 text-violet-400', label: state.enabled ? 'text-violet-700' : 'text-violet-400', hover: 'hover:border-violet-400 hover:bg-violet-50/70' },
                        'PIX':     { border: state.enabled ? 'border-teal-500' : 'border-teal-200', bg: state.enabled ? 'bg-teal-50' : 'bg-teal-50/40', iconBg: state.enabled ? 'bg-teal-500 text-white' : 'bg-teal-100 text-teal-400', label: state.enabled ? 'text-teal-700' : 'text-teal-400', hover: 'hover:border-teal-400 hover:bg-teal-50/70' },
                        'Dinheiro':{ border: state.enabled ? 'border-green-600' : 'border-green-200', bg: state.enabled ? 'bg-green-50' : 'bg-green-50/40', iconBg: state.enabled ? 'bg-green-600 text-white' : 'bg-green-100 text-green-400', label: state.enabled ? 'text-green-700' : 'text-green-400', hover: 'hover:border-green-400 hover:bg-green-50/70' },
                      }[method];

                      return (
                        <div
                          key={method}
                          ref={method === 'Dinheiro' ? dinheiroCardRef : undefined}
                          data-payment-method={method}
                          className={`${showPaymentMethods ? 'p-2' : state.enabled ? 'w-full max-w-64 p-2' : 'w-fit p-0'} rounded-xl border transition-all select-none flex flex-col min-w-0 ${cfg.border} ${cfg.bg} ${!state.enabled ? cfg.hover + ' cursor-pointer' : 'shadow-sm'} ${isKbdActive ? 'ring-2 ring-offset-1 ring-[#141414]/25' : ''}`}
                        >
                          <div className="flex flex-col h-full space-y-2">
                            <button
                              type="button"
                              onClick={() => handlePaymentToggle(method)}
                              aria-pressed={state.enabled}
                              className={`transition-opacity group w-full min-h-11 flex items-center gap-2 text-left hover:opacity-80 ${!showPaymentMethods && !state.enabled ? 'px-3' : ''}`}
                            >
                              <div className={`${showPaymentMethods ? 'w-8 h-8' : 'w-7 h-7'} rounded-lg flex items-center justify-center transition-colors shrink-0 ${cfg.iconBg}`}>
                                {state.enabled ? <Check size={17} /> : <Icon size={17} />}
                              </div>
                              <span className={`font-semibold text-[13px] leading-tight ${cfg.label}`}>{method}</span>
                            </button>

                            {state.enabled && (
                              <div className="space-y-2.5 pt-2 border-t border-black/5" onClick={e => e.stopPropagation()}>
                                <div className="space-y-1">
                                  <span className={`text-[10px] uppercase font-bold opacity-60 ${cfg.label}`}>Valor</span>
                                  <div className={`flex items-center bg-white/80 border rounded-lg px-2.5 py-1.5 transition-colors ${cfg.border} focus-within:opacity-100`}>
                                    <span className={`text-xs mr-1.5 font-bold opacity-60 ${cfg.label}`}>R$</span>
                                    <input
                                      type="number"
                                      step="0.01"
                                      value={state.amount || ''}
                                      onChange={(e) => handleAmountChange(method, parseFloat(e.target.value) || 0)}
                                      onFocus={() => setIsInputFocused(true)}
                                      onBlur={() => setIsInputFocused(false)}
                                      className="w-full font-mono font-bold focus:outline-none text-right text-sm bg-transparent"
                                      autoFocus
                                    />
                                  </div>
                                </div>

                                {method === 'Dinheiro' && (
                                  <div className="space-y-1.5">
                                    {state.received !== undefined && state.received > 0 && (
                                      <div className="flex justify-between items-center bg-green-50 px-2.5 py-2 rounded-lg border border-green-100">
                                        <span className="text-[10px] uppercase font-bold text-green-700">Troco</span>
                                        <span className="font-mono font-bold text-green-600 text-sm">
                                          R$ {Math.max(0, state.received - state.amount).toFixed(2)}
                                        </span>
                                      </div>
                                    )}
                                    <button
                                      onClick={() => {
                                        setCashReceivedStr((state.received || cashAmountDue).toFixed(2));
                                        setCashNumpadActive(false);
                                        setIsCashModalOpen(true);
                                      }}
                                      className="w-full text-[10px] font-bold uppercase tracking-widest text-blue-600 hover:underline text-center py-0.5"
                                    >
                                      Editar
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {showPaymentMethods && pixEnabled && (
                    <div className="mt-3 pt-3 border-t border-[#141414]/5">
                      <span className="text-[9px] uppercase font-bold opacity-30 tracking-widest">ou pague com pix</span>
                      <div className={`mt-2 p-3 rounded-2xl border-2 transition-all ${pixStep === 'waiting' ? 'border-teal-500 bg-teal-50 shadow-md' : pixStep === 'confirmed' ? 'border-green-500 bg-green-50' : 'border-teal-200 bg-teal-50/40 hover:border-teal-400 hover:bg-teal-50/70'}`}>
                        {pixStep === 'idle' && (
                          <button type="button" onClick={() => { void handleGeneratePixQR(); }} className="w-full flex items-center gap-3 group">
                            <div className="w-10 h-10 rounded-xl bg-teal-100 text-teal-500 flex items-center justify-center shrink-0 group-hover:bg-teal-200 transition-colors">
                              <QrCode size={20} />
                            </div>
                            <div className="text-left">
                              <p className="font-bold text-sm text-teal-700 leading-tight">PIX via InfinitePay</p>
                              <p className="text-[9px] text-teal-500 opacity-80 leading-tight">Gerar QR Code para o cliente escanear</p>
                            </div>
                          </button>
                        )}
                        {pixStep === 'loading' && (
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-xl bg-teal-100 flex items-center justify-center shrink-0">
                              <span className="w-5 h-5 border-2 border-teal-400 border-t-transparent rounded-full animate-spin" />
                            </div>
                            <p className="font-bold text-sm text-teal-700">Gerando QR Code...</p>
                          </div>
                        )}
                        {pixStep === 'waiting' && pixChargeUrl && (
                          <div className="space-y-3">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-xl bg-teal-500 text-white flex items-center justify-center shrink-0 animate-pulse">
                                <QrCode size={16} />
                              </div>
                              <div>
                                <p className="font-bold text-sm text-teal-700 leading-tight">Aguardando pagamento PIX...</p>
                                <p className="text-[9px] text-teal-600 opacity-70 leading-tight">Cliente escaneia o QR Code abaixo</p>
                              </div>
                            </div>
                            <div className="flex justify-center bg-white rounded-xl p-3 border border-teal-200">
                              <QRCodeSVG value={pixChargeUrl} size={160} level="M" />
                            </div>
                            <p className="text-[8px] text-teal-600 text-center opacity-60 leading-tight">O pagamento será confirmado automaticamente</p>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => { void handlePixConfirm().catch(e => setErrorMessage(e?.message || 'Erro ao confirmar pagamento.')); }}
                                disabled={isSubmitting}
                                className="flex-1 bg-teal-500 text-white py-2 rounded-xl font-bold text-sm active:scale-95 transition-all disabled:opacity-40 disabled:cursor-wait"
                              >
                                {isSubmitting ? 'Enviando...' : 'Confirmar manualmente'}
                              </button>
                              <button
                                type="button"
                                onClick={() => { setPixStep('idle'); setPixChargeUrl(null); pixOrderIdRef.current = null; }}
                                disabled={isSubmitting}
                                className="px-3 py-2 rounded-xl border-2 border-teal-300 text-teal-600 font-bold text-sm disabled:opacity-40"
                              >
                                Cancelar
                              </button>
                            </div>
                          </div>
                        )}
                        {pixStep === 'confirmed' && (
                          <div className="flex items-center gap-2.5">
                            <div className="w-10 h-10 rounded-xl bg-green-500 text-white flex items-center justify-center shrink-0">
                              <Check size={20} />
                            </div>
                            <div>
                              <p className="font-bold text-sm text-green-700 leading-tight">Pagamento PIX recebido!</p>
                              <p className="text-[9px] text-green-600 opacity-80 leading-tight">Confirmado automaticamente via webhook</p>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {showPaymentMethods && infiniteTapEnabled && (
                    <div className="mt-3 pt-3 border-t border-[#141414]/5">
                      <span className="text-[9px] uppercase font-bold opacity-30 tracking-widest">ou pague com app</span>
                      <div className={`mt-2 p-3 rounded-2xl border-2 transition-all ${infiniteTapStep === 'waiting' ? 'border-orange-500 bg-orange-50 shadow-md' : 'border-orange-200 bg-orange-50/40 hover:border-orange-400 hover:bg-orange-50/70'}`}>
                        {infiniteTapStep === 'idle' ? (
                          <button type="button" onClick={handleOpenInfiniteTap} className="w-full flex items-center gap-3 group">
                            <div className="w-10 h-10 rounded-xl bg-orange-100 text-orange-500 flex items-center justify-center shrink-0 group-hover:bg-orange-200 transition-colors">
                              <Smartphone size={20} />
                            </div>
                            <div className="text-left">
                              <p className="font-bold text-sm text-orange-700 leading-tight">InfiniteTap</p>
                              <p className="text-[9px] text-orange-500 opacity-80 leading-tight">Pagar via app InfinitePay</p>
                            </div>
                          </button>
                        ) : infiniteTapStep === 'confirmed' ? (
                          <div className="flex items-center gap-2.5">
                            <div className="w-10 h-10 rounded-xl bg-green-500 text-white flex items-center justify-center shrink-0">
                              <Check size={20} />
                            </div>
                            <div>
                              <p className="font-bold text-sm text-green-700 leading-tight">Pagamento aprovado!</p>
                              {infiniteTapResult?.nsu && (
                                <p className="text-[9px] text-green-600 opacity-80 leading-tight font-mono">NSU {infiniteTapResult.nsu}{infiniteTapResult.aut ? ` · AUT ${infiniteTapResult.aut}` : ''}{infiniteTapResult.cardBrand ? ` · ${infiniteTapResult.cardBrand}` : ''}</p>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            <div className="flex items-center gap-2.5">
                              <div className="w-10 h-10 rounded-xl bg-orange-500 text-white flex items-center justify-center shrink-0 animate-pulse">
                                <Smartphone size={20} />
                              </div>
                              <div>
                                <p className="font-bold text-sm text-orange-700 leading-tight">Aguardando InfinitePay...</p>
                                <p className="text-[9px] text-orange-500 opacity-80 leading-tight">O app confirmará automaticamente ao finalizar.</p>
                              </div>
                            </div>
                            <div className="flex gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => { void handleInfiniteTapConfirm().catch(e => setErrorMessage(e?.message || 'Erro ao confirmar pagamento.')); }}
                                disabled={isSubmitting}
                                className="flex-1 bg-orange-500 text-white py-2 rounded-xl font-bold text-sm active:scale-95 transition-all disabled:opacity-40 disabled:cursor-wait"
                              >
                                {isSubmitting ? 'Enviando...' : 'Confirmar manualmente'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setInfiniteTapStep('idle')}
                                disabled={isSubmitting}
                                className="px-3 py-2 rounded-xl border-2 border-orange-300 text-orange-600 font-bold text-sm disabled:opacity-40"
                              >
                                Cancelar
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {stoneConnectEnabled && step === 'methods' && (
                    <div data-payment-provider="stone" className={!showPaymentMethods ? 'order-1 min-w-0 pt-2.5 sm:col-start-1 sm:row-start-2 [&>section]:mt-0' : 'min-w-0'}>
                    <StonePaymentPanel
                      isOpen={isOpen && step === 'methods'}
                      orderId={order.id}
                      amountCents={toBRL(isSplitPayment ? splitAmount : finalSelectedTotal)}
                      payerName={resolvePaymentPayer(isSplitPayment ? {} : selectedItems)}
                      selectedItems={isSplitPayment ? undefined : selectedItems}
                      orderFinalized={order.paymentFinalized === true || order.status === 'finalizada'}
                      tenantId={tenantId}
                      stoneConnectEnabled={stoneConnectEnabled}
                      canMutate={canMutate}
                      canMutateMessage={canMutateMessage}
                      onBeforeClose={handler => { stoneBeforeCloseRef.current = handler; }}
                      onPaymentSettled={(request) => {
                        setStonePaymentSettled(true);
                        setErrorMessage(null);
                        // O polling do POS pode confirmar a liquidação mesmo
                        // quando o socket/webhook ainda não chegou ao browser.
                        // PAID representa a cobrança Stone individual. O
                        // pedido só pode fechar quando o backend confirmar a
                        // quitação total; caso contrário, o próximo convidado
                        // deve poder iniciar outra cobrança nesta mesa.
                        if ((order.paymentFinalized === true || order.status === 'finalizada') && String(request.paymentStatus || '').toUpperCase() === 'PAID') {
                          onCloseRef.current();
                        }
                      }}
                    />
                    </div>
                  )}
                </div>

                </div>

                <div className="shrink-0 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 pt-3">
                  <div className="flex flex-1 min-w-0 min-h-11 items-center bg-white/80 border border-[#141414]/10 rounded-xl px-3 py-2">
                    <span className="text-[9px] uppercase font-bold opacity-40 mr-2 whitespace-nowrap">Pagador</span>
                    <input
                      type="text"
                      value={payerName}
                      onChange={(e) => setPayerName(e.target.value)}
                      onFocus={() => setIsInputFocused(true)}
                      onBlur={() => setIsInputFocused(false)}
                      placeholder="Nome (opcional)"
                      className="flex-1 min-w-0 bg-transparent text-xs font-medium focus:outline-none placeholder:opacity-30"
                    />
                  </div>

                  {errorMessage && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      className="w-full order-last p-3 bg-red-100 text-red-700 rounded-xl text-xs font-bold text-center border border-red-200"
                    >
                      {errorMessage}
                    </motion.div>
                  )}

                  {(showPaymentMethods || stonePaymentSettled || (payments['Dinheiro'].enabled && Math.abs(remaining) > 0.01)) && (
                  <button
                    ref={finalizarBtnRef}
                    onClick={() => {
                      if (stonePaymentSettled) {
                        returnToGuestSelection();
                        return;
                      }
                      void handleFinishPayment().catch(error => setErrorMessage(error?.message || 'Pagamento não confirmado. Confira o pedido antes de tentar novamente.'));
                    }}
                    disabled={isSubmitting || pixStep === 'loading' || pixStep === 'waiting'}
                    className="w-full sm:w-auto sm:max-w-full min-h-11 bg-[#141414] text-[#E4E3E0] px-4 py-2.5 rounded-xl font-semibold text-sm shadow-sm active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-wait"
                  >
                    {stonePaymentSettled ? <ArrowLeft size={16} className="shrink-0" /> : <Check size={16} className="shrink-0" />}
                    <span>{isSubmitting ? 'Enviando...' : stonePaymentSettled ? 'Voltar para seleção de itens e convidados' : showPaymentMethods ? 'Finalizar Pagamento' : 'Confirmar valor ajustado'}</span>
                  </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </motion.div>
      </motion.div>

      {/* Cash Payment Modal */}
      <AnimatePresence>
        {isCashModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            className="fixed inset-0 z-[150] flex items-center justify-center p-3 bg-black/60"
          >
            <motion.div
              initial={{ scale: 0.95, y: 12, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.95, y: 12, opacity: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="bg-white rounded-2xl shadow-2xl w-full max-w-xs flex flex-col overflow-hidden max-h-[95vh]"
            >
              {/* Header */}
              <div className="bg-[#141414] text-white px-4 py-3 flex items-center justify-between shrink-0">
                <div className="flex items-center space-x-2">
                  <Banknote size={18} />
                  <span className="font-bold tracking-wide">Pagamento em Dinheiro</span>
                </div>
                <button onClick={() => setIsCashModalOpen(false)} className="p-1 hover:bg-white/10 rounded-full transition-colors">
                  <X size={16} />
                </button>
              </div>

              <div className="p-4 flex flex-col gap-3 overflow-y-auto">
                {/* Cobrar + Troco lado a lado */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="bg-[#f5f5f3] rounded-xl px-3 py-2.5 text-center">
                    <p className="text-[9px] uppercase font-bold tracking-widest opacity-40 mb-0.5">Cobrar</p>
                    <p className="text-2xl font-black tabular-nums leading-none">
                      R$ {cashAmountDue.toFixed(2).replace('.', ',')}
                    </p>
                  </div>
                  <div className={`rounded-xl px-3 py-2.5 text-center transition-colors ${cashChange > 0 ? 'bg-green-50 border border-green-200' : 'bg-[#f5f5f3]'}`}>
                    <p className={`text-[9px] uppercase font-bold tracking-widest mb-0.5 ${cashChange > 0 ? 'text-green-700' : 'opacity-40'}`}>Troco</p>
                    <p className={`text-2xl font-black tabular-nums leading-none ${cashChange > 0 ? 'text-green-600' : 'opacity-25'}`}>
                      R$ {cashChange.toFixed(2).replace('.', ',')}
                    </p>
                  </div>
                </div>

                {/* Campo recebido — input editável + display */}
                <div className="bg-white border-2 border-[#141414] rounded-xl px-4 py-2.5 flex items-center gap-2">
                  <span className="text-sm font-bold opacity-40 shrink-0">Recebido</span>
                  <div className="flex-1 flex items-center justify-end gap-1">
                    <span className="text-xl font-bold opacity-50">R$</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      value={cashReceivedStr}
                      onChange={e => setCashReceivedStr(e.target.value)}
                      onFocus={e => e.target.select()}
                      className="w-28 text-right text-3xl font-black tabular-nums focus:outline-none bg-transparent"
                    />
                  </div>
                </div>

                {/* Atalhos rápidos */}
                <div className="grid grid-cols-4 gap-1.5">
                  {[cashAmountDue, Math.ceil(cashAmountDue / 10) * 10, Math.ceil(cashAmountDue / 50) * 50, Math.ceil(cashAmountDue / 100) * 100]
                    .filter((v, i, arr) => arr.indexOf(v) === i && v > 0)
                    .slice(0, 4)
                    .map(v => (
                      <button
                        key={v}
                        onClick={() => setCashReceivedStr(v.toFixed(2))}
                        className={`py-1.5 rounded-lg text-[11px] font-bold border-2 transition-all ${
                          parseFloat(cashReceivedStr) === v
                            ? 'bg-[#141414] text-white border-[#141414]'
                            : 'border-[#141414]/15 text-[#141414]/60 hover:border-[#141414]/40'
                        }`}
                      >
                        {v % 1 === 0 ? `R$${v.toFixed(0)}` : `R$${v.toFixed(2)}`}
                      </button>
                    ))
                  }
                </div>

                {/* Numpad */}
                <div className="grid grid-cols-3 gap-1.5">
                  {['7','8','9','4','5','6','1','2','3','⌫','0','.'].map(k => (
                    <button
                      key={k}
                      onClick={() => handleCashNumpad(k)}
                      className={`py-3 rounded-xl font-bold text-lg transition-all active:scale-95 select-none ${
                        k === '⌫'
                          ? 'bg-red-50 text-red-500 border border-red-100 hover:bg-red-100'
                          : 'bg-[#f5f5f3] text-[#141414] hover:bg-[#e8e8e6] border border-transparent'
                      }`}
                    >
                      {k}
                    </button>
                  ))}
                </div>

                {/* Ações */}
                <div className="flex gap-2 shrink-0">
                  <button
                    onClick={() => setIsCashModalOpen(false)}
                    className="flex-1 py-3 rounded-xl border-2 border-[#141414]/15 font-bold text-sm hover:border-[#141414]/30 transition-colors"
                  >
                    Cancelar
                  </button>
                  <button
                    onClick={handleCashConfirm}
                    disabled={cashReceivedNum < cashAmountDue - 0.01}
                    className="flex-[2] py-3 rounded-xl bg-[#141414] text-white font-bold text-sm shadow-lg disabled:opacity-30 active:scale-95 transition-all flex items-center justify-center gap-1.5"
                  >
                    <Check size={16} /> Confirmar
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Confirmation Popup */}
      <AnimatePresence>
        {isConfirming && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/40"
          >
            <motion.div
              ref={confirmPopupRef}
              tabIndex={-1}
              initial={{ scale: 0.93, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.93, opacity: 0 }}
              transition={{ duration: 0.15, ease: 'easeOut' }}
              className="bg-white p-8 rounded-3xl shadow-2xl max-w-xs w-full text-center space-y-6 outline-none"
            >
              <h3 className="font-serif italic text-2xl">Finalizar?</h3>
              <p className="text-sm opacity-60">Deseja concluir o pagamento desta comanda?</p>
              <div className="flex space-x-3">
                <button
                  ref={naoBtnRef}
                  onClick={() => setIsConfirming(false)}
                  disabled={isSubmitting}
                  className="flex-1 py-3 rounded-xl font-bold text-sm border border-[#141414]/10 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-wait focus:ring-2 focus:ring-[#141414]/30 focus:outline-none"
                >
                  Não
                </button>
                <button
                  ref={simBtnRef}
                  onClick={() => { void confirmFinal().catch(error => setErrorMessage(error?.message || 'Pagamento não confirmado. Confira o pedido antes de tentar novamente.')); }}
                  disabled={isSubmitting}
                  className="flex-1 bg-[#141414] text-[#E4E3E0] py-3 rounded-xl font-bold text-sm shadow-lg active:scale-95 transition-transform disabled:opacity-40 disabled:cursor-wait focus:ring-2 focus:ring-[#141414]/50 focus:outline-none"
                >
                  Sim
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </AnimatePresence>
  );
}
