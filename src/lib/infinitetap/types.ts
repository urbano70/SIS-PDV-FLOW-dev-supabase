/** Métodos de pagamento suportados pelo InfiniteTap */
export type InfiniteTapPaymentMethod = 'credit' | 'debit' | 'pix';

/** Parâmetros para montar a URL de abertura do InfiniteTap */
export interface InfiniteTapRequestParams {
  /** Valor em centavos (R$ 10,00 = 1000) */
  amount: number;
  /** Identificador único do pedido no FechaConta */
  orderId: string;
  /** URL de retorno (deeplink) após conclusão */
  resultUrl: string;
  /** Método de pagamento preferencial (opcional) */
  paymentMethod?: InfiniteTapPaymentMethod;
  /** Número de parcelas para crédito (padrão 1) */
  installments?: number;
  /** InfiniteTag da conta recebedora */
  handle?: string;
  /** CPF/CNPJ do recebedor (somente dígitos) */
  docNumber?: string;
  /** Forçar deeplink no iOS */
  afForceDeeplink?: boolean;
}

/** Status possíveis retornados pelo callback */
export type InfiniteTapStatus = 'approved' | 'declined' | 'cancelled' | 'error';

/** Dados retornados via DeepLink de callback após transação */
export interface InfiniteTapCallbackData {
  orderId: string;
  status: InfiniteTapStatus;
  /** Número Sequencial Único da transação */
  nsu?: string;
  /** Código de autorização */
  aut?: string;
  /** Bandeira do cartão */
  cardBrand?: string;
  /** Valor aprovado em centavos */
  amount?: number;
  /** Método efetivamente utilizado */
  paymentMethod?: string;
}

/** Configuração do InfiniteTap armazenada na config do estabelecimento */
export interface InfiniteTapConfig {
  enabled: boolean;
  /** Scheme do deeplink de retorno para este app (ex: "fechaconta") */
  callbackScheme: string;
  /** Host/path do deeplink de retorno (ex: "pagamento/resultado") */
  callbackPath: string;
}
