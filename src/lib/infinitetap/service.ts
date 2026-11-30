import type {
  InfiniteTapRequestParams,
  InfiniteTapCallbackData,
  InfiniteTapStatus,
} from './types';

/** Scheme oficial do InfinitePay para abertura do InfiniteTap */
const INFINITETAP_SCHEME = 'infinitepaydash://infinitetap-app';

/**
 * Monta a URL DeepLink para abrir o InfiniteTap com os dados da cobrança.
 * O valor deve ser passado em centavos (R$ 10,00 → 1000).
 */
export function buildInfiniteTapUrl(params: InfiniteTapRequestParams): string {
  const { amount, orderId, resultUrl, paymentMethod, installments, handle, docNumber, afForceDeeplink } = params;

  if (amount <= 0 || !Number.isInteger(amount)) {
    throw new Error(`InfiniteTap: amount deve ser inteiro positivo em centavos, recebido: ${amount}`);
  }
  if (!orderId || orderId.trim() === '') {
    throw new Error('InfiniteTap: orderId não pode ser vazio');
  }
  if (!resultUrl || resultUrl.trim() === '') {
    throw new Error('InfiniteTap: resultUrl não pode ser vazio');
  }

  const qs = new URLSearchParams();
  qs.set('amount', String(amount));
  qs.set('order_id', orderId.trim());
  qs.set('result_url', resultUrl.trim());
  qs.set('app_client_referrer', 'FechaContaPDV');

  if (paymentMethod) qs.set('payment_method', paymentMethod);
  if (installments && installments > 1) qs.set('installments', String(installments));
  if (handle) qs.set('handle', handle.replace(/^\$/, ''));
  if (docNumber) qs.set('doc_number', docNumber.replace(/\D/g, ''));
  if (afForceDeeplink) qs.set('af_force_deeplink', 'true');

  return `${INFINITETAP_SCHEME}?${qs.toString()}`;
}

/**
 * Converte valor em reais para centavos (inteiro).
 * Ex: 10.50 → 1050
 */
export function toBRL(reais: number): number {
  return Math.round(reais * 100);
}

/**
 * Converte centavos para reais.
 * Ex: 1050 → 10.50
 */
export function fromBRL(centavos: number): number {
  return centavos / 100;
}

/**
 * Faz o parse dos parâmetros retornados via DeepLink de callback do InfiniteTap.
 * Aceita tanto uma URL completa quanto apenas a query string.
 *
 * Retorna null se a URL não contiver os campos mínimos esperados.
 */
export function parseInfiniteTapCallback(
  urlOrSearch: string,
): InfiniteTapCallbackData | null {
  let search: string;

  try {
    // Tenta tratar como URL completa primeiro
    const url = new URL(urlOrSearch);
    search = url.search;
  } catch {
    // Se falhar, assume que é a query string ou o trecho após "?"
    search = urlOrSearch.includes('?') ? urlOrSearch.slice(urlOrSearch.indexOf('?')) : `?${urlOrSearch}`;
  }

  const params = new URLSearchParams(search);
  const orderId = params.get('order_id');
  const rawStatus = params.get('status') as InfiniteTapStatus | null;

  if (!orderId || !rawStatus) return null;

  const knownStatuses: InfiniteTapStatus[] = ['approved', 'declined', 'cancelled', 'error'];
  const status: InfiniteTapStatus = knownStatuses.includes(rawStatus) ? rawStatus : 'error';

  const rawAmount = params.get('amount');

  return {
    orderId,
    status,
    nsu: params.get('nsu') ?? undefined,
    aut: params.get('aut') ?? undefined,
    cardBrand: params.get('card_brand') ?? undefined,
    amount: rawAmount ? parseInt(rawAmount, 10) : undefined,
    paymentMethod: params.get('payment_method') ?? undefined,
  };
}

/**
 * Verifica se o app InfiniteTap está instalado no dispositivo.
 * Apenas indica capacidade — a abertura via window.location pode falhar
 * silenciosamente em alguns browsers.
 */
export function isInfiniteTapAvailable(): boolean {
  // Em PWA/browser não há como verificar instalação de outro app.
  // Retorna true para tentar; o timeout no caller detecta a falha.
  return typeof window !== 'undefined';
}

/**
 * Abre o InfiniteTap via DeepLink.
 * Retorna true se o link foi disparado (não garante que o app abriu).
 */
export function openInfiniteTap(deepLink: string): boolean {
  if (typeof window === 'undefined') return false;
  window.location.href = deepLink;
  return true;
}
