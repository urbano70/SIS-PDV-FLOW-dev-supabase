-- FechaConta Android POS: ativação de terminal por QR Code e sessão técnica.
-- Migration aditiva. Não altera o fluxo legado de pagamentos.
BEGIN;

CREATE TABLE IF NOT EXISTS public.stone_terminal_activation_tokens (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stone_terminal_activation_tokens_active
  ON public.stone_terminal_activation_tokens (token_hash, expires_at)
  WHERE used_at IS NULL AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.stone_terminals (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  terminal_serial TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'INACTIVE')),
  app_version TEXT NOT NULL,
  activated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deactivated_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Um aparelho pode ser reativado: somente o registro ACTIVE deve ser único.
-- O DROP também torna a migration segura caso a versão inicial já tenha sido aplicada.
DROP INDEX IF EXISTS public.uq_stone_terminals_device_id;
CREATE UNIQUE INDEX IF NOT EXISTS uq_stone_terminals_active_device_id
  ON public.stone_terminals (device_id)
  WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_stone_terminals_tenant_status
  ON public.stone_terminals (tenant_id, status);

CREATE TABLE IF NOT EXISTS public.stone_terminal_sessions (
  id TEXT PRIMARY KEY,
  terminal_id TEXT NOT NULL REFERENCES public.stone_terminals(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stone_terminal_sessions_active
  ON public.stone_terminal_sessions (token_hash, expires_at)
  WHERE revoked_at IS NULL;

ALTER TABLE public.stone_terminal_activation_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stone_terminals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stone_terminal_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS stone_terminal_activation_service_only ON public.stone_terminal_activation_tokens;
CREATE POLICY stone_terminal_activation_service_only
  ON public.stone_terminal_activation_tokens FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS stone_terminals_service_only ON public.stone_terminals;
CREATE POLICY stone_terminals_service_only
  ON public.stone_terminals FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS stone_terminal_sessions_service_only ON public.stone_terminal_sessions;
CREATE POLICY stone_terminal_sessions_service_only
  ON public.stone_terminal_sessions FOR ALL TO service_role USING (true) WITH CHECK (true);

COMMIT;
