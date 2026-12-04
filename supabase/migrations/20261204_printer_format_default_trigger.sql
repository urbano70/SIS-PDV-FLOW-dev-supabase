-- =============================================================
-- Migration: printer_format_default_trigger
-- Objetivo:
--   1. Copiar campos de FORMATAÇÃO de impressão do usuário modelo
--      (urbano70@gmail.com) para todos os tenants já existentes.
--   2. Criar função + trigger que aplica automaticamente esses
--      mesmos campos de formatação para cada novo usuário criado.
--
-- Campos copiados (apenas formatação — NÃO copia impressoras,
-- estabelecimento, CNPJ, logo ou outros campos proprietários):
--   paperWidth, kitchenPaperWidth, drinksPaperWidth, pizzasPaperWidth,
--   itemFontSize, boldItems, printCopies, receiptTitle, receiptHeader,
--   receiptFooter, showWaiter, showDateTime, showPaymentMethods,
--   showItemObs, showRemovedItems, autoPrintKitchen, autoPrintDrinks,
--   autoPrintPizzas
-- =============================================================

-- ─────────────────────────────────────────────────────────────
-- PARTE 1: Função auxiliar que extrai o bloco de formatação
-- ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_printer_format_defaults()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_modelo_tid text;
  v_modelo_cfg jsonb;
  v_fmt        jsonb;
BEGIN
  SELECT id::text INTO v_modelo_tid
  FROM auth.users
  WHERE email = 'urbano70@gmail.com'
  LIMIT 1;

  IF v_modelo_tid IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT data INTO v_modelo_cfg
  FROM config
  WHERE id = v_modelo_tid || ':printerConfig'
    AND tenant_id::text = v_modelo_tid
  LIMIT 1;

  IF v_modelo_cfg IS NULL THEN
    RETURN NULL;
  END IF;

  v_fmt := jsonb_strip_nulls(jsonb_build_object(
    'paperWidth',         v_modelo_cfg -> 'paperWidth',
    'kitchenPaperWidth',  v_modelo_cfg -> 'kitchenPaperWidth',
    'drinksPaperWidth',   v_modelo_cfg -> 'drinksPaperWidth',
    'pizzasPaperWidth',   v_modelo_cfg -> 'pizzasPaperWidth',
    'itemFontSize',       v_modelo_cfg -> 'itemFontSize',
    'boldItems',          v_modelo_cfg -> 'boldItems',
    'printCopies',        v_modelo_cfg -> 'printCopies',
    'receiptTitle',       v_modelo_cfg -> 'receiptTitle',
    'receiptHeader',      v_modelo_cfg -> 'receiptHeader',
    'receiptFooter',      v_modelo_cfg -> 'receiptFooter',
    'showWaiter',         v_modelo_cfg -> 'showWaiter',
    'showDateTime',       v_modelo_cfg -> 'showDateTime',
    'showPaymentMethods', v_modelo_cfg -> 'showPaymentMethods',
    'showItemObs',        v_modelo_cfg -> 'showItemObs',
    'showRemovedItems',   v_modelo_cfg -> 'showRemovedItems',
    'autoPrintKitchen',   v_modelo_cfg -> 'autoPrintKitchen',
    'autoPrintDrinks',    v_modelo_cfg -> 'autoPrintDrinks',
    'autoPrintPizzas',    v_modelo_cfg -> 'autoPrintPizzas'
  ));

  RETURN v_fmt;
END;
$$;

-- ─────────────────────────────────────────────────────────────
-- PARTE 2: Função de trigger — executa ao criar novo usuário
-- ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.apply_printer_format_to_new_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_fmt jsonb;
  v_config_id text;
BEGIN
  -- Não aplica ao próprio usuário modelo
  IF NEW.email = 'urbano70@gmail.com' THEN
    RETURN NEW;
  END IF;

  v_fmt := public.get_printer_format_defaults();
  IF v_fmt IS NULL OR v_fmt = '{}'::jsonb THEN
    RETURN NEW;
  END IF;

  v_config_id := NEW.id::text || ':printerConfig';

  INSERT INTO config (id, tenant_id, data)
  VALUES (v_config_id, NEW.id::text, v_fmt)
  ON CONFLICT (id) DO UPDATE
    SET data = config.data || v_fmt;

  RETURN NEW;
END;
$$;

-- ─────────────────────────────────────────────────────────────
-- PARTE 3: Trigger em auth.users
-- ─────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS trg_apply_printer_format_on_new_user ON auth.users;

CREATE TRIGGER trg_apply_printer_format_on_new_user
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.apply_printer_format_to_new_tenant();

-- ─────────────────────────────────────────────────────────────
-- PARTE 4: Aplicar formatação a todos os tenants EXISTENTES
-- ─────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_modelo_tid text;
  v_fmt        jsonb;
  v_updated    int;
  v_inserted   int;
BEGIN
  v_fmt := public.get_printer_format_defaults();

  IF v_fmt IS NULL OR v_fmt = '{}'::jsonb THEN
    RAISE NOTICE 'Usuário modelo não encontrado ou sem printerConfig — pulando migração de dados.';
    RETURN;
  END IF;

  SELECT id::text INTO v_modelo_tid
  FROM auth.users
  WHERE email = 'urbano70@gmail.com'
  LIMIT 1;

  RAISE NOTICE 'Campos de formatação: %', v_fmt;

  -- Atualizar tenants que já têm printerConfig
  UPDATE config
  SET data = data || v_fmt
  WHERE id LIKE '%:printerConfig'
    AND tenant_id::text != v_modelo_tid;

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  -- Inserir para tenants sem printerConfig
  INSERT INTO config (id, tenant_id, data)
  SELECT
    u.id::text || ':printerConfig',
    u.id,
    v_fmt
  FROM auth.users u
  WHERE u.id::text != v_modelo_tid
    AND u.email != 'urbano70@gmail.com'
    AND NOT EXISTS (
      SELECT 1 FROM config c
      WHERE c.id = u.id::text || ':printerConfig'
    );

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  RAISE NOTICE '✓ Concluído: % atualizados, % criados.', v_updated, v_inserted;
END;
$$;
