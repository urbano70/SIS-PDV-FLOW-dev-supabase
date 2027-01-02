import React, { useState, useEffect, useCallback } from 'react';
import { usePWA } from '../hooks/usePWA';
import {
  Activity,
  ArrowUpRight,
  Building2,
  CalendarDays,
  ChartNoAxesCombined,
  ChevronRight,
  CircleCheck,
  Clock3,
  Database,
  LayoutDashboard,
  LogOut,
  Mail,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Users,
  Wifi,
} from 'lucide-react';
import './AdminPage.css';
import { useNavigate } from 'react-router-dom';
import { parseDeliveryModuleResponse } from '../lib/delivery-module';

// ── Types ─────────────────────────────────────────────────────────────────────
interface Tenant {
  id: string;
  email: string;
  name: string;
  plan: string;
  createdAt: string;
  lastSignIn: string | null;
  isOnline: boolean;
  activatedAt: string | null;
  disabled?: boolean;
  disabledReason?: string | null;
}
interface Order {
  id: string;
  table_id: string | null;
  waiter_name: string | null;
  status: string;
  is_comanda: boolean;
  timestamp: string;
  items: any[];
  payment_log: any[];
}
interface FiscalNote {
  id: string;
  order_id: string;
  chave_acesso: string | null;
  status: string;
  protocolo: string | null;
  total: number | null;
  ambiente: string | null;
  modelo: string | null;
  serie: string | null;
  numero: string | null;
  error_detail: string | null;
  created_at: string;
}
interface Cashier {
  id: string;
  cash_register_name: string;
  opened_at: string | null;
  closed_at: string | null;
  total_sales: number | null;
  created_at: string;
}
interface Waiter {
  id: string;
  name: string;
  status: string;
  role: string;
}
interface ServerStats {
  uptime: number;
  memRss: number;
  memHeap: number;
  memHeapTotal: number;
  connectedSockets: number;
  activeTenants: number;
  nodeVersion: string;
  platform: string;
  samples: Sample[];
}
type TenantTab = 'orders' | 'notes' | 'cashiers' | 'waiters' | 'backups' | 'ficha';
interface BackupFile {
  nome: string;
  tamanho: number;
  criadoEm: string | null;
}
type MainTab = 'overview' | 'tenants' | 'server' | 'activations' | 'email';

// ── Helpers ───────────────────────────────────────────────────────────────────
const TOKEN_KEY = 'fechaconta_dev_token';

function devFetch(path: string, init: RequestInit = {}) {
  const token = localStorage.getItem(TOKEN_KEY) || '';
  return fetch(path, { ...init, headers: { ...(init.headers || {}), 'x-dev-token': token } }).then((r) => {
    if (r.status === 401) {
      localStorage.removeItem(TOKEN_KEY);
      window.dispatchEvent(new Event('dev-unauthorized'));
    }
    return r;
  });
}

// A request belongs to one resource. Keep the last successful snapshot during
// refresh and discard responses from an old tenant, tab or unmounted session.
function useDevResource<T>(path: string | null, interval: number, watchOrders = false) {
  const [snapshot, setSnapshot] = useState<{ path: string; data?: T; error?: boolean } | null>(null);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let timer: number;
    let busy = false;
    let loaded = false;
    async function load() {
      if (busy || controller.signal.aborted) return;
      clearTimeout(timer);
      busy = true;
      try {
        const url = watchOrders && loaded ? path + '?watch=1' : path;
        const response = await devFetch(url, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error();
        const data = await response.json();
        loaded = true;
        if (!controller.signal.aborted) setSnapshot({ path, data });
      } catch {
        loaded = false;
        if (!controller.signal.aborted)
          setSnapshot((old) => ({ path, data: old?.path === path ? old.data : undefined, error: true }));
      } finally {
        busy = false;
        if (!controller.signal.aborted && !document.hidden)
          timer = window.setTimeout(load, watchOrders && loaded ? 150 : interval);
      }
    }
    const visible = () => {
      if (!document.hidden) void load();
      else clearTimeout(timer);
    };
    visible();
    document.addEventListener('visibilitychange', visible);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [path, interval, revision, watchOrders]);
  const current = snapshot?.path === path ? snapshot : null;
  return { data: current?.data, error: current?.error, refresh };
}

function Notice({ error = false }: { error?: boolean }) {
  return (
    <p className="adm-message" role="status">
      {error ? 'Não foi possível atualizar. A consulta será repetida automaticamente.' : 'Consultando dados…'}
    </p>
  );
}

function fmtDate(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
function fmtMoney(val: number | null) {
  if (val == null) return '—';
  return val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
function fmtBytes(b: number) {
  if (b > 1024 * 1024 * 1024) return `${(b / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (b > 1024 * 1024) return `${(b / 1024 / 1024).toFixed(0)} MB`;
  return `${(b / 1024).toFixed(0)} KB`;
}
function fmtUptime(s: number) {
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

const STATUS_COLORS: Record<string, string> = {
  AUTORIZADO: 'bg-emerald-500/20 text-emerald-400',
  AUTORIZADO_COM_ALERTA: 'bg-yellow-500/20 text-yellow-400',
  REJEITADO: 'bg-red-500/20 text-red-400',
  CANCELADO: 'bg-orange-500/20 text-orange-400',
  PROCESSANDO: 'bg-blue-500/20 text-blue-400',
  RESULTADO_DESCONHECIDO: 'bg-gray-500/20 text-gray-400',
  finalizada: 'bg-emerald-500/20 text-emerald-400',
  open: 'bg-blue-500/20 text-blue-400',
  parcial: 'bg-yellow-500/20 text-yellow-400',
};

function StatusBadge({ s }: { s: string }) {
  const cls = STATUS_COLORS[s] || 'bg-gray-500/20 text-gray-400';
  return <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${cls}`}>{s}</span>;
}

// ── Login Screen ──────────────────────────────────────────────────────────────
function LoginScreen({ onLogin }: { onLogin: (token: string) => void }) {
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const r = await fetch('/api/dev/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const d = await r.json();
      if (!r.ok || !d.token) {
        setError(d.error || 'Credenciais inválidas');
      } else {
        localStorage.setItem(TOKEN_KEY, d.token);
        onLogin(d.token);
      }
    } catch {
      setError('Erro de conexão');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="adm-login-wrap">
      <div className="adm-login-box">
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <div style={{ width: 44, height: 44, background: '#4f46e5', borderRadius: 14, display: 'grid', placeItems: 'center', margin: '0 auto 14px' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
          </div>
          <h1 style={{ color: '#fff', fontSize: 20, fontWeight: 700, margin: 0 }}>Modo Dev</h1>
          <p style={{ color: '#6b7280', fontSize: 13, marginTop: 4 }}>FechaConta — Painel Administrativo</p>
        </div>
        <form onSubmit={handleSubmit} style={{ background: '#111', borderRadius: 16, border: '1px solid rgba(255,255,255,0.06)', padding: '20px 20px 24px', display: 'grid', gap: 14 }}>
          <div>
            <label style={{ display: 'block', fontSize: 11, color: '#9ca3af', marginBottom: 5, textTransform: 'uppercase', letterSpacing: '0.07em' }}>Usuário</label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              required
              style={{ width: '100%', padding: '12px 12px', background: '#1a1a1a', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 10, color: '#fff', fontSize: 16, boxSizing: 'border-box' }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 11, color: '#9ca3af', marginBottom: 5, textTransform: 'uppercase', letterSpacing: '0.07em' }}>Senha</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              style={{ width: '100%', padding: '12px 12px', background: '#1a1a1a', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 10, color: '#fff', fontSize: 16, boxSizing: 'border-box' }}
            />
          </div>
          {error && <p style={{ color: '#f87171', fontSize: 13, margin: 0 }}>{error}</p>}
          <button
            type="submit"
            disabled={loading}
            style={{ padding: '13px', background: '#4f46e5', color: '#fff', borderRadius: 10, fontSize: 15, fontWeight: 600, opacity: loading ? 0.5 : 1, marginTop: 2 }}
          >
            {loading ? 'Aguarde…' : 'Entrar'}
          </button>
        </form>
        <div style={{ marginTop: 20, textAlign: 'center' }}>
          <button type="button" onClick={() => navigate('/login')} style={{ fontSize: 12, color: '#6b7280' }}>
            ← Voltar ao modo Cliente
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Activations Panel ────────────────────────────────────────────────────────
interface PendingActivation {
  userId: string;
  email: string;
  name: string;
  code: string;
  plan: string;
  createdAt: string;
}

// Planos disponíveis — adicione novos itens aqui para expandir as opções
const PLANS = [
  { value: 'free', label: 'Gratuito (Trial)' },
  { value: 'pro', label: 'Pro — R$ 99/mês' },
];

function planLabel(plan: string) {
  plan = plan.toLowerCase();
  if (plan === 'pro' || plan === 'premium') return { text: 'Pro', cls: 'bg-indigo-500/20 text-indigo-300' };
  return { text: 'Gratuito', cls: 'bg-emerald-500/20 text-emerald-400' };
}

function CreateUserPanel({ onCreated }: { onCreated: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [plan, setPlan] = useState('free');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ code: string; email: string } | null>(null);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(''); setResult(null); setCopied(false);
    setLoading(true);
    try {
      const r = await devFetch('/api/dev/create-user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password, name: name.trim(), plan }),
      });
      const d = await r.json();
      if (!r.ok) { setErr(d.error || 'Erro ao criar usuário.'); return; }
      setResult({ code: d.code, email: d.email });
      setEmail(''); setPassword(''); setName(''); setPlan('free');
      onCreated();
    } catch { setErr('Erro de conexão.'); }
    finally { setLoading(false); }
  };

  const copy = () => {
    if (result) navigator.clipboard.writeText(result.code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
  };

  return (
    <section className="adm-panel" style={{ marginBottom: 16 }}>
      <div className="adm-panel-head">
        <h2>Cadastrar novo usuário</h2>
      </div>
      {result ? (
        <div style={{ padding: '12px 0' }}>
          <p style={{ color: '#a3e635', fontSize: 12, marginBottom: 8 }}>
            Usuário <strong>{result.email}</strong> criado com sucesso.
          </p>
          <p style={{ fontSize: 11, color: '#9ca3af', marginBottom: 6 }}>
            Código de ativação — repasse ao cliente:
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontFamily: 'monospace', fontSize: 28, fontWeight: 700, letterSpacing: '0.3em', color: '#fff', background: '#1a1a2e', padding: '6px 16px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.1)' }}>
              {result.code}
            </span>
            <button className="adm-link" onClick={copy}>{copied ? '✓ Copiado' : 'Copiar'}</button>
          </div>
          <button className="adm-link" style={{ marginTop: 10 }} onClick={() => setResult(null)}>
            Cadastrar outro
          </button>
        </div>
      ) : (
        <form onSubmit={handleCreate} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 12px', paddingTop: 8 }}>
          <div style={{ gridColumn: '1 / -1' }}>
            <label className="adm-label">Nome do estabelecimento</label>
            <input className="adm-input" value={name} onChange={e => setName(e.target.value)} placeholder="Ex: Pizzaria do João" required />
          </div>
          <div>
            <label className="adm-label">E-mail</label>
            <input className="adm-input" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="cliente@email.com" required />
          </div>
          <div>
            <label className="adm-label">Senha inicial</label>
            <input className="adm-input" type="text" value={password} onChange={e => setPassword(e.target.value)} placeholder="mínimo 6 caracteres" minLength={6} required />
          </div>
          <div>
            <label className="adm-label">Plano</label>
            <select className="adm-input" value={plan} onChange={e => setPlan(e.target.value)}>
              {PLANS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </div>
          {err && <p style={{ gridColumn: '1 / -1', color: '#f87171', fontSize: 12 }}>{err}</p>}
          <div style={{ gridColumn: '1 / -1', marginTop: 4 }}>
            <button type="submit" disabled={loading} className="adm-btn-primary">
              {loading ? 'Criando...' : 'Criar e gerar código'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function EmailPreviewModal({ activation, onClose }: { activation: PendingActivation; onClose: () => void }) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const { text: planText } = planLabel(activation.plan);
  const subject = 'Seu código de ativação FechaConta';
  const body = `Olá, ${activation.name || 'usuário'}!\n\nSeu cadastro foi recebido com sucesso.\n\nPlano: ${planText}\nCódigo de ativação: ${activation.code}\n\nAcesse fechaconta.app/login e informe esse código para ativar sua conta.\n\nAté logo,\nEquipe FechaConta`;

  return (
    <dialog ref={dialog} className="adm-dialog" aria-label="E-mail de ativação" onCancel={onClose}>
      <div className="bg-[#111] border border-white/10 rounded-2xl w-full max-w-lg shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/5">
          <h3 className="text-white font-semibold text-sm">Preview do E-mail de Ativação</h3>
          <button
            aria-label="Fechar"
            onClick={onClose}
            className="text-gray-500 hover:text-gray-300 text-lg leading-none"
          >
            ×
          </button>
        </div>
        <div className="px-6 py-5 space-y-4">
          <div className="space-y-2 text-sm">
            <div className="flex gap-2">
              <span className="text-gray-500 w-16 shrink-0">Para:</span>
              <span className="text-white">{activation.email}</span>
            </div>
            <div className="flex gap-2">
              <span className="text-gray-500 w-16 shrink-0">Assunto:</span>
              <span className="text-white">{subject}</span>
            </div>
          </div>
          <div className="bg-[#1A1A1A] border border-white/5 rounded-xl p-4">
            <pre className="text-gray-300 text-xs whitespace-pre-wrap font-sans leading-relaxed">{body}</pre>
          </div>
          <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-lg px-4 py-3">
            <p className="text-yellow-400 text-xs">
              Copie o código ou a mensagem para compartilhar com o responsável.
            </p>
          </div>
        </div>
        <div className="px-6 pb-5 flex gap-3">
          <button
            onClick={() => {
              navigator.clipboard.writeText(activation.code);
            }}
            className="flex-1 py-2 bg-indigo-600/80 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold transition-colors"
          >
            Copiar Código
          </button>
          <button
            onClick={() => {
              navigator.clipboard.writeText(`Para: ${activation.email}\nAssunto: ${subject}\n\n${body}`);
            }}
            className="flex-1 py-2 bg-white/5 hover:bg-white/10 text-gray-300 rounded-lg text-xs font-semibold transition-colors"
          >
            Copiar E-mail Completo
          </button>
        </div>
      </div>
    </dialog>
  );
}

function ActivationsPanel({ tenants, onRefresh }: { tenants: Tenant[]; onRefresh: () => void }) {
  const { data, error, refresh } = useDevResource<{ activations: PendingActivation[] }>(
    '/api/dev/pending-activations',
    30000,
  );
  const codes = new Map(data?.activations.map((a) => [a.userId, a]));
  const [emailPreview, setEmailPreview] = useState<PendingActivation | null>(null);
  const [filter, setFilter] = useState<'all' | 'active' | 'pending'>('all');
  const [search, setSearch] = useState('');
  const [genLoading, setGenLoading] = useState<string>('');
  const [genCodes, setGenCodes] = useState<Record<string, string>>({});
  const [genCopied, setGenCopied] = useState<string>('');
  const [disableTarget, setDisableTarget] = useState<Tenant | null>(null);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableReason, setDisableReason] = useState('');
  const [disableLoading, setDisableLoading] = useState(false);
  const [disableError, setDisableError] = useState('');
  const [toggleLoading, setToggleLoading] = useState<string>('');
  const active = tenants.filter((t) => t.activatedAt).length;
  const q = search.toLowerCase().trim();
  const visible = tenants.filter((t) => {
    const matchesFilter = filter === 'all' || (filter === 'active') === Boolean(t.activatedAt);
    const matchesSearch = !q || (t.name || '').toLowerCase().includes(q) || t.email.toLowerCase().includes(q);
    return matchesFilter && matchesSearch;
  });

  const handleGenCode = async (tenantId: string) => {
    setGenLoading(tenantId);
    try {
      const r = await devFetch('/api/dev/generate-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: tenantId }),
      });
      const d = await r.json();
      if (r.ok && d.code) {
        setGenCodes(prev => ({ ...prev, [tenantId]: d.code }));
        refresh();
      }
    } finally { setGenLoading(''); }
  };

  const copyCode = (tenantId: string, code: string) => {
    navigator.clipboard.writeText(code).then(() => { setGenCopied(tenantId); setTimeout(() => setGenCopied(''), 2000); });
  };

  const handleDisableConfirm = async () => {
    if (!disableTarget) return;
    setDisableError('');
    setDisableLoading(true);
    try {
      const vr = await devFetch('/api/dev/verify-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: disablePassword }),
      });
      if (!vr.ok) { setDisableError('Senha incorreta.'); return; }
      const r = await devFetch('/api/dev/tenants/' + encodeURIComponent(disableTarget.id) + '/disable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: disableReason.trim() || null }),
      });
      if (!r.ok) { setDisableError('Erro ao desativar.'); return; }
      setDisableTarget(null);
      setDisablePassword('');
      setDisableReason('');
      onRefresh();
    } finally { setDisableLoading(false); }
  };

  const handleEnable = async (tenant: Tenant) => {
    setToggleLoading(tenant.id);
    try {
      await devFetch('/api/dev/tenants/' + encodeURIComponent(tenant.id) + '/enable', { method: 'POST' });
      onRefresh();
    } finally { setToggleLoading(''); }
  };

  return (
    <div className="adm-stack">
      {emailPreview && <EmailPreviewModal activation={emailPreview} onClose={() => setEmailPreview(null)} />}

      {/* Modal de desativação */}
      {disableTarget && (
        <dialog
          ref={el => { if (el && !el.open) el.showModal(); }}
          onCancel={() => { setDisableTarget(null); setDisablePassword(''); setDisableReason(''); setDisableError(''); }}
          style={{ background: '#111', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 16, padding: 24, color: '#fff', maxWidth: 400, width: '100%' }}
        >
          <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>Desativar estabelecimento</h3>
          <p style={{ fontSize: 12, color: '#aaa', marginBottom: 16 }}>{disableTarget.name || disableTarget.email}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input
              type="password"
              placeholder="Senha do admin"
              value={disablePassword}
              onChange={e => setDisablePassword(e.target.value)}
              className="adm-input"
              autoFocus
            />
            <input
              type="text"
              placeholder="Motivo (opcional)"
              value={disableReason}
              onChange={e => setDisableReason(e.target.value)}
              className="adm-input"
            />
            {disableError && <p style={{ fontSize: 12, color: '#f87171' }}>{disableError}</p>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
              <button className="adm-btn" onClick={() => { setDisableTarget(null); setDisablePassword(''); setDisableReason(''); setDisableError(''); }}>Cancelar</button>
              <button className="adm-btn-danger" disabled={disableLoading || !disablePassword} onClick={handleDisableConfirm}>
                {disableLoading ? 'Desativando…' : 'Confirmar'}
              </button>
            </div>
          </div>
        </dialog>
      )}

      <CreateUserPanel onCreated={() => { onRefresh(); refresh(); }} />

      <div className="adm-metrics">
        <Metric label="Empresas ativadas" value={active} icon={ShieldCheck} />
        <Metric label="Aguardando ativação" value={tenants.length - active} icon={Clock3} />
      </div>
      <section className="adm-panel">
        <div className="adm-panel-head" style={{ flexWrap: 'wrap', gap: 8 }}>
          <h2 style={{ flex: '1 1 auto' }}>Registro de ativações</h2>
          <input
            type="search"
            aria-label="Pesquisar empresa"
            placeholder="Nome ou e-mail…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="adm-input"
            style={{ width: 200, fontSize: 12 }}
          />
          <select
            aria-label="Filtrar ativações"
            value={filter}
            onChange={(e) => setFilter(e.target.value as typeof filter)}
          >
            <option value="all">Todas as situações</option>
            <option value="active">Ativadas</option>
            <option value="pending">Pendentes</option>
          </select>
        </div>
        {error && <Notice error />}
        {visible.map((t) => {
          const shownCode = genCodes[t.id] || codes.get(t.id)?.code;
          return (
            <div className="adm-row" key={t.id} style={{ flexWrap: 'wrap', gap: 6 }}>
              <div>
                <strong>{t.name || t.email}</strong>
                <small>{t.email}</small>
              </div>
              <div className="adm-row-end">
                <span className={'adm-pill ' + (t.disabled ? 'bad' : t.activatedAt ? 'good' : 'pending')}>
                  {t.disabled ? 'Desativada' : t.activatedAt ? 'Ativada' : 'Pendente'}
                </span>
                <small>{fmtDate(t.activatedAt || t.createdAt)}</small>
                {!t.activatedAt && (
                  shownCode ? (
                    <>
                      <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 15, color: '#a3e635', letterSpacing: '0.2em' }}>{shownCode}</span>
                      <button className="adm-link" onClick={() => copyCode(t.id, shownCode)}>
                        {genCopied === t.id ? '✓' : 'Copiar'}
                      </button>
                    </>
                  ) : (
                    <button
                      className="adm-link"
                      disabled={genLoading === t.id}
                      onClick={() => handleGenCode(t.id)}
                    >
                      {genLoading === t.id ? 'Gerando...' : 'Gerar código'}
                    </button>
                  )
                )}
                {codes.has(t.id) && (
                  <button className="adm-link" onClick={() => setEmailPreview(codes.get(t.id)!)}>
                    Preparar e-mail
                  </button>
                )}
                {t.activatedAt && (
                  t.disabled ? (
                    <button
                      className="adm-link"
                      style={{ color: '#4ade80', opacity: 0.8 }}
                      disabled={toggleLoading === t.id}
                      onClick={() => handleEnable(t)}
                    >
                      {toggleLoading === t.id ? '…' : 'Reativar'}
                    </button>
                  ) : (
                    <button
                      className="adm-link"
                      style={{ color: '#f87171', opacity: 0.6, fontSize: 11 }}
                      onClick={() => { setDisableTarget(t); setDisableError(''); }}
                    >
                      Desativar
                    </button>
                  )
                )}
              </div>
            </div>
          );
        })}
        {!visible.length && (
          <p className="adm-message">
            {q ? `Nenhuma empresa encontrada para "${search}".` : 'Nenhuma empresa nesta situação.'}
          </p>
        )}
        {error && (
          <button className="adm-link" onClick={refresh}>
            Tentar novamente
          </button>
        )}
      </section>
    </div>
  );
}

// ── Server Panel ──────────────────────────────────────────────────────────────
interface Sample {
  at: number;
  cpu: number | null;
  processCpu: number;
  http: number;
  events: number;
  rss: number;
}

function shortTime(at: number) {
  return new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function Metric({
  label,
  value,
  icon: Icon,
  hint,
}: {
  label: string;
  value: string | number;
  icon: typeof Activity;
  hint?: string;
}) {
  return (
    <article className="adm-metric">
      <div>
        <span>{label}</span>
        <Icon size={18} aria-hidden="true" />
      </div>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </article>
  );
}

const series = {
  cpu: { label: 'CPU do host', unit: '%' },
  processCpu: { label: 'CPU da aplicação', unit: '%' },
  http: { label: 'Requisições de API', unit: '' },
  events: { label: 'Eventos de socket', unit: '' },
};

function ServerPanel() {
  const { data: stats, error, refresh } = useDevResource<ServerStats>('/api/dev/server', 15000);
  const [key, setKey] = useState<keyof typeof series>('cpu');
  if (!stats) return <Notice error={error} />;
  const samples = stats.samples || [];
  const points = samples.filter((s) => s[key] !== null);
  const latest = samples.at(-1);
  const peak = points.reduce<Sample | undefined>(
    (best, s) => (!best || s[key]! > best[key]! ? s : best),
    undefined,
  );
  const max = Math.max(key === 'cpu' ? 100 : 1, peak?.[key] || 0);
  const label = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + series[key].unit;
  const start = samples[0]?.at || 0;
  const span = Math.max(15000, (latest?.at || 0) - start);
  const x = (s: Sample) => 5 + ((s.at - start) / span) * 590;
  const y = (s: Sample) => 99 - (s[key]! / max) * 92;
  const line = points.map((s) => x(s) + ',' + y(s)).join(' ');
  return (
    <div className="adm-stack">
      {error && <Notice error />}
      <div className="adm-metrics">
        <Metric
          icon={Activity}
          label="CPU do host"
          value={latest?.cpu != null ? latest.cpu.toFixed(1) + '%' : '—'}
          hint="Média entre os núcleos"
        />
        <Metric
          icon={Database}
          label="Memória da aplicação"
          value={fmtBytes(stats.memRss)}
          hint="Memória residente (RSS)"
        />
        <Metric
          icon={Wifi}
          label="Conexões abertas"
          value={stats.connectedSockets}
          hint="Clientes Socket.IO"
        />
        <Metric
          icon={Clock3}
          label="Tempo em execução"
          value={fmtUptime(stats.uptime)}
          hint={stats.platform + ' · Node ' + stats.nodeVersion}
        />
      </div>
      <section className="adm-panel">
        <div className="adm-panel-head">
          <div>
            <small className="adm-eyebrow">Última hora</small>
            <h2>Histórico de processamento</h2>
          </div>
          <button className="adm-icon-button" aria-label="Atualizar servidor" onClick={refresh}>
            <RefreshCw size={17} />
          </button>
        </div>
        <div className="adm-options">
          {(Object.keys(series) as (keyof typeof series)[]).map((k) => (
            <button key={k} aria-pressed={k === key} onClick={() => setKey(k)}>
              {series[k].label}
            </button>
          ))}
        </div>
        {points.length ? (
          <div className="adm-plot">
            <div className="adm-chart-meta">
              <span>{series[key].label}</span>
              <strong>
                Pico {label(peak![key]!)} às {shortTime(peak!.at)}
              </strong>
            </div>
            <svg
              viewBox="0 0 600 108"
              preserveAspectRatio="none"
              role="img"
              aria-label={'Histórico de ' + series[key].label + ', pico ' + label(peak![key]!)}
            >
              {[7, 38, 68, 99].map((h) => (
                <line key={h} x1="0" x2="600" y1={h} y2={h} className="gridline" />
              ))}
              <polygon
                points={x(points[0]) + ',100 ' + line + ' ' + x(points[points.length - 1]) + ',100'}
                className="plot-fill"
              />
              <polyline points={line} />
              <circle cx={x(peak!)} cy={y(peak!)} r="3" />
            </svg>
            <div className="adm-chart-meta">
              <span>{shortTime(start)}</span>
              <span>{shortTime(latest!.at)}</span>
            </div>
          </div>
        ) : (
          <p className="adm-message">Aguardando a primeira medição disponível.</p>
        )}
        <p className="adm-caption">
          Amostras a cada 15 s, mantidas desde a inicialização por até 1 hora. CPU da aplicação usa um núcleo
          como referência. API e socket mostram entradas por intervalo.
        </p>
      </section>
      <section className="adm-panel">
        <div className="adm-panel-head">
          <h2>Intervalos de maior volume</h2>
          <span className="adm-caption-inline">API + eventos recebidos</span>
        </div>
        {samples.length ? (
          [...samples]
            .sort((a, b) => b.http + b.events - (a.http + a.events) || b.at - a.at)
            .slice(0, 5)
            .map((s) => (
              <div className="adm-row" key={s.at}>
                <strong>{shortTime(s.at)}</strong>
                <span>
                  {s.http} requisições · {s.events} eventos
                </span>
              </div>
            ))
        ) : (
          <p className="adm-message">Os volumes aparecerão após a primeira coleta.</p>
        )}
      </section>
      <div className="adm-footnote">
        Heap em uso {fmtBytes(stats.memHeap)} de {fmtBytes(stats.memHeapTotal)} · {stats.activeTenants}{' '}
        estabelecimentos em memória
      </div>
    </div>
  );
}

// ── Ficha do Cliente ─────────────────────────────────────────────────────────
interface Melhoria { id: string; texto: string; feita: boolean; }
interface FichaData {
  dataImplantacao: string;
  pagamentoImplantacao: string;
  dataTreinamento: string;
  diaVencimentoMensalidade: string;
  melhorias: Melhoria[];
}

const fichaDefault = (): FichaData => ({ dataImplantacao: '', pagamentoImplantacao: '', dataTreinamento: '', diaVencimentoMensalidade: '', melhorias: [] });

function fichaFromDb(row: any): FichaData {
  if (!row) return fichaDefault();
  return {
    dataImplantacao: row.data_implantacao ?? '',
    pagamentoImplantacao: row.pagamento_implantacao ?? '',
    dataTreinamento: row.data_treinamento ?? '',
    diaVencimentoMensalidade: row.dia_vencimento_mensalidade != null ? String(row.dia_vencimento_mensalidade) : '',
    melhorias: Array.isArray(row.melhorias) ? row.melhorias : [],
  };
}

function FichaCliente({ tenantId }: { tenantId: string }) {
  const [ficha, setFicha] = useState<FichaData>(fichaDefault);
  const [novaM, setNovaM] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const saveTimer = React.useRef<number | undefined>(undefined);
  const fichaRef = React.useRef<FichaData>(fichaDefault());
  const pendingSaveRef = React.useRef<FichaData | null>(null);

  useEffect(() => {
    setLoading(true);
    setLoadError(false);
    setFicha(fichaDefault());
    setNovaM('');
    setSaveStatus('idle');
    pendingSaveRef.current = null;
    devFetch('/api/dev/tenants/' + encodeURIComponent(tenantId) + '/ficha')
      .then(r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(d => { const f = fichaFromDb(d.ficha); setFicha(f); fichaRef.current = f; })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
    return () => {
      clearTimeout(saveTimer.current);
      const pending = pendingSaveRef.current;
      if (pending) {
        void devFetch('/api/dev/tenants/' + encodeURIComponent(tenantId) + '/ficha', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dataImplantacao: pending.dataImplantacao || null,
            pagamentoImplantacao: pending.pagamentoImplantacao || null,
            dataTreinamento: pending.dataTreinamento || null,
            diaVencimentoMensalidade: pending.diaVencimentoMensalidade ? parseInt(pending.diaVencimentoMensalidade) || null : null,
            melhorias: pending.melhorias,
          }),
        });
      }
    };
  }, [tenantId]);

  const persistFicha = React.useCallback((data: FichaData) => {
    pendingSaveRef.current = data;
    clearTimeout(saveTimer.current);
    setSaveStatus('saving');
    saveTimer.current = window.setTimeout(async () => {
      try {
        const r = await devFetch('/api/dev/tenants/' + encodeURIComponent(tenantId) + '/ficha', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dataImplantacao: data.dataImplantacao || null,
            pagamentoImplantacao: data.pagamentoImplantacao || null,
            dataTreinamento: data.dataTreinamento || null,
            diaVencimentoMensalidade: data.diaVencimentoMensalidade ? parseInt(data.diaVencimentoMensalidade) || null : null,
            melhorias: data.melhorias,
          }),
        });
        if (r.ok) pendingSaveRef.current = null;
        setSaveStatus(r.ok ? 'saved' : 'error');
        if (r.ok) window.setTimeout(() => setSaveStatus('idle'), 2000);
      } catch { setSaveStatus('error'); }
    }, 800);
  }, [tenantId]);

  const update = (patch: Partial<FichaData>) => {
    setFicha(prev => { const next = { ...prev, ...patch }; persistFicha(next); return next; });
  };

  const addMelhoria = () => {
    const texto = novaM.trim();
    if (!texto) return;
    update({ melhorias: [...ficha.melhorias, { id: Date.now().toString(), texto, feita: false }] });
    setNovaM('');
  };

  const toggleMelhoria = (id: string) =>
    update({ melhorias: ficha.melhorias.map(m => m.id === id ? { ...m, feita: !m.feita } : m) });

  const removeMelhoria = (id: string) =>
    update({ melhorias: ficha.melhorias.filter(m => m.id !== id) });

  const feitas = ficha.melhorias.filter(m => m.feita).length;

  if (loading) return <div className="p-5 text-gray-500 text-sm">Carregando…</div>;
  if (loadError) return (
    <div className="p-5 space-y-2">
      <p className="text-red-400 text-sm">Não foi possível carregar a ficha. Verifique a conexão e tente novamente.</p>
      <button className="adm-btn" onClick={() => { setLoadError(false); setLoading(true); devFetch('/api/dev/tenants/' + encodeURIComponent(tenantId) + '/ficha').then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(d => { const f = fichaFromDb(d.ficha); setFicha(f); fichaRef.current = f; }).catch(() => setLoadError(true)).finally(() => setLoading(false)); }}>Tentar novamente</button>
    </div>
  );

  return (
    <div className="p-5 space-y-4">
      <div className="bg-[#111] border border-white/5 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h4 className="text-white font-semibold text-sm">Implantação & Treinamento</h4>
          <span className={`text-[10px] transition-opacity ${saveStatus === 'idle' ? 'opacity-0' : 'opacity-100'} ${saveStatus === 'error' ? 'text-red-400' : saveStatus === 'saved' ? 'text-emerald-400' : 'text-gray-500'}`}>
            {saveStatus === 'saving' ? 'Salvando…' : saveStatus === 'saved' ? 'Salvo ✓' : saveStatus === 'error' ? 'Erro ao salvar' : ''}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="block text-xs text-gray-500 uppercase tracking-wide mb-1.5">Data de implantação</label>
            <input
              type="date"
              value={ficha.dataImplantacao}
              onChange={e => update({ dataImplantacao: e.target.value })}
              className="w-full px-3 py-2 bg-[#1A1A1A] border border-white/10 rounded-lg text-white text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 uppercase tracking-wide mb-1.5">Pagamento da implantação</label>
            <input
              type="text"
              value={ficha.pagamentoImplantacao}
              onChange={e => update({ pagamentoImplantacao: e.target.value })}
              placeholder="Ex: R$ 300,00 — Pix 15/01"
              className="w-full px-3 py-2 bg-[#1A1A1A] border border-white/10 rounded-lg text-white text-sm placeholder-gray-600 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 uppercase tracking-wide mb-1.5">Data do treinamento</label>
            <input
              type="date"
              value={ficha.dataTreinamento}
              onChange={e => update({ dataTreinamento: e.target.value })}
              className="w-full px-3 py-2 bg-[#1A1A1A] border border-white/10 rounded-lg text-white text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 uppercase tracking-wide mb-1.5">Dia do vencimento</label>
            <input
              type="number"
              min="1"
              max="31"
              value={ficha.diaVencimentoMensalidade}
              onChange={e => {
                const v = e.target.value.replace(/\D/g, '').slice(0, 2);
                const n = parseInt(v);
                if (v === '' || (n >= 1 && n <= 31)) update({ diaVencimentoMensalidade: v });
              }}
              placeholder="Ex: 10"
              className="w-full px-3 py-2 bg-[#1A1A1A] border border-white/10 rounded-lg text-white text-sm placeholder-gray-600 focus:outline-none focus:border-indigo-500"
            />
            <p className="text-[10px] text-gray-600 mt-1">Todo dia {ficha.diaVencimentoMensalidade || '—'} do mês</p>
          </div>
        </div>
      </div>

      <div className="bg-[#111] border border-white/5 rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-white font-semibold text-sm">Melhorias a Implementar</h4>
          {ficha.melhorias.length > 0 && (
            <span className="text-xs text-gray-600">{feitas}/{ficha.melhorias.length} concluídas</span>
          )}
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={novaM}
            onChange={e => setNovaM(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') addMelhoria(); }}
            placeholder="Descrever melhoria…"
            className="flex-1 px-3 py-2 bg-[#1A1A1A] border border-white/10 rounded-lg text-white text-sm placeholder-gray-600 focus:outline-none focus:border-indigo-500"
          />
          <button
            type="button"
            onClick={addMelhoria}
            disabled={!novaM.trim()}
            className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white rounded-lg text-sm font-semibold transition-colors"
          >
            + Adicionar
          </button>
        </div>
        {ficha.melhorias.length === 0 ? (
          <p className="text-gray-600 text-sm py-1">Nenhuma melhoria cadastrada.</p>
        ) : (
          <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
            {ficha.melhorias.map(m => (
              <div
                key={m.id}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border transition-colors ${m.feita ? 'bg-emerald-500/5 border-emerald-500/20' : 'bg-[#1A1A1A] border-white/5'}`}
              >
                <button
                  type="button"
                  onClick={() => toggleMelhoria(m.id)}
                  title={m.feita ? 'Desmarcar' : 'Marcar como feita'}
                  className={`w-5 h-5 rounded flex items-center justify-center shrink-0 border transition-colors ${m.feita ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-white/20 hover:border-indigo-400'}`}
                >
                  {m.feita && <span className="text-[10px] font-bold leading-none">✓</span>}
                </button>
                <span className={`flex-1 text-sm ${m.feita ? 'line-through text-gray-500' : 'text-gray-200'}`}>
                  {m.texto}
                </span>
                <button
                  type="button"
                  onClick={() => removeMelhoria(m.id)}
                  title="Remover"
                  className="text-gray-600 hover:text-red-400 text-base px-1.5 py-0.5 rounded transition-colors leading-none"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Tenant Detail ─────────────────────────────────────────────────────────────
function DeliveryPermissionsCard({ tenantId }: { tenantId: string }) {
  const [deliveryEnabled, setDeliveryEnabled] = useState<boolean | null>(null);
  const [status, setStatus] = useState<'loading' | 'idle' | 'saving' | 'saved' | 'error'>('loading');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const requestVersionRef = React.useRef(0);
  const mountedRef = React.useRef(false);
  const savedTimerRef = React.useRef<number | undefined>(undefined);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      window.clearTimeout(savedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const requestVersion = ++requestVersionRef.current;
    const controller = new AbortController();
    let active = true;
    setDeliveryEnabled(null);
    setStatus('loading');
    setError('');

    void (async () => {
      try {
        const response = await devFetch(
          '/api/dev/tenants/' + encodeURIComponent(tenantId) + '/modules',
          { signal: controller.signal, cache: 'no-store' },
        );
        let payload: unknown = null;
        try { payload = await response.json(); } catch { /* resposta inválida */ }
        if (!response.ok) throw new Error('Não foi possível carregar as permissões.');
        const parsed = parseDeliveryModuleResponse(payload);
        if (!active || controller.signal.aborted || !mountedRef.current ||
            requestVersionRef.current !== requestVersion) return;
        setDeliveryEnabled(parsed.permissions.delivery);
        setStatus('idle');
      } catch {
        if (!active || controller.signal.aborted || !mountedRef.current ||
            requestVersionRef.current !== requestVersion) return;
        setDeliveryEnabled(null);
        setError('Não foi possível carregar as permissões desta conta.');
        setStatus('error');
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [tenantId, reloadKey]);

  const toggleDelivery = async () => {
    if (deliveryEnabled === null || status === 'saving') return;
    const requestVersion = ++requestVersionRef.current;
    const nextValue = !deliveryEnabled;
    setError('');
    setStatus('saving');
    try {
      const response = await devFetch(
        '/api/dev/tenants/' + encodeURIComponent(tenantId) + '/modules',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ delivery: nextValue }),
        },
      );
      let payload: unknown = null;
      try { payload = await response.json(); } catch { /* resposta inválida */ }
      if (!response.ok) throw new Error('Não foi possível salvar as permissões.');
      const parsed = parseDeliveryModuleResponse(payload);
      if (!mountedRef.current || requestVersionRef.current !== requestVersion) return;
      setDeliveryEnabled(parsed.permissions.delivery);
      setStatus('saved');
      window.clearTimeout(savedTimerRef.current);
      savedTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current && requestVersionRef.current === requestVersion) setStatus('idle');
      }, 2200);
    } catch {
      if (!mountedRef.current || requestVersionRef.current !== requestVersion) return;
      setError('Não foi possível salvar as permissões. Tente novamente.');
      setStatus('error');
    }
  };

  return (
    <section className="mx-5 mt-4 bg-[#111] border border-white/5 rounded-2xl p-5" aria-labelledby="delivery-permissions-title">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h4 id="delivery-permissions-title" className="text-white font-semibold text-sm">Permissões da conta</h4>
          <p className="text-gray-500 text-xs mt-1">Defina os módulos disponíveis para esta empresa.</p>
        </div>
        {status === 'saved' && <span className="text-emerald-400 text-xs shrink-0" role="status">Salvo ✓</span>}
      </div>
      <div className="mt-4 flex items-center justify-between gap-4 rounded-xl bg-[#1A1A1A] border border-white/5 px-4 py-3">
        <div className="min-w-0">
          <p className="text-gray-100 text-sm font-medium">Módulo Delivery</p>
          <p className="text-gray-500 text-xs mt-0.5">
            {status === 'loading' ? 'Consultando permissão…' : deliveryEnabled ? 'Disponível para a conta' : 'Indisponível para a conta'}
          </p>
        </div>
        {status === 'loading' ? (
          <span className="text-gray-500 text-xs shrink-0" role="status">Carregando…</span>
        ) : status === 'error' ? (
          <button type="button" className="adm-link min-h-[44px] px-2" onClick={() => setReloadKey((key) => key + 1)}>
            Tentar novamente
          </button>
        ) : (
          <button
            type="button"
            role="switch"
            aria-checked={deliveryEnabled === true}
            aria-label="Módulo Delivery"
            disabled={status === 'saving'}
            onClick={toggleDelivery}
            className={`relative inline-flex min-h-[44px] min-w-[72px] shrink-0 items-center rounded-full p-1 transition-colors disabled:cursor-wait disabled:opacity-60 ${deliveryEnabled ? 'bg-emerald-600' : 'bg-gray-700'}`}
          >
            <span className={`h-8 w-8 rounded-full bg-white shadow transition-transform ${deliveryEnabled ? 'translate-x-7' : 'translate-x-0'}`} />
            <span className="sr-only">{status === 'saving' ? 'Salvando…' : deliveryEnabled ? 'Ativado' : 'Desativado'}</span>
          </button>
        )}
      </div>
      {status === 'saving' && <p className="mt-2 text-gray-500 text-xs" role="status">Salvando… aguarde a confirmação.</p>}
      {error && <p className="mt-2 text-red-400 text-xs" role="alert">{error}</p>}
    </section>
  );
}

function TenantDetail({ tenant }: { tenant: Tenant }) {
  const [tab, setTab] = useState<TenantTab>('orders');
  const base = '/api/dev/tenants/' + encodeURIComponent(tenant.id);
  const team = useDevResource<{ waiters: Waiter[] }>(base + '/waiters', 15000);
  const result = useDevResource<{ orders?: Order[]; notes?: FiscalNote[]; cashiers?: Cashier[] }>(
    tab === 'waiters' || tab === 'backups' || tab === 'ficha' ? null : base + '/' + tab,
    tab === 'orders' ? 4000 : 30000,
    tab === 'orders',
  );
  const [genBackup, setGenBackup] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const backups = useDevResource<{ backups: BackupFile[] }>(
    tab === 'backups' ? base + '/backups' : null,
    30000,
  );
  const { orders = [], notes = [], cashiers = [] } = result.data || {};
  const waiters = team.data?.waiters || [];
  const resource = tab === 'waiters' ? team : tab === 'backups' ? backups : result;
  const loading = !resource.data && !resource.error;

  const handleDownloadBackup = async (nome: string) => {
    try {
      const r = await devFetch(base + '/backups/download/' + encodeURIComponent(nome));
      const j = await r.json();
      if (!j.url) return;
      const response = await fetch(j.url);
      const blob = await response.blob();
      const rawName = String(tenant.name || tenant.email || '').trim();
      const slug = rawName
        .replace(/[àáâãäå]/gi, 'a').replace(/[èéêë]/gi, 'e')
        .replace(/[ìíîï]/gi, 'i').replace(/[òóôõö]/gi, 'o')
        .replace(/[ùúûü]/gi, 'u').replace(/ç/gi, 'c').replace(/ñ/gi, 'n')
        .replace(/[^a-zA-Z0-9 -]/g, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-')
        || 'estabelecimento';
      const downloadName = `${slug}-${nome}`;
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(objectUrl);
    } catch { /* silencioso */ }
  };

  const handleGenBackupNow = async () => {
    setGenBackup('loading');
    try {
      await devFetch(base + '/backups/now', { method: 'POST' });
      setGenBackup('done');
      backups.refresh();
      setTimeout(() => setGenBackup('idle'), 3000);
    } catch {
      setGenBackup('error');
      setTimeout(() => setGenBackup('idle'), 3000);
    }
  };

  const tabs: { key: TenantTab; label: string }[] = [
    { key: 'orders', label: 'Pedidos' },
    { key: 'notes', label: 'Notas Fiscais' },
    { key: 'cashiers', label: 'Caixas' },
    { key: 'waiters', label: 'Garçons' },
    { key: 'backups', label: 'Backups' },
    { key: 'ficha', label: 'Ficha' },
  ];

  const orderTotal = (o: Order) => {
    const fromPayment = (o.payment_log || []).reduce((s: number, p: any) => s + Number(p.amount || 0), 0);
    if (fromPayment > 0 && ['finalizada', 'paid'].includes(o.status)) return fromPayment;
    return (o.items || []).reduce((sum: number, item: any) => {
      if (item.removed) return sum;
      const price = Number(item.price || 0);
      const discount = Number(item.discount || 0);
      return sum + Math.max(0, price - (item.discountType === 'percentage' ? price * discount / 100 : discount));
    }, 0);
  };

  return (
    <div className="adm-detail adm-panel">
      {/* Tenant header */}
      <div className="px-5 pt-5 pb-3 border-b border-white/5">
        <div className="flex items-start gap-3">
          <div
            className={`w-2.5 h-2.5 rounded-full mt-1.5 shrink-0 ${tenant.isOnline ? 'bg-emerald-400' : 'bg-gray-600'}`}
          />
          <div className="min-w-0">
            <h3 className="text-white font-semibold truncate">{tenant.name || 'Sem nome'}</h3>
            <p className="text-gray-500 text-xs truncate">{tenant.email}</p>
            <div className="flex gap-2 mt-1.5 flex-wrap">
              <span className="px-2 py-0.5 bg-indigo-500/15 text-indigo-400 rounded text-[10px] uppercase font-semibold">
                {tenant.plan}
              </span>
              <span className="text-gray-600 text-[10px]">
                Desde {fmtDate(tenant.createdAt).split(',')[0]}
              </span>
              {tenant.lastSignIn && (
                <span className="text-gray-600 text-[10px]">Último acesso {fmtDate(tenant.lastSignIn)}</span>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="adm-detail-facts">
        <span className={'adm-pill ' + (tenant.isOnline ? 'good' : '')}>
          <Wifi size={14} />
          {tenant.isOnline ? 'Painel online' : 'Painel offline'}
        </span>
        <span>
          <Users size={15} /> {team.data ? waiters.length : '—'} {waiters.length === 1 ? 'garçom cadastrado' : 'garçons cadastrados'}
        </span>
      </div>
      <div key={tenant.id}><DeliveryPermissionsCard tenantId={tenant.id} /></div>
      {tab === 'orders' && <p className="adm-detail-hint">Últimos 50 pedidos · atualização automática</p>}
      {(resource.error || team.error) && <Notice error />}
      {/* Tabs */}
      <div className="adm-detail-tabs flex border-b border-white/5 px-5">
        {tabs.map((t) => (
          <button
            key={t.key}
            aria-pressed={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`py-2.5 px-3 text-xs font-semibold border-b-2 transition-colors ${tab === t.key ? 'border-indigo-500 text-indigo-400' : 'border-transparent text-gray-500 hover:text-gray-300'}`}
          >
            {t.label}
          </button>
        ))}
        <button
          aria-label="Atualizar dados da empresa"
          onClick={resource.refresh}
          className="ml-auto py-2.5 px-3 text-xs text-gray-600 hover:text-gray-400"
        >
          ↻
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto">
        {tab === 'ficha' ? (
          <FichaCliente tenantId={tenant.id} />
        ) : resource.error && !resource.data ? null : loading ? (
          <div className="p-5 text-gray-500 text-sm">Carregando…</div>
        ) : tab === 'orders' ? (
          orders.length === 0 ? (
            <div className="p-5 text-gray-600 text-sm">Nenhum pedido encontrado</div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-white/5 text-gray-500">
                  <th className="text-left px-5 py-2">Mesa/Comanda</th>
                  <th className="text-left px-3 py-2">Garçom</th>
                  <th className="text-left px-3 py-2">Status</th>
                  <th className="text-right px-5 py-2">Total</th>
                  <th className="text-right px-5 py-2">Data</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} className="border-b border-white/5 hover:bg-white/2">
                    <td className="px-5 py-2.5 text-gray-300">
                      {o.is_comanda ? `Comanda ${o.table_id}` : `Mesa ${o.table_id ?? '—'}`}
                    </td>
                    <td className="px-3 py-2.5 text-gray-400">{o.waiter_name || '—'}</td>
                    <td className="px-3 py-2.5">
                      <StatusBadge s={o.status} />
                    </td>
                    <td className="px-5 py-2.5 text-right text-gray-300">{fmtMoney(orderTotal(o))}</td>
                    <td className="px-5 py-2.5 text-right text-gray-500">{fmtDate(o.timestamp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : tab === 'notes' ? (
          notes.length === 0 ? (
            <div className="p-5 text-gray-600 text-sm">Nenhuma nota fiscal encontrada</div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-white/5 text-gray-500">
                  <th className="text-left px-5 py-2">Número</th>
                  <th className="text-left px-3 py-2">Modelo</th>
                  <th className="text-left px-3 py-2">Status</th>
                  <th className="text-left px-3 py-2">Amb.</th>
                  <th className="text-right px-5 py-2">Total</th>
                  <th className="text-right px-5 py-2">Data</th>
                </tr>
              </thead>
              <tbody>
                {notes.map((n) => (
                  <tr key={n.id} className="border-b border-white/5 hover:bg-white/2">
                    <td className="px-5 py-2.5 text-gray-300 font-mono">
                      {n.serie ? `${n.serie}/${n.numero}` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-gray-400">
                      {n.modelo === '55' ? 'NF-e' : n.modelo === '65' ? 'NFC-e' : n.modelo || '—'}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge s={n.status} />
                    </td>
                    <td className="px-3 py-2.5 text-gray-500">
                      {n.ambiente === '1' ? 'Prod' : n.ambiente === '2' ? 'Hom' : '—'}
                    </td>
                    <td className="px-5 py-2.5 text-right text-gray-300">{fmtMoney(n.total)}</td>
                    <td className="px-5 py-2.5 text-right text-gray-500">{fmtDate(n.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : tab === 'cashiers' ? (
          cashiers.length === 0 ? (
            <div className="p-5 text-gray-600 text-sm">Nenhum relatório de caixa encontrado</div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-white/5 text-gray-500">
                  <th className="text-left px-5 py-2">Caixa</th>
                  <th className="text-left px-3 py-2">Abertura</th>
                  <th className="text-left px-3 py-2">Fechamento</th>
                  <th className="text-right px-5 py-2">Total</th>
                </tr>
              </thead>
              <tbody>
                {cashiers.map((c) => (
                  <tr key={c.id} className="border-b border-white/5 hover:bg-white/2">
                    <td className="px-5 py-2.5 text-gray-300">{c.cash_register_name || '—'}</td>
                    <td className="px-3 py-2.5 text-gray-400">{fmtDate(c.opened_at)}</td>
                    <td className="px-3 py-2.5 text-gray-400">
                      {c.closed_at ? fmtDate(c.closed_at) : <span className="text-emerald-400">Aberto</span>}
                    </td>
                    <td className="px-5 py-2.5 text-right text-gray-300">{fmtMoney(c.total_sales)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : tab === 'waiters' ? (
          waiters.length === 0 ? (
            <div className="p-5 text-gray-600 text-sm">Nenhum garçom encontrado</div>
          ) : (
            <div className="p-5 grid gap-2">
              {waiters.map((w) => (
                <div
                  key={w.id}
                  className="flex items-center justify-between bg-[#1A1A1A] rounded-lg px-4 py-3"
                >
                  <div>
                    <p className="text-white text-sm font-medium">{w.name}</p>
                    <p className="text-gray-500 text-xs">{w.role || 'waiter'}</p>
                  </div>
                  <StatusBadge s={w.status} />
                </div>
              ))}
            </div>
          )
        ) : tab === 'backups' ? (
          <div className="p-5">
            <div className="flex items-center justify-between mb-4">
              <p className="text-gray-500 text-xs">Backups automáticos diários · últimos 7 dias</p>
              <button
                onClick={handleGenBackupNow}
                disabled={genBackup === 'loading'}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50 transition-colors"
              >
                {genBackup === 'loading' ? 'Gerando…' : genBackup === 'done' ? '✓ Gerado' : genBackup === 'error' ? 'Erro' : '+ Gerar agora'}
              </button>
            </div>
            {(backups.data?.backups || []).length === 0 ? (
              <div className="text-gray-600 text-sm">Nenhum backup encontrado. Clique em "Gerar agora" para criar o primeiro.</div>
            ) : (
              <div className="grid gap-2">
                {(backups.data.backups || []).map((b) => (
                  <div
                    key={b.nome}
                    className="flex items-center justify-between bg-[#1A1A1A] rounded-lg px-4 py-3"
                  >
                    <div>
                      <p className="text-white text-xs font-mono">{b.nome}</p>
                      <p className="text-gray-500 text-xs mt-0.5">
                        {fmtDate(b.criadoEm)} · {fmtBytes(b.tamanho)}
                      </p>
                    </div>
                    <button
                      onClick={() => handleDownloadBackup(b.nome)}
                      className="text-xs text-indigo-400 hover:text-indigo-300 font-semibold px-2 py-1 rounded transition-colors"
                      title="Baixar backup"
                    >
                      ↓ Baixar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ── Email Panel ───────────────────────────────────────────────────────────────
function EmailPanel() {
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; error?: string; to?: string } | null>(null);

  const handleSend = async () => {
    setResult(null);
    setSending(true);
    try {
      const r = await devFetch('/api/dev/send-admin-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: to.trim(), subject: subject.trim(), body: body.trim() }),
      });
      const d = await r.json();
      if (r.ok && d.ok) {
        setResult({ ok: true, to: to.trim() });
        setTo('');
        setSubject('');
        setBody('');
      } else {
        setResult({ ok: false, error: d.error || 'Erro ao enviar.' });
      }
    } catch {
      setResult({ ok: false, error: 'Erro de conexão.' });
    } finally {
      setSending(false);
    }
  };

  const canSend = !sending && to.trim() && subject.trim() && body.trim();

  return (
    <div className="p-6 max-w-2xl">
      <div className="mb-6">
        <h2 className="text-white font-semibold">Enviar E-mail</h2>
        <p className="text-gray-500 text-xs mt-0.5">
          Envio via Resend usando o domínio verificado fechaconta.app
        </p>
      </div>

      <div className="bg-[#111] border border-white/5 rounded-2xl p-6 space-y-4">
        <div>
          <label className="block text-xs text-gray-500 uppercase tracking-wide mb-1">Para</label>
          <input
            type="email"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setResult(null);
            }}
            placeholder="destinatario@email.com"
            maxLength={254}
            className="w-full px-3 py-2.5 bg-[#1A1A1A] border border-white/10 rounded-lg text-white text-sm placeholder-gray-600 focus:outline-none focus:border-indigo-500"
          />
        </div>
        <div>
          <label className="block text-xs text-gray-500 uppercase tracking-wide mb-1">Assunto</label>
          <input
            type="text"
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              setResult(null);
            }}
            placeholder="Assunto do e-mail"
            maxLength={200}
            className="w-full px-3 py-2.5 bg-[#1A1A1A] border border-white/10 rounded-lg text-white text-sm placeholder-gray-600 focus:outline-none focus:border-indigo-500"
          />
        </div>
        <div>
          <label className="block text-xs text-gray-500 uppercase tracking-wide mb-1">Mensagem</label>
          <textarea
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              setResult(null);
            }}
            placeholder="Digite a mensagem aqui..."
            rows={8}
            maxLength={5000}
            className="w-full px-3 py-2.5 bg-[#1A1A1A] border border-white/10 rounded-lg text-white text-sm placeholder-gray-600 focus:outline-none focus:border-indigo-500 resize-y"
          />
          <p className="text-gray-600 text-[10px] text-right mt-0.5">{body.length}/5000</p>
        </div>

        {result && (
          <div
            className={`text-xs rounded-lg px-4 py-3 ${result.ok ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-400' : 'bg-red-500/10 border border-red-500/20 text-red-400'}`}
          >
            {result.ok ? `E-mail enviado para ${result.to}!` : result.error || 'Erro ao enviar.'}
          </div>
        )}

        <button
          type="button"
          disabled={!canSend}
          onClick={handleSend}
          className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg text-sm font-semibold transition-colors"
        >
          {sending ? 'Enviando…' : 'Enviar E-mail'}
        </button>
      </div>
    </div>
  );
}

// ── Main Dashboard ────────────────────────────────────────────────────────────
const sections = {
  overview: {
    name: 'Visão geral',
    icon: LayoutDashboard,
    title: 'Visão geral',
    description: 'Acompanhe o cadastro, a ativação e a presença das empresas.',
  },
  tenants: {
    name: 'Estabelecimentos',
    icon: Building2,
    title: 'Estabelecimentos',
    description: 'Consulte as operações e a equipe de cada empresa.',
  },
  activations: {
    name: 'Ativações',
    icon: ShieldCheck,
    title: 'Ativações',
    description: 'Acompanhe as contas confirmadas e os cadastros que aguardam ativação.',
  },
  server: {
    name: 'Servidor',
    icon: Server,
    title: 'Servidor',
    description: 'Monitore a carga, as conexões e os períodos de maior atividade.',
  },
  email: {
    name: 'E-mail',
    icon: Mail,
    title: 'E-mail',
    description: 'Envie uma mensagem administrativa a um estabelecimento.',
  },
};

function Overview({ tenants, select }: { tenants: Tenant[]; select: (id: string) => void }) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = new Date();
    day.setDate(day.getDate() - 6 + i);
    return { day, count: 0 };
  });
  const buckets = new Map(days.map((d) => [d.day.toDateString(), d]));
  for (const tenant of tenants) {
    const bucket = buckets.get(new Date(tenant.createdAt).toDateString());
    if (bucket) bucket.count++;
  }
  const highest = Math.max(1, ...days.map((d) => d.count));
  const activated = tenants.filter((t) => t.activatedAt).length;
  const percent = tenants.length ? Math.round((activated / tenants.length) * 100) : 0;
  return (
    <div className="adm-stack">
      <div className="adm-metrics">
        <Metric label="Empresas cadastradas" icon={Building2} value={tenants.length} />
        <Metric label="Painéis online" icon={Wifi} value={tenants.filter((t) => t.isOnline).length} />
        <Metric label="Empresas ativadas" icon={CircleCheck} value={activated} />
        <Metric label="Ativações pendentes" icon={Clock3} value={tenants.length - activated} />
      </div>
      <div className="adm-overview-grid">
        <section className="adm-panel">
          <div className="adm-panel-head">
            <div>
              <small className="adm-eyebrow">Últimos 7 dias</small>
              <h2>Novos cadastros</h2>
            </div>
            <ChartNoAxesCombined size={22} />
          </div>
          <div className="adm-bars">
            {days.map(({ day, count }) => (
              <div className="adm-bar-col" key={day.toISOString()}>
                <b>{count}</b>
                <div className="adm-bar-track">
                  <i style={{ height: (count / highest) * 100 + '%' }} />
                </div>
                <small>{day.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}</small>
              </div>
            ))}
          </div>
        </section>
        <section className="adm-summary">
          <small className="adm-eyebrow">Ativações</small>
          <h2>Contas confirmadas</h2>
          <strong>{tenants.length ? percent + '%' : '—'}</strong>
          <div className="adm-progress">
            <i style={{ width: percent + '%' }} />
          </div>
          <p>
            {activated} de {tenants.length} empresas cadastradas
          </p>
        </section>
      </div>
      <section className="adm-panel">
        <div className="adm-panel-head">
          <h2>Cadastros recentes</h2>
          <span className="adm-caption-inline">Até 5 empresas</span>
        </div>
        {tenants.slice(0, 5).map((t) => (
          <button className="adm-row adm-clickrow" key={t.id} onClick={() => select(t.id)}>
            <span>
              <strong>{t.name || t.email}</strong>
              <small>{t.email}</small>
            </span>
            <span className="adm-row-end">
              {fmtDate(t.createdAt)} <ArrowUpRight size={15} />
            </span>
          </button>
        ))}
        {!tenants.length && <p className="adm-message">Nenhuma empresa cadastrada.</p>}
      </section>
    </div>
  );
}

function Dashboard({ onLogout }: { onLogout: () => void }) {
  const [mainTab, setMainTab] = useState<MainTab>('overview');
  const [search, setSearch] = useState('');
  const [presence, setPresence] = useState('all');
  const [plan, setPlan] = useState('all');
  const [selectedId, setSelectedId] = useState('');
  const directory = useDevResource<{ tenants: Tenant[] }>('/api/dev/tenants', 15000);
  const tenants = React.useMemo(
    () =>
      [...(directory.data?.tenants || [])].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    [directory.data],
  );
  const normalize = (v: string) =>
    v
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('pt-BR');
  const query = normalize(search.trim());
  const filtered = tenants.filter(
    (t) =>
      normalize(t.name + ' ' + t.email).includes(query) &&
      (presence === 'all' || t.isOnline === (presence === 'online')) &&
      (plan === 'all' || planLabel(t.plan).text === plan),
  );
  const selected = filtered.find((t) => t.id === selectedId) || filtered[0];
  const page = sections[mainTab];
  const { canInstall, install } = usePWA('admin');
  const openTenant = (id: string) => {
    setSearch('');
    setPlan('all');
    setPresence('all');
    setSelectedId(id);
    setMainTab('tenants');
  };
  return (
    <div className="adm-console">
      <header className="adm-top">
        <div className="adm-bound">
          <div className="adm-brand">
            <span className="adm-logo">
              <ShieldCheck size={23} />
            </span>
            FechaConta
            <span className="adm-brand-divider" /> <small>Administração</small>
          </div>
          {canInstall && (
            <button className="adm-exit" onClick={install} title="Instalar como app">
              Instalar app
            </button>
          )}
          <button className="adm-exit" onClick={onLogout}>
            <LogOut size={16} />
            Sair
          </button>
        </div>
      </header>
      <nav aria-label="Seções administrativas" className="adm-nav">
        <div className="adm-bound">
          {(Object.keys(sections) as MainTab[]).map((k) => {
            const Icon = sections[k].icon;
            return (
              <button key={k} aria-current={mainTab === k ? 'page' : undefined} onClick={() => setMainTab(k)}>
                <Icon size={17} />
                {sections[k].name}
              </button>
            );
          })}
        </div>
      </nav>
      <main className="adm-bound adm-main" key={mainTab}>
        <div className="adm-title">
          <div>
            <h1>{page.title}</h1>
            <p>{page.description}</p>
          </div>
          {mainTab === 'overview' && (
            <span className="adm-date">
              <CalendarDays size={16} />
              {new Date().toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })}
            </span>
          )}
        </div>
        {mainTab === 'server' ? (
          <ServerPanel />
        ) : mainTab === 'email' ? (
          <div className="adm-panel">
            <EmailPanel />
          </div>
        ) : (
          <>
            {directory.error && <Notice error />}
            {!directory.data ? (
              !directory.error && <Notice />
            ) : mainTab === 'overview' ? (
              <Overview tenants={tenants} select={openTenant} />
            ) : mainTab === 'activations' ? (
              <ActivationsPanel tenants={tenants} onRefresh={directory.refresh} />
            ) : (
              <div className="adm-directory">
                <aside className="adm-panel adm-sidebar">
                  <div className="adm-panel-head">
                    <h2>
                      Empresas <small>{filtered.length}</small>
                    </h2>
                    <button
                      className="adm-icon-button"
                      onClick={directory.refresh}
                      aria-label="Atualizar lista"
                    >
                      <RefreshCw size={16} />
                    </button>
                  </div>
                  <div className="adm-filters">
                    <label className="adm-search">
                      <Search size={16} />
                      <input
                        aria-label="Buscar estabelecimento"
                        placeholder="Nome ou e-mail"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                    </label>
                    <div>
                      <select
                        aria-label="Filtrar por presença"
                        value={presence}
                        onChange={(e) => setPresence(e.target.value)}
                      >
                        <option value="all">Presença</option>
                        <option value="online">Online</option>
                        <option value="offline">Offline</option>
                      </select>
                      <select
                        aria-label="Filtrar por plano"
                        value={plan}
                        onChange={(e) => setPlan(e.target.value)}
                      >
                        <option value="all">Plano</option>
                        <option>Gratuito</option>
                        <option>Pro</option>
                      </select>
                    </div>
                  </div>
                  <div className="adm-tenant-list">
                    {filtered.map((t) => (
                      <button
                        key={t.id}
                        aria-pressed={selected?.id === t.id}
                        onClick={() => setSelectedId(t.id)}
                      >
                        <i className={t.isOnline ? 'online' : ''} />
                        <span>
                          <strong>{t.name || 'Sem nome'}</strong>
                          <small>{t.email}</small>
                        </span>
                        <ChevronRight size={15} />
                      </button>
                    ))}
                    {!filtered.length && <p className="adm-message">Nenhuma empresa encontrada.</p>}
                  </div>
                </aside>
                {selected ? (
                  <React.Fragment key={selected.id}>
                    <TenantDetail tenant={selected} />
                  </React.Fragment>
                ) : (
                  <div className="adm-panel adm-message">
                    Ajuste a busca ou os filtros para consultar uma empresa.
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

// ── Root Component ────────────────────────────────────────────────────────────
export default function AdminPage() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || '');

  const handleLogin = (t: string) => setToken(t);

  const handleLogout = () => {
    localStorage.removeItem(TOKEN_KEY);
    setToken('');
  };

  useEffect(() => {
    const handler = () => {
      localStorage.removeItem(TOKEN_KEY);
      setToken('');
    };
    window.addEventListener('dev-unauthorized', handler);
    return () => window.removeEventListener('dev-unauthorized', handler);
  }, []);

  if (!token) return <LoginScreen onLogin={handleLogin} />;
  return <Dashboard onLogout={handleLogout} />;
}
