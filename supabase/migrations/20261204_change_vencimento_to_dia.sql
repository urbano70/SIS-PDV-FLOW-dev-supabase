-- Altera campo de vencimento: de DATE para dia do mês (1-31)
-- A coluna anterior (data_vencimento_mensalidade DATE) foi criada vazia na migration anterior
ALTER TABLE admin_fichas_clientes
  DROP COLUMN IF EXISTS data_vencimento_mensalidade;
ALTER TABLE admin_fichas_clientes
  ADD COLUMN IF NOT EXISTS dia_vencimento_mensalidade SMALLINT CHECK (dia_vencimento_mensalidade BETWEEN 1 AND 31);
