-- Credenciais Stone por estabelecimento.
-- A chave secreta é armazenada criptografada pelo backend; nunca deve ser
-- lida pelo navegador ou exposta em respostas da API.
BEGIN;

CREATE TABLE IF NOT EXISTS public.stone_account_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL UNIQUE,
  establishment_name TEXT NOT NULL,
  account_id TEXT NOT NULL UNIQUE,
  secret_key_ciphertext TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stone_account_credentials_account
  ON public.stone_account_credentials (account_id);

ALTER TABLE public.stone_account_credentials ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS stone_account_credentials_service_only ON public.stone_account_credentials;
CREATE POLICY stone_account_credentials_service_only
  ON public.stone_account_credentials FOR ALL TO service_role
  USING (true) WITH CHECK (true);

REVOKE ALL ON TABLE public.stone_account_credentials FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.stone_account_credentials TO service_role;
COMMIT;
