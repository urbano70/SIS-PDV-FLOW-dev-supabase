-- Ficha de acompanhamento por cliente — uso exclusivo do painel dev (/admin)
-- Acesso via service role; RLS bloqueia qualquer acesso direto do browser.
CREATE TABLE IF NOT EXISTS admin_fichas_clientes (
  tenant_id         UUID        PRIMARY KEY,
  data_implantacao  DATE,
  pagamento_implantacao TEXT,
  data_treinamento  DATE,
  melhorias         JSONB       NOT NULL DEFAULT '[]',
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE admin_fichas_clientes ENABLE ROW LEVEL SECURITY;

-- Nenhuma policy permissiva: somente service role (bypassa RLS) pode ler/gravar
CREATE POLICY "service_only" ON admin_fichas_clientes USING (false) WITH CHECK (false);
