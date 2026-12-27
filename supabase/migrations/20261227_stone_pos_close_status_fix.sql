-- Corrige o fechamento de Orders históricas cujo payment_attempts está PAID,
-- mas a projeção stone_pos_requests.payment_status ainda está desatualizada.
-- Não altera o status financeiro; apenas usa a projeção efetiva para autorizar
-- o fechamento local e devolve esse status na resposta.
BEGIN;

CREATE OR REPLACE FUNCTION public.stone_pos_close(
  p_tenant_id TEXT,
  p_id TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_request public.stone_pos_requests%ROWTYPE;
  v_effective_status TEXT;
BEGIN
  IF NULLIF(btrim(p_tenant_id), '') IS NULL OR NULLIF(btrim(p_id), '') IS NULL THEN
    RAISE EXCEPTION 'stone_pos_close_input_invalid' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_request
    FROM public.stone_pos_requests
   WHERE tenant_id = p_tenant_id AND id = p_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stone_pos_request_not_found' USING ERRCODE = 'P0001';
  END IF;

  SELECT CASE
           WHEN upper(COALESCE(r.payment_status, '')) IN ('PAID', 'REFUNDED')
             THEN upper(r.payment_status)
           ELSE upper(COALESCE(a.status, r.payment_status))
         END
    INTO v_effective_status
   FROM public.stone_pos_requests r
    LEFT JOIN public.payment_attempts a ON a.id = r.attempt_id
   WHERE r.tenant_id = p_tenant_id AND r.id = p_id
  ;
  IF v_effective_status <> 'PAID' THEN
    RAISE EXCEPTION 'stone_pos_payment_not_paid' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.stone_pos_requests
     SET pos_closed_at = COALESCE(pos_closed_at, now()),
         updated_at = now()
   WHERE tenant_id = p_tenant_id AND id = p_id
   RETURNING * INTO v_request;

  RETURN jsonb_set(to_jsonb(v_request), '{payment_status}', to_jsonb(v_effective_status), true);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.stone_pos_close(TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stone_pos_close(TEXT,TEXT) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
