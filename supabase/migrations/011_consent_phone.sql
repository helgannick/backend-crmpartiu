-- APLICADA em producao em 2026-12-01 pelo SQL Editor do Supabase (projeto wwonufjoqiqrowvngnfs).
-- Idempotente. Rollback: docs/sql/011_consent_phone_rollback.sql (recusa se houver opt-out so por numero).
-- ============================================================
-- 011_consent_phone.sql
-- Consentimento associado ao NUMERO de destino (regra do dono, 2026-12-01):
--   - phone_normalized: telefone no momento do consentimento ("55"+DDD+numero)
--   - client_id passa a ser opcional (opt-out pode chegar so pelo numero, ex.: "SAIR")
--   - cada registro precisa ter cliente OU telefone
-- Registros existentes (1, versao v1, sem telefone) ficam como estao: sem telefone NAO
-- valem para campanhas (opcao A: so autorizacao comprovavel por numero).
-- Nao altera nem apaga dados. Idempotente.
-- ============================================================

BEGIN;

ALTER TABLE public.contact_consents ADD COLUMN IF NOT EXISTS phone_normalized TEXT;
ALTER TABLE public.contact_consents ALTER COLUMN client_id DROP NOT NULL;

ALTER TABLE public.contact_consents DROP CONSTRAINT IF EXISTS contact_consents_phone_format;
ALTER TABLE public.contact_consents ADD CONSTRAINT contact_consents_phone_format
  CHECK (phone_normalized IS NULL OR phone_normalized ~ '^55[0-9]{10,11}$');

ALTER TABLE public.contact_consents DROP CONSTRAINT IF EXISTS contact_consents_client_or_phone;
ALTER TABLE public.contact_consents ADD CONSTRAINT contact_consents_client_or_phone
  CHECK (client_id IS NOT NULL OR phone_normalized IS NOT NULL);

-- Consulta da Central: ultimo evento por numero
CREATE INDEX IF NOT EXISTS idx_contact_consents_phone
  ON public.contact_consents (channel, phone_normalized, created_at DESC);

COMMENT ON COLUMN public.contact_consents.phone_normalized IS
  'Telefone de destino no momento do consentimento (55+DDD+numero). Consentimento vale por numero (011).';

COMMIT;

NOTIFY pgrst, 'reload schema';
