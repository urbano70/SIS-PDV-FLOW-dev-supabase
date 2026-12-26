-- Recupera efeitos que falharam antes do deploy da correção de account_id.
-- Escopo restrito: charge.paid verificado, Order POS única, account_id
-- divergente e erro exatamente STONE_WORKER_FAILED.
CREATE OR REPLACE FUNCTION public.stone_recover_failed_account_mismatch()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE public.payment_attempts a
     SET status = 'PENDING', updated_at = now()
    FROM public.stone_pos_requests r,
         public.stone_payment_effects e,
         public.stone_webhook_inbox w
   WHERE r.attempt_id = a.id
     AND r.external_order_id = a.external_order_id
     AND e.payment_attempt_id = a.id
     AND e.effect = 'payment'
     AND w.external_order_id = a.external_order_id
     AND w.event_type = 'charge.paid'
     AND r.state IN ('SENDING', 'AWAITING_PAYMENT', 'UNKNOWN', 'FAILED')
     AND a.provider = 'STONE_CONNECT'
     AND upper(COALESCE(a.status, '')) = 'ERROR'
     AND e.status = 'failed'
     AND e.result->>'error' = 'STONE_WORKER_FAILED'
     AND w.verification_status = 'verified'
     AND w.status = 'failed'
     AND w.last_error = 'STONE_WORKER_FAILED'
     AND w.account_id IS DISTINCT FROM a.account_id
     AND NOT EXISTS (
       SELECT 1
         FROM public.stone_payment_effects done
        WHERE done.payment_attempt_id = a.id
          AND done.effect = 'payment'
          AND done.status = 'done'
     );

  UPDATE public.stone_payment_effects e
     SET status = 'started', updated_at = now()
    FROM public.payment_attempts a,
         public.stone_pos_requests r,
         public.stone_webhook_inbox w
   WHERE e.payment_attempt_id = a.id
     AND e.effect = 'payment'
     AND e.status = 'failed'
     AND e.result->>'error' = 'STONE_WORKER_FAILED'
     AND r.external_order_id = a.external_order_id
     AND w.external_order_id = a.external_order_id
     AND w.event_type = 'charge.paid'
     AND r.state IN ('SENDING', 'AWAITING_PAYMENT', 'UNKNOWN', 'FAILED')
     AND w.verification_status = 'verified'
     AND w.status = 'failed'
     AND w.last_error = 'STONE_WORKER_FAILED'
     AND w.account_id IS DISTINCT FROM a.account_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  UPDATE public.stone_webhook_inbox w
     SET status = 'received',
         lease_owner = NULL,
         lease_until = NULL,
         next_attempt_at = now(),
         processed_at = NULL,
         last_error = NULL,
         updated_at = now()
    FROM public.payment_attempts a,
         public.stone_pos_requests r,
         public.stone_payment_effects e
   WHERE w.external_order_id = a.external_order_id
     AND w.event_type = 'charge.paid'
     AND w.verification_status = 'verified'
     AND w.status = 'failed'
     AND w.last_error = 'STONE_WORKER_FAILED'
     AND w.account_id IS DISTINCT FROM a.account_id
     AND r.external_order_id = a.external_order_id
     AND r.attempt_id = a.id
     AND e.payment_attempt_id = a.id
     AND e.effect = 'payment'
     AND e.status = 'started';

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.stone_recover_failed_account_mismatch() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.stone_recover_failed_account_mismatch() TO service_role;
