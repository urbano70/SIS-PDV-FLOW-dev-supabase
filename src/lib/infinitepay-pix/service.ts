import type { PixChargeParams, PixChargeResult } from './types';

const CHECKOUT_API = 'https://api.checkout.infinitepay.io';

/**
 * Cria uma cobrança PIX via Checkout InfinitePay.
 * Retorna a URL do checkout para exibir como QR Code.
 */
export async function createPixCharge(params: PixChargeParams): Promise<PixChargeResult> {
  const { handle, amount, orderId, tenantId, webhookBaseUrl } = params;

  const webhookUrl =
    `${webhookBaseUrl}/api/infinitepay/pix/webhook` +
    `?tenant_id=${encodeURIComponent(tenantId)}&order_id=${encodeURIComponent(orderId)}`;

  const body = {
    handle,
    payment_methods_enabled: ['pix'],
    items: [
      {
        title: 'Pagamento PDV',
        unit_price: amount,
        quantity: 1,
        tangible: false,
      },
    ],
    webhook: webhookUrl,
    external_id: orderId,
  };

  const res = await fetch(`${CHECKOUT_API}/links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`InfinitePay PIX API error ${res.status}: ${text}`);
  }

  const data = await res.json() as { url?: string; slug?: string; order_nsu?: string };

  if (!data.url) {
    throw new Error('InfinitePay não retornou URL de checkout');
  }

  return {
    url: data.url,
    slug: data.slug ?? '',
    orderNsu: data.order_nsu,
  };
}

/**
 * Verifica o status de um pagamento PIX pelo slug.
 * Usar como fallback quando o webhook não chega.
 */
export async function checkPixPayment(
  handle: string,
  orderNsu: string,
  transactionNsu: string,
  slug: string,
): Promise<{ paid: boolean; status: string }> {
  const res = await fetch(`${CHECKOUT_API}/payment_check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ handle, order_nsu: orderNsu, transaction_nsu: transactionNsu, slug }),
  });

  if (!res.ok) return { paid: false, status: 'error' };

  const data = await res.json() as { status?: string };
  return { paid: data.status === 'paid', status: data.status ?? 'unknown' };
}
