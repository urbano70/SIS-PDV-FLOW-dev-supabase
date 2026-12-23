-- Status operacional do pedido após pagamento Stone completo.
-- Aplicar no Supabase SQL Editor antes do deploy desta versão.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_status TEXT,
  ADD COLUMN IF NOT EXISTS payment_provider TEXT,
  ADD COLUMN IF NOT EXISTS payment_finalized BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS payment_completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS fiscal_decision TEXT,
  ADD COLUMN IF NOT EXISTS delivery_order_id TEXT,
  ADD COLUMN IF NOT EXISTS delivery_customer_name TEXT;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_fiscal_decision_check;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_fiscal_decision_check
  CHECK (fiscal_decision IS NULL OR fiscal_decision IN ('PENDING_REVIEW', 'ISSUED', 'NOT_ISSUED'));

CREATE INDEX IF NOT EXISTS orders_payment_review_idx
  ON public.orders (tenant_id, payment_finalized, fiscal_decision);
