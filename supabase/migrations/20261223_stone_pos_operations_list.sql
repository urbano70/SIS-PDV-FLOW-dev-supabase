-- Lista administrativa das Orders POS Stone do tenant, sem expor credenciais.
-- Aplicar depois de 20261212_stone_pos_orders.sql e 20261222_stone_pos_cancel.sql.
CREATE OR REPLACE FUNCTION public.stone_pos_list(
  p_tenant_id TEXT,
  p_limit INTEGER DEFAULT 100
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200);
BEGIN
  IF NULLIF(btrim(p_tenant_id), '') IS NULL THEN
    RAISE EXCEPTION 'stone_pos_tenant_required' USING ERRCODE = 'P0001';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(to_jsonb(x.r) || jsonb_build_object('payment_status', x.effective_status) ORDER BY x.created_at DESC, x.id DESC)
      FROM (
        SELECT r,
               r.created_at,
               r.id,
               CASE
                 WHEN upper(COALESCE(r.payment_status, '')) IN ('PAID', 'REFUNDED') THEN upper(r.payment_status)
                 ELSE COALESCE(upper(a.status), upper(r.payment_status))
               END AS effective_status
          FROM public.stone_pos_requests r
          LEFT JOIN public.payment_attempts a ON a.id = r.attempt_id
         WHERE r.tenant_id = p_tenant_id
           AND r.pos_closed_at IS NULL
         ORDER BY r.created_at DESC, r.id DESC
         LIMIT v_limit
      ) x
  ), '[]'::jsonb);
END;
$$;
