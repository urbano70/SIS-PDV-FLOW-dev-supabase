-- Terminal Stone POS (APK FechaConta POS): tentativas de pagamento por Deeplink.
-- Aditiva e idempotente. Usa a tabela public.payment_attempts existente com o
-- provider 'STONE_POS_APP', isolado dos registros STONE_CONNECT/InfiniteTap.
-- Não apaga, não altera linhas existentes e não muda RLS.
BEGIN;

-- Não resolver duplicidades silenciosamente: se já houver linhas STONE_POS_APP
-- conflitantes (não deveria, o provider é novo), abortar em vez de apagar.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.payment_attempts
     WHERE provider = 'STONE_POS_APP'
     GROUP BY tenant_id, idempotency_key HAVING count(*) > 1
  ) THEN RAISE EXCEPTION 'stone_pos_app_idempotency_duplicates'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.payment_attempts
     WHERE provider = 'STONE_POS_APP' AND external_charge_id IS NOT NULL
     GROUP BY tenant_id, external_charge_id HAVING count(*) > 1
  ) THEN RAISE EXCEPTION 'stone_pos_app_transaction_duplicates'; END IF;
END;
$$;

-- Mesma chave de idempotência do APK devolve a mesma tentativa.
CREATE UNIQUE INDEX IF NOT EXISTS uq_stone_pos_app_attempt_idempotency
  ON public.payment_attempts (tenant_id, provider, idempotency_key)
  WHERE provider = 'STONE_POS_APP';

-- A mesma transação Stone (ATK) não pode quitar duas tentativas.
CREATE UNIQUE INDEX IF NOT EXISTS uq_stone_pos_app_attempt_atk
  ON public.payment_attempts (tenant_id, provider, external_charge_id)
  WHERE provider = 'STONE_POS_APP' AND external_charge_id IS NOT NULL;

-- Consulta de tentativas abertas por pedido.
CREATE INDEX IF NOT EXISTS idx_stone_pos_app_attempt_order
  ON public.payment_attempts (tenant_id, order_id, status)
  WHERE provider = 'STONE_POS_APP';

COMMIT;

-- Rollback (manual, somente se necessário):
--   DROP INDEX IF EXISTS public.uq_stone_pos_app_attempt_idempotency;
--   DROP INDEX IF EXISTS public.uq_stone_pos_app_attempt_atk;
--   DROP INDEX IF EXISTS public.idx_stone_pos_app_attempt_order;
