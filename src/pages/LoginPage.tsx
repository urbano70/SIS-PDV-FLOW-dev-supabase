import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { signInOwner, signUpOwner, sendPasswordReset, updateUserPassword } from '../lib/auth';
import FechaContaBrand from '../components/FechaContaBrand';
import { Eye, EyeOff } from 'lucide-react';

const REMEMBER_KEY     = 'fechaconta_remembered_email';
const REMEMBER_PWD_KEY = 'fechaconta_remembered_pwd';

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isReset = searchParams.get('mode') === 'reset';
  const planParam = searchParams.get('plan'); // 'free' | 'pro'

  const [mode, setMode] = useState<'login' | 'signup' | 'forgot' | 'reset' | 'pending' | 'activate'>(
    isReset ? 'reset' : planParam ? 'signup' : 'login'
  );
  const [email, setEmail] = useState(() => localStorage.getItem(REMEMBER_KEY) || '');
  const [password, setPassword] = useState(() => localStorage.getItem(REMEMBER_PWD_KEY) || '');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [establishmentName, setEstablishmentName] = useState('');
  const [remember, setRemember] = useState(() => !!localStorage.getItem(REMEMBER_KEY));
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [selectedPlan, setSelectedPlan] = useState<string>(planParam || 'free');

  const [accountDisabled, setAccountDisabled] = useState(false);

  const [activationPopup, setActivationPopup] = useState(false);
  const [pendingUserId, setPendingUserId] = useState('');
  const [activationCode, setActivationCode] = useState('');
  const [activationLoading, setActivationLoading] = useState(false);
  const [activationError, setActivationError] = useState('');

  useEffect(() => {
    if (isReset) setMode('reset');
  }, [isReset]);

  const reset = () => { setError(''); setSuccessMsg(''); };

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
        const signUpData = await signUpOwner(email, password, establishmentName, selectedPlan);
        const userId = signUpData?.user?.id;
        if (!userId) throw new Error('Erro ao criar conta. Tente novamente.');
        setPendingUserId(userId);
        setActivationCode('');
        setActivationError('');
        setMode('pending');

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
        : { email, code: activationCode };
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
        await signInOwner(email, password);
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

  const titles: Record<string, string> = {
    login: 'Entrar',
    signup: 'Criar conta',
    forgot: 'Recuperar senha',
    reset: 'Nova senha',
    activate: 'Ativar conta',
  };

  if (mode === 'pending') {
    return (
      <div className="min-h-screen bg-[#E4E3E0] flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          <div className="mb-8 flex justify-center">
            <div className="rounded-xl bg-[#030505] px-4 py-3"><FechaContaBrand /></div>
          </div>
          <div className="bg-white rounded-2xl border border-[#141414]/10 shadow-sm p-8 text-center space-y-4">
            <div className="w-14 h-14 bg-amber-100 rounded-full flex items-center justify-center mx-auto">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#b45309" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
              </svg>
            </div>
            <h2 className="font-serif italic text-xl font-bold text-[#141414]">Conta criada!</h2>
            <p className="text-sm text-[#141414]/60 leading-relaxed">
              Sua conta foi registrada com sucesso. Estamos aguardando a confirmação do pagamento.
              Assim que confirmarmos, você receberá o código de ativação.
            </p>
            <p className="text-xs text-[#141414]/40">
              Em caso de dúvidas, entre em contato com o suporte.
            </p>
            <button
              type="button"
              onClick={() => { setMode('activate'); setActivationError(''); }}
              className="w-full py-3 bg-[#141414] text-[#E4E3E0] rounded-xl font-bold hover:opacity-90 transition-opacity"
            >
              Já tenho meu código de ativação
            </button>
            <button
              type="button"
              onClick={() => { setMode('login'); reset(); }}
              className="w-full text-sm text-[#141414]/50 hover:text-[#141414] underline underline-offset-2 transition-colors"
            >
              Voltar ao login
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'activate') {
    return (
      <div className="min-h-screen bg-[#E4E3E0] flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          <div className="mb-8 flex justify-center">
            <div className="rounded-xl bg-[#030505] px-4 py-3"><FechaContaBrand /></div>
          </div>
          <div className="bg-white rounded-2xl border border-[#141414]/10 shadow-sm p-8">
            <div className="text-center mb-6">
              <div className="w-12 h-12 bg-[#141414] rounded-full flex items-center justify-center mx-auto mb-4">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                </svg>
              </div>
              <h2 className="font-serif italic text-xl font-bold text-[#141414]">Ativar conta</h2>
              <p className="text-sm text-[#141414]/60 mt-2">
                Informe seu e-mail e o código de 4 dígitos recebido do administrador.
              </p>
            </div>
            <form onSubmit={handleActivate} className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-[#141414] mb-1">E-mail</label>
                <input
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="seu@email.com"
                  required
                  className="w-full px-4 py-3 rounded-xl border border-[#141414]/20 bg-[#F5F5F3] text-[#141414] placeholder-[#141414]/30 focus:outline-none focus:ring-2 focus:ring-[#141414]/20"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#141414] mb-1">Código de ativação</label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{4}"
                  maxLength={4}
                  value={activationCode}
                  onChange={e => setActivationCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="0000"
                  autoFocus
                  required
                  className="w-full px-4 py-3 rounded-xl border border-[#141414]/20 bg-[#F5F5F3] text-[#141414] text-center text-2xl font-bold tracking-[0.5em] placeholder-[#141414]/20 focus:outline-none focus:ring-2 focus:ring-[#141414]/20"
                />
              </div>
              {activationError && (
                <div className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
                  {activationError}
                </div>
              )}
              <button
                type="submit"
                disabled={activationLoading || activationCode.length !== 4 || !email}
                className="w-full py-3 bg-[#141414] text-[#E4E3E0] rounded-xl font-bold hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {activationLoading ? 'Verificando...' : 'Ativar conta'}
              </button>
              <button
                type="button"
                onClick={() => { setMode('login'); reset(); setActivationCode(''); }}
                className="w-full text-sm text-[#141414]/50 hover:text-[#141414] underline underline-offset-2 transition-colors"
              >
                Voltar ao login
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  if (accountDisabled) {
    return (
      <div className="min-h-screen bg-[#E4E3E0] flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          <div className="mb-8 flex justify-center">
            <div className="rounded-xl bg-[#030505] px-4 py-3"><FechaContaBrand /></div>
          </div>
          <div className="bg-white rounded-2xl border border-[#141414]/10 shadow-sm p-8 text-center space-y-5">
            <div className="w-14 h-14 bg-amber-50 border border-amber-200 rounded-full flex items-center justify-center mx-auto">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#b45309" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
              </svg>
            </div>
            <div>
              <h2 className="font-serif italic text-xl font-bold text-[#141414] mb-2">Acesso temporariamente indisponível</h2>
              <p className="text-sm text-[#141414]/60 leading-relaxed">
                Parece que há informações pendentes em sua conta. Por favor, entre em contato com o suporte para resolver isso.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAccountDisabled(false)}
              className="w-full text-sm text-[#141414]/40 hover:text-[#141414]/70 underline underline-offset-2 transition-colors"
            >
              Voltar ao login
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#E4E3E0] flex items-center justify-center p-4">

      <div className="w-full max-w-md">
        <div className="mb-8 flex justify-center">
          <div className="rounded-xl bg-[#030505] px-4 py-3">
            <FechaContaBrand />
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-[#141414]/10 shadow-sm p-8">
          {/* Toggle — only for login/signup */}
          {(mode === 'login' || mode === 'signup') && (
            <div className="flex rounded-xl bg-[#E4E3E0] p-1 mb-8">
              <button
                type="button"
                onClick={() => { setMode('login'); reset(); }}
                className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${
                  mode === 'login' ? 'bg-white text-[#141414] shadow-sm' : 'text-[#141414]/50'
                }`}
              >
                Entrar
              </button>
              <button
                type="button"
                onClick={() => { setMode('signup'); reset(); }}
                className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${
                  mode === 'signup' ? 'bg-white text-[#141414] shadow-sm' : 'text-[#141414]/50'
                }`}
              >
                Criar conta
              </button>
            </div>
          )}

          {/* Forgot/Reset heading */}
          {(mode === 'forgot' || mode === 'reset') && (
            <h2 className="font-serif italic text-2xl font-bold text-[#141414] mb-6">
              {titles[mode]}
            </h2>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Signup: plan selector */}
            {mode === 'signup' && (
              <div>
                <label className="block text-sm font-semibold text-[#141414] mb-3">Escolha seu plano</label>
                <div className="grid grid-cols-2 gap-3">
                  {/* Free */}
                  <button
                    type="button"
                    onClick={() => setSelectedPlan('free')}
                    className={`rounded-xl border-2 p-4 text-left transition-all ${
                      selectedPlan === 'free'
                        ? 'border-[#141414] bg-[#141414] text-[#E4E3E0]'
                        : 'border-[#141414]/15 bg-[#F5F5F3] text-[#141414] hover:border-[#141414]/40'
                    }`}
                  >
                    <p className="font-bold text-sm mb-0.5">Gratuito</p>
                    <p className={`text-xs mb-3 ${selectedPlan === 'free' ? 'text-[#E4E3E0]/60' : 'text-[#141414]/40'}`}>
                      30 dias grátis
                    </p>
                    <ul className={`space-y-1 text-xs ${selectedPlan === 'free' ? 'text-[#E4E3E0]/80' : 'text-[#141414]/60'}`}>
                      <li>✓ 5 mesas</li>
                      <li>✓ 5 comandas</li>
                      <li>✓ 1 garçom</li>
                      <li>✓ Cardápio digital</li>
                    </ul>
                  </button>
                  {/* Pro */}
                  <button
                    type="button"
                    onClick={() => setSelectedPlan('pro')}
                    className={`rounded-xl border-2 p-4 text-left transition-all ${
                      selectedPlan === 'pro'
                        ? 'border-[#141414] bg-[#141414] text-[#E4E3E0]'
                        : 'border-[#141414]/15 bg-[#F5F5F3] text-[#141414] hover:border-[#141414]/40'
                    }`}
                  >
                    <p className="font-bold text-sm mb-0.5">Pro</p>
                    <p className={`text-xs mb-3 ${selectedPlan === 'pro' ? 'text-[#E4E3E0]/60' : 'text-[#141414]/40'}`}>
                      R$ 99 / mês
                    </p>
                    <ul className={`space-y-1 text-xs ${selectedPlan === 'pro' ? 'text-[#E4E3E0]/80' : 'text-[#141414]/60'}`}>
                      <li>✓ Mesas ilimitadas</li>
                      <li>✓ Multi-garçons</li>
                      <li>✓ KDS cozinha</li>
                      <li>✓ Suporte prioritário</li>
                    </ul>
                  </button>
                </div>
              </div>
            )}

            {/* Signup: establishment name */}
            {mode === 'signup' && (
              <div>
                <label className="block text-sm font-semibold text-[#141414] mb-1">
                  Nome do estabelecimento
                </label>
                <input
                  type="text"
                  value={establishmentName}
                  onChange={e => setEstablishmentName(e.target.value)}
                  placeholder="Ex: Pizzaria do João"
                  required
                  className="w-full px-4 py-3 rounded-xl border border-[#141414]/20 bg-[#F5F5F3] text-[#141414] placeholder-[#141414]/30 focus:outline-none focus:ring-2 focus:ring-[#141414]/20"
                />
              </div>
            )}

            {/* Email — shown in all modes except reset */}
            {mode !== 'reset' && (
              <div>
                <label className="block text-sm font-semibold text-[#141414] mb-1">E-mail</label>
                <input
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="seu@email.com"
                  required
                  className="w-full px-4 py-3 rounded-xl border border-[#141414]/20 bg-[#F5F5F3] text-[#141414] placeholder-[#141414]/30 focus:outline-none focus:ring-2 focus:ring-[#141414]/20"
                />
              </div>
            )}

            {/* Password — login and signup */}
            {(mode === 'login' || mode === 'signup') && (
              <div>
                <label className="block text-sm font-semibold text-[#141414] mb-1">Senha</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    minLength={6}
                    className="w-full px-4 py-3 pr-11 rounded-xl border border-[#141414]/20 bg-[#F5F5F3] text-[#141414] placeholder-[#141414]/30 focus:outline-none focus:ring-2 focus:ring-[#141414]/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(p => !p)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#141414]/40 hover:text-[#141414]/70"
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
            )}

            {/* New password fields — reset mode */}
            {mode === 'reset' && (
              <>
                <div>
                  <label className="block text-sm font-semibold text-[#141414] mb-1">Nova senha</label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={newPassword}
                      onChange={e => setNewPassword(e.target.value)}
                      placeholder="••••••••"
                      required
                      minLength={6}
                      className="w-full px-4 py-3 pr-11 rounded-xl border border-[#141414]/20 bg-[#F5F5F3] text-[#141414] placeholder-[#141414]/30 focus:outline-none focus:ring-2 focus:ring-[#141414]/20"
                    />
                    <button type="button" onClick={() => setShowPassword(p => !p)} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#141414]/40 hover:text-[#141414]/70">
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-[#141414] mb-1">Confirmar senha</label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    minLength={6}
                    className="w-full px-4 py-3 rounded-xl border border-[#141414]/20 bg-[#F5F5F3] text-[#141414] placeholder-[#141414]/30 focus:outline-none focus:ring-2 focus:ring-[#141414]/20"
                  />
                </div>
              </>
            )}

            {/* Remember me + Forgot password row — login only */}
            {mode === 'login' && (
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={e => setRemember(e.target.checked)}
                    className="w-4 h-4 rounded border-[#141414]/30 accent-[#141414]"
                  />
                  <span className="text-sm text-[#141414]/60">Memorizar</span>
                </label>
                <button
                  type="button"
                  onClick={() => { setMode('forgot'); reset(); }}
                  className="text-sm text-[#141414]/50 hover:text-[#141414] underline underline-offset-2 transition-colors"
                >
                  Esqueci a senha
                </button>
              </div>
            )}

            {error && (
              <div className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
                {error}
              </div>
            )}

            {successMsg && (
              <div className="px-4 py-3 rounded-xl bg-green-50 border border-green-200 text-green-700 text-sm">
                {successMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-[#141414] text-[#E4E3E0] rounded-xl font-bold hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? 'Aguarde...' : titles[mode]}
            </button>
          </form>

          {/* Back to login link */}
          {(mode === 'forgot' || mode === 'reset') && (
            <button
              type="button"
              onClick={() => { setMode('login'); reset(); }}
              className="w-full mt-4 text-sm text-[#141414]/50 hover:text-[#141414] transition-colors text-center underline underline-offset-2"
            >
              Voltar ao login
            </button>
          )}
        </div>

        <p className="text-center text-[#141414]/40 text-sm mt-6">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="underline underline-offset-2 hover:text-[#141414] transition-colors"
          >
            Voltar ao início
          </button>
        </p>

        {mode === 'login' && (
          <>
            <p className="text-center mt-4">
              <button
                type="button"
                onClick={() => { setMode('activate'); setActivationCode(''); setActivationError(''); }}
                className="text-sm text-[#141414]/50 hover:text-[#141414] underline underline-offset-2 transition-colors"
              >
                Ativar minha conta
              </button>
            </p>
            <p className="text-center mt-2">
              <button
                type="button"
                onClick={() => navigate('/admin')}
                className="text-[10px] text-[#141414]/15 hover:text-[#141414]/30 transition-colors"
              >
                modo dev
              </button>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
