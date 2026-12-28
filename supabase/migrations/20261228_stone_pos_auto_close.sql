-- Marca a operação local como removida da maquininha após a confirmação
-- total do pagamento Stone. Não altera o status financeiro nem estorna valores.
BEGIN;

CREATE OR REPLACE FUNCTION public.stone_pos_close_by_external_order(
  p_tenant_id TEXT,
  p_external_order_id TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_request public.stone_pos_requests%ROWTYPE;
  v_effective_status TEXT;
BEGIN
  IF NULLIF(btrim(p_tenant_id), '') IS NULL OR NULLIF(btrim(p_external_order_id), '') IS NULL THEN
    RAISE EXCEPTION 'stone_pos_close_input_invalid' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_request
    FROM public.stone_pos_requests
   WHERE tenant_id = p_tenant_id
     AND external_order_id = p_external_order_id
   ORDER BY created_at DESC
   LIMIT 1
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT CASE
           WHEN upper(COALESCE(r.payment_status, '')) IN ('PAID', 'REFUNDED')
             THEN upper(r.payment_status)
           ELSE upper(COALESCE(a.status, r.payment_status))
         END
    INTO v_effective_status
    FROM public.stone_pos_requests r
    LEFT JOIN public.payment_attempts a ON a.id = r.attempt_id
   WHERE r.tenant_id = p_tenant_id AND r.id = v_request.id;

  IF v_effective_status <> 'PAID' THEN
    RAISE EXCEPTION 'stone_pos_payment_not_paid' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.stone_pos_requests
     SET pos_closed_at = COALESCE(pos_closed_at, now()),
         updated_at = now(),
         payment_status = 'PAID'
   WHERE tenant_id = p_tenant_id AND id = v_request.id
   RETURNING * INTO v_request;

  RETURN to_jsonb(v_request);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.stone_pos_close_by_external_order(TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stone_pos_close_by_external_order(TEXT,TEXT) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
