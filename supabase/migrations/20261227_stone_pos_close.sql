-- Fecha/remover uma Order POS já paga da fila local do Dashboard.
-- Não altera payment_status, payment_attempts ou qualquer efeito financeiro.
BEGIN;

ALTER TABLE public.stone_pos_requests
  ADD COLUMN IF NOT EXISTS pos_closed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_stone_pos_visible_operations
  ON public.stone_pos_requests (tenant_id, created_at DESC, id DESC)
  WHERE pos_closed_at IS NULL;

CREATE OR REPLACE FUNCTION public.stone_pos_close(
  p_tenant_id TEXT,
  p_id TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_request public.stone_pos_requests%ROWTYPE;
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
  IF upper(COALESCE(v_request.payment_status, '')) <> 'PAID' THEN
    RAISE EXCEPTION 'stone_pos_payment_not_paid' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.stone_pos_requests
     SET pos_closed_at = COALESCE(pos_closed_at, now()),
         updated_at = now()
   WHERE tenant_id = p_tenant_id AND id = p_id
   RETURNING * INTO v_request;
  RETURN to_jsonb(v_request);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.stone_pos_close(TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stone_pos_close(TEXT,TEXT) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
