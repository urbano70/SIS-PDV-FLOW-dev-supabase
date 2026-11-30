export interface PixChargeParams {
  handle: string;
  amount: number;      // em centavos
  orderId: string;
  tenantId: string;
  webhookBaseUrl: string;
}

export interface PixChargeResult {
  url: string;         // URL do checkout InfinitePay a exibir como QR Code
  slug: string;        // identificador da cobrança para verificação
  orderNsu?: string;
}

export interface PixWebhookPayload {
  orderId: string;
  orderNsu: string | null;
  transactionNsu: string | null;
  slug: string | null;
  amount: number | null;
}
