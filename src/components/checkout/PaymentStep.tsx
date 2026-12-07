import React, { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertCircle,
  CalendarClock,
  Check,
  Clock,
  Copy,
  CreditCard,
  FlaskConical,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  formatBRL,
  formatDatePtBr,
  formatTaxId,
  type SignupBillingCalculation,
} from '../../lib/billingMath';
import type { PaymentPublicConfig, PlanDefinition } from '../../lib/planCatalog';

declare global {
  interface Window {
    AbacatePay?: {
      create: (options: {
        publicKey: string;
        amount: number;
        onCardChange?: (state: { canTokenize: boolean }) => void;
      }) => {
        canTokenize?: boolean;
        mount: (target: HTMLElement | string) => Promise<void>;
        tokenize: (customer: {
          name: string;
          email: string;
          taxId: string;
        }) => Promise<{ token: string }>;
        destroy: () => void;
      };
    };
  }
}

let abacateScriptPromise: Promise<void> | null = null;

function loadAbacatePayScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Ambiente sem browser'));
  if (window.AbacatePay) return Promise.resolve();
  if (abacateScriptPromise) return abacateScriptPromise;

  abacateScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://abacatepay.com/abacatepay.js"]');
    if (existing) {
      if (window.AbacatePay) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Não foi possível carregar o script de cartão da AbacatePay.')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://abacatepay.com/abacatepay.js';
    script.async = true;
    script.onload = () => {
      if (window.AbacatePay) resolve();
      else reject(new Error('SDK AbacatePay carregado, mas indisponível.'));
    };
    script.onerror = () => {
      abacateScriptPromise = null;
      reject(new Error('Não foi possível carregar o script de cartão da AbacatePay.'));
    };
    document.head.appendChild(script);
  });

  return abacateScriptPromise;
}

interface PixChargeState {
  chargeId: string;
  brCode: string;
  brCodeBase64?: string;
  expiresAt?: string;
  devMode?: boolean;
}

interface PaymentStepProps {
  sessionId: string;
  plan: PlanDefinition;
  billing: SignupBillingCalculation;
  paymentConfig: PaymentPublicConfig;
  customer: {
    name: string;
    email: string;
    taxId: string;
    cellphone: string;
  };
  onConfirmed: (result: { tenantId?: string | null; emailSent: boolean }) => void;
  onRestart: () => void;
}

export default function PaymentStep({
  sessionId,
  plan,
  billing,
  paymentConfig,
  customer,
  onConfirmed,
  onRestart,
}: PaymentStepProps) {
  const [method, setMethod] = useState<'PIX' | 'CARD'>('PIX');
  const [pixCharge, setPixCharge] = useState<PixChargeState | null>(null);
  const [pixLoading, setPixLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [simulatingPix, setSimulatingPix] = useState(false);

  const [cardScriptReady, setCardScriptReady] = useState(false);
  const [cardCanTokenize, setCardCanTokenize] = useState(false);
  const [cardSubmitting, setCardSubmitting] = useState(false);
  const [cardPendingWebhook, setCardPendingWebhook] = useState(false);
  const cardMountRef = useRef<HTMLDivElement | null>(null);
  const cardInstanceRef = useRef<ReturnType<NonNullable<Window['AbacatePay']>['create']> | null>(null);

  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  const amountCents = billing.amountTodayCents;

  // Polling enquanto pagamento Pix ou Cartão pendente aguarda confirmação / webhook
  const awaitingConfirmation = Boolean(pixCharge) || cardPendingWebhook;

  useEffect(() => {
    if (!awaitingConfirmation) return;
    let active = true;
    const poll = async () => {
      try {
        const res = await fetch(`/api/checkout/${encodeURIComponent(sessionId)}/status`, {
          headers: { Accept: 'application/json' },
        });
        if (!res.ok || !active) return;
        const data = await res.json();
        if (!active) return;
        if (data.status === 'paid' || data.status === 'activated') {
          onConfirmed({ tenantId: data.tenantId, emailSent: Boolean(data.emailSent) });
        } else if (data.status === 'failed') {
          setCardPendingWebhook(false);
          setError('O pagamento não foi aprovado pela operadora. Você pode tentar novamente ou pagar via Pix.');
        }
      } catch {
        // Continua tentando silenciosamente no próximo ciclo
      }
    };

    const interval = window.setInterval(poll, 3500);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [awaitingConfirmation, sessionId, onConfirmed]);

  // Monta iframe oficial abacatepay.js quando o usuário seleciona Cartão de Crédito
  useEffect(() => {
    if (method !== 'CARD') return;
    if (!paymentConfig.publicKey) {
      setCardScriptReady(false);
      return;
    }

    let canceled = false;
    let host: HTMLDivElement | null = null;
    setError('');
    setCardCanTokenize(false);

    loadAbacatePayScript()
      .then(async () => {
        if (canceled || !cardMountRef.current || !window.AbacatePay) return;
        host = document.createElement('div');
        cardMountRef.current.appendChild(host);
        const instance = window.AbacatePay.create({
          publicKey: paymentConfig.publicKey,
          amount: amountCents,
          onCardChange: ({ canTokenize }) => {
            if (!canceled) setCardCanTokenize(Boolean(canTokenize));
          },
        });
        cardInstanceRef.current = instance;
        await instance.mount(host);
        if (!canceled) setCardScriptReady(true);
      })
      .catch((err: any) => {
        if (!canceled) {
          setError(err?.message || 'Não foi possível carregar o formulário de cartão da AbacatePay.');
        }
      });

    return () => {
      canceled = true;
      setCardScriptReady(false);
      setCardCanTokenize(false);
      try {
        cardInstanceRef.current?.destroy();
      } catch {}
      cardInstanceRef.current = null;
      if (host) {
        host.remove();
        host = null;
      }
    };
  }, [method, paymentConfig.publicKey, amountCents]);

  const handleGeneratePix = async () => {
    setError('');
    setStatusMessage('');
    setPixLoading(true);
    try {
      const res = await fetch(`/api/checkout/${encodeURIComponent(sessionId)}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method: 'PIX' }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Não foi possível gerar o QR Code Pix.');
      }
      if (data.alreadyPaid || data.status === 'paid') {
        onConfirmed({ tenantId: data.tenantId, emailSent: Boolean(data.emailSent) });
        return;
      }
      setPixCharge({
        chargeId: data.chargeId,
        brCode: data.brCode || '',
        brCodeBase64: data.brCodeBase64,
        expiresAt: data.expiresAt,
        devMode: Boolean(data.devMode ?? paymentConfig.devMode),
      });
    } catch (err: any) {
      setError(err?.message || 'Erro ao gerar cobrança Pix.');
    } finally {
      setPixLoading(false);
    }
  };

  const handleCopyPix = async () => {
    if (!pixCharge?.brCode) return;
    try {
      await navigator.clipboard.writeText(pixCharge.brCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setError('Não foi possível copiar automaticamente. Selecione e copie o código manualmente.');
    }
  };

  const handleSimulatePix = async () => {
    setError('');
    setSimulatingPix(true);
    try {
      const res = await fetch(`/api/checkout/${encodeURIComponent(sessionId)}/simulate-pix`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao simular pagamento Pix.');
      if (data.status === 'paid') {
        onConfirmed({ tenantId: data.tenantId, emailSent: Boolean(data.emailSent) });
      } else {
        setStatusMessage('Simulação disparada! Aguardando confirmação...');
      }
    } catch (err: any) {
      setError(err?.message || 'Erro ao simular pagamento Pix.');
    } finally {
      setSimulatingPix(false);
    }
  };

  const handlePayCard = async () => {
    if (!cardInstanceRef.current || cardSubmitting) return;
    setError('');
    setStatusMessage('');
    setCardSubmitting(true);
    setCardCanTokenize(false);
    try {
      const { token } = await cardInstanceRef.current.tokenize({
        name: customer.name,
        email: customer.email,
        taxId: formatTaxId(customer.taxId),
      });
      if (!token) {
        throw new Error('Token de cartão não gerado pela AbacatePay.');
      }

      const res = await fetch(`/api/checkout/${encodeURIComponent(sessionId)}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method: 'CARD', token }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Não foi possível processar o pagamento com este cartão.');
      }
      if (data.status === 'paid' || data.alreadyPaid) {
        onConfirmed({ tenantId: data.tenantId, emailSent: Boolean(data.emailSent) });
        return;
      }
      setCardPendingWebhook(true);
      setStatusMessage('Pagamento enviado ao banco. Aguardando confirmação da AbacatePay...');
    } catch (err: any) {
      const msg =
        err?.message === 'THREE_DS_FAILED'
          ? 'A autenticação 3DS do banco não foi concluída. Tente novamente ou use Pix.'
          : err?.message || 'Não foi possível processar o pagamento com este cartão.';
      setError(msg);
      if (cardInstanceRef.current?.canTokenize) {
        setCardCanTokenize(true);
      }
    } finally {
      setCardSubmitting(false);
    }
  };

  return (
    <div className="checkout-step">
      {/* Indicador de etapas */}
      <ol className="checkout-stepper" aria-label="Etapas da contratação">
        <li className="is-done"><span>1</span> Cadastro</li>
        <li className="is-done"><span>2</span> Termos</li>
        <li className="is-active" aria-current="step"><span>3</span> Pagamento</li>
        <li><span>4</span> Ativação</li>
      </ol>

      <div className="checkout-heading">
        <div>
          <span className="checkout-kicker">
            <ShieldCheck size={14} aria-hidden="true" />
            Pagamento seguro · AbacatePay {paymentConfig.devMode ? '(Modo Teste)' : ''}
          </span>
          <h2>Escolha como pagar sua assinatura</h2>
          <p>
            Assim que a AbacatePay confirmar o pagamento, enviaremos automaticamente seu código de ativação para{' '}
            <strong>{customer.email}</strong>.
          </p>
        </div>
      </div>

      {/* Painel transparente com a regra do vencimento todo dia 10 */}
      <div className="payment-billing-banner">
        <div className="payment-billing-main">
          <span className="payment-billing-tag">
            <CalendarClock size={14} aria-hidden="true" />
            Vencimento fixo todo dia 10 do mês
          </span>
          <div className="payment-billing-row">
            <div>
              <strong>Plano {plan.name}</strong>
              <span>Mensalidade padrão: {formatBRL(plan.priceCents)}/mês · Sem fidelidade</span>
            </div>
            <div className="payment-billing-today">
              <small>{billing.chargeType === 'validation_100' ? 'Validação hoje' : '1ª parcela proporcional hoje'}</small>
              <strong>{formatBRL(amountCents)}</strong>
            </div>
          </div>
        </div>
        <div className="payment-billing-note">
          <p>{billing.explanation}</p>
          {billing.firstFullDueDateIso && (
            <p className="payment-billing-next">
              Próxima fatura (dia 10): <strong>{formatDatePtBr(billing.firstFullDueDateIso)}</strong> no valor de{' '}
              <strong>{formatBRL(billing.firstFullAmountCents)}</strong>
              {billing.validationCreditCents > 0 && ' (já com desconto do R$ 1,00 de validação)'}.
            </p>
          )}
        </div>
      </div>

      {!paymentConfig.enabled && (
        <div className="checkout-alert checkout-alert--warning" role="alert">
          <AlertCircle size={17} aria-hidden="true" />
          <span>
            O gateway AbacatePay ainda não está configurado nas variáveis de ambiente do servidor (<code>ABACATEPAY_API_KEY</code>).
          </span>
        </div>
      )}

      {/* Seletor Pix vs Cartão de Crédito (sem boleto) */}
      <div className="payment-methods" role="tablist" aria-label="Formas de pagamento disponíveis">
        <button
          type="button"
          role="tab"
          aria-selected={method === 'PIX'}
          className={`payment-method-tab ${method === 'PIX' ? 'is-selected' : ''}`}
          onClick={() => {
            setMethod('PIX');
            setError('');
          }}
        >
          <QrCode size={18} aria-hidden="true" />
          <div>
            <strong>Pix</strong>
            <span>Aprovação imediata por QR Code</span>
          </div>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={method === 'CARD'}
          className={`payment-method-tab ${method === 'CARD' ? 'is-selected' : ''}`}
          onClick={() => {
            setMethod('CARD');
            setError('');
          }}
        >
          <CreditCard size={18} aria-hidden="true" />
          <div>
            <strong>Cartão de Crédito</strong>
            <span>Cobrança automática todo dia 10</span>
          </div>
        </button>
      </div>

      {/* Conteúdo Pix */}
      {method === 'PIX' && (
        <div className="payment-panel" role="tabpanel">
          {!pixCharge ? (
            <div className="payment-pix-intro">
              <p>
                Gere seu QR Code Pix de <strong>{formatBRL(amountCents)}</strong> para confirmar a contratação agora. Nos meses seguintes, a fatura Pix será enviada antes do dia 10.
              </p>
              <button
                type="button"
                onClick={handleGeneratePix}
                disabled={pixLoading || !paymentConfig.enabled}
                className="checkout-btn checkout-btn--primary"
              >
                {pixLoading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Gerando QR Code Pix...
                  </>
                ) : (
                  <>
                    <QrCode size={16} aria-hidden="true" /> Gerar QR Code Pix ({formatBRL(amountCents)})
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="payment-pix-active">
              <div className="payment-pix-qr">
                {pixCharge.brCodeBase64 ? (
                  <img
                    src={
                      pixCharge.brCodeBase64.startsWith('data:')
                        ? pixCharge.brCodeBase64
                        : `data:image/png;base64,${pixCharge.brCodeBase64}`
                    }
                    alt="QR Code Pix para pagamento"
                    width={210}
                    height={210}
                  />
                ) : (
                  <QRCodeSVG value={pixCharge.brCode || 'pix'} size={200} bgColor="#fdfdf8" fgColor="#121614" />
                )}
              </div>

              <div className="payment-pix-details">
                <div className="payment-waiting-badge">
                  <Clock size={15} aria-hidden="true" />
                  <span>Aguardando confirmação automática da AbacatePay...</span>
                </div>

                <label className="payment-copy-label" htmlFor="pix-brcode">
                  Pix Copia e Cola
                </label>
                <div className="payment-copy-box">
                  <input id="pix-brcode" type="text" readOnly value={pixCharge.brCode} />
                  <button type="button" onClick={handleCopyPix} className="checkout-btn checkout-btn--primary">
                    {copied ? <><Check size={15} /> Copiado</> : <><Copy size={15} /> Copiar</>}
                  </button>
                </div>

                <p className="payment-pix-hint">
                  Abra o app do seu banco, leia o QR Code ou cole o código acima. Esta tela avançará automaticamente assim que o pagamento for confirmado.
                </p>

                <div className="payment-pix-tools">
                  <button
                    type="button"
                    onClick={handleGeneratePix}
                    disabled={pixLoading}
                    className="checkout-btn checkout-btn--secondary"
                  >
                    <RefreshCw size={14} aria-hidden="true" /> Atualizar QR Code
                  </button>

                  {pixCharge.devMode && (
                    <button
                      type="button"
                      onClick={handleSimulatePix}
                      disabled={simulatingPix}
                      className="checkout-btn checkout-btn--sandbox"
                    >
                      <FlaskConical size={14} aria-hidden="true" />
                      {simulatingPix ? 'Simulando...' : 'Simular pagamento Pix (Modo Teste)'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Conteúdo Cartão de Crédito (iframe seguro abacatepay.js) */}
      {method === 'CARD' && (
        <div className="payment-panel" role="tabpanel">
          {!paymentConfig.publicKey ? (
            <div className="checkout-alert checkout-alert--warning" role="alert">
              <AlertCircle size={17} aria-hidden="true" />
              <span>
                Chave pública da AbacatePay (<code>ABACATEPAY_PUBLIC_KEY</code>) não configurada no servidor. Configure a chave pública ou conclua usando <strong>Pix</strong>.
              </span>
            </div>
          ) : (
            <div className="payment-card-flow">
              <p className="payment-card-intro">
                Pague com Visa ou Mastercard em ambiente criptografado da AbacatePay. Seu cartão fica salvo por token seguro para a renovação automática todo dia 10 (sem fidelidade).
              </p>

              <div className="payment-card-frame-wrap">
                {!cardScriptReady && (
                  <div className="payment-card-loading">
                    <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                    <span>Carregando formulário seguro de cartão...</span>
                  </div>
                )}
                <div ref={cardMountRef} className="payment-card-mount" />
              </div>

              {cardPendingWebhook ? (
                <div className="payment-waiting-badge">
                  <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                  <span>Aguardando confirmação da operadora via AbacatePay...</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handlePayCard}
                  disabled={!cardCanTokenize || cardSubmitting}
                  className="checkout-btn checkout-btn--primary payment-card-submit"
                >
                  {cardSubmitting ? (
                    <>
                      <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Processando pagamento...
                    </>
                  ) : (
                    <>
                      <CreditCard size={16} aria-hidden="true" /> Pagar {formatBRL(amountCents)} no Cartão
                    </>
                  )}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {statusMessage && (
        <div className="checkout-alert checkout-alert--info" role="status">
          {statusMessage}
        </div>
      )}

      {error && (
        <div className="checkout-alert checkout-alert--error" role="alert">
          {error}
        </div>
      )}

      <div className="checkout-actions checkout-actions--subtle">
        <button type="button" onClick={onRestart} className="checkout-link-btn">
          Alterar plano ou dados cadastrais
        </button>
      </div>
    </div>
  );
}
