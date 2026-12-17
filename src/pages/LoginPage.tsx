import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { signInOwner, sendPasswordReset, updateUserPassword } from '../lib/auth';
import FechaContaBrand from '../components/FechaContaBrand';
import TermsStep, { type SignupFormSnapshot } from '../components/checkout/TermsStep';
import PaymentStep from '../components/checkout/PaymentStep';
import {
  DEFAULT_PLANS,
  fetchPlansCatalog,
  type PaymentPublicConfig,
  type PlanDefinition,
} from '../lib/planCatalog';
import {
  BILLING_DUE_DAY,
  calculateSignupBilling,
  formatBRL,
  formatCellphone,
  formatTaxId,
  validateCellphone,
  validateEmail,
  validateTaxId,
  type SignupBillingCalculation,
} from '../lib/billingMath';
import { TERMS_VERSION } from '../lib/companyInfo';
import './LoginPage.css';
import { CalendarClock, Check, Eye, EyeOff, MailCheck, RefreshCw } from 'lucide-react';

const REMEMBER_KEY     = 'fechaconta_remembered_email';
const REMEMBER_PWD_KEY = 'fechaconta_remembered_pwd';

type AccessMode =
  | 'login'
  | 'signup'
  | 'terms'
  | 'payment'
  | 'forgot'
  | 'reset'
  | 'pending'
  | 'activate';

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isReset = searchParams.get('mode') === 'reset';
  const planParam = searchParams.get('plan');

  const [mode, setMode] = useState<AccessMode>(
    isReset ? 'reset' : planParam ? 'signup' : 'login'
  );
  const [plans, setPlans] = useState<PlanDefinition[]>(DEFAULT_PLANS);
  const [paymentConfig, setPaymentConfig] = useState<PaymentPublicConfig>({
    enabled: false,
    devMode: true,
    publicKey: '',
    pixEnabled: true,
    cardEnabled: false,
    billingDueDay: BILLING_DUE_DAY,
    minProrataCents: 1500,
    validationCents: 100,
  });

  const [email, setEmail] = useState(() => localStorage.getItem(REMEMBER_KEY) || '');
  const [password, setPassword] = useState(() => localStorage.getItem(REMEMBER_PWD_KEY) || '');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [establishmentName, setEstablishmentName] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [taxId, setTaxId] = useState('');
  const [cellphone, setCellphone] = useState('');
  const [remember, setRemember] = useState(() => !!localStorage.getItem(REMEMBER_KEY));
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [selectedPlanId, setSelectedPlanId] = useState<string>(planParam || 'free');
  const [accountDisabled, setAccountDisabled] = useState(false);

  // Estado do checkout em etapas (Termos -> Pagamento -> Ativação)
  const [checkoutSessionId, setCheckoutSessionId] = useState('');
  const [billingPreview, setBillingPreview] = useState<SignupBillingCalculation | null>(null);
  const [termsLoading, setTermsLoading] = useState(false);
  const [termsError, setTermsError] = useState('');

  const [pendingUserId, setPendingUserId] = useState('');
  const [activationNotice, setActivationNotice] = useState('');
  const [activationCode, setActivationCode] = useState('');
  const [activationLoading, setActivationLoading] = useState(false);
  const [activationError, setActivationError] = useState('');
  const [resendLoading, setResendLoading] = useState(false);
  const [resendFeedback, setResendFeedback] = useState('');

  useEffect(() => {
    let active = true;
    fetchPlansCatalog().then(catalog => {
      if (!active) return;
      setPlans(catalog.plans);
      setPaymentConfig(catalog.paymentConfig);
      if (planParam && catalog.plans.some(p => p.id === planParam || p.slug === planParam)) {
        setSelectedPlanId(planParam);
      } else if (!catalog.plans.some(p => p.id === selectedPlanId)) {
        setSelectedPlanId(catalog.plans[0]?.id || 'free');
      }
    });
    return () => { active = false; };
  }, [planParam]);

  useEffect(() => {
    if (isReset) setMode('reset');
  }, [isReset]);

  const selectedPlan = useMemo(
    () => plans.find(p => p.id === selectedPlanId || p.slug === selectedPlanId) || plans[0] || DEFAULT_PLANS[0],
    [plans, selectedPlanId]
  );

  const clientBillingPreview = useMemo(
    () => calculateSignupBilling(selectedPlan.isFree ? 0 : selectedPlan.priceCents, new Date()),
    [selectedPlan]
  );

  const activeBilling = billingPreview || clientBillingPreview;

  const reset = () => {
    setError('');
    setSuccessMsg('');
    setTermsError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    reset();
    setLoading(true);
    try {
      if (mode === 'login') {
        await signInOwner(email, password);
        if (remember) {
          localStorage.setItem(REMEMBER_KEY, email);
          localStorage.setItem(REMEMBER_PWD_KEY, password);
        } else {
          localStorage.removeItem(REMEMBER_KEY);
          localStorage.removeItem(REMEMBER_PWD_KEY);
        }
        navigate('/portal');

      } else if (mode === 'signup') {
        // Validação rigorosa antes de abrir a tela de Termos e Compromissos
        if (establishmentName.trim().length < 2) {
          throw new Error('Informe o nome do estabelecimento.');
        }
        if (customerName.trim().length < 3) {
          throw new Error('Informe o nome completo ou razão social do responsável.');
        }
        if (!validateTaxId(taxId)) {
          throw new Error('Informe um CPF ou CNPJ válido.');
        }
        if (!validateCellphone(cellphone)) {
          throw new Error('Informe um WhatsApp/celular válido com DDD.');
        }
        if (!validateEmail(email)) {
          throw new Error('Informe um endereço de e-mail válido.');
        }
        if (password.length < 6) {
          throw new Error('A senha deve ter pelo menos 6 caracteres.');
        }

        // Busca cálculo autoritativo do servidor (mantendo fallback local se offline)
        try {
          const previewRes = await fetch('/api/checkout/preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ planId: selectedPlan.id }),
          });
          if (previewRes.ok) {
            const previewData = await previewRes.json();
            if (previewData.billing) setBillingPreview(previewData.billing);
            if (previewData.paymentConfig) setPaymentConfig(previewData.paymentConfig);
          } else {
            setBillingPreview(clientBillingPreview);
          }
        } catch {
          setBillingPreview(clientBillingPreview);
        }

        setTermsError('');
        setMode('terms');

      } else if (mode === 'forgot') {
        await sendPasswordReset(email);
        setSuccessMsg('E-mail de recuperação enviado! Verifique sua caixa de entrada.');

      } else if (mode === 'reset') {
        if (newPassword !== confirmPassword) {
          setError('As senhas não coincidem.');
          return;
        }
        if (newPassword.length < 6) {
          setError('A senha deve ter pelo menos 6 caracteres.');
          return;
        }
        await updateUserPassword(newPassword);
        setSuccessMsg('Senha alterada com sucesso!');
        setTimeout(() => navigate('/portal'), 2000);
      }
    } catch (err: any) {
      if (err?.message === 'ACCOUNT_DISABLED') {
        setAccountDisabled(true);
      } else {
        setError(err?.message || 'Ocorreu um erro. Tente novamente.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmTerms = async () => {
    setTermsError('');
    setTermsLoading(true);
    try {
      const res = await fetch('/api/checkout/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          establishmentName: establishmentName.trim(),
          customerName: customerName.trim(),
          taxId,
          email: email.trim().toLowerCase(),
          cellphone,
          password,
          planId: selectedPlan.id,
          termsAccepted: true,
          termsVersion: TERMS_VERSION,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Não foi possível registrar seu cadastro.');
      }

      if (data.billing) setBillingPreview(data.billing);
      if (data.paymentConfig) setPaymentConfig(data.paymentConfig);
      setCheckoutSessionId(data.sessionId || '');

      if (data.flow === 'free') {
        setPendingUserId(data.tenantId || '');
        setActivationCode('');
        setActivationError('');
        setResendFeedback('');
        setActivationNotice(
          data.emailSent
            ? `Cadastro gratuito registrado! Enviamos seu código de ativação de 4 dígitos para ${email.trim().toLowerCase()}.`
            : `Cadastro gratuito registrado para ${email.trim().toLowerCase()}. Use o código de ativação enviado ao seu e-mail (ou clique em reenviar abaixo).`
        );
        setMode('activate');
        return;
      }

      setMode('payment');
    } catch (err: any) {
      setTermsError(err?.message || 'Erro ao iniciar a contratação.');
    } finally {
      setTermsLoading(false);
    }
  };

  const handlePaymentConfirmed = useCallback(
    (result: { tenantId?: string | null; emailSent: boolean }) => {
      if (result.tenantId) setPendingUserId(result.tenantId);
      setActivationCode('');
      setActivationError('');
      setResendFeedback('');
      setActivationNotice(
        result.emailSent
          ? `Pagamento confirmado pela AbacatePay! Enviamos seu código de ativação de 4 dígitos para ${email.trim().toLowerCase()}.`
          : `Pagamento confirmado pela AbacatePay! Sua conta foi liberada — caso o e-mail não chegue em instantes, clique em "Reenviar código".`
      );
      setMode('activate');
    },
    [email]
  );

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setActivationError('');
    if (activationCode.length !== 4) {
      setActivationError('Digite os 4 dígitos do código.');
      return;
    }
    setActivationLoading(true);
    try {
      const body = pendingUserId
        ? { userId: pendingUserId, code: activationCode }
        : { email: email.trim().toLowerCase(), code: activationCode };
      const r = await fetch('/api/auth/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok) {
        setActivationError(d.error || 'Código inválido.');
        return;
      }
      if (pendingUserId && password) {
        await signInOwner(email.trim().toLowerCase(), password);
        navigate('/portal');
      } else {
        setSuccessMsg('Conta ativada com sucesso! Faça login para continuar.');
        setActivationCode('');
        setPendingUserId('');
        setMode('login');
      }
    } catch (err: any) {
      setActivationError(err?.message || 'Erro ao ativar conta.');
    } finally {
      setActivationLoading(false);
    }
  };

  const handleResendActivation = async () => {
    if (!email.trim()) {
      setActivationError('Informe seu e-mail acima para reenviar o código.');
      return;
    }
    setResendLoading(true);
    setResendFeedback('');
    setActivationError('');
    try {
      const res = await fetch('/api/auth/resend-activation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Não foi possível reenviar o código.');
      }
      setResendFeedback('Novo código de 4 dígitos enviado para seu e-mail (validade de 24 horas).');
    } catch (err: any) {
      setActivationError(err?.message || 'Erro ao reenviar o código.');
    } finally {
      setResendLoading(false);
    }
  };

  const titles: Record<string, string> = {
    login: 'Entrar',
    signup: 'Cadastrar e ver Termos',
    forgot: 'Recuperar senha',
    reset: 'Nova senha',
    activate: 'Ativar conta',
  };

  const signupSnapshot: SignupFormSnapshot = {
    establishmentName,
    customerName,
    taxId,
    email,
    cellphone,
    password,
    planId: selectedPlan.id,
  };

  if (mode === 'pending') {
    return (
      <main className="fc-access" data-mode="pending">
        <div className="access-shell">
          <div className="access-card">
            <header className="access-header">
              <FechaContaBrand />
            </header>
            <div className="access-content text-center space-y-4">
              <div className="access-badge-icon">
                <MailCheck size={24} aria-hidden="true" />
              </div>
              <h2 className="text-xl font-bold text-[#121614]">Aguardando confirmação</h2>
              <p className="text-sm text-[#495542] leading-relaxed">
                Assim que a AbacatePay confirmar seu pagamento, você receberá o código de ativação de 4 dígitos no seu e-mail.
              </p>
              <button
                type="button"
                onClick={() => { setMode('activate'); setActivationError(''); }}
                className="checkout-btn checkout-btn--primary w-full"
              >
                Já tenho meu código de ativação
              </button>
              <button
                type="button"
                onClick={() => { setMode('login'); reset(); }}
                className="checkout-link-btn"
              >
                Voltar ao login
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (mode === 'activate') {
    return (
      <main className="fc-access" data-mode="activate">
        <div className="access-shell">
          <div className="access-card">
            <header className="access-header">
              <FechaContaBrand />
            </header>
            <div className="access-content">
              {checkoutSessionId && (
                <ol className="checkout-stepper mb-5" aria-label="Etapas da contratação">
                  <li className="is-done"><span>1</span> Cadastro</li>
                  <li className="is-done"><span>2</span> Termos</li>
                  {!selectedPlan.isFree && <li className="is-done"><span>3</span> Pagamento</li>}
                  <li className="is-active" aria-current="step">
                    <span>{selectedPlan.isFree ? '3' : '4'}</span> Ativação
                  </li>
                </ol>
              )}

              <div className="text-center mb-5">
                <div className="access-badge-icon">
                  <MailCheck size={24} aria-hidden="true" />
                </div>
                <h2 className="text-xl font-bold text-[#121614] mt-3">Ative sua conta</h2>
                <p className="text-sm text-[#495542] mt-1.5">
                  {activationNotice || 'Informe seu e-mail e o código de 4 dígitos enviado para sua caixa de entrada.'}
                </p>
              </div>

              <form onSubmit={handleActivate} className="space-y-4">
                <div>
                  <label htmlFor="activate-email" className="block text-sm font-semibold text-[#121614] mb-1">
                    E-mail
                  </label>
                  <input
                    id="activate-email"
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="seu@email.com"
                    required
                    className="access-input"
                  />
                </div>
                <div>
                  <label htmlFor="activate-code" className="block text-sm font-semibold text-[#121614] mb-1">
                    Código de ativação (4 dígitos)
                  </label>
                  <input
                    id="activate-code"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{4}"
                    maxLength={4}
                    value={activationCode}
                    onChange={e => setActivationCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="0000"
                    autoFocus
                    required
                    className="access-input text-center text-2xl font-bold tracking-[0.5em]"
                  />
                </div>

                {resendFeedback && (
                  <div className="checkout-alert checkout-alert--info" role="status">
                    {resendFeedback}
                  </div>
                )}

                {activationError && (
                  <div className="checkout-alert checkout-alert--error" role="alert">
                    {activationError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={activationLoading || activationCode.length !== 4 || !email}
                  className="checkout-btn checkout-btn--primary w-full"
                >
                  {activationLoading ? 'Verificando...' : 'Ativar conta e entrar'}
                </button>

                <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                  <button
                    type="button"
                    onClick={handleResendActivation}
                    disabled={resendLoading}
                    className="checkout-link-btn inline-flex items-center gap-1.5"
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                    {resendLoading ? 'Reenviando...' : 'Reenviar código'}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setMode('login'); reset(); setActivationCode(''); }}
                    className="checkout-link-btn"
                  >
                    Voltar ao login
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (accountDisabled) {
    return (
      <main className="fc-access" data-mode="disabled">
        <div className="access-shell">
          <div className="access-card">
            <header className="access-header">
              <FechaContaBrand />
            </header>
            <div className="access-content text-center space-y-4">
              <h2 className="text-xl font-bold text-[#121614]">Acesso temporariamente indisponível</h2>
              <p className="text-sm text-[#495542] leading-relaxed">
                Parece que há informações pendentes em sua conta. Entre em contato com o suporte para regularizar.
              </p>
              <button
                type="button"
                onClick={() => setAccountDisabled(false)}
                className="checkout-link-btn"
              >
                Voltar ao login
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="fc-access" data-mode={mode}>
      <div className="access-shell">
        <div className="access-card">
          <header className="access-header">
            <FechaContaBrand />
            {(mode === 'login' || mode === 'signup') && (
              <div className="access-tabs" role="group" aria-label="Acesso ao estabelecimento">
                <button
                  type="button"
                  onClick={() => { setMode('login'); reset(); }}
                  aria-pressed={mode === 'login'}
                >
                  Entrar
                </button>
                <button
                  type="button"
                  onClick={() => { setMode('signup'); reset(); }}
                  aria-pressed={mode === 'signup'}
                >
                  Criar conta
                </button>
              </div>
            )}
          </header>

          <div className="access-content">
            {mode === 'terms' && (
              <TermsStep
                formData={signupSnapshot}
                plan={selectedPlan}
                billing={activeBilling}
                loading={termsLoading}
                error={termsError}
                onBack={() => { setTermsError(''); setMode('signup'); }}
                onConfirm={handleConfirmTerms}
              />
            )}

            {mode === 'payment' && (
              <PaymentStep
                sessionId={checkoutSessionId}
                plan={selectedPlan}
                billing={activeBilling}
                paymentConfig={paymentConfig}
                customer={{
                  name: customerName.trim(),
                  email: email.trim().toLowerCase(),
                  taxId,
                  cellphone,
                }}
                onConfirmed={handlePaymentConfirmed}
                onRestart={() => {
                  setCheckoutSessionId('');
                  setMode('signup');
                }}
              />
            )}

            {(mode === 'login' || mode === 'signup' || mode === 'forgot' || mode === 'reset') && (
              <>
                {(mode === 'forgot' || mode === 'reset') && (
                  <h2 className="font-serif italic text-2xl font-bold text-[#121614] mb-6">
                    {titles[mode]}
                  </h2>
                )}

                {mode === 'signup' && (
                  <ol className="checkout-stepper mb-4" aria-label="Etapas da contratação">
                    <li className="is-active" aria-current="step"><span>1</span> Cadastro</li>
                    <li><span>2</span> Termos</li>
                    {!selectedPlan.isFree && <li><span>3</span> Pagamento</li>}
                    <li><span>{selectedPlan.isFree ? '3' : '4'}</span> Ativação</li>
                  </ol>
                )}

                <form onSubmit={handleSubmit} className="access-form">
                  {/* Seletor dinâmico de planos */}
                  {mode === 'signup' && (
                    <fieldset className="access-plans">
                      <legend>Escolha seu plano</legend>
                      <div className="access-options">
                        {plans.map(plan => (
                          <label className="access-plan" key={plan.id}>
                            <input
                              type="radio"
                              name="plan"
                              value={plan.id}
                              checked={selectedPlan.id === plan.id}
                              aria-label={plan.name}
                              aria-describedby={`plan-${plan.id}-details`}
                              onChange={() => {
                                setSelectedPlanId(plan.id);
                                setBillingPreview(null);
                              }}
                            />
                            <span className="access-plan-title">{plan.name}</span>
                            <span id={`plan-${plan.id}-details`}>
                              <span className="access-price">
                                {plan.isFree
                                  ? `R$ 0 · ${plan.periodLabel}`
                                  : `${formatBRL(plan.priceCents)} / mês`}
                              </span>
                              <span className="access-benefits">
                                {plan.signupHighlights.map(item => (
                                  <span key={item}><Check size={13} aria-hidden="true" />{item}</span>
                                ))}
                              </span>
                            </span>
                          </label>
                        ))}
                      </div>

                      {!selectedPlan.isFree && (
                        <div className="access-billing-hint">
                          <CalendarClock size={15} aria-hidden="true" />
                          <span>
                            <strong>Vencimento todo dia {BILLING_DUE_DAY}.</strong> {clientBillingPreview.headline}. Sem taxa de implantação e sem fidelidade.
                          </span>
                        </div>
                      )}
                    </fieldset>
                  )}

                  <div className="access-fields">
                    {mode === 'signup' && (
                      <>
                        <div>
                          <label htmlFor="access-establishment" className="block text-sm font-semibold text-[#121614] mb-1">
                            Nome do estabelecimento
                          </label>
                          <input
                            id="access-establishment"
                            type="text"
                            value={establishmentName}
                            onChange={e => setEstablishmentName(e.target.value)}
                            placeholder="Ex: Pizzaria do João"
                            required
                            className="access-input"
                          />
                        </div>

                        <div>
                          <label htmlFor="access-customer-name" className="block text-sm font-semibold text-[#121614] mb-1">
                            Nome completo ou Razão Social
                          </label>
                          <input
                            id="access-customer-name"
                            type="text"
                            value={customerName}
                            onChange={e => setCustomerName(e.target.value)}
                            placeholder="Responsável ou razão social"
                            required
                            className="access-input"
                          />
                        </div>

                        <div className="access-field-row">
                          <div>
                            <label htmlFor="access-tax-id" className="block text-sm font-semibold text-[#121614] mb-1">
                              CPF ou CNPJ
                            </label>
                            <input
                              id="access-tax-id"
                              type="text"
                              inputMode="numeric"
                              value={taxId}
                              onChange={e => setTaxId(formatTaxId(e.target.value))}
                              placeholder="000.000.000-00"
                              required
                              className="access-input"
                            />
                          </div>
                          <div>
                            <label htmlFor="access-cellphone" className="block text-sm font-semibold text-[#121614] mb-1">
                              WhatsApp / Celular
                            </label>
                            <input
                              id="access-cellphone"
                              type="tel"
                              inputMode="tel"
                              value={cellphone}
                              onChange={e => setCellphone(formatCellphone(e.target.value))}
                              placeholder="(65) 99999-9999"
                              required
                              className="access-input"
                            />
                          </div>
                        </div>
                      </>
                    )}

                    {mode !== 'reset' && (
                      <div>
                        <label htmlFor="access-email" className="block text-sm font-semibold text-[#121614] mb-1">
                          E-mail
                        </label>
                        <input
                          id="access-email"
                          type="email"
                          value={email}
                          onChange={e => setEmail(e.target.value)}
                          placeholder="seu@email.com"
                          required
                          className="access-input"
                        />
                      </div>
                    )}

                    {(mode === 'login' || mode === 'signup') && (
                      <div>
                        <label htmlFor="access-password" className="block text-sm font-semibold text-[#121614] mb-1">
                          Senha
                        </label>
                        <div className="relative">
                          <input
                            id="access-password"
                            type={showPassword ? 'text' : 'password'}
                            value={password}
                            onChange={e => setPassword(e.target.value)}
                            placeholder="Mínimo 6 caracteres"
                            required
                            minLength={6}
                            className="access-input pr-11"
                          />
                          <button
                            type="button"
                            aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                            onClick={() => setShowPassword(p => !p)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-[#495542] hover:text-[#121614]"
                          >
                            {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                          </button>
                        </div>
                      </div>
                    )}

                    {mode === 'reset' && (
                      <>
                        <div>
                          <label htmlFor="access-new-password" className="block text-sm font-semibold text-[#121614] mb-1">
                            Nova senha
                          </label>
                          <div className="relative">
                            <input
                              id="access-new-password"
                              type={showPassword ? 'text' : 'password'}
                              value={newPassword}
                              onChange={e => setNewPassword(e.target.value)}
                              placeholder="••••••••"
                              required
                              minLength={6}
                              className="access-input pr-11"
                            />
                            <button
                              type="button"
                              aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                              onClick={() => setShowPassword(p => !p)}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#495542] hover:text-[#121614]"
                            >
                              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                            </button>
                          </div>
                        </div>
                        <div>
                          <label htmlFor="access-confirm-password" className="block text-sm font-semibold text-[#121614] mb-1">
                            Confirmar senha
                          </label>
                          <input
                            id="access-confirm-password"
                            type={showPassword ? 'text' : 'password'}
                            value={confirmPassword}
                            onChange={e => setConfirmPassword(e.target.value)}
                            placeholder="••••••••"
                            required
                            minLength={6}
                            className="access-input"
                          />
                        </div>
                      </>
                    )}

                    {mode === 'login' && (
                      <div className="flex items-center justify-between">
                        <label className="flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={remember}
                            onChange={e => setRemember(e.target.checked)}
                            className="w-4 h-4 rounded border-[#879580] accent-[#121614]"
                          />
                          <span className="text-sm text-[#495542]">Memorizar</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => { setMode('forgot'); reset(); }}
                          className="text-sm text-[#495542] hover:text-[#121614] underline underline-offset-2 transition-colors"
                        >
                          Esqueci a senha
                        </button>
                      </div>
                    )}

                    {error && (
                      <div className="checkout-alert checkout-alert--error" role="alert">
                        {error}
                      </div>
                    )}

                    {successMsg && (
                      <div className="checkout-alert checkout-alert--info" role="status">
                        {successMsg}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-3 rounded-xl font-bold hover:opacity-95 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {loading ? 'Aguarde...' : titles[mode]}
                    </button>
                  </div>
                </form>

                {(mode === 'forgot' || mode === 'reset') && (
                  <button
                    type="button"
                    onClick={() => { setMode('login'); reset(); }}
                    className="w-full mt-4 text-sm text-[#495542] hover:text-[#121614] transition-colors text-center underline underline-offset-2"
                  >
                    Voltar ao login
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <footer className="access-footer">
          <p>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="underline underline-offset-2 hover:text-[#121614] transition-colors"
            >
              Voltar ao início
            </button>
          </p>
          <p>
            <Link to="/termos" className="underline underline-offset-2 hover:text-[#121614] transition-colors">
              Termos de Uso
            </Link>
          </p>
          <p>
            <Link to="/privacidade" className="underline underline-offset-2 hover:text-[#121614] transition-colors">
              Privacidade
            </Link>
          </p>
          <p>
            <Link to="/cancelamento" className="underline underline-offset-2 hover:text-[#121614] transition-colors">
              Cancelamento
            </Link>
          </p>

          {mode === 'login' && (
            <>
              <p>
                <button
                  type="button"
                  onClick={() => { setMode('activate'); setActivationCode(''); setActivationError(''); setActivationNotice(''); }}
                  className="text-sm text-[#495542] hover:text-[#121614] underline underline-offset-2 transition-colors"
                >
                  Ativar minha conta
                </button>
              </p>
              <p>
                <button
                  type="button"
                  onClick={() => navigate('/admin')}
                  className="text-[10px] text-[#121614]/20 hover:text-[#121614]/40 transition-colors"
                >
                  modo dev
                </button>
              </p>
            </>
          )}
        </footer>
      </div>
    </main>
  );
}
