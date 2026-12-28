-- Recupera webhooks charge.paid que chegaram e falharam em efeitos
-- reprocessáveis. Não cria novo pagamento: o stageStonePaid é idempotente
-- pelo request/transaction id e o worker mantém a proteção contra duplicidade.
BEGIN;

ALTER TABLE public.stone_pos_requests
  ADD COLUMN IF NOT EXISTS pos_closed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_stone_pos_unclosed_paid
  ON public.stone_pos_requests (tenant_id, payment_status, pos_closed_at)
  WHERE upper(payment_status) = 'PAID' AND pos_closed_at IS NULL;

CREATE OR REPLACE FUNCTION public.stone_requeue_failed_paid_webhooks()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_count INTEGER;
BEGIN
  -- Never requeue an effect that already completed successfully.
  UPDATE public.stone_payment_effects e
     SET status = 'started',
         result = '{}'::jsonb,
         last_error = NULL,
         finished_at = NULL,
         attempt_count = e.attempt_count + 1,
         updated_at = now()
    FROM public.payment_attempts a,
         public.stone_webhook_inbox w
   WHERE e.payment_attempt_id = a.id
     AND e.effect = 'payment'
     AND e.status IN ('failed', 'reconciliation')
     AND w.event_type = 'charge.paid'
     AND w.external_order_id = COALESCE(a.external_order_id, w.external_order_id)
     AND w.verification_status = 'verified'
     AND w.status = 'failed'
     AND w.last_error IN (
       'ORDER_STATE_COMMIT_CONFLICT',
       'STONE_EFFECT_ALREADY_FAILED',
       'STONE_WORKER_FAILED',
       'STONE_ORDER_INACTIVE',
       'STONE_ACCOUNT_MISMATCH'
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.stone_payment_effects done
        WHERE done.payment_attempt_id = e.payment_attempt_id
          AND done.effect = 'payment'
          AND done.status = 'done'
     );
  GET DIAGNOSTICS v_count = ROW_COUNT;

  UPDATE public.payment_attempts a
     SET status = 'PENDING', updated_at = now()
    FROM public.stone_payment_effects e
   WHERE e.payment_attempt_id = a.id
     AND e.effect = 'payment'
     AND e.status = 'started'
     AND upper(COALESCE(a.status, '')) IN ('ERROR', 'PENDING_RECONCILIATION');

  UPDATE public.stone_webhook_inbox w
     SET status = 'received',
         lease_owner = NULL,
         lease_until = NULL,
         next_attempt_at = now(),
         processed_at = NULL,
         last_error = NULL,
         updated_at = now()
    FROM public.payment_attempts a,
         public.stone_payment_effects e
   WHERE w.event_type = 'charge.paid'
     AND w.verification_status = 'verified'
     AND w.status = 'failed'
     AND w.last_error IN (
       'ORDER_STATE_COMMIT_CONFLICT',
       'STONE_EFFECT_ALREADY_FAILED',
       'STONE_WORKER_FAILED',
       'STONE_ORDER_INACTIVE',
       'STONE_ACCOUNT_MISMATCH'
     )
     AND a.external_order_id = w.external_order_id
     AND e.payment_attempt_id = a.id
     AND e.effect = 'payment'
     AND e.status = 'started'
     AND NOT EXISTS (
       SELECT 1
         FROM public.stone_payment_effects done
        WHERE done.payment_attempt_id = e.payment_attempt_id
          AND done.effect = 'payment'
          AND done.status = 'done'
     );

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.stone_requeue_failed_paid_webhooks() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stone_requeue_failed_paid_webhooks() TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
