-- Habilita RLS em todas as tabelas públicas sem proteção.
-- O backend acessa via service_role key — sem impacto funcional.
-- Policy service_only: bloqueia anon key, mantém service_role.

ALTER TABLE public.cash_register_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clientes               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comandas               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.config                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fin_employees          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fin_expenses           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fin_payments           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pizza_crusts           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pizza_flavors          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tables                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.waiters                ENABLE ROW LEVEL SECURITY;

-- Policies: somente service_role pode ler/escrever
DROP POLICY IF EXISTS cash_register_reports_service_only ON public.cash_register_reports;
DROP POLICY IF EXISTS clientes_service_only               ON public.clientes;
DROP POLICY IF EXISTS comandas_service_only               ON public.comandas;
DROP POLICY IF EXISTS config_service_only                 ON public.config;
DROP POLICY IF EXISTS fin_employees_service_only          ON public.fin_employees;
DROP POLICY IF EXISTS fin_expenses_service_only           ON public.fin_expenses;
DROP POLICY IF EXISTS fin_payments_service_only           ON public.fin_payments;
DROP POLICY IF EXISTS menu_service_only                   ON public.menu;
DROP POLICY IF EXISTS orders_service_only                 ON public.orders;
DROP POLICY IF EXISTS pizza_crusts_service_only           ON public.pizza_crusts;
DROP POLICY IF EXISTS pizza_flavors_service_only          ON public.pizza_flavors;
DROP POLICY IF EXISTS stock_service_only                  ON public.stock;
DROP POLICY IF EXISTS tables_service_only                 ON public.tables;
DROP POLICY IF EXISTS waiters_service_only                ON public.waiters;

CREATE POLICY cash_register_reports_service_only ON public.cash_register_reports FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY clientes_service_only               ON public.clientes               FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY comandas_service_only               ON public.comandas               FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY config_service_only                 ON public.config                 FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY fin_employees_service_only          ON public.fin_employees          FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY fin_expenses_service_only           ON public.fin_expenses           FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY fin_payments_service_only           ON public.fin_payments           FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY menu_service_only                   ON public.menu                   FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY orders_service_only                 ON public.orders                 FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY pizza_crusts_service_only           ON public.pizza_crusts           FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY pizza_flavors_service_only          ON public.pizza_flavors          FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY stock_service_only                  ON public.stock                  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY tables_service_only                 ON public.tables                 FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY waiters_service_only                ON public.waiters                FOR ALL TO service_role USING (true) WITH CHECK (true);
