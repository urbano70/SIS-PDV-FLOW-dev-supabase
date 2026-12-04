-- Adiciona campo de vencimento da mensalidade à ficha do cliente
ALTER TABLE admin_fichas_clientes
  ADD COLUMN IF NOT EXISTS data_vencimento_mensalidade DATE;
