-- Reativa webhooks Stone verificados que chegaram antes do vínculo da Order
-- listada no POS e ficaram em quarentena por STONE_ATTEMPT_NOT_FOUND.
-- A operação é idempotente e não reativa conflitos nem eventos inválidos.
CREATE OR REPLACE FUNCTION public.stone_requeue_all_linked_webhooks()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE public.stone_webhook_inbox w
     SET status = 'received',
         lease_owner = NULL,
         lease_until = NULL,
         next_attempt_at = now(),
         processed_at = NULL,
         last_error = NULL,
         updated_at = now()
    FROM public.payment_attempts a
    JOIN public.stone_pos_requests r
      ON r.tenant_id = a.tenant_id
     AND r.attempt_id = a.id
     AND r.account_id = a.account_id
     AND r.external_order_id = a.external_order_id
   WHERE w.verification_status = 'verified'
     AND w.conflict_count = 0
     AND w.account_id = a.account_id
     AND w.external_order_id = a.external_order_id
     AND w.event_type = 'charge.paid'
     AND upper(COALESCE(a.status, '')) NOT IN ('PAID', 'REFUNDED')
     AND upper(COALESCE(r.payment_status, '')) NOT IN ('PAID', 'REFUNDED')
     AND (
       (w.status = 'quarantined' AND w.last_error = 'STONE_ATTEMPT_NOT_FOUND')
       OR (w.status = 'received' AND w.last_error = 'STONE_ATTEMPT_NOT_FOUND')
     );
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.stone_requeue_all_linked_webhooks() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.stone_requeue_all_linked_webhooks() TO service_role;
