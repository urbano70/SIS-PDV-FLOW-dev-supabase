-- Tabela de configurações de integrações de pagamento por tenant
CREATE TABLE IF NOT EXISTS payment_integrations (
  id            TEXT PRIMARY KEY,              -- tenant_id
  tenant_id     TEXT NOT NULL UNIQUE,
  provider      TEXT NOT NULL DEFAULT 'infinitetap',
  enabled       BOOLEAN NOT NULL DEFAULT FALSE,
  config        JSONB NOT NULL DEFAULT '{}',   -- handle, document, callbackScheme, etc.
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tabela de tentativas/transações de pagamento via integração
CREATE TABLE IF NOT EXISTS payment_attempts (
  id              TEXT PRIMARY KEY,            -- UUID gerado pelo cliente
  tenant_id       TEXT NOT NULL,
  order_id        TEXT NOT NULL,               -- FK para orders.id (sem constraint p/ evitar lock)
  provider        TEXT NOT NULL DEFAULT 'infinitetap',
  status          TEXT NOT NULL DEFAULT 'pending',
                                               -- pending | approved | declined | cancelled | error
  amount_cents    INTEGER NOT NULL,
  payment_method  TEXT,                        -- credit | debit | pix
  installments    INTEGER NOT NULL DEFAULT 1,
  request_params  JSONB,                       -- URL params enviados
  response_data   JSONB,                       -- dados retornados pelo callback
  idempotency_key TEXT NOT NULL,               -- orderId + timestamp p/ deduplicação
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Índices de performance
CREATE INDEX IF NOT EXISTS idx_payment_attempts_tenant_id    ON payment_attempts(tenant_id);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_order_id     ON payment_attempts(order_id);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_status       ON payment_attempts(status);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_idempotency  ON payment_attempts(tenant_id, idempotency_key);

-- Trigger para manter updated_at automático
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_payment_integrations_updated_at'
  ) THEN
    CREATE TRIGGER trg_payment_integrations_updated_at
      BEFORE UPDATE ON payment_integrations
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_payment_attempts_updated_at'
  ) THEN
    CREATE TRIGGER trg_payment_attempts_updated_at
      BEFORE UPDATE ON payment_attempts
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
END;
$$;

-- RLS desabilitado — acesso via service_role key (padrão do sistema)
ALTER TABLE payment_integrations DISABLE ROW LEVEL SECURITY;
ALTER TABLE payment_attempts      DISABLE ROW LEVEL SECURITY;
