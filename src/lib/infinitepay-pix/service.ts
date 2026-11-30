import type { PixChargeParams, PixChargeResult } from './types';

/**
 * Cria uma cobrança PIX via backend proxy → Checkout InfinitePay.
 * Chama /api/infinitepay/pix/create para evitar CORS e manter o webhook URL server-side.
 */
export async function createPixCharge(params: PixChargeParams): Promise<PixChargeResult> {
  const res = await fetch('/api/infinitepay/pix/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),   // apiKey enviado ao proxy server-side
  });

  if (!res.ok) {
    let errMsg = `PIX create error ${res.status}`;
    try {
      const text = await res.text();
      try {
        const json = JSON.parse(text) as { error?: string; message?: string };
        if (json.error) errMsg = json.error;
        else if (json.message) errMsg = json.message;
        else if (text) errMsg = `PIX ${res.status}: ${text.slice(0, 300)}`;
      } catch {
        if (text) errMsg = `PIX ${res.status}: ${text.slice(0, 300)}`;
      }
    } catch { /* network error reading body */ }
    throw new Error(errMsg);
  }

  return res.json() as Promise<PixChargeResult>;
}

/**
 * Verifica o status de um pagamento PIX pelo slug (fallback manual).
 */
export async function checkPixPayment(
  handle: string,
  orderNsu: string,
  transactionNsu: string,
  slug: string,
): Promise<{ paid: boolean; status: string }> {
  const res = await fetch('/api/infinitepay/pix/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ handle, order_nsu: orderNsu, transaction_nsu: transactionNsu, slug }),
  });

  if (!res.ok) return { paid: false, status: 'error' };
  const data = await res.json() as { paid?: boolean; status?: string };
  return { paid: data.paid ?? false, status: data.status ?? 'unknown' };
}
