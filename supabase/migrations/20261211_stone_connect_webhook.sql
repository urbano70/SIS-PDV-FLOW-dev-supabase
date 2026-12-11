-- Stone Connect: ingestão durável e efeitos idempotentes.
-- A migration é aditiva, não desabilita RLS e não confia em tenant do webhook.
BEGIN;

CREATE TABLE IF NOT EXISTS public.payment_integrations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'infinitetap',
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.payment_attempts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'infinitetap',
  status TEXT NOT NULL DEFAULT 'pending',
  amount_cents INTEGER NOT NULL,
  payment_method TEXT,
  installments INTEGER NOT NULL DEFAULT 1,
  request_params JSONB,
  response_data JSONB,
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.payment_integrations ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'infinitetap';
ALTER TABLE public.payment_integrations ADD COLUMN IF NOT EXISTS enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.payment_integrations ADD COLUMN IF NOT EXISTS config JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'infinitetap';
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS amount_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS payment_method TEXT;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS installments INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS request_params JSONB;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS response_data JSONB;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS idempotency_key TEXT NOT NULL DEFAULT '';
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS account_id TEXT;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS external_charge_id TEXT;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS external_order_id TEXT;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS external_reference TEXT;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS refund_reference TEXT;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Não resolver duplicidades legadas silenciosamente. Sem estas garantias o worker
-- não poderia decidir o tenant de uma charge com segurança.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.payment_attempts
    WHERE provider = 'STONE_CONNECT' AND idempotency_key IS NOT NULL AND btrim(idempotency_key) <> ''
    GROUP BY tenant_id, provider, idempotency_key HAVING count(*) > 1
  ) THEN RAISE EXCEPTION 'stone_payment_attempt_idempotency_duplicates'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.payment_attempts
    WHERE provider = 'STONE_CONNECT' AND account_id IS NOT NULL AND external_charge_id IS NOT NULL
    GROUP BY provider, account_id, external_charge_id HAVING count(*) > 1
  ) THEN RAISE EXCEPTION 'stone_payment_attempt_charge_duplicates'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.payment_attempts
    WHERE provider = 'STONE_CONNECT' AND external_reference IS NOT NULL AND btrim(external_reference) <> ''
    GROUP BY provider, account_id, external_reference HAVING count(*) > 1
  ) THEN RAISE EXCEPTION 'stone_payment_attempt_reference_duplicates'; END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_stone_attempt_idempotency
  ON public.payment_attempts (tenant_id, provider, idempotency_key)
  WHERE provider = 'STONE_CONNECT' AND idempotency_key IS NOT NULL AND btrim(idempotency_key) <> '';
CREATE UNIQUE INDEX IF NOT EXISTS uq_stone_attempt_charge
  ON public.payment_attempts (provider, account_id, external_charge_id)
  WHERE provider = 'STONE_CONNECT' AND account_id IS NOT NULL AND external_charge_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_stone_attempt_reference
  ON public.payment_attempts (provider, account_id, external_reference)
  WHERE provider = 'STONE_CONNECT' AND account_id IS NOT NULL
    AND external_reference IS NOT NULL AND btrim(external_reference) <> '';
CREATE INDEX IF NOT EXISTS idx_stone_attempt_order ON public.payment_attempts (tenant_id, order_id);

CREATE TABLE IF NOT EXISTS public.stone_webhook_inbox (
  id TEXT PRIMARY KEY,
  external_event_id TEXT NOT NULL UNIQUE,
  raw_payload TEXT NOT NULL,
  raw_sha256 TEXT NOT NULL,
  verification_status TEXT NOT NULL,
  verification_reason TEXT,
  status TEXT NOT NULL DEFAULT 'quarantined',
  event_type TEXT,
  account_id TEXT,
  external_charge_id TEXT,
  external_order_id TEXT,
  external_reference TEXT,
  amount_cents INTEGER,
  currency TEXT,
  normalized_payload JSONB,
  receipt_count INTEGER NOT NULL DEFAULT 1,
  conflict_count INTEGER NOT NULL DEFAULT 0,
  last_conflict_sha256 TEXT,
  last_conflict_payload TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  lease_owner TEXT,
  lease_until TIMESTAMPTZ,
  next_attempt_at TIMESTAMPTZ,
  last_error TEXT,
  processed_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.stone_webhook_inbox ADD COLUMN IF NOT EXISTS processed_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_stone_inbox_claim
  ON public.stone_webhook_inbox (status, next_attempt_at, lease_until, received_at);
CREATE INDEX IF NOT EXISTS idx_stone_inbox_charge
  ON public.stone_webhook_inbox (account_id, external_charge_id);

CREATE TABLE IF NOT EXISTS public.stone_payment_effects (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  payment_attempt_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  effect TEXT NOT NULL,
  request_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'started',
  attempt_count INTEGER NOT NULL DEFAULT 1,
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_error TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, payment_attempt_id, effect)
);
CREATE INDEX IF NOT EXISTS idx_stone_effect_status
  ON public.stone_payment_effects (status, updated_at);

-- NFC-e é uma reserva por tenant/pedido, nunca por charge. Uma order pode
-- receber várias charges; todas devem disputar esta mesma linha lógica.
CREATE TABLE IF NOT EXISTS public.stone_fiscal_effects (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'started',
  request_id TEXT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 1,
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_error TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, order_id)
);

DO $$
BEGIN
  IF to_regclass('public.fiscal_notes') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.fiscal_notes
      WHERE modelo = '65'
        AND status IN ('AUTORIZADO','AUTORIZADO_COM_ALERTA','PENDENTE_TRANSMISSAO',
                       'VALIDACAO_PENDENTE','RESULTADO_DESCONHECIDO','NUMERADA','ASSINADA')
      GROUP BY tenant_id, order_id HAVING count(*) > 1
    ) THEN
      RAISE EXCEPTION 'stone_fiscal_active_order_duplicates';
    END IF;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_fiscal_nfce_active_tenant_order
      ON public.fiscal_notes (tenant_id, order_id)
      WHERE modelo = '65'
        AND status IN ('AUTORIZADO','AUTORIZADO_COM_ALERTA','PENDENTE_TRANSMISSAO',
                       'VALIDACAO_PENDENTE','RESULTADO_DESCONHECIDO','NUMERADA','ASSINADA');
  END IF;
END;
$$;

-- O payload bruto é a auditoria exata, porém só o service_role pode acessá-lo.
-- Nenhum header/segredo é armazenado.
ALTER TABLE public.payment_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stone_webhook_inbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stone_payment_effects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stone_fiscal_effects ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payment_integrations_service_only ON public.payment_integrations;
DROP POLICY IF EXISTS payment_attempts_service_only ON public.payment_attempts;
DROP POLICY IF EXISTS stone_webhook_inbox_service_only ON public.stone_webhook_inbox;
DROP POLICY IF EXISTS stone_payment_effects_service_only ON public.stone_payment_effects;
DROP POLICY IF EXISTS stone_fiscal_effects_service_only ON public.stone_fiscal_effects;
CREATE POLICY payment_integrations_service_only ON public.payment_integrations FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY payment_attempts_service_only ON public.payment_attempts FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY stone_webhook_inbox_service_only ON public.stone_webhook_inbox FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY stone_payment_effects_service_only ON public.stone_payment_effects FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY stone_fiscal_effects_service_only ON public.stone_fiscal_effects FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.stone_register_attempt(
  p_id TEXT, p_tenant_id TEXT, p_order_id TEXT, p_amount_cents INTEGER,
  p_idempotency_key TEXT, p_account_id TEXT DEFAULT NULL,
  p_external_charge_id TEXT DEFAULT NULL, p_external_order_id TEXT DEFAULT NULL,
  p_external_reference TEXT DEFAULT NULL, p_payment_method TEXT DEFAULT NULL,
  p_installments INTEGER DEFAULT 1, p_metadata JSONB DEFAULT '{}'::jsonb
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_row JSONB;
BEGIN
  IF NULLIF(btrim(p_tenant_id), '') IS NULL OR NULLIF(btrim(p_order_id), '') IS NULL
     OR NULLIF(btrim(p_idempotency_key), '') IS NULL OR p_amount_cents < 0 THEN
    RAISE EXCEPTION 'stone_attempt_input_invalid' USING ERRCODE = 'P0001';
  END IF;
  SELECT to_jsonb(a) INTO v_row FROM public.payment_attempts a
   WHERE a.tenant_id = p_tenant_id AND a.provider = 'STONE_CONNECT'
     AND a.idempotency_key = p_idempotency_key FOR UPDATE;
  IF v_row IS NOT NULL THEN RETURN v_row; END IF;
  INSERT INTO public.payment_attempts
    (id, tenant_id, order_id, provider, status, amount_cents, payment_method,
     installments, idempotency_key, account_id, external_charge_id, external_order_id,
     external_reference, metadata)
  VALUES
    (p_id, p_tenant_id, p_order_id, 'STONE_CONNECT', 'PENDING', p_amount_cents,
     p_payment_method, GREATEST(1, COALESCE(p_installments, 1)), p_idempotency_key,
     NULLIF(btrim(p_account_id), ''), NULLIF(btrim(p_external_charge_id), ''),
     NULLIF(btrim(p_external_order_id), ''), NULLIF(btrim(p_external_reference), ''),
     COALESCE(p_metadata, '{}'::jsonb))
  RETURNING to_jsonb(payment_attempts) INTO v_row;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.stone_ingest_webhook(
  p_external_event_id TEXT, p_raw_payload TEXT, p_raw_sha256 TEXT,
  p_verification_status TEXT, p_verification_reason TEXT, p_ingress_status TEXT,
  p_event_type TEXT DEFAULT NULL, p_account_id TEXT DEFAULT NULL,
  p_external_charge_id TEXT DEFAULT NULL, p_external_order_id TEXT DEFAULT NULL,
  p_external_reference TEXT DEFAULT NULL, p_amount_cents INTEGER DEFAULT NULL,
  p_currency TEXT DEFAULT NULL, p_normalized_payload JSONB DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_row public.stone_webhook_inbox%ROWTYPE; v_initial_status TEXT;
BEGIN
  IF NULLIF(btrim(p_external_event_id), '') IS NULL OR p_raw_payload IS NULL
     OR NULLIF(btrim(p_raw_sha256), '') IS NULL THEN
    RAISE EXCEPTION 'stone_webhook_ingest_input_invalid' USING ERRCODE = 'P0001';
  END IF;
  v_initial_status := CASE WHEN p_verification_status = 'verified' AND p_ingress_status = 'received'
                           THEN 'received' ELSE 'quarantined' END;

  -- A concorrência no mesmo event id é resolvida pelo índice único. Só a
  -- transação vencedora cria o row; a perdedora relê o row sob FOR UPDATE.
  INSERT INTO public.stone_webhook_inbox
    (id, external_event_id, raw_payload, raw_sha256, verification_status,
     verification_reason, status, event_type, account_id, external_charge_id,
     external_order_id, external_reference, amount_cents, currency, normalized_payload)
  VALUES
    (p_external_event_id, p_external_event_id, p_raw_payload, p_raw_sha256,
     COALESCE(NULLIF(p_verification_status, ''), 'invalid'), p_verification_reason,
     v_initial_status, p_event_type, p_account_id, p_external_charge_id,
     p_external_order_id, p_external_reference, p_amount_cents, p_currency, p_normalized_payload)
  ON CONFLICT (external_event_id) DO NOTHING
  RETURNING * INTO v_row;
  IF FOUND THEN
    RETURN jsonb_build_object('id', v_row.id, 'external_event_id', v_row.external_event_id,
      'status', v_row.status, 'duplicate', false, 'conflict', false, 'receipt_count', 1);
  END IF;

  SELECT * INTO v_row FROM public.stone_webhook_inbox
   WHERE external_event_id = p_external_event_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'stone_webhook_ingest_race_unresolved' USING ERRCODE = 'P0001'; END IF;

  IF v_row.raw_sha256 = p_raw_sha256 THEN
    -- Só uma verificação oficial posterior pode tirar um mesmo raw da
    -- quarentena unconfigured; nunca rebaixar verified nem reabrir terminal.
    IF v_row.verification_status = 'unconfigured'
       AND p_verification_status = 'verified'
       AND v_row.status = 'quarantined' THEN
      UPDATE public.stone_webhook_inbox SET verification_status = 'verified',
        verification_reason = NULL, status = 'received', updated_at = now()
       WHERE id = v_row.id;
      v_row.verification_status := 'verified';
      v_row.status := 'received';
    END IF;
    UPDATE public.stone_webhook_inbox SET receipt_count = receipt_count + 1,
      last_received_at = now(), updated_at = now()
     WHERE id = v_row.id;
    RETURN jsonb_build_object('id', v_row.id, 'external_event_id', v_row.external_event_id,
      'status', v_row.status, 'duplicate', true, 'conflict', false,
      'receipt_count', v_row.receipt_count + 1);
  END IF;

  -- Hash divergente para o mesmo id é conflito auditável; o raw original e
  -- seu status permanecem intactos para não permitir substituição/replay.
  UPDATE public.stone_webhook_inbox SET conflict_count = conflict_count + 1,
    last_conflict_sha256 = p_raw_sha256, last_conflict_payload = p_raw_payload,
    last_received_at = now(), updated_at = now()
   WHERE id = v_row.id;
  RETURN jsonb_build_object('id', v_row.id, 'external_event_id', v_row.external_event_id,
    'status', v_row.status, 'duplicate', false, 'conflict', true,
    'receipt_count', v_row.receipt_count, 'conflict_count', v_row.conflict_count + 1);
END;
$$;

CREATE OR REPLACE FUNCTION public.stone_claim_webhook(
  p_worker_id TEXT, p_lease_seconds INTEGER DEFAULT 60
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_row JSONB;
BEGIN
  WITH candidate AS (
    SELECT id FROM public.stone_webhook_inbox
     WHERE (status = 'received' AND (next_attempt_at IS NULL OR next_attempt_at <= now()))
        OR (status = 'processing' AND lease_until IS NOT NULL AND lease_until < now())
     ORDER BY received_at FOR UPDATE SKIP LOCKED LIMIT 1
  )
  UPDATE public.stone_webhook_inbox w
     SET status = 'processing', lease_owner = p_worker_id,
         lease_until = now() + GREATEST(5, LEAST(900, p_lease_seconds)) * interval '1 second',
         attempt_count = w.attempt_count + 1, updated_at = now()
    FROM candidate c WHERE w.id = c.id
  RETURNING to_jsonb(w) INTO v_row;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.stone_find_attempt(
  p_account_id TEXT, p_external_charge_id TEXT, p_external_order_id TEXT,
  p_external_reference TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_count INTEGER; v_charge_count INTEGER; v_row JSONB;
BEGIN
  IF NULLIF(btrim(p_account_id), '') IS NULL THEN RETURN NULL; END IF;

  -- A charge exata (account + charge) sempre tem prioridade. Se a order
  -- armazenada divergir, não cair para uma referência alternativa.
  SELECT count(*) INTO v_charge_count FROM public.payment_attempts a
   WHERE a.provider = 'STONE_CONNECT' AND a.account_id = p_account_id
     AND NULLIF(btrim(p_external_charge_id), '') IS NOT NULL
     AND a.external_charge_id = p_external_charge_id;
  IF v_charge_count > 1 THEN
    RAISE EXCEPTION 'stone_attempt_correlation_ambiguous' USING ERRCODE = 'P0001';
  END IF;
  IF v_charge_count = 1 THEN
    SELECT to_jsonb(a) INTO v_row FROM public.payment_attempts a
     WHERE a.provider = 'STONE_CONNECT' AND a.account_id = p_account_id
       AND a.external_charge_id = p_external_charge_id FOR UPDATE;
    IF NULLIF(btrim(p_external_order_id), '') IS NULL
       OR v_row->>'external_order_id' IS NULL
       OR v_row->>'external_order_id' = p_external_order_id THEN
      RETURN v_row;
    END IF;
    RETURN NULL;
  END IF;

  -- Fallback só pode atingir uma tentativa ainda sem charge externa. O
  -- account_id é obrigatório também para referência/order, evitando cross-tenant.
  SELECT count(*) INTO v_count FROM public.payment_attempts a
   WHERE a.provider = 'STONE_CONNECT' AND a.account_id = p_account_id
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
  IF v_count = 0 THEN RETURN NULL; END IF;
  SELECT to_jsonb(a) INTO v_row FROM public.payment_attempts a
   WHERE a.provider = 'STONE_CONNECT' AND a.account_id = p_account_id
     AND a.external_charge_id IS NULL
     AND (
       (NULLIF(btrim(p_external_order_id), '') IS NOT NULL AND a.external_order_id = p_external_order_id)
       OR
       (NULLIF(btrim(p_external_reference), '') IS NOT NULL
        AND a.external_reference = p_external_reference
        AND (a.external_order_id IS NULL OR a.external_order_id = p_external_order_id))
     ) FOR UPDATE;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.stone_claim_effect(
  p_tenant_id TEXT, p_payment_attempt_id TEXT, p_order_id TEXT,
  p_effect TEXT, p_request_id TEXT
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_row JSONB; v_status TEXT; v_id TEXT; v_inserted BOOLEAN;
BEGIN
  IF p_effect NOT IN ('payment', 'refund', 'fiscal', 'close_order') THEN
    RAISE EXCEPTION 'stone_effect_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_effect = 'fiscal' THEN
    v_inserted := false;
    INSERT INTO public.stone_fiscal_effects (id, tenant_id, order_id, status, request_id)
      VALUES (p_tenant_id || ':' || p_order_id, p_tenant_id, p_order_id, 'started', p_request_id)
      ON CONFLICT (tenant_id, order_id) DO NOTHING
      RETURNING true INTO v_inserted;
    SELECT status, request_id, result INTO v_status, p_request_id, v_row
      FROM public.stone_fiscal_effects WHERE tenant_id = p_tenant_id AND order_id = p_order_id FOR UPDATE;
    IF COALESCE(v_inserted, false) THEN
      RETURN jsonb_build_object('status', 'claimed', 'request_id', p_request_id, 'result', v_row);
    END IF;
    IF v_status = 'started' THEN
      RETURN jsonb_build_object('status', 'reconciliation', 'request_id', p_request_id, 'result', v_row);
    END IF;
    RETURN jsonb_build_object('status', v_status, 'request_id', p_request_id, 'result', v_row);
  END IF;

  v_id := p_tenant_id || ':' || p_payment_attempt_id || ':' || p_effect;
  v_inserted := false;
  INSERT INTO public.stone_payment_effects
    (id, tenant_id, payment_attempt_id, order_id, effect, request_id, status)
    VALUES (v_id, p_tenant_id, p_payment_attempt_id, p_order_id, p_effect, p_request_id, 'started')
    ON CONFLICT (tenant_id, payment_attempt_id, effect) DO NOTHING
    RETURNING true INTO v_inserted;
  SELECT status, request_id, result INTO v_status, p_request_id, v_row
    FROM public.stone_payment_effects
   WHERE tenant_id = p_tenant_id AND payment_attempt_id = p_payment_attempt_id AND effect = p_effect
   FOR UPDATE;
  IF COALESCE(v_inserted, false) THEN
    RETURN jsonb_build_object('status', 'claimed', 'request_id', p_request_id, 'result', v_row);
  END IF;
  IF v_status = 'started' AND p_effect IN ('payment', 'refund') THEN
    UPDATE public.stone_payment_effects SET attempt_count = attempt_count + 1,
      started_at = now(), updated_at = now() WHERE id = v_id;
    RETURN jsonb_build_object('status', 'claimed', 'request_id', p_request_id, 'result', v_row);
  END IF;
  IF v_status = 'started' THEN
    RETURN jsonb_build_object('status', 'reconciliation', 'request_id', p_request_id, 'result', v_row);
  END IF;
  RETURN jsonb_build_object('status', v_status, 'request_id', p_request_id, 'result', v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.stone_finish_effect(
  p_tenant_id TEXT, p_payment_attempt_id TEXT, p_order_id TEXT,
  p_effect TEXT, p_request_id TEXT, p_status TEXT, p_result JSONB,
  p_event_kind TEXT, p_refund_reference TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_attempt JSONB;
BEGIN
  IF p_status NOT IN ('done', 'failed', 'reconciliation') THEN
    RAISE EXCEPTION 'stone_effect_status_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF p_effect = 'fiscal' THEN
    UPDATE public.stone_fiscal_effects SET status = p_status, result = COALESCE(p_result, '{}'::jsonb),
      last_error = CASE WHEN p_status = 'done' THEN NULL ELSE left(p_result->>'error', 500) END,
      finished_at = now(), updated_at = now()
     WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
  ELSE
    UPDATE public.stone_payment_effects SET status = p_status, result = COALESCE(p_result, '{}'::jsonb),
      last_error = CASE WHEN p_status = 'done' THEN NULL ELSE left(p_result->>'error', 500) END,
      finished_at = now(), updated_at = now()
     WHERE tenant_id = p_tenant_id AND payment_attempt_id = p_payment_attempt_id AND effect = p_effect;
  END IF;

  IF p_effect IN ('payment', 'refund') THEN
    UPDATE public.payment_attempts SET
      status = CASE
        WHEN p_status = 'reconciliation' THEN 'PENDING_RECONCILIATION'
        WHEN p_status = 'failed' THEN 'ERROR'
        WHEN p_event_kind = 'refunded' THEN 'REFUNDED'
        WHEN status = 'REFUNDED' THEN 'REFUNDED'
        ELSE 'PAID' END,
      payment_method = CASE WHEN p_status = 'done' AND NULLIF(p_result->>'paymentMethod', '') IS NOT NULL
                            THEN p_result->>'paymentMethod' ELSE payment_method END,
      paid_at = CASE WHEN p_event_kind = 'paid' AND p_status = 'done' THEN COALESCE(
        paid_at,
        CASE WHEN p_result->>'paidAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' THEN (p_result->>'paidAt')::timestamptz ELSE now() END
      ) ELSE paid_at END,
      refunded_at = CASE WHEN p_event_kind = 'refunded' AND p_status = 'done' THEN COALESCE(
        refunded_at,
        CASE WHEN p_result->>'refundedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' THEN (p_result->>'refundedAt')::timestamptz ELSE now() END
      ) ELSE refunded_at END,
      refund_reference = CASE WHEN p_event_kind = 'refunded' AND p_status = 'done' THEN p_refund_reference ELSE refund_reference END,
      response_data = COALESCE(response_data, '{}'::jsonb) || COALESCE(p_result, '{}'::jsonb) || jsonb_build_object(
        'stone_effect_status', p_status),
      updated_at = now()
     WHERE tenant_id = p_tenant_id AND id = p_payment_attempt_id
     RETURNING to_jsonb(payment_attempts) INTO v_attempt;
  END IF;
  RETURN COALESCE(v_attempt, jsonb_build_object('ok', true));
END;
$$;

CREATE OR REPLACE FUNCTION public.stone_finish_webhook(
  p_id TEXT, p_status TEXT, p_error TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_row JSONB;
BEGIN
  IF p_status NOT IN ('applied', 'failed', 'pending_reconciliation', 'quarantined') THEN
    RAISE EXCEPTION 'stone_webhook_status_invalid' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.stone_webhook_inbox SET status = p_status, last_error = left(p_error, 500),
    lease_owner = NULL, lease_until = NULL, next_attempt_at = NULL, processed_at = now(), updated_at = now()
   WHERE id = p_id RETURNING to_jsonb(stone_webhook_inbox) INTO v_row;
  IF v_row IS NULL THEN RAISE EXCEPTION 'stone_webhook_not_found' USING ERRCODE = 'P0001'; END IF;
  RETURN v_row;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.stone_register_attempt(TEXT,TEXT,TEXT,INTEGER,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,INTEGER,JSONB) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.stone_ingest_webhook(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,INTEGER,TEXT,JSONB) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.stone_claim_webhook(TEXT,INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.stone_find_attempt(TEXT,TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.stone_claim_effect(TEXT,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.stone_finish_effect(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.stone_finish_webhook(TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stone_register_attempt(TEXT,TEXT,TEXT,INTEGER,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,INTEGER,JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.stone_ingest_webhook(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,INTEGER,TEXT,JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.stone_claim_webhook(TEXT,INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.stone_find_attempt(TEXT,TEXT,TEXT,TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.stone_claim_effect(TEXT,TEXT,TEXT,TEXT,TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.stone_finish_effect(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.stone_finish_webhook(TEXT,TEXT,TEXT) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
