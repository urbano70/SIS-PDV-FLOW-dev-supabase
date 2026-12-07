-- =============================================================
-- Migration: printer_format_propagation_on_update
-- Objetivo:
--   Propagar automaticamente os campos de formatação de impressão
--   do usuário modelo (urbano70@gmail.com) para TODOS os outros
--   tenants sempre que o printerConfig do modelo for atualizado.
--
--   Complementa 20261204_printer_format_default_trigger.sql que
--   já trata: (a) novos usuários via trigger em auth.users e
--   (b) aplicação única em tenants existentes.
--
--   Esta migration adiciona: propagação contínua — qualquer
--   UPDATE no printerConfig do modelo dispara a atualização
--   em todos os outros tenants (UPDATE onde já existe, INSERT
--   onde não existe).
--
-- Campos propagados (apenas formatação — NÃO copia impressoras,
-- estabelecimento, CNPJ, logo ou outros campos proprietários):
--   paperWidth, kitchenPaperWidth, drinksPaperWidth, pizzasPaperWidth,
--   itemFontSize, boldItems, printCopies, receiptTitle, receiptHeader,
--   receiptFooter, showWaiter, showDateTime, showPaymentMethods,
--   showItemObs, showRemovedItems, autoPrintKitchen, autoPrintDrinks,
--   autoPrintPizzas
-- =============================================================

-- ─────────────────────────────────────────────────────────────
-- PARTE 1: Função de trigger — dispara ao atualizar printerConfig
-- do modelo e propaga para todos os outros tenants
-- ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.propagate_printer_format_on_model_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_modelo_tid text;
  v_fmt        jsonb;
  v_updated    int;
  v_inserted   int;
BEGIN
  -- Verificar se a linha atualizada é o printerConfig do usuário modelo
  SELECT id::text INTO v_modelo_tid
  FROM auth.users
  WHERE email = 'urbano70@gmail.com'
  LIMIT 1;

  IF v_modelo_tid IS NULL THEN
    RETURN NEW;
  END IF;

  -- Só propaga se for exatamente o registro do modelo
  IF NEW.tenant_id::text != v_modelo_tid THEN
    RETURN NEW;
  END IF;

  IF NEW.id != (v_modelo_tid || ':printerConfig') THEN
    RETURN NEW;
  END IF;

  -- Extrair apenas os campos de formatação do novo estado
  v_fmt := jsonb_strip_nulls(jsonb_build_object(
    'paperWidth',         NEW.data -> 'paperWidth',
    'kitchenPaperWidth',  NEW.data -> 'kitchenPaperWidth',
    'drinksPaperWidth',   NEW.data -> 'drinksPaperWidth',
    'pizzasPaperWidth',   NEW.data -> 'pizzasPaperWidth',
    'itemFontSize',       NEW.data -> 'itemFontSize',
    'boldItems',          NEW.data -> 'boldItems',
    'printCopies',        NEW.data -> 'printCopies',
    'receiptTitle',       NEW.data -> 'receiptTitle',
    'receiptHeader',      NEW.data -> 'receiptHeader',
    'receiptFooter',      NEW.data -> 'receiptFooter',
    'showWaiter',         NEW.data -> 'showWaiter',
    'showDateTime',       NEW.data -> 'showDateTime',
    'showPaymentMethods', NEW.data -> 'showPaymentMethods',
    'showItemObs',        NEW.data -> 'showItemObs',
    'showRemovedItems',   NEW.data -> 'showRemovedItems',
    'autoPrintKitchen',   NEW.data -> 'autoPrintKitchen',
    'autoPrintDrinks',    NEW.data -> 'autoPrintDrinks',
    'autoPrintPizzas',    NEW.data -> 'autoPrintPizzas'
  ));

  IF v_fmt IS NULL OR v_fmt = '{}'::jsonb THEN
    RETURN NEW;
  END IF;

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

  RAISE NOTICE '[printer_format] propagação: % atualizados, % criados.', v_updated, v_inserted;

  RETURN NEW;
END;
$$;

-- ─────────────────────────────────────────────────────────────
-- PARTE 2: Trigger na tabela config
-- ─────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS trg_propagate_printer_format_on_model_update ON config;

CREATE TRIGGER trg_propagate_printer_format_on_model_update
  AFTER UPDATE ON config
  FOR EACH ROW
  EXECUTE FUNCTION public.propagate_printer_format_on_model_update();
