-- Corrige alerta de segurança: tabelas payment_* estavam sem RLS.
-- O sistema acessa via service_role key (backend), então a policy
-- service_only mantém o comportamento atual e fecha o acesso anônimo.

ALTER TABLE payment_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_attempts      ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS payment_integrations_service_only ON payment_integrations;
DROP POLICY IF EXISTS payment_attempts_service_only      ON payment_attempts;

CREATE POLICY payment_integrations_service_only ON payment_integrations
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE POLICY payment_attempts_service_only ON payment_attempts
  FOR ALL TO service_role USING (true) WITH CHECK (true);
