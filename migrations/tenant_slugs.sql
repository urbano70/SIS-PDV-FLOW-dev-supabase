-- Migration: tenant_slugs (idempotente — pode ser executada mais de uma vez)
-- Tabela que mapeia slug de subdomínio → tenant_id do usuário Supabase Auth.

CREATE TABLE IF NOT EXISTS tenant_slugs (
  slug        TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Índice para lookup por tenant_id (ex: "qual slug tem este tenant?")
CREATE INDEX IF NOT EXISTS tenant_slugs_tenant_id_idx ON tenant_slugs (tenant_id);

-- RLS: qualquer um pode ler (necessário para a página pública resolver slug → tenantId)
ALTER TABLE tenant_slugs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tenant_slugs: leitura pública" ON tenant_slugs;
CREATE POLICY "tenant_slugs: leitura pública" ON tenant_slugs
  FOR SELECT USING (true);

-- Apenas o service role (backend) pode inserir/atualizar/deletar
DROP POLICY IF EXISTS "tenant_slugs: escrita service role" ON tenant_slugs;
CREATE POLICY "tenant_slugs: escrita service role" ON tenant_slugs
  FOR ALL USING (auth.role() = 'service_role');
