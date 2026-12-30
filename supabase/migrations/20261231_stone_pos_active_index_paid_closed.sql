-- Corrige o índice de unicidade da fila Stone.
-- Uma operação paga/estornada e fechada pode manter o state histórico
-- AWAITING_PAYMENT, mas não deve impedir a próxima cobrança do convidado.
BEGIN;

DROP INDEX IF EXISTS public.uq_stone_pos_active_order;

CREATE UNIQUE INDEX uq_stone_pos_active_order
  ON public.stone_pos_requests (tenant_id, order_id)
  WHERE state IN ('SENDING', 'AWAITING_PAYMENT', 'UNKNOWN')
    AND NOT (
      upper(COALESCE(payment_status, '')) IN ('PAID', 'REFUNDED')
      AND pos_closed_at IS NOT NULL
    );

NOTIFY pgrst, 'reload schema';
COMMIT;
