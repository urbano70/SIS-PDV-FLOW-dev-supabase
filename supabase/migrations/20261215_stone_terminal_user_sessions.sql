BEGIN;

CREATE TABLE IF NOT EXISTS public.stone_terminal_user_sessions (
  id TEXT PRIMARY KEY,
  terminal_id TEXT NOT NULL REFERENCES public.stone_terminals(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('waiter', 'delivery')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stone_terminal_user_sessions_active
  ON public.stone_terminal_user_sessions (token_hash, expires_at)
  WHERE revoked_at IS NULL;

ALTER TABLE public.stone_terminal_user_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS stone_terminal_user_sessions_service_only ON public.stone_terminal_user_sessions;
CREATE POLICY stone_terminal_user_sessions_service_only
  ON public.stone_terminal_user_sessions FOR ALL TO service_role USING (true) WITH CHECK (true);

COMMIT;
