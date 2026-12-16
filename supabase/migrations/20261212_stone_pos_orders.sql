-- Stone POS: reserva idempotente de pedidos e vínculo tardio do webhook.
-- A migration é aditiva: preserva payment_attempts/inbox/RPCs existentes e não
-- apaga, reescreve ou promove dados históricos.
BEGIN;

CREATE TABLE IF NOT EXISTS public.stone_pos_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  request_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  terminal_serial TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('listed', 'direct')),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('credit', 'debit')),
  state TEXT NOT NULL CHECK (state IN ('SENDING', 'AWAITING_PAYMENT', 'UNKNOWN', 'FAILED')),
  attempt_id TEXT NOT NULL,
  external_order_id TEXT,
  error_code TEXT,
  payment_status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_stone_pos_request
  ON public.stone_pos_requests (tenant_id, request_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_stone_pos_active_order
  ON public.stone_pos_requests (tenant_id, order_id)
  WHERE state IN ('SENDING', 'AWAITING_PAYMENT', 'UNKNOWN');
CREATE INDEX IF NOT EXISTS idx_stone_pos_latest
  ON public.stone_pos_requests (tenant_id, order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stone_pos_account_state
  ON public.stone_pos_requests (account_id, state, updated_at);
CREATE INDEX IF NOT EXISTS idx_stone_pos_attempt
  ON public.stone_pos_requests (attempt_id);

ALTER TABLE public.stone_pos_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS stone_pos_requests_service_only ON public.stone_pos_requests;
CREATE POLICY stone_pos_requests_service_only
  ON public.stone_pos_requests FOR ALL TO service_role
  USING (true) WITH CHECK (true);

-- Keep the POS projection in sync with durable webhook effects. PAID and
-- REFUNDED are absorbing financial states: a later failure/pending update may
-- never downgrade them.
CREATE OR REPLACE FUNCTION public.stone_pos_sync_attempt_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.stone_pos_requests r
     SET payment_status = CASE
       WHEN upper(COALESCE(NEW.status, '')) IN ('PAID', 'REFUNDED')
         THEN upper(NEW.status)
       WHEN upper(COALESCE(r.payment_status, '')) IN ('PAID', 'REFUNDED')
         THEN r.payment_status
       WHEN upper(COALESCE(NEW.status, '')) IN ('ERROR', 'PENDING_RECONCILIATION')
         THEN upper(NEW.status)
       ELSE r.payment_status
     END,
     updated_at = now()
   WHERE r.attempt_id = NEW.id;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgname = 'trg_stone_pos_sync_attempt_status'
       AND tgrelid = 'public.payment_attempts'::regclass
  ) THEN
    CREATE TRIGGER trg_stone_pos_sync_attempt_status
      AFTER INSERT OR UPDATE OF status ON public.payment_attempts
      FOR EACH ROW EXECUTE FUNCTION public.stone_pos_sync_attempt_status();
  END IF;
END;
$$;

-- The existing stone_finish_effect stores a sanitized chargeId in
-- response_data. Capture it once on the attempt so a later different charge
-- cannot fall back to the same external order.
CREATE OR REPLACE FUNCTION public.stone_pos_capture_charge_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_charge_id TEXT;
BEGIN
  v_charge_id := NULLIF(btrim(NEW.response_data->>'chargeId'), '');
  IF NEW.provider = 'STONE_CONNECT'
     AND NEW.external_charge_id IS NULL
     AND upper(COALESCE(NEW.status, '')) IN ('PAID', 'REFUNDED')
     AND v_charge_id ~ '^ch_[A-Za-z0-9_-]+$' THEN
    NEW.external_charge_id := v_charge_id;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgname = 'trg_stone_pos_capture_charge_id'
       AND tgrelid = 'public.payment_attempts'::regclass
  ) THEN
    CREATE TRIGGER trg_stone_pos_capture_charge_id
      BEFORE INSERT OR UPDATE ON public.payment_attempts
      FOR EACH ROW EXECUTE FUNCTION public.stone_pos_capture_charge_id();
  END IF;
END;
$$;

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
  p_payment_method TEXT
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

  -- This is the short critical section. Network calls happen after the RPC
  -- commits, never while this lock is held.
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

  -- The partial unique index is the final barrier; this explicit check gives a
  -- stable application error and also blocks a paid/refunded attempt whose POS
  -- projection may have been created by an earlier worker version.
  IF EXISTS (
    SELECT 1
      FROM public.stone_pos_requests r
     WHERE r.tenant_id = p_tenant_id
       AND r.order_id = p_order_id
       AND (
         r.state IN ('SENDING', 'AWAITING_PAYMENT', 'UNKNOWN')
         OR upper(COALESCE(r.payment_status, '')) IN ('PAID', 'REFUNDED')
       )
  ) OR EXISTS (
    SELECT 1
      FROM public.payment_attempts a
     WHERE a.tenant_id = p_tenant_id
       AND a.order_id = p_order_id
       AND a.provider = 'STONE_CONNECT'
       AND upper(COALESCE(a.status, '')) IN ('PAID', 'REFUNDED')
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
                        'mode', p_mode));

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
    -- The request/order advisory lock handles normal races. Keep a stable
    -- error if a legacy payment_attempt already owns the same idempotency key.
    RAISE EXCEPTION 'stone_pos_request_reservation_conflict' USING ERRCODE = 'P0001';
END;
$$;

CREATE OR REPLACE FUNCTION public.stone_pos_get_latest(
  p_tenant_id TEXT,
  p_order_id TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_row JSONB;
BEGIN
  IF NULLIF(btrim(p_tenant_id), '') IS NULL OR NULLIF(btrim(p_order_id), '') IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT jsonb_set(
           to_jsonb(r), '{payment_status}',
           to_jsonb(CASE
             WHEN upper(COALESCE(r.payment_status, '')) IN ('PAID', 'REFUNDED')
               THEN r.payment_status
             ELSE COALESCE(a.status, r.payment_status)
           END), true
         ) INTO v_row
    FROM public.stone_pos_requests r
    LEFT JOIN public.payment_attempts a ON a.id = r.attempt_id
   WHERE r.tenant_id = p_tenant_id AND r.order_id = p_order_id
   ORDER BY r.created_at DESC, r.id DESC
   LIMIT 1;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.stone_pos_get_by_request_id(
  p_tenant_id TEXT,
  p_request_id TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_row JSONB;
BEGIN
  IF NULLIF(btrim(p_tenant_id), '') IS NULL OR NULLIF(btrim(p_request_id), '') IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT jsonb_set(
           to_jsonb(r), '{payment_status}',
           to_jsonb(CASE
             WHEN upper(COALESCE(r.payment_status, '')) IN ('PAID', 'REFUNDED')
               THEN r.payment_status
             ELSE COALESCE(a.status, r.payment_status)
           END), true
         ) INTO v_row
    FROM public.stone_pos_requests r
    LEFT JOIN public.payment_attempts a ON a.id = r.attempt_id
   WHERE r.tenant_id = p_tenant_id AND r.request_id = p_request_id;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.stone_pos_requeue_linked_webhooks(
  p_tenant_id TEXT,
  p_account_id TEXT,
  p_external_order_id TEXT
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_count INTEGER;
BEGIN
  IF NULLIF(btrim(p_tenant_id), '') IS NULL
     OR NULLIF(btrim(p_account_id), '') IS NULL
     OR NULLIF(btrim(p_external_order_id), '') IS NULL THEN
    RETURN 0;
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM public.stone_pos_requests r
     WHERE r.tenant_id = p_tenant_id
       AND r.account_id = p_account_id
       AND r.external_order_id = p_external_order_id
  ) OR NOT EXISTS (
    SELECT 1
      FROM public.payment_attempts a
     WHERE a.tenant_id = p_tenant_id
       AND a.provider = 'STONE_CONNECT'
       AND a.account_id = p_account_id
       AND a.external_order_id = p_external_order_id
  ) THEN
    RETURN 0;
  END IF;
  UPDATE public.stone_webhook_inbox i
     SET status = 'received',
         lease_owner = NULL,
         lease_until = NULL,
         next_attempt_at = now(),
         processed_at = NULL,
         last_error = NULL,
         updated_at = now()
   WHERE i.verification_status = 'verified'
     AND i.conflict_count = 0
     AND i.account_id = p_account_id
     AND i.external_order_id = p_external_order_id
     AND (
       (i.status = 'quarantined' AND i.last_error = 'STONE_ATTEMPT_NOT_FOUND')
       OR (i.status = 'received' AND i.last_error = 'STONE_ATTEMPT_NOT_FOUND')
       OR (i.status = 'processing' AND COALESCE(i.last_error, '') IN ('', 'STONE_ATTEMPT_NOT_FOUND'))
     );
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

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

CREATE OR REPLACE FUNCTION public.stone_defer_unmatched_webhook(
  p_inbox_id TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_inbox public.stone_webhook_inbox%ROWTYPE;
  v_has_candidate BOOLEAN;
BEGIN
  SELECT * INTO v_inbox
    FROM public.stone_webhook_inbox
   WHERE id = p_inbox_id
   FOR UPDATE;
  IF NOT FOUND OR v_inbox.status <> 'processing'
     OR v_inbox.verification_status <> 'verified'
     OR v_inbox.attempt_count >= 12
     OR v_inbox.received_at < now() - interval '5 minutes' THEN
    RETURN FALSE;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.stone_pos_requests r
     WHERE r.account_id = v_inbox.account_id
       AND r.state IN ('SENDING', 'UNKNOWN')
    UNION ALL
    SELECT 1
      FROM public.payment_attempts a
     WHERE a.provider = 'STONE_CONNECT'
       AND a.account_id = v_inbox.account_id
       AND a.external_charge_id IS NULL
       AND a.external_order_id = v_inbox.external_order_id
  ) INTO v_has_candidate;

  IF NOT v_has_candidate THEN RETURN FALSE; END IF;

  UPDATE public.stone_webhook_inbox
     SET status = 'received',
         lease_owner = NULL,
         lease_until = NULL,
         next_attempt_at = now() + interval '5 seconds',
         last_error = 'STONE_ATTEMPT_NOT_FOUND',
         updated_at = now()
   WHERE id = v_inbox.id;
  RETURN TRUE;
END;
$$;

-- Extend the existing finish RPC only for the verified, exact unmatched-link
-- race. All other statuses preserve the previous behavior.
CREATE OR REPLACE FUNCTION public.stone_finish_webhook(
  p_id TEXT,
  p_status TEXT,
  p_error TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_row public.stone_webhook_inbox%ROWTYPE;
DECLARE v_linked BOOLEAN;
BEGIN
  IF p_status NOT IN ('applied', 'failed', 'pending_reconciliation', 'quarantined') THEN
    RAISE EXCEPTION 'stone_webhook_status_invalid' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO v_row FROM public.stone_webhook_inbox WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'stone_webhook_not_found' USING ERRCODE = 'P0001'; END IF;

  IF p_status = 'quarantined'
     AND p_error = 'STONE_ATTEMPT_NOT_FOUND'
     AND v_row.verification_status = 'verified'
     AND v_row.conflict_count = 0
     AND v_row.account_id IS NOT NULL
     AND v_row.external_order_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
        FROM public.payment_attempts a
        JOIN public.stone_pos_requests r ON r.attempt_id = a.id
       WHERE a.provider = 'STONE_CONNECT'
         AND r.account_id = v_row.account_id
         AND r.external_order_id = v_row.external_order_id
         AND a.account_id = v_row.account_id
         AND a.external_order_id = v_row.external_order_id
    ) INTO v_linked;
    IF v_linked THEN
      UPDATE public.stone_webhook_inbox
         SET status = 'received', lease_owner = NULL, lease_until = NULL,
             next_attempt_at = now(), processed_at = NULL, last_error = NULL,
             updated_at = now()
       WHERE id = p_id
       RETURNING * INTO v_row;
      RETURN to_jsonb(v_row);
    END IF;
  END IF;

  -- If finish() already requeued the exact row while the worker was still
  -- unwinding, the worker's stale quarantine must not overwrite that requeue.
  IF p_status = 'quarantined' AND p_error = 'STONE_ATTEMPT_NOT_FOUND'
     AND v_row.status = 'received' THEN
    RETURN to_jsonb(v_row);
  END IF;

  UPDATE public.stone_webhook_inbox
     SET status = p_status,
         last_error = left(p_error, 500),
         lease_owner = NULL,
         lease_until = NULL,
         next_attempt_at = NULL,
         processed_at = now(),
         updated_at = now()
   WHERE id = p_id
   RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.stone_pos_reserve(TEXT,TEXT,TEXT,TEXT,INTEGER,TEXT,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.stone_pos_get_latest(TEXT,TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.stone_pos_get_by_request_id(TEXT,TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.stone_pos_requeue_linked_webhooks(TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.stone_pos_finish(TEXT,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.stone_defer_unmatched_webhook(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.stone_finish_webhook(TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stone_pos_reserve(TEXT,TEXT,TEXT,TEXT,INTEGER,TEXT,TEXT,TEXT,TEXT,TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.stone_pos_get_latest(TEXT,TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.stone_pos_get_by_request_id(TEXT,TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.stone_pos_requeue_linked_webhooks(TEXT,TEXT,TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.stone_pos_finish(TEXT,TEXT,TEXT,TEXT,TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.stone_defer_unmatched_webhook(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.stone_finish_webhook(TEXT,TEXT,TEXT) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
