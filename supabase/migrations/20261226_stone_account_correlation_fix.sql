-- Corrige o caso observado no Connect listado: o webhook trouxe account_id
-- com uma divergência de caractere em relação ao account_id persistido na
-- operação POS, embora a external_order_id seja única e pertença ao tenant.
-- O fallback só aceita uma única tentativa POS vinculada à Order.
CREATE OR REPLACE FUNCTION public.stone_find_attempt(
  p_account_id TEXT, p_external_charge_id TEXT, p_external_order_id TEXT,
  p_external_reference TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_count INTEGER; v_charge_count INTEGER; v_row JSONB;
BEGIN
  IF NULLIF(btrim(p_account_id), '') IS NULL THEN RETURN NULL; END IF;

  SELECT count(*) INTO v_charge_count
    FROM public.payment_attempts a
   WHERE a.provider = 'STONE_CONNECT'
     AND a.account_id = p_account_id
     AND NULLIF(btrim(p_external_charge_id), '') IS NOT NULL
     AND a.external_charge_id = p_external_charge_id;
  IF v_charge_count > 1 THEN
    RAISE EXCEPTION 'stone_attempt_correlation_ambiguous' USING ERRCODE = 'P0001';
  END IF;
  IF v_charge_count = 1 THEN
    SELECT to_jsonb(a) INTO v_row
      FROM public.payment_attempts a
     WHERE a.provider = 'STONE_CONNECT'
       AND a.account_id = p_account_id
       AND a.external_charge_id = p_external_charge_id
     FOR UPDATE;
    IF NULLIF(btrim(p_external_order_id), '') IS NULL
       OR v_row->>'external_order_id' IS NULL
       OR v_row->>'external_order_id' = p_external_order_id THEN
      RETURN v_row;
    END IF;
    RETURN NULL;
  END IF;

  SELECT count(*) INTO v_count
    FROM public.payment_attempts a
   WHERE a.provider = 'STONE_CONNECT'
     AND a.account_id = p_account_id
     AND a.external_charge_id IS NULL
     AND (
       (NULLIF(btrim(p_external_order_id), '') IS NOT NULL
        AND a.external_order_id = p_external_order_id)
       OR
       (NULLIF(btrim(p_external_reference), '') IS NOT NULL
        AND a.external_reference = p_external_reference
        AND (a.external_order_id IS NULL OR a.external_order_id = p_external_order_id))
     );
  IF v_count > 1 THEN
    RAISE EXCEPTION 'stone_attempt_correlation_ambiguous' USING ERRCODE = 'P0001';
  END IF;
  IF v_count = 1 THEN
    SELECT to_jsonb(a) INTO v_row
      FROM public.payment_attempts a
     WHERE a.provider = 'STONE_CONNECT'
       AND a.account_id = p_account_id
       AND a.external_charge_id IS NULL
       AND (
         (NULLIF(btrim(p_external_order_id), '') IS NOT NULL AND a.external_order_id = p_external_order_id)
         OR
         (NULLIF(btrim(p_external_reference), '') IS NOT NULL
          AND a.external_reference = p_external_reference
          AND (a.external_order_id IS NULL OR a.external_order_id = p_external_order_id))
       )
     FOR UPDATE;
    RETURN v_row;
  END IF;

  -- Fallback seguro: a Order listada é a chave externa única da operação.
  -- Exige exatamente uma tentativa ligada ao POS request e nunca aceita
  -- tentativa já paga/refundada ou request cancelado.
  IF NULLIF(btrim(p_external_order_id), '') IS NULL THEN RETURN NULL; END IF;
  SELECT count(*) INTO v_count
    FROM public.payment_attempts a
    JOIN public.stone_pos_requests r
      ON r.attempt_id = a.id
     AND r.external_order_id = p_external_order_id
   WHERE a.provider = 'STONE_CONNECT'
     AND a.external_order_id = p_external_order_id
     AND r.state IN ('SENDING', 'AWAITING_PAYMENT', 'UNKNOWN', 'FAILED')
     AND upper(COALESCE(a.status, '')) NOT IN ('PAID', 'REFUNDED');
  IF v_count > 1 THEN
    RAISE EXCEPTION 'stone_attempt_correlation_ambiguous' USING ERRCODE = 'P0001';
  END IF;
  IF v_count = 0 THEN RETURN NULL; END IF;

  SELECT to_jsonb(a) INTO v_row
    FROM public.payment_attempts a
    JOIN public.stone_pos_requests r
      ON r.attempt_id = a.id
     AND r.external_order_id = p_external_order_id
   WHERE a.provider = 'STONE_CONNECT'
     AND a.external_order_id = p_external_order_id
     AND r.state IN ('SENDING', 'AWAITING_PAYMENT', 'UNKNOWN', 'FAILED')
     AND upper(COALESCE(a.status, '')) NOT IN ('PAID', 'REFUNDED')
   FOR UPDATE;
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.stone_find_attempt(TEXT,TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stone_find_attempt(TEXT,TEXT,TEXT,TEXT) TO service_role;

-- Reativa os eventos antigos usando a Order POS vinculada, mesmo quando o
-- account_id do webhook diverge por erro de capitalização. A unicidade da
-- tentativa e o tenant do POS continuam sendo obrigatórios.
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
      ON r.attempt_id = a.id
     AND r.external_order_id = a.external_order_id
   WHERE w.verification_status = 'verified'
     AND w.conflict_count = 0
     AND w.event_type = 'charge.paid'
     AND w.status IN ('quarantined', 'received')
     AND w.last_error = 'STONE_ATTEMPT_NOT_FOUND'
     AND a.provider = 'STONE_CONNECT'
     AND a.external_order_id = w.external_order_id
     AND r.state IN ('SENDING', 'AWAITING_PAYMENT', 'UNKNOWN', 'FAILED')
     AND upper(COALESCE(a.status, '')) NOT IN ('PAID', 'REFUNDED');
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.stone_requeue_all_linked_webhooks() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.stone_requeue_all_linked_webhooks() TO service_role;
