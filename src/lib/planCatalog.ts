import { PRO_MONTHLY_PRICE } from './planPricing';
import { formatPriceDigitsPtBr } from './billingMath';

export interface PlanExtraSection {
  title: string;
  items: string[];
}

export interface PlanDefinition {
  id: string;
  slug: string;
  name: string;
  description: string;
  priceCents: number;
  priceFormatted: string;
  billingPeriod: 'trial_30d' | 'monthly';
  periodLabel: string;
  actionLabel: string;
  isFree: boolean;
  trialDays: number | null;
  maxTables: number | null;
  features: string[];
  signupHighlights: string[];
  extraSection: PlanExtraSection | null;
  highlighted: boolean;
  sortOrder: number;
}

export interface PaymentPublicConfig {
  enabled: boolean;
  devMode: boolean;
  publicKey: string;
  pixEnabled: boolean;
  cardEnabled: boolean;
  billingDueDay: number;
  minProrataCents: number;
  validationCents: number;
}

export interface PlansCatalogResponse {
  plans: PlanDefinition[];
  paymentConfig: PaymentPublicConfig;
}

export const PRO_MONTHLY_PRICE_CENTS = 24079;

export const DEFAULT_PLANS: PlanDefinition[] = [
  {
    id: 'free',
    slug: 'free',
    name: 'Gratuito',
    description: 'Teste completo do PDV por 30 dias com até 10 mesas.',
    priceCents: 0,
    priceFormatted: '0',
    billingPeriod: 'trial_30d',
    periodLabel: 'por 30 dias',
    actionLabel: 'Começar grátis',
    isFree: true,
    trialDays: 30,
    maxTables: 10,
    features: [
      'Até 10 mesas',
      '30 dias grátis',
      '1 usuário admin',
      'Cardápio digital',
      'App do garçom',
    ],
    signupHighlights: [
      'Até 10 mesas',
      '30 dias grátis',
      '1 usuário admin',
      'Cardápio digital',
      'App do garçom',
    ],
    extraSection: null,
    highlighted: false,
    sortOrder: 10,
  },
  {
    id: 'pro',
    slug: 'pro',
    name: 'Pro',
    description: 'Operação completa sem limite de mesas, com KDS, parquinho, estoque, fiscal e gestor empresarial.',
    priceCents: PRO_MONTHLY_PRICE_CENTS,
    priceFormatted: PRO_MONTHLY_PRICE,
    billingPeriod: 'monthly',
    periodLabel: 'por mês',
    actionLabel: 'Assinar Pro',
    isFree: false,
    trialDays: null,
    maxTables: null,
    features: [
      'Mesas ilimitadas',
      'Múltiplos garçons',
      'Cardápio digital com QR Code nas mesas para autoatendimento',
      'App do garçom disponível',
      'Modo Parquinho integrado',
      'Modo KDS integrado',
      'Relatórios avançados',
      'Controle de estoque',
      'Emissão de NF-e e NFC-e',
      'Suporte prioritário',
    ],
    signupHighlights: [
      'Mesas ilimitadas',
      'Multi-garçons',
      'KDS cozinha e Parquinho',
      'NF-e/NFC-e e Suporte prioritário',
    ],
    extraSection: {
      title: 'Gestor empresarial',
      items: [
        'Checklist de estoque',
        'Check-in de departamento',
        'Gestão do registro de ponto dos colaboradores',
        'Gestão de pagamentos e descontos dos colaboradores',
        'Gestor de etiquetas',
      ],
    },
    highlighted: true,
    sortOrder: 20,
  },
];

export function mapDbPlanRow(row: any): PlanDefinition {
  const priceCents = Number(row.price_cents ?? 0);
  const isFree = Boolean(row.is_free) || priceCents === 0;
  const features = Array.isArray(row.features) ? row.features.map(String) : [];
  const signupHighlights = Array.isArray(row.signup_highlights) && row.signup_highlights.length > 0
    ? row.signup_highlights.map(String)
    : features.slice(0, 4);
  const extraSection = row.extra_section && typeof row.extra_section === 'object' && Array.isArray(row.extra_section.items)
    ? { title: String(row.extra_section.title || ''), items: row.extra_section.items.map(String) }
    : null;

  return {
    id: String(row.id),
    slug: String(row.slug || row.id),
    name: String(row.name || row.id),
    description: String(row.description || ''),
    priceCents,
    priceFormatted: isFree ? '0' : formatPriceDigitsPtBr(priceCents),
    billingPeriod: row.billing_period === 'trial_30d' ? 'trial_30d' : 'monthly',
    periodLabel: String(row.period_label || (isFree ? 'por 30 dias' : 'por mês')),
    actionLabel: String(row.action_label || (isFree ? 'Começar grátis' : `Assinar ${row.name}`)),
    isFree,
    trialDays: row.trial_days != null ? Number(row.trial_days) : null,
    maxTables: row.max_tables != null ? Number(row.max_tables) : null,
    features,
    signupHighlights,
    extraSection,
    highlighted: Boolean(row.highlighted),
    sortOrder: Number(row.sort_order ?? 0),
  };
}

export async function fetchPlansCatalog(): Promise<PlansCatalogResponse> {
  try {
    const res = await fetch('/api/plans', { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('Falha ao carregar planos');
    const data = await res.json();
    if (Array.isArray(data?.plans) && data.plans.length > 0) {
      return {
        plans: data.plans,
        paymentConfig: data.paymentConfig || {
          enabled: false,
          devMode: true,
          publicKey: '',
          pixEnabled: true,
          cardEnabled: false,
          billingDueDay: 10,
          minProrataCents: 1500,
          validationCents: 100,
        },
      };
    }
  } catch {
    // Fallback seguro caso o servidor esteja iniciando ou a migration ainda não tenha sido aplicada
  }
  return {
    plans: DEFAULT_PLANS,
    paymentConfig: {
      enabled: false,
      devMode: true,
      publicKey: '',
      pixEnabled: true,
      cardEnabled: false,
      billingDueDay: 10,
      minProrataCents: 1500,
      validationCents: 100,
    },
  };
}
