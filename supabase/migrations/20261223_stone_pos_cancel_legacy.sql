-- Stone Connect: persistência do cancelamento de operações históricas.
-- Algumas Orders criadas antes do vínculo completo com payment_attempts podem
-- não possuir uma tentativa correspondente. O cancelamento remoto já ocorreu
-- nesses casos; a projeção local deve continuar cancelável e idempotente.
BEGIN;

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
  v_has_attempt BOOLEAN := false;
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

  -- A tentativa pode não existir em registros históricos. Quando existe,
  -- mantém a proteção contra cancelamento de pagamentos já liquidados.
  SELECT * INTO v_attempt
    FROM public.payment_attempts
   WHERE id = v_request.attempt_id AND tenant_id = p_tenant_id
   FOR UPDATE;
  v_has_attempt := FOUND;

  IF v_has_attempt AND (
       upper(COALESCE(v_attempt.status, '')) IN ('PAID', 'REFUNDED')
       OR upper(COALESCE(v_request.payment_status, '')) IN ('PAID', 'REFUNDED')
     ) THEN
    RAISE EXCEPTION 'stone_pos_payment_already_settled' USING ERRCODE = 'P0001';
  END IF;

  IF upper(COALESCE(v_request.payment_status, '')) IN ('PAID', 'REFUNDED') THEN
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

  IF v_has_attempt THEN
    UPDATE public.payment_attempts
       SET status = 'CANCELED', updated_at = now()
     WHERE id = v_attempt.id AND tenant_id = p_tenant_id;
  END IF;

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
