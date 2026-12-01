-- APLICADA em producao em 2026-12-01 pelo SQL Editor do Supabase (projeto wwonufjoqiqrowvngnfs).
-- Idempotente. Rollback: docs/sql/010_contact_consents_rollback.sql (raiz do projeto) -- APAGA o historico.
-- ============================================================
-- 010_contact_consents.sql
-- Historico de consentimento de contato (LGPD). Cada linha e um evento:
-- opt-in (ex.: caixa marcada no cadastro publico) ou opt-out (futuro: "SAIR").
-- O estado atual de um cliente = linha mais recente por (client_id, channel).
--
-- - Cria UMA tabela nova. Nao altera nenhuma tabela/dado existente.
-- - Guarda o TEXTO exato apresentado e a versao: prova do que a pessoa aceitou.
-- - Somente insercao (historico imutavel): backend so SELECT/INSERT + trigger.
-- - anon/authenticated sem acesso. Idempotente.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.contact_consents (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     UUID        NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  channel       TEXT        NOT NULL CHECK (channel IN ('whatsapp')),
  status        TEXT        NOT NULL CHECK (status IN ('opted_in', 'opted_out')),
  source        TEXT        NOT NULL,          -- ex.: cadastro_publico, resposta_sair, crm
  text_version  TEXT        NOT NULL,          -- ex.: cadastro-2026-12-v1
  consent_text  TEXT        NOT NULL,          -- texto exato exibido
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contact_consents_client
  ON public.contact_consents (client_id, channel, created_at DESC);

ALTER TABLE public.contact_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contact_consents FROM anon, authenticated, service_role, PUBLIC;
GRANT SELECT, INSERT ON public.contact_consents TO service_role;

CREATE OR REPLACE FUNCTION public.contact_consents_immutable()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- ON DELETE CASCADE (cliente apagado de verdade) continua permitido: so bloqueia UPDATE
  -- e DELETE direto. Clientes sao "soft delete", entao o cascade praticamente nao ocorre.
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'contact_consents e somente-insercao (UPDATE bloqueado)';
  END IF;
  IF pg_trigger_depth() = 1 THEN
    RAISE EXCEPTION 'contact_consents e somente-insercao (DELETE bloqueado)';
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.contact_consents_immutable() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_contact_consents_immutable ON public.contact_consents;
CREATE TRIGGER trg_contact_consents_immutable
  BEFORE UPDATE OR DELETE ON public.contact_consents
  FOR EACH ROW EXECUTE FUNCTION public.contact_consents_immutable();

COMMENT ON TABLE public.contact_consents IS
  'Historico de consentimento (opt-in/opt-out) por canal. Somente insercao. So o backend acessa (010).';

COMMIT;

NOTIFY pgrst, 'reload schema';
