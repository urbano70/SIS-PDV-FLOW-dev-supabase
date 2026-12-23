-- Stone Connect: garantir que a constraint de estado inclua CANCELED.
-- Necessário para sincronizar Orders que já foram canceladas remotamente.
BEGIN;

ALTER TABLE public.stone_pos_requests
  DROP CONSTRAINT IF EXISTS stone_pos_requests_state_check;

ALTER TABLE public.stone_pos_requests
  ADD CONSTRAINT stone_pos_requests_state_check
  CHECK (state IN ('SENDING', 'AWAITING_PAYMENT', 'UNKNOWN', 'FAILED', 'CANCELED'));

COMMIT;
