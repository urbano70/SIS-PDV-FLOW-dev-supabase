import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, CreditCard, RefreshCcw, RotateCcw, X } from 'lucide-react';
import {
  createStonePosOrder,
  cancelStonePosOrder,
  createStoneRequestId,
  forgetStoneRequestId,
  getStoneOptions,
  getStoneOrder,
  isStonePaymentSettled,
  isStoneRequestActive,
  readStoneRequestId,
  rememberStoneRequestId,
  StonePosHttpError,
  type StonePaymentMethod,
  type StonePosOptions,
  type StonePosPublicRequest,
} from '../lib/stone-pos-client';

export interface StonePaymentPanelProps {
  isOpen: boolean;
  orderId: string | number;
  amountCents: number;
  payerName?: string;
  selectedItems?: Record<string, number>;
  orderFinalized?: boolean;
  tenantId?: string;
  stoneConnectEnabled: boolean;
  canMutate: () => boolean;
  canMutateMessage?: string;
  onBeforeClose?: (handler: (() => Promise<boolean>) | null) => void;
  onPaymentSettled?: (request: StonePosPublicRequest) => void;
}

const POLL_INTERVAL_MS = 5_000;
const POLL_MAX_MS = 10 * 60 * 1_000;
const POST_TIMEOUT_MS = 30_000;

type PanelError = { code: string; message: string } | null;

function errorCode(error: unknown): string {
  if (error instanceof StonePosHttpError) return error.code;
  return 'STONE_NETWORK_ERROR';
}

function userMessage(error: unknown): string {
  const code = errorCode(error);
  switch (code) {
    case 'STONE_TIMEOUT':
      return 'A resposta da Stone demorou. O estado ficou desconhecido; consulte novamente antes de tentar outra cobrança.';
    case 'STONE_NETWORK_ERROR':
      return 'Não foi possível confirmar a comunicação com a Stone. O estado ficou desconhecido; consulte novamente antes de tentar outra cobrança.';
    case 'STONE_HTTP_401':
    case 'STONE_HTTP_403':
    case 'STONE_AUTH_REQUIRED':
      return 'A sessão administrativa não autorizou esta operação.';
    case 'STONE_CASH_REGISTER_CLOSED':
      return 'Abra um caixa antes de enviar uma cobrança Stone.';
    case 'STONE_POS_PRODUCTION_KEY':
      return 'O POS físico exige a Account/chave de produção destinada à homologação pela Stone.';
    case 'STONE_OPTIONS_UNAVAILABLE':
      return 'Não foi possível consultar as opções da Stone.';
    case 'STONE_ORDER_LOOKUP_FAILED':
      return 'Não foi possível consultar o último pedido Stone desta comanda.';
    case 'STONE_ORDER_CREATE_FAILED':
      return 'A cobrança Stone não foi criada. Confira a configuração antes de tentar novamente.';
    case 'STONE_POS_PAYMENT_ALREADY_SETTLED':
      return 'Esta cobrança já foi aprovada ou estornada e não pode ser cancelada por este botão.';
    case 'STONE_POS_REQUEST_NOT_CANCELABLE':
      return 'Esta tentativa não está mais em um estado cancelável. Consulte o status antes de continuar.';
    case 'STONE_POS_CANCEL_PERSISTENCE_UNKNOWN':
      return 'A Stone confirmou o cancelamento, mas o registro local não foi salvo. Não crie outra cobrança até consultar o status.';
    case 'STONE_INVALID_RESPONSE':
      return 'A resposta da Stone não pôde ser validada.';
    default:
      return code.startsWith('STONE_') ? `A Stone informou ${code}.` : 'Não foi possível concluir a operação Stone.';
  }
}

function missingMessage(code: string): string {
  switch (code) {
    case 'STONE_CONNECT_DISABLED':
      return 'Ative o Stone Connect em Configurações → Operação → Pagamento Stone.';
    case 'STONE_ACCOUNT_TENANT_BINDING':
      return 'A Account Stone não está vinculada ao estabelecimento deste sistema.';
    case 'STONE_ACCOUNT_AMBIGUOUS':
      return 'Mais de uma Account Stone foi encontrada para este estabelecimento.';
    case 'STONE_POS_PRODUCTION_KEY':
      return 'O POS físico exige a Account/chave de produção destinada à homologação pela Stone.';
    case 'STONE_SECRET_KEY':
      return 'A Secret Key da Account Stone não foi configurada corretamente no servidor.';
    case 'STONE_WEBHOOK_CREDENTIALS':
      return 'Configure STONE_WEBHOOK_USERNAME e STONE_WEBHOOK_PASSWORD no servidor.';
    case 'STONE_ORDER_MODE':
      return 'O modo da cobrança precisa ser Listado ou Direto.';
    case 'STONE_SERVICE_REFERER_NAME':
      return 'A identificação de serviço da Stone ainda não está configurada no servidor.';
    case 'STONE_TERMINAL_SERIAL':
      return 'O serial textual da máquina ainda não foi configurado.';
    case 'STONE_TERMINAL_ASSIGNMENT':
      return 'Há terminais Stone cadastrados, mas este usuário/perfil ainda não possui um terminal associado.';
    default:
      return `Código de configuração pendente: ${code}`;
  }
}

function formatCents(amountCents: number): string {
  return (Math.max(0, amountCents) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function statusPresentation(request: StonePosPublicRequest): { label: string; detail: string; className: string } {
  const paymentStatus = request.paymentStatus.trim().toUpperCase();
  if (paymentStatus === 'PAID') {
    return { label: 'PAID · Pagamento confirmado', detail: 'A confirmação veio do status financeiro sincronizado.', className: 'border-green-300 bg-green-50 text-green-800' };
  }
  if (paymentStatus === 'REFUNDED') {
    return { label: 'REFUNDED · Pagamento estornado', detail: 'O status financeiro atual é estornado; não há nova baixa neste painel.', className: 'border-amber-300 bg-amber-50 text-amber-800' };
  }
  if (request.state === 'FAILED') {
    return { label: 'FAILED · Cobrança não criada', detail: request.errorCode ? `Código: ${request.errorCode}` : 'A Stone não criou esta cobrança.', className: 'border-red-300 bg-red-50 text-red-800' };
  }
  if (request.state === 'CANCELED') {
    return { label: 'CANCELED · Cobrança cancelada', detail: 'A cobrança pendente foi cancelada na Stone. Nenhuma baixa ou emissão fiscal foi realizada.', className: 'border-stone-300 bg-stone-100 text-stone-700' };
  }
  if (request.state === 'UNKNOWN') {
    return { label: 'UNKNOWN · Estado desconhecido', detail: 'Consulte novamente. Uma nova cobrança está bloqueada para evitar duplicidade.', className: 'border-amber-300 bg-amber-50 text-amber-900' };
  }
  if (request.state === 'SENDING') {
    return { label: 'SENDING · Enviando', detail: 'A solicitação foi registrada; aguardando o retorno da integração.', className: 'border-blue-300 bg-blue-50 text-blue-800' };
  }
  return { label: 'AWAITING_PAYMENT · Aguardando pagamento', detail: 'Selecione a comanda na máquina, ou conclua crédito/débito direto em 1 parcela.', className: 'border-blue-300 bg-blue-50 text-blue-800' };
}

export default function StonePaymentPanel({ isOpen, orderId, amountCents, payerName, selectedItems, orderFinalized = false, tenantId, stoneConnectEnabled, canMutate, canMutateMessage = 'A conexão administrativa ainda não está sincronizada.', onBeforeClose, onPaymentSettled }: StonePaymentPanelProps) {
  const scopeKey = `${tenantId || 'unknown'}:${String(orderId)}`;
  const [options, setOptions] = useState<StonePosOptions | null>(null);
  const [request, setRequest] = useState<StonePosPublicRequest | null>(null);
  const requestRef = useRef<StonePosPublicRequest | null>(null);
  const requestIdRef = useRef<string | null>(null);
  const requestScopeRef = useRef(scopeKey);
  const canMutateRef = useRef(canMutate);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [showRefundHelp, setShowRefundHelp] = useState(false);
  const isSubmittingRef = useRef(false);
  const [directMethod, setDirectMethod] = useState<StonePaymentMethod>('credit');
  const [panelError, setPanelError] = useState<PanelError>(null);
  const [transportUncertain, setTransportUncertain] = useState(false);
  const [pollingExpired, setPollingExpired] = useState(false);
  const [selectedTerminalId, setSelectedTerminalId] = useState('');
  const pollDeadlineRef = useRef(0);
  const pollInFlightRef = useRef(false);
  const settledRequestIdRef = useRef<string | null>(null);

  useEffect(() => { canMutateRef.current = canMutate; }, [canMutate]);
  useEffect(() => { requestRef.current = request; }, [request]);
  useEffect(() => {
    if (!request || !isStonePaymentSettled(request.paymentStatus) || settledRequestIdRef.current === request.id) return;
    settledRequestIdRef.current = request.id;
    onPaymentSettled?.(request);
    // PAID é o estado da operação Stone. Em pagamento por convidado, o
    // pedido continua aberto e precisa aceitar uma nova operação para o
    // próximo convidado. Só preserve a operação encerrada quando o pedido
    // inteiro foi finalizado.
    if (request.paymentStatus.trim().toUpperCase() === 'PAID' && !orderFinalized) {
      requestIdRef.current = null;
      forgetStoneRequestId(tenantId, orderId);
      requestRef.current = null;
      setRequest(null);
      setTransportUncertain(false);
      setPollingExpired(false);
      settledRequestIdRef.current = null;
    }
  }, [onPaymentSettled, orderFinalized, orderId, request, tenantId]);

  useEffect(() => {
    requestScopeRef.current = scopeKey;
    requestRef.current = null;
    requestIdRef.current = null;
    pollInFlightRef.current = false;
    pollDeadlineRef.current = 0;
    isSubmittingRef.current = false;
    setOptions(null);
    setRequest(null);
    setIsLoading(false);
    setIsSubmitting(false);
    setIsCancelling(false);
    setShowRefundHelp(false);
    setPanelError(null);
    setTransportUncertain(false);
    setPollingExpired(false);
    setSelectedTerminalId('');
    settledRequestIdRef.current = null;
  }, [scopeKey]);

  // Effects run after render. Until the scope reset effect commits, hide the
  // previous sale instead of briefly displaying or enabling its request.
  const scopeIsCurrent = requestScopeRef.current === scopeKey;
  const visibleRequest = scopeIsCurrent ? request : null;
  const visibleOptions = scopeIsCurrent ? options : null;

  const applyRequest = useCallback((next: StonePosPublicRequest | null) => {
    requestRef.current = next;
    setRequest(next);
    if (next) setTransportUncertain(false);
  }, []);

  const refreshLastRequest = useCallback(async (showLoading = false): Promise<StonePosPublicRequest | null> => {
    if (pollInFlightRef.current) return requestRef.current;
    const requestScope = scopeKey;
    pollInFlightRef.current = true;
    if (showLoading) setIsLoading(true);
    try {
      const next = await getStoneOrder(orderId);
      if (requestScopeRef.current !== requestScope) return requestRef.current;
      applyRequest(next);
      setPanelError(null);
      return next;
    } catch (error) {
      if (requestScopeRef.current !== requestScope) return requestRef.current;
      setPanelError({ code: errorCode(error), message: userMessage(error) });
      return requestRef.current;
    } finally {
      pollInFlightRef.current = false;
      if (showLoading && requestScopeRef.current === requestScope) setIsLoading(false);
    }
  }, [applyRequest, orderId, scopeKey]);

  useEffect(() => {
    if (!onBeforeClose) return;
    const closeHandler = async () => {
      const current = requestRef.current;
      if (!current || isStonePaymentSettled(current.paymentStatus) || current.state === 'CANCELED') return true;
      if (!isStoneRequestActive(current) || !current.externalOrderId || !canMutateRef.current()) return false;
      try {
        const canceled = await cancelStonePosOrder(orderId);
        applyRequest(canceled);
        return true;
      } catch (error) {
        setPanelError({ code: errorCode(error), message: userMessage(error) });
        return false;
      }
    };
    onBeforeClose(closeHandler);
    return () => onBeforeClose(null);
  }, [applyRequest, onBeforeClose, orderId]);

  // Opening the panel always performs both read-only recovery calls. It never
  // replays a previous POST, including after a remount.
  useEffect(() => {
    if (!isOpen || !stoneConnectEnabled) return;
    let disposed = false;
    const requestScope = scopeKey;
    requestIdRef.current = readStoneRequestId(tenantId, orderId);
    setIsLoading(true);
    setPanelError(null);
    setPollingExpired(false);
    pollDeadlineRef.current = Date.now() + POLL_MAX_MS;

    Promise.allSettled([getStoneOptions(orderId), getStoneOrder(orderId)]).then(([optionsResult, requestResult]) => {
      if (disposed) return;
      if (optionsResult.status === 'fulfilled' && requestScopeRef.current === requestScope) {
        setOptions(optionsResult.value);
      } else if (optionsResult.status === 'rejected' && requestScopeRef.current === requestScope) {
        setPanelError({ code: errorCode(optionsResult.reason), message: userMessage(optionsResult.reason) });
      }
      if (requestResult.status === 'fulfilled') {
        if (requestScopeRef.current === requestScope) applyRequest(requestResult.value);
      } else {
        if (requestScopeRef.current === requestScope) setPanelError({ code: errorCode(requestResult.reason), message: userMessage(requestResult.reason) });
      }
      if (requestScopeRef.current === requestScope) setIsLoading(false);
    });

    return () => { disposed = true; };
  }, [applyRequest, isOpen, orderId, scopeKey, stoneConnectEnabled, tenantId]);

  // Polling is intentionally read-only and finite. The POST is only reached by
  // handleSubmit, which is called by the explicit user button below.
  useEffect(() => {
    if (!isOpen || !stoneConnectEnabled || !scopeIsCurrent || !visibleRequest?.id) return;
    const interval = window.setInterval(() => {
      const current = requestRef.current;
      if (!current || !isStoneRequestActive(current) || isStonePaymentSettled(current.paymentStatus)) {
        window.clearInterval(interval);
        return;
      }
      if (Date.now() >= pollDeadlineRef.current) {
        setPollingExpired(true);
        window.clearInterval(interval);
        return;
      }
      void refreshLastRequest(false);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [isOpen, refreshLastRequest, scopeIsCurrent, stoneConnectEnabled, visibleRequest?.id]);

  if (!stoneConnectEnabled) return null;

  const optionReady = !!visibleOptions?.enabled && !!visibleOptions.configured && !!visibleOptions.terminalConfigured;
  const activeRequest = isStoneRequestActive(visibleRequest);
  const requestSettled = !!visibleRequest && isStonePaymentSettled(visibleRequest.paymentStatus);
  const paymentStatus = visibleRequest?.paymentStatus.trim().toUpperCase();
  const paymentPaid = paymentStatus === 'PAID';
  const paymentRefunded = paymentStatus === 'REFUNDED';
  const blockedByUnknown = transportUncertain || visibleRequest?.state === 'UNKNOWN';
  const blockedByRequest = activeRequest || requestSettled || blockedByUnknown;
  const terminalReady = optionReady || (!!visibleOptions?.terminalSelectionRequired && !!selectedTerminalId);
  const selectedTerminal = visibleOptions?.terminalChoices?.find(terminal => terminal.id === selectedTerminalId);
  const statusTerminalName = visibleOptions?.terminalName || selectedTerminal?.name || visibleOptions?.terminalSerial || 'Stone';
  const statusWaiterName = visibleOptions?.terminalWaiterName || selectedTerminal?.waiterName;
  const statusPayer = visibleOptions?.payerLabel || statusWaiterName || 'Operador';
  const submitDisabled = isLoading || isSubmitting || !terminalReady || !canMutateRef.current() || blockedByRequest;
  const presented = visibleRequest ? statusPresentation(visibleRequest) : null;

  const handleSubmit = async (retryCanceled = false) => {
    const canceledRequest = visibleRequest?.state === 'CANCELED';
    if (retryCanceled && canceledRequest) {
      // A Order remota cancelada nunca é reutilizada. A nova tentativa recebe
      // outro requestId e o backend recalcula o saldo atual do pedido.
      requestIdRef.current = null;
      forgetStoneRequestId(tenantId, orderId);
      applyRequest(null);
    }
    if (isSubmittingRef.current || isSubmitting || !visibleOptions || !terminalReady || !canMutateRef.current()) {
      if (!canMutateRef.current()) setPanelError({ code: 'STONE_NOT_READY', message: canMutateMessage });
      return;
    }
    if (blockedByUnknown || activeRequest || requestSettled || (blockedByRequest && !(retryCanceled && canceledRequest))) return;

    // A FAILED request was explicitly rejected by the server. A new attempt is
    // allowed only after this click; uncertain/active requests never get a new id.
    if (visibleRequest?.state === 'FAILED') {
      requestIdRef.current = null;
      forgetStoneRequestId(tenantId, orderId);
    }
    const requestId = requestIdRef.current || createStoneRequestId();
    requestIdRef.current = requestId;
    rememberStoneRequestId(tenantId, orderId, requestId);
    const requestScope = scopeKey;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setPanelError(null);

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), POST_TIMEOUT_MS);
    try {
      const created = await createStonePosOrder(orderId, {
        requestId,
        amountCents,
        ...(payerName?.trim() ? { payerName: payerName.trim() } : {}),
        ...(selectedItems && Object.keys(selectedItems).length > 0 ? { selectedItems } : {}),
        ...(visibleOptions.mode === 'direct' ? { paymentMethod: directMethod } : {}),
        ...(selectedTerminalId ? { terminalId: selectedTerminalId } : {}),
      }, { signal: controller.signal });
      if (requestScopeRef.current !== requestScope) return;
      applyRequest(created);
      setTransportUncertain(false);
    } catch (error) {
      if (requestScopeRef.current !== requestScope) return;
      if (error instanceof StonePosHttpError && error.transport) {
        // Keep the exact id. The next action is GET recovery, never POST replay.
        setTransportUncertain(true);
      }
      setPanelError({ code: errorCode(error), message: userMessage(error) });
    } finally {
      window.clearTimeout(timeout);
      if (requestScopeRef.current === requestScope) {
        isSubmittingRef.current = false;
        setIsSubmitting(false);
      }
    }
  };

  const handleRefresh = async () => {
    setPollingExpired(false);
    await refreshLastRequest(true);
  };

  const handleCancel = async () => {
    const current = requestRef.current;
    if (!current || !isStoneRequestActive(current) || isStonePaymentSettled(current.paymentStatus) || isCancelling) return;
    if (!window.confirm('Cancelar esta cobrança pendente na Stone? Esta ação não baixa a venda nem emite nota.')) return;
    setIsCancelling(true);
    setPanelError(null);
    try {
      const canceled = await cancelStonePosOrder(orderId);
      applyRequest(canceled);
      setPollingExpired(false);
    } catch (error) {
      setPanelError({ code: errorCode(error), message: userMessage(error) });
    } finally {
      setIsCancelling(false);
    }
  };

  const handleRefreshFinancialStatus = async () => {
    setPollingExpired(false);
    await refreshLastRequest(true);
  };

  const missingText = visibleOptions?.missing?.length ? visibleOptions.missing.map(missingMessage).join(' ') : null;

  return (
    <section className="mt-3 rounded-xl border border-stone-200 bg-stone-50/80 p-3" aria-label="Pagamento Stone">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-stone-800 text-white">
            <CreditCard size={16} />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold leading-tight text-stone-800">Stone Connect</p>
            <p className="text-[10px] leading-snug text-stone-500">Cobrança pelo valor selecionado e saldo pendente</p>
          </div>
        </div>
        {visibleOptions && <span className="shrink-0 rounded-md bg-stone-200/70 px-2 py-1 text-[9px] font-semibold uppercase tracking-wide text-stone-600">{visibleOptions.mode}</span>}
      </div>

      <p className="mt-2 rounded-lg border border-amber-200/70 bg-amber-50 px-2.5 py-1.5 text-[10px] leading-snug text-amber-900">
        Não altere o valor no POS. O valor selecionado e o saldo pendente são calculados pelo sistema e validados no servidor.
      </p>

      {isLoading && <p className="mt-2 text-[10px] font-bold text-stone-500">Consultando opções e último pedido Stone…</p>}
      {!isLoading && visibleOptions?.terminalSelectionRequired && (
        <label className="mt-2 block rounded-xl border border-blue-200 bg-blue-50 px-2.5 py-2 text-[9px] font-bold text-blue-900">
          Escolha a maquininha para este pagamento
          <select value={selectedTerminalId} onChange={event => setSelectedTerminalId(event.target.value)} className="mt-1 w-full rounded-lg border border-blue-200 bg-white px-2 py-2 text-[10px] font-bold text-stone-800">
            <option value="">Selecione um terminal</option>
            {(visibleOptions.terminalChoices || []).map(terminal => <option key={terminal.id} value={terminal.id}>{terminal.name} · {terminal.serial}{terminal.waiterName ? ` · ${terminal.waiterName}` : ''}</option>)}
          </select>
          {visibleRequest?.state === 'CANCELED' && (
            <button type="button" onClick={() => setSelectedTerminalId('')} className="mt-1.5 text-[9px] font-bold text-blue-700 underline underline-offset-2">
              Escolher outra maquininha
            </button>
          )}
        </label>
      )}
      {activeRequest && !requestSettled && (
        <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-2 text-[9px] font-bold leading-snug text-amber-900">
          Realizando pagamento · {statusPayer}<br />Maquininha: {statusTerminalName}{statusWaiterName && statusWaiterName !== statusPayer ? ` · Garçom vinculado: ${statusWaiterName}` : ''}
        </div>
      )}
      {panelError && (
        <div className="mt-2 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-2.5 py-2 text-[9px] font-semibold leading-snug text-red-800">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <span>{panelError.message}</span>
        </div>
      )}

      {!isLoading && visibleOptions && !optionReady && !visibleOptions.terminalSelectionRequired && (
        <div className="mt-2 rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-[9px] leading-snug text-stone-600">
          <p className="font-bold text-stone-800">Stone indisponível para cobrança</p>
          {visibleOptions.missing.length > 0 ? (
            <ul className="mt-1 space-y-1">
              {visibleOptions.missing.map(code => <li key={code} className="flex items-start gap-1.5"><span className="mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" /><span><strong>{missingMessage(code)}</strong> <code className="ml-1 text-[8px] opacity-55">{code}</code></span></li>)}
            </ul>
          ) : <p className="mt-0.5">{missingText || 'A integração ainda não está habilitada ou configurada no servidor.'}</p>}
        </div>
      )}

      {terminalReady && (
        <>
          {visibleOptions?.mode === 'listed' ? (
            <p className="mt-2 rounded-lg border border-blue-200/70 bg-blue-50 px-2.5 py-1.5 text-[10px] leading-snug text-blue-900">
              Modo listado: depois do envio, selecione esta comanda na máquina Stone.
            </p>
          ) : (
            <label className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-[9px] font-bold text-stone-700">
              <span>Forma no POS (1 parcela)</span>
              <select value={directMethod} onChange={event => setDirectMethod(event.target.value as StonePaymentMethod)} disabled={blockedByRequest || isSubmitting} className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-[10px] font-bold outline-none">
                <option value="credit">Crédito</option>
                <option value="debit">Débito</option>
              </select>
            </label>
          )}

          {presented && (
            <div className={`mt-2 rounded-xl border px-2.5 py-2 ${presented.className}`}>
              <div className="flex items-start gap-2">
                {presented.label.startsWith('PAID') ? <Check size={14} className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />}
                <div className="min-w-0">
                  <p className="text-[10px] font-bold leading-tight">{presented.label}</p>
                  <p className="mt-0.5 text-[9px] leading-snug">{presented.detail}</p>
                  <p className="mt-1 text-[9px] font-bold">Valor recebido do servidor: {formatCents(visibleRequest!.amountCents)}</p>
                </div>
              </div>
            </div>
          )}

          {paymentPaid && (
            <div className="mt-2 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-2 text-[9px] leading-snug text-amber-900">
              <p className="font-bold">Para devolver um pagamento aprovado</p>
              <p className="mt-0.5">Use a função de estorno no terminal Stone ou no Portal Stone. O botão Cancelar cobrança não estorna pagamentos aprovados.</p>
            </div>
          )}

          {pollingExpired && isStoneRequestActive(visibleRequest) && (
            <p className="mt-2 text-[9px] font-semibold text-amber-800">A consulta automática terminou após 10 minutos. Use “Consultar status” para uma nova leitura.</p>
          )}
          {transportUncertain && (
            <p className="mt-2 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-2 text-[9px] font-bold leading-snug text-amber-900">
              Estado desconhecido: nova cobrança bloqueada até recuperar o resultado desta tentativa.
            </p>
          )}
          {!canMutateRef.current() && !requestSettled && (
            <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-2 text-[9px] font-bold leading-snug text-amber-900">{canMutateMessage}</p>
          )}

          <div className="mt-3 flex flex-wrap gap-2 sm:justify-end">
            {paymentPaid && (
              <button type="button" onClick={() => setShowRefundHelp(true)} disabled={isLoading || isSubmitting || isCancelling} className="min-h-11 flex-1 sm:flex-none rounded-lg border border-amber-300 bg-white px-3 py-2 text-[11px] font-semibold text-amber-800 disabled:cursor-wait disabled:opacity-40">
                <RotateCcw size={12} className="mr-1 inline" /> Como estornar
              </button>
            )}
            {(paymentPaid || paymentRefunded) && (
              <button type="button" onClick={() => { void handleRefreshFinancialStatus(); }} disabled={isLoading || isSubmitting || isCancelling} className="min-h-11 flex-1 sm:flex-none rounded-lg border border-stone-300 bg-white px-3 py-2 text-[11px] font-semibold text-stone-700 disabled:cursor-wait disabled:opacity-40">
                <RefreshCcw size={12} className="mr-1 inline" /> Atualizar status
              </button>
            )}
            {activeRequest && !requestSettled && !transportUncertain && !!visibleRequest?.externalOrderId && (
              <button type="button" onClick={() => { void handleCancel(); }} disabled={isLoading || isSubmitting || isCancelling || !canMutateRef.current()} className="min-h-11 flex-1 sm:flex-none rounded-lg border border-red-300 bg-white px-3 py-2 text-[11px] font-semibold text-red-700 disabled:cursor-wait disabled:opacity-40">
                {isCancelling ? 'Cancelando…' : 'Cancelar cobrança'}
              </button>
            )}
            {(visibleRequest?.state === 'UNKNOWN' || transportUncertain || pollingExpired) && (
              <button type="button" onClick={() => { void handleRefresh(); }} disabled={isLoading || isSubmitting} className="min-h-11 flex-1 sm:flex-none rounded-lg border border-stone-300 bg-white px-3 py-2 text-[11px] font-semibold text-stone-700 disabled:cursor-wait disabled:opacity-40">
                <RefreshCcw size={12} className="mr-1 inline" /> Consultar status
              </button>
            )}
            {!visibleRequest ? (
              <button type="button" onClick={() => { void handleSubmit(); }} disabled={submitDisabled} aria-busy={isSubmitting} className="min-h-11 w-full sm:w-auto sm:min-w-44 rounded-lg bg-stone-800 px-4 py-2.5 text-xs font-semibold text-white transition-opacity disabled:cursor-wait disabled:opacity-40">
                {isSubmitting ? 'Enviando…' : visibleOptions?.mode === 'listed' ? 'Enviar para a Stone' : 'Enviar crédito/débito'}
              </button>
            ) : visibleRequest.state === 'FAILED' ? (
              <button type="button" onClick={() => { void handleSubmit(); }} disabled={submitDisabled} className="min-h-11 w-full sm:w-auto rounded-lg border border-red-300 bg-white px-4 py-2.5 text-xs font-semibold text-red-700 disabled:cursor-wait disabled:opacity-40">
                Tentar nova cobrança
              </button>
            ) : visibleRequest.state === 'CANCELED' ? (
              <button type="button" onClick={() => { void handleSubmit(true); }} disabled={isLoading || isSubmitting || isCancelling || !terminalReady || !canMutateRef.current()} className="min-h-11 w-full sm:w-auto rounded-lg border border-stone-400 bg-stone-800 px-4 py-2.5 text-xs font-semibold text-white disabled:cursor-wait disabled:opacity-40">
                {isSubmitting ? 'Enviando novamente…' : 'Enviar novamente'}
              </button>
            ) : null}
          </div>
          {!visibleRequest && !transportUncertain && <p className="mt-1.5 text-center sm:text-right text-[10px] text-stone-500">O envio só ocorre ao clicar no botão.</p>}

          {showRefundHelp && paymentPaid && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Orientações de estorno">
              <div className="w-full max-w-sm rounded-2xl border border-stone-200 bg-white p-4 shadow-xl">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-stone-800">Estornar pagamento</p>
                    <p className="mt-0.5 text-[10px] text-stone-500">O estorno não é executado automaticamente pelo FechaConta.</p>
                  </div>
                  <button type="button" onClick={() => setShowRefundHelp(false)} className="rounded-lg p-1 text-stone-500 hover:bg-stone-100" aria-label="Fechar orientações"><X size={16} /></button>
                </div>
                <ol className="mt-3 space-y-2 text-[10px] leading-snug text-stone-700">
                  <li><strong>1. Terminal Stone:</strong> abra a transação aprovada e utilize a opção de estorno, quando disponível.</li>
                  <li><strong>2. Portal Stone:</strong> localize a cobrança pelo pedido, valor ou referência e solicite o estorno.</li>
                  <li><strong>3. FechaConta:</strong> aguarde o evento <code>charge.refunded</code> ou use “Atualizar status”.</li>
                </ol>
                <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-2 text-[9px] font-semibold leading-snug text-amber-900">Não tente criar uma nova cobrança nem use “Cancelar cobrança” para um pagamento já aprovado.</p>
                <button type="button" onClick={() => setShowRefundHelp(false)} className="mt-3 w-full rounded-xl bg-stone-800 px-3 py-2 text-[10px] font-bold text-white">Entendi</button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
