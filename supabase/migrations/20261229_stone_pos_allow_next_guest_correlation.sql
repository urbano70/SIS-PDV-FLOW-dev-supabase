-- Permite nova cobrança Stone para outro convidado somente depois que a
-- operação Stone anterior foi efetivamente fechada no POS.
-- Antes desta correção, qualquer PAID anterior bloqueava a mesa para sempre,
-- mesmo quando pos_closed_at já estava preenchido.
BEGIN;

CREATE OR REPLACE FUNCTION public.stone_pos_reserve(
  p_id TEXT,
  p_tenant_id TEXT,
  p_order_id TEXT,
  p_account_id TEXT,
  p_amount_cents INTEGER,
  p_request_id TEXT,
  p_fingerprint TEXT,
  p_terminal_serial TEXT,
  p_mode TEXT,
  p_payment_method TEXT,
  p_metadata JSONB
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_request public.stone_pos_requests%ROWTYPE;
  v_existing public.stone_pos_requests%ROWTYPE;
  v_attempt_id TEXT;
  v_id TEXT;
BEGIN
  IF NULLIF(btrim(p_id), '') IS NULL
     OR NULLIF(btrim(p_tenant_id), '') IS NULL
     OR NULLIF(btrim(p_order_id), '') IS NULL
     OR NULLIF(btrim(p_account_id), '') IS NULL
     OR NULLIF(btrim(p_request_id), '') IS NULL
     OR NULLIF(btrim(p_fingerprint), '') IS NULL
     OR NULLIF(btrim(p_terminal_serial), '') IS NULL
     OR p_amount_cents IS NULL OR p_amount_cents <= 0
     OR p_mode NOT IN ('listed', 'direct')
     OR p_payment_method NOT IN ('credit', 'debit') THEN
    RAISE EXCEPTION 'stone_pos_reserve_input_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF length(p_id) > 160 OR length(p_tenant_id) > 160 OR length(p_order_id) > 160
     OR length(p_account_id) > 160 OR length(p_request_id) > 160
     OR length(p_fingerprint) > 256 OR length(p_terminal_serial) > 160 THEN
    RAISE EXCEPTION 'stone_pos_reserve_input_too_long' USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('stone-pos:' || p_tenant_id || ':' || p_order_id, 0)
  );

  SELECT * INTO v_existing
    FROM public.stone_pos_requests
   WHERE tenant_id = p_tenant_id AND request_id = p_request_id
   FOR UPDATE;
  IF FOUND THEN
    IF v_existing.fingerprint <> p_fingerprint THEN
      RAISE EXCEPTION 'stone_pos_request_fingerprint_conflict' USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object('request', to_jsonb(v_existing), 'should_send', false);
  END IF;

  -- Cobranças ativas continuam bloqueando uma nova operação. Uma operação
  -- PAID/REFUNDED só bloqueia enquanto não tiver sido fechada no POS.
  IF EXISTS (
    SELECT 1
      FROM public.stone_pos_requests r
     WHERE r.tenant_id = p_tenant_id
       AND r.order_id = p_order_id
       AND (
         r.state IN ('SENDING', 'AWAITING_PAYMENT', 'UNKNOWN')
         OR (
           upper(COALESCE(r.payment_status, '')) IN ('PAID', 'REFUNDED')
           AND r.pos_closed_at IS NULL
         )
       )
  ) OR EXISTS (
    SELECT 1
      FROM public.payment_attempts a
     WHERE a.tenant_id = p_tenant_id
       AND a.order_id = p_order_id
       AND a.provider = 'STONE_CONNECT'
       AND upper(COALESCE(a.status, '')) IN ('PAID', 'REFUNDED')
       AND NOT EXISTS (
         SELECT 1
           FROM public.stone_pos_requests closed_pos
          WHERE closed_pos.tenant_id = a.tenant_id
            AND closed_pos.order_id = a.order_id
            AND closed_pos.pos_closed_at IS NOT NULL
       )
  ) THEN
    RAISE EXCEPTION 'stone_pos_order_payment_active_or_finalized' USING ERRCODE = 'P0001';
  END IF;

  v_id := p_id;
  v_attempt_id := 'stone-pos-attempt:' || md5(p_tenant_id || ':' || p_request_id);

  INSERT INTO public.payment_attempts
    (id, tenant_id, order_id, provider, status, amount_cents, payment_method,
     installments, idempotency_key, account_id, external_charge_id,
     external_order_id, external_reference, metadata)
  VALUES
    (v_attempt_id, p_tenant_id, p_order_id, 'STONE_CONNECT', 'PENDING',
     p_amount_cents, p_payment_method, 1, p_request_id, p_account_id,
     NULL, NULL, NULL,
     jsonb_build_object('stonePos', true, 'terminalSerial', p_terminal_serial,
                        'mode', p_mode) || COALESCE(p_metadata, '{}'::jsonb));

  INSERT INTO public.stone_pos_requests
    (id, tenant_id, order_id, account_id, amount_cents, request_id,
     fingerprint, terminal_serial, mode, payment_method, state, attempt_id,
     external_order_id, error_code, payment_status)
  VALUES
    (v_id, p_tenant_id, p_order_id, p_account_id, p_amount_cents, p_request_id,
     p_fingerprint, p_terminal_serial, p_mode, p_payment_method, 'SENDING',
     v_attempt_id, NULL, NULL, 'PENDING')
  RETURNING * INTO v_request;

  RETURN jsonb_build_object('request', to_jsonb(v_request), 'should_send', true);
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'stone_pos_request_reservation_conflict' USING ERRCODE = 'P0001';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.stone_pos_reserve(TEXT,TEXT,TEXT,TEXT,INTEGER,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stone_pos_reserve(TEXT,TEXT,TEXT,TEXT,INTEGER,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
