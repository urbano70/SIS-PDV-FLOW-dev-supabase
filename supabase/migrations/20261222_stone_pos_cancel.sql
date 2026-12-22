-- Stone Connect: cancelamento explícito de pedido pendente no POS.
-- Não estorna pagamentos já aprovados; apenas fecha pedidos ainda não pagos.
BEGIN;

ALTER TABLE public.stone_pos_requests
  DROP CONSTRAINT IF EXISTS stone_pos_requests_state_check;
ALTER TABLE public.stone_pos_requests
  ADD CONSTRAINT stone_pos_requests_state_check
  CHECK (state IN ('SENDING', 'AWAITING_PAYMENT', 'UNKNOWN', 'FAILED', 'CANCELED'));

CREATE OR REPLACE FUNCTION public.stone_pos_cancel(
  p_tenant_id TEXT,
  p_id TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_request public.stone_pos_requests%ROWTYPE;
  v_attempt public.payment_attempts%ROWTYPE;
BEGIN
  IF NULLIF(btrim(p_tenant_id), '') IS NULL OR NULLIF(btrim(p_id), '') IS NULL THEN
    RAISE EXCEPTION 'stone_pos_cancel_input_invalid' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_request
    FROM public.stone_pos_requests
   WHERE tenant_id = p_tenant_id AND id = p_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stone_pos_request_not_found' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_attempt
    FROM public.payment_attempts
   WHERE id = v_request.attempt_id AND tenant_id = p_tenant_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stone_pos_attempt_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF upper(COALESCE(v_attempt.status, '')) IN ('PAID', 'REFUNDED')
     OR upper(COALESCE(v_request.payment_status, '')) IN ('PAID', 'REFUNDED') THEN
    RAISE EXCEPTION 'stone_pos_payment_already_settled' USING ERRCODE = 'P0001';
  END IF;

  -- Cancelamento é idempotente: repetir a ação retorna o mesmo estado.
  IF v_request.state = 'CANCELED' THEN
    RETURN to_jsonb(v_request);
  END IF;

  IF v_request.state NOT IN ('SENDING', 'AWAITING_PAYMENT', 'UNKNOWN') THEN
    RAISE EXCEPTION 'stone_pos_request_not_cancelable' USING ERRCODE = 'P0001';
  END IF;

  IF NULLIF(btrim(v_request.external_order_id), '') IS NULL THEN
    RAISE EXCEPTION 'stone_pos_external_order_required' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.payment_attempts
     SET status = 'CANCELED', updated_at = now()
   WHERE id = v_attempt.id;

  UPDATE public.stone_pos_requests
     SET state = 'CANCELED',
         error_code = 'STONE_POS_CANCELED',
         updated_at = now()
   WHERE id = v_request.id AND tenant_id = p_tenant_id
   RETURNING * INTO v_request;

  RETURN to_jsonb(v_request);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.stone_pos_cancel(TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stone_pos_cancel(TEXT,TEXT) TO service_role;

COMMIT;
