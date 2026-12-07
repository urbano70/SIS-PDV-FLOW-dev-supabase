-- ============================================================================
-- Migration: Planos dinâmicos, Checkout Transparente AbacatePay v2,
-- Termos de Adesão, Assinaturas recorrentes (dia 10) e Webhooks
-- Compatível com Supabase e PostgreSQL 14+ (idempotente)
-- ============================================================================

-- 1. Catálogo de planos (preparado para criação de novos planos sem alterar código)
CREATE TABLE IF NOT EXISTS subscription_plans (
  id                TEXT        PRIMARY KEY,
  slug              TEXT        NOT NULL UNIQUE,
  name              TEXT        NOT NULL,
  description       TEXT        NOT NULL DEFAULT '',
  price_cents       INTEGER     NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  billing_period    TEXT        NOT NULL DEFAULT 'monthly' CHECK (billing_period IN ('trial_30d', 'monthly')),
  period_label      TEXT        NOT NULL DEFAULT 'por mês',
  action_label      TEXT        NOT NULL DEFAULT 'Assinar plano',
  is_free           BOOLEAN     NOT NULL DEFAULT false,
  trial_days        INTEGER     CHECK (trial_days IS NULL OR trial_days > 0),
  max_tables        INTEGER     CHECK (max_tables IS NULL OR max_tables > 0),
  features          JSONB       NOT NULL DEFAULT '[]'::jsonb,
  signup_highlights JSONB       NOT NULL DEFAULT '[]'::jsonb,
  extra_section     JSONB,
  highlighted       BOOLEAN     NOT NULL DEFAULT false,
  active            BOOLEAN     NOT NULL DEFAULT true,
  sort_order        INTEGER     NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Seed inicial não destrutivo (preserva edições feitas posteriormente no banco)
INSERT INTO subscription_plans (
  id, slug, name, description, price_cents, billing_period, period_label,
  action_label, is_free, trial_days, max_tables, features, signup_highlights,
  extra_section, highlighted, active, sort_order
) VALUES
(
  'free',
  'free',
  'Gratuito',
  'Teste completo do PDV por 30 dias com até 10 mesas.',
  0,
  'trial_30d',
  'por 30 dias',
  'Começar grátis',
  true,
  30,
  10,
  '["Até 10 mesas", "30 dias grátis", "1 usuário admin", "Cardápio digital", "App do garçom"]'::jsonb,
  '["Até 10 mesas", "30 dias grátis", "1 usuário admin", "Cardápio digital", "App do garçom"]'::jsonb,
  NULL,
  false,
  true,
  10
),
(
  'pro',
  'pro',
  'Pro',
  'Operação completa sem limite de mesas, com KDS, parquinho, estoque, fiscal e gestor empresarial.',
  24079,
  'monthly',
  'por mês',
  'Assinar Pro',
  false,
  NULL,
  NULL,
  '["Mesas ilimitadas", "Múltiplos garçons", "Cardápio digital com QR Code nas mesas para autoatendimento", "App do garçom disponível", "Modo Parquinho integrado", "Modo KDS integrado", "Relatórios avançados", "Controle de estoque", "Emissão de NF-e e NFC-e", "Suporte prioritário"]'::jsonb,
  '["Mesas ilimitadas", "Multi-garçons", "KDS cozinha e Parquinho", "NF-e/NFC-e e Suporte prioritário"]'::jsonb,
  '{"title": "Gestor empresarial", "items": ["Checklist de estoque", "Check-in de departamento", "Gestão do registro de ponto dos colaboradores", "Gestão de pagamentos e descontos dos colaboradores", "Gestor de etiquetas"]}'::jsonb,
  true,
  true,
  20
)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE subscription_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "plans_public_read_active" ON subscription_plans;
CREATE POLICY "plans_public_read_active"
  ON subscription_plans
  FOR SELECT
  USING (active = true);

-- 2. Sessões de checkout (evita travar e-mail em caso de abandono no pagamento)
CREATE TABLE IF NOT EXISTS checkout_sessions (
  id                       UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  email                    TEXT        NOT NULL,
  establishment_name       TEXT        NOT NULL,
  customer_name            TEXT        NOT NULL,
  tax_id                   TEXT        NOT NULL,
  cellphone                TEXT        NOT NULL,
  password_encrypted       TEXT,
  plan_id                  TEXT        NOT NULL REFERENCES subscription_plans(id),
  terms_version            TEXT        NOT NULL,
  terms_accepted_at        TIMESTAMPTZ NOT NULL,
  terms_accepted_ip        TEXT,
  terms_accepted_user_agent TEXT,
  billing_due_day          SMALLINT    NOT NULL DEFAULT 10 CHECK (billing_due_day BETWEEN 1 AND 31),
  charge_type              TEXT        NOT NULL CHECK (charge_type IN ('free', 'prorata', 'validation_100')),
  prorata_days             INTEGER     NOT NULL DEFAULT 0,
  prorata_cents            INTEGER     NOT NULL DEFAULT 0,
  amount_cents             INTEGER     NOT NULL DEFAULT 0,
  first_full_due_date      DATE,
  first_full_amount_cents  INTEGER     NOT NULL DEFAULT 0,
  validation_credit_cents  INTEGER     NOT NULL DEFAULT 0,
  payment_method           TEXT        CHECK (payment_method IS NULL OR payment_method IN ('PIX', 'CARD', 'FREE')),
  abacatepay_customer_id   TEXT,
  abacatepay_charge_id     TEXT,
  abacatepay_card_token    TEXT,
  card_brand               TEXT,
  card_last_four           TEXT,
  pix_br_code              TEXT,
  pix_br_code_base64       TEXT,
  pix_expires_at           TIMESTAMPTZ,
  status                   TEXT        NOT NULL DEFAULT 'terms_accepted'
    CHECK (status IN ('terms_accepted', 'payment_pending', 'paid', 'activated', 'failed', 'expired', 'abandoned')),
  tenant_id                UUID,
  activation_email_sent_at TIMESTAMPTZ,
  expires_at               TIMESTAMPTZ NOT NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_checkout_sessions_email_status
  ON checkout_sessions (lower(email), status);

CREATE INDEX IF NOT EXISTS idx_checkout_sessions_charge_id
  ON checkout_sessions (abacatepay_charge_id)
  WHERE abacatepay_charge_id IS NOT NULL;

ALTER TABLE checkout_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "checkout_sessions_service_only" ON checkout_sessions;
CREATE POLICY "checkout_sessions_service_only"
  ON checkout_sessions
  USING (false)
  WITH CHECK (false);

-- 3. Registro imutável de aceite dos Termos de Uso e Compromisso de Adesão
CREATE TABLE IF NOT EXISTS terms_acceptances (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_session_id UUID        REFERENCES checkout_sessions(id) ON DELETE SET NULL,
  tenant_id           UUID,
  email               TEXT        NOT NULL,
  tax_id              TEXT        NOT NULL,
  plan_id             TEXT        NOT NULL,
  terms_version       TEXT        NOT NULL,
  terms_hash          TEXT        NOT NULL,
  accepted_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip_address          TEXT,
  user_agent          TEXT
);

CREATE INDEX IF NOT EXISTS idx_terms_acceptances_email
  ON terms_acceptances (lower(email));

CREATE INDEX IF NOT EXISTS idx_terms_acceptances_tenant
  ON terms_acceptances (tenant_id)
  WHERE tenant_id IS NOT NULL;

ALTER TABLE terms_acceptances ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "terms_acceptances_service_only" ON terms_acceptances;
CREATE POLICY "terms_acceptances_service_only"
  ON terms_acceptances
  USING (false)
  WITH CHECK (false);

-- 4. Assinaturas ativas por tenant (controle de recorrência todo dia 10)
CREATE TABLE IF NOT EXISTS subscriptions (
  id                       UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                UUID        NOT NULL UNIQUE,
  plan_id                  TEXT        NOT NULL REFERENCES subscription_plans(id),
  status                   TEXT        NOT NULL DEFAULT 'active'
    CHECK (status IN ('trialing', 'active', 'past_due', 'suspended', 'canceled')),
  billing_due_day          SMALLINT    NOT NULL DEFAULT 10 CHECK (billing_due_day BETWEEN 1 AND 31),
  payment_method           TEXT        NOT NULL CHECK (payment_method IN ('PIX', 'CARD', 'FREE')),
  customer_name            TEXT,
  tax_id                   TEXT,
  cellphone                TEXT,
  abacatepay_customer_id   TEXT,
  abacatepay_card_token    TEXT,
  card_brand               TEXT,
  card_last_four           TEXT,
  monthly_price_cents      INTEGER     NOT NULL DEFAULT 0,
  validation_credit_cents  INTEGER     NOT NULL DEFAULT 0,
  next_due_date            DATE,
  current_period_start     DATE,
  current_period_end       DATE,
  trial_ends_at            TIMESTAMPTZ,
  canceled_at              TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_status_next_due
  ON subscriptions (status, next_due_date);

ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "subscriptions_service_only" ON subscriptions;
CREATE POLICY "subscriptions_service_only"
  ON subscriptions
  USING (false)
  WITH CHECK (false);

-- 5. Faturas (inicial proporcional / validação R$ 1,00 / mensalidades dia 10)
CREATE TABLE IF NOT EXISTS subscription_invoices (
  id                     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id        UUID        REFERENCES subscriptions(id) ON DELETE CASCADE,
  checkout_session_id    UUID        REFERENCES checkout_sessions(id) ON DELETE SET NULL,
  tenant_id              UUID,
  plan_id                TEXT        NOT NULL,
  invoice_type           TEXT        NOT NULL CHECK (invoice_type IN ('prorata', 'validation_100', 'monthly')),
  reference_month        TEXT        NOT NULL,
  due_date               DATE        NOT NULL,
  amount_cents           INTEGER     NOT NULL CHECK (amount_cents >= 0),
  discount_cents         INTEGER     NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  payment_method         TEXT        NOT NULL CHECK (payment_method IN ('PIX', 'CARD')),
  status                 TEXT        NOT NULL DEFAULT 'pending'
    CHECK (status IN ('scheduled', 'pending', 'paid', 'failed', 'refunded', 'disputed', 'canceled')),
  abacatepay_charge_id   TEXT        UNIQUE,
  pix_br_code            TEXT,
  pix_br_code_base64     TEXT,
  pix_expires_at         TIMESTAMPTZ,
  paid_at                TIMESTAMPTZ,
  metadata               JSONB       NOT NULL DEFAULT '{}'::jsonb,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subscription_invoices_sub_ref
  ON subscription_invoices (subscription_id, reference_month, invoice_type);

CREATE INDEX IF NOT EXISTS idx_subscription_invoices_tenant
  ON subscription_invoices (tenant_id)
  WHERE tenant_id IS NOT NULL;

ALTER TABLE subscription_invoices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "subscription_invoices_service_only" ON subscription_invoices;
CREATE POLICY "subscription_invoices_service_only"
  ON subscription_invoices
  USING (false)
  WITH CHECK (false);

-- 6. Log de idempotência de Webhooks da AbacatePay v2
CREATE TABLE IF NOT EXISTS abacatepay_webhook_events (
  event_id     TEXT        PRIMARY KEY,
  event_type   TEXT        NOT NULL,
  charge_id    TEXT,
  dev_mode     BOOLEAN     NOT NULL DEFAULT false,
  payload      JSONB       NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_abacatepay_webhook_charge_id
  ON abacatepay_webhook_events (charge_id)
  WHERE charge_id IS NOT NULL;

ALTER TABLE abacatepay_webhook_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "abacatepay_webhook_events_service_only" ON abacatepay_webhook_events;
CREATE POLICY "abacatepay_webhook_events_service_only"
  ON abacatepay_webhook_events
  USING (false)
  WITH CHECK (false);
