-- Permite finalizar a próxima cobrança Stone após uma operação anterior
-- já paga e fechada, mesmo que o state histórico da operação anterior
-- permaneça AWAITING_PAYMENT. Operações não pagas continuam bloqueando.
BEGIN;

CREATE OR REPLACE FUNCTION public.stone_pos_finish(
  p_tenant_id TEXT,
  p_id TEXT,
  p_state TEXT,
  p_external_order_id TEXT DEFAULT NULL,
  p_error_code TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_request public.stone_pos_requests%ROWTYPE;
  v_attempt public.payment_attempts%ROWTYPE;
  v_attempt_id TEXT;
  v_order_id TEXT;
  v_external_order_id TEXT;
  v_error_code TEXT;
BEGIN
  IF NULLIF(btrim(p_tenant_id), '') IS NULL OR NULLIF(btrim(p_id), '') IS NULL
     OR p_state NOT IN ('AWAITING_PAYMENT', 'UNKNOWN', 'FAILED') THEN
    RAISE EXCEPTION 'stone_pos_finish_input_invalid' USING ERRCODE = 'P0001';
  END IF;

  v_external_order_id := NULLIF(btrim(p_external_order_id), '');
  IF v_external_order_id IS NOT NULL
     AND (length(v_external_order_id) > 160 OR v_external_order_id !~ '^or_[A-Za-z0-9_-]+$') THEN
    RAISE EXCEPTION 'stone_pos_external_order_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_state = 'FAILED' AND v_external_order_id IS NOT NULL THEN
    RAISE EXCEPTION 'stone_pos_external_order_forbidden' USING ERRCODE = 'P0001';
  END IF;
  v_error_code := NULLIF(btrim(p_error_code), '');
  IF v_error_code IS NOT NULL
     AND (length(v_error_code) > 80 OR v_error_code !~ '^[A-Z][A-Z0-9_:-]*$') THEN
    RAISE EXCEPTION 'stone_pos_error_code_invalid' USING ERRCODE = 'P0001';
  END IF;

  SELECT order_id INTO v_order_id
    FROM public.stone_pos_requests
   WHERE tenant_id = p_tenant_id AND id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stone_pos_request_not_found' USING ERRCODE = 'P0001';
  END IF;

  -- Reserve and finish acquire the same order lock before taking row locks,
  -- so a new request cannot race a late response for a previously failed one.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('stone-pos:' || p_tenant_id || ':' || v_order_id, 0)
  );

  SELECT attempt_id INTO v_attempt_id
    FROM public.stone_pos_requests
   WHERE tenant_id = p_tenant_id AND id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stone_pos_request_not_found' USING ERRCODE = 'P0001';
  END IF;

  -- Match the worker's payment_attempt -> request order to avoid a trigger
  -- deadlock while the worker records a financial effect.
  SELECT * INTO v_attempt
    FROM public.payment_attempts
   WHERE id = v_attempt_id AND tenant_id = p_tenant_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stone_pos_attempt_not_found' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_request
    FROM public.stone_pos_requests
   WHERE tenant_id = p_tenant_id AND id = p_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stone_pos_request_not_found' USING ERRCODE = 'P0001';
  END IF;

  -- Financial state is absorbing. A late network result cannot turn a paid or
  -- refunded attempt back into UNKNOWN/FAILED, and the external order link is
  -- never replaced by a different value.
  IF upper(COALESCE(v_attempt.status, '')) IN ('PAID', 'REFUNDED')
     OR upper(COALESCE(v_request.payment_status, '')) IN ('PAID', 'REFUNDED') THEN
    IF v_external_order_id IS NOT NULL
       AND v_request.external_order_id IS NOT NULL
       AND v_request.external_order_id <> v_external_order_id THEN
      RAISE EXCEPTION 'stone_pos_external_order_conflict' USING ERRCODE = 'P0001';
    END IF;
    RETURN to_jsonb(v_request);
  END IF;

  -- Do not downgrade an already known provider order. UNKNOWN is deliberately
  -- retained over a later FAILED report; only a validated or_ link can advance
  -- it to AWAITING_PAYMENT.
  IF v_request.state = 'AWAITING_PAYMENT'
     AND p_state IN ('UNKNOWN', 'FAILED') THEN
    RETURN to_jsonb(v_request);
  END IF;
  IF v_request.state = 'UNKNOWN' AND p_state = 'FAILED' THEN
    RETURN to_jsonb(v_request);
  END IF;

  IF p_state = 'AWAITING_PAYMENT' AND EXISTS (
    SELECT 1
      FROM public.stone_pos_requests other
     WHERE other.tenant_id = p_tenant_id
       AND other.order_id = v_request.order_id
       AND other.id <> v_request.id
       AND other.state IN ('SENDING', 'AWAITING_PAYMENT', 'UNKNOWN')
       AND NOT (
         upper(COALESCE(other.payment_status, '')) IN ('PAID', 'REFUNDED')
         AND other.pos_closed_at IS NOT NULL
       )
  ) THEN
    RAISE EXCEPTION 'stone_pos_order_payment_active_or_finalized' USING ERRCODE = 'P0001';
  END IF;

  IF p_state IN ('AWAITING_PAYMENT', 'UNKNOWN')
     AND v_external_order_id IS NOT NULL THEN
    IF v_external_order_id IS NULL AND v_request.external_order_id IS NULL THEN
      RAISE EXCEPTION 'stone_pos_external_order_required' USING ERRCODE = 'P0001';
    END IF;
    IF v_external_order_id IS NOT NULL
       AND v_request.external_order_id IS NOT NULL
       AND v_request.external_order_id <> v_external_order_id THEN
      RAISE EXCEPTION 'stone_pos_external_order_conflict' USING ERRCODE = 'P0001';
    END IF;
    IF v_external_order_id IS NULL THEN v_external_order_id := v_request.external_order_id; END IF;
    IF v_attempt.external_order_id IS NOT NULL AND v_attempt.external_order_id <> v_external_order_id THEN
      RAISE EXCEPTION 'stone_pos_external_order_conflict' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.payment_attempts
       SET external_order_id = v_external_order_id,
           updated_at = now()
     WHERE id = v_attempt.id;
  ELSIF p_state = 'AWAITING_PAYMENT' AND v_request.external_order_id IS NULL THEN
    RAISE EXCEPTION 'stone_pos_external_order_required' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.stone_pos_requests
     SET state = p_state,
         external_order_id = COALESCE(v_external_order_id, external_order_id),
         error_code = CASE WHEN p_state IN ('UNKNOWN', 'FAILED') THEN v_error_code ELSE NULL END,
         updated_at = now()
   WHERE id = v_request.id AND tenant_id = p_tenant_id
   RETURNING * INTO v_request;

  IF p_state = 'FAILED' THEN
    UPDATE public.payment_attempts
       SET status = 'ERROR', updated_at = now()
     WHERE id = v_attempt.id
       AND upper(COALESCE(status, '')) NOT IN ('PAID', 'REFUNDED');
  END IF;

  -- The trigger above updates payment_status in the projection; return the
  -- post-trigger row rather than the pre-update PL/pgSQL record.
  SELECT * INTO v_request
    FROM public.stone_pos_requests
   WHERE tenant_id = p_tenant_id AND id = p_id;

  -- Exact account + or_ matching only; verified events with conflicts remain
  -- untouched. This also requeues a processing row, closing the worker/link
  -- race where the worker is between defer and its quarantine call.
  IF v_request.external_order_id IS NOT NULL THEN
    PERFORM public.stone_pos_requeue_linked_webhooks(
      p_tenant_id, v_request.account_id, v_request.external_order_id
    );
  END IF;
  RETURN to_jsonb(v_request);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.stone_pos_finish(TEXT,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stone_pos_finish(TEXT,TEXT,TEXT,TEXT,TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
