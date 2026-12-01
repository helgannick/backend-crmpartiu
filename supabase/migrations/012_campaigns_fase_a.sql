-- APLICADA em producao em 2026-12-01 pelo SQL Editor do Supabase (projeto wwonufjoqiqrowvngnfs).
-- Idempotente. Rollback: docs/sql/012_campaigns_fase_a_rollback.sql -- APAGA as tabelas da Central.
-- ============================================================
-- 012_campaigns_fase_a.sql
-- Central de Campanhas - Fase A: estrutura, SEM envio.
-- Regras do dono (2026-12-01): deduplicacao por telefone normalizado; consentimento por
-- numero (contact_consents, 010/011); lista global de supressao por telefone; telefones
-- originais nunca alterados (a fila guarda a copia normalizada).
--
-- - Cria 5 tabelas novas. Nao altera nenhuma tabela/dado existente.
-- - Nada se apaga: templates/campanhas sao desativados/cancelados por status;
--   supressoes e tentativas sao somente-insercao (trigger).
-- - Somente o backend (service_role) acessa. anon/authenticated sem acesso.
-- - Idempotente.
-- ============================================================

BEGIN;

-- updated_at automatico
CREATE OR REPLACE FUNCTION public.crm_set_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

-- bloqueio de UPDATE/DELETE para tabelas de historico
CREATE OR REPLACE FUNCTION public.crm_append_only_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% e somente-insercao (% bloqueado)', TG_TABLE_NAME, TG_OP;
END;
$$;

-- 1) Modelos de mensagem ------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.message_templates (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT        NOT NULL,
  channel     TEXT        NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp')),
  body        TEXT        NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  active      BOOLEAN     NOT NULL DEFAULT true,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_message_templates_name ON public.message_templates (lower(name));

-- 2) Lista global de supressao por telefone (somente insercao) ---------------
CREATE TABLE IF NOT EXISTS public.whatsapp_suppressions (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_normalized  TEXT        NOT NULL CHECK (phone_normalized ~ '^55[0-9]{10,11}$'),
  reason            TEXT        NOT NULL CHECK (reason IN ('opt_out', 'complaint', 'manual', 'invalid_number')),
  source            TEXT        NOT NULL,
  note              TEXT,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_suppressions_phone
  ON public.whatsapp_suppressions (phone_normalized, created_at DESC);

-- 3) Campanhas -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.campaigns (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name              TEXT        NOT NULL,
  type              TEXT        NOT NULL CHECK (type IN ('aniversario', 'evento', 'promocao', 'reativacao', 'comunicado')),
  template_id       UUID        NOT NULL REFERENCES public.message_templates(id) ON DELETE RESTRICT,
  status            TEXT        NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft', 'scheduled', 'running', 'paused', 'cancelled', 'done')),
  audience_filter   JSONB       NOT NULL DEFAULT '{}'::jsonb,
  scheduled_at      TIMESTAMPTZ,
  daily_limit       INTEGER     NOT NULL DEFAULT 20 CHECK (daily_limit BETWEEN 1 AND 1000),
  min_interval_s    INTEGER     NOT NULL DEFAULT 180 CHECK (min_interval_s >= 30),
  max_interval_s    INTEGER     NOT NULL DEFAULT 480,
  send_window_start TIME        NOT NULL DEFAULT '09:00',
  send_window_end   TIME        NOT NULL DEFAULT '20:00',
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT campaigns_interval_order CHECK (max_interval_s >= min_interval_s),
  CONSTRAINT campaigns_window_order   CHECK (send_window_end > send_window_start)
);
CREATE INDEX IF NOT EXISTS idx_campaigns_status ON public.campaigns (status);

-- 4) Fila: 1 linha por telefone por campanha ---------------------------------
CREATE TABLE IF NOT EXISTS public.campaign_messages (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id         UUID        NOT NULL REFERENCES public.campaigns(id) ON DELETE RESTRICT,
  client_id           UUID        REFERENCES public.clients(id) ON DELETE SET NULL,
  phone_normalized    TEXT        NOT NULL CHECK (phone_normalized ~ '^55[0-9]{10,11}$'),
  rendered_body       TEXT        NOT NULL,
  status              TEXT        NOT NULL DEFAULT 'queued'
                      CHECK (status IN ('queued', 'reserved', 'sent', 'failed', 'skipped', 'cancelled')),
  skip_reason         TEXT,
  dedup_key           TEXT        NOT NULL,
  attempts            INTEGER     NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at     TIMESTAMPTZ,
  reserved_at         TIMESTAMPTZ,
  sent_at             TIMESTAMPTZ,
  provider_message_id TEXT,
  last_error          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT campaign_messages_one_per_phone UNIQUE (campaign_id, phone_normalized),
  CONSTRAINT campaign_messages_dedup_key     UNIQUE (dedup_key)
);
CREATE INDEX IF NOT EXISTS idx_campaign_messages_queue
  ON public.campaign_messages (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_campaign_messages_phone_sent
  ON public.campaign_messages (phone_normalized, sent_at DESC);

-- 5) Tentativas de envio (somente insercao) ----------------------------------
CREATE TABLE IF NOT EXISTS public.message_attempts (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_message_id UUID        NOT NULL REFERENCES public.campaign_messages(id) ON DELETE RESTRICT,
  attempted_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  success             BOOLEAN     NOT NULL,
  http_status         INTEGER,
  error               TEXT
);
CREATE INDEX IF NOT EXISTS idx_message_attempts_msg ON public.message_attempts (campaign_message_id, attempted_at DESC);

-- Triggers --------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_message_templates_updated_at ON public.message_templates;
CREATE TRIGGER trg_message_templates_updated_at BEFORE UPDATE ON public.message_templates
  FOR EACH ROW EXECUTE FUNCTION public.crm_set_updated_at();
DROP TRIGGER IF EXISTS trg_campaigns_updated_at ON public.campaigns;
CREATE TRIGGER trg_campaigns_updated_at BEFORE UPDATE ON public.campaigns
  FOR EACH ROW EXECUTE FUNCTION public.crm_set_updated_at();
DROP TRIGGER IF EXISTS trg_campaign_messages_updated_at ON public.campaign_messages;
CREATE TRIGGER trg_campaign_messages_updated_at BEFORE UPDATE ON public.campaign_messages
  FOR EACH ROW EXECUTE FUNCTION public.crm_set_updated_at();
DROP TRIGGER IF EXISTS trg_whatsapp_suppressions_append_only ON public.whatsapp_suppressions;
CREATE TRIGGER trg_whatsapp_suppressions_append_only BEFORE UPDATE OR DELETE ON public.whatsapp_suppressions
  FOR EACH ROW EXECUTE FUNCTION public.crm_append_only_guard();
DROP TRIGGER IF EXISTS trg_message_attempts_append_only ON public.message_attempts;
CREATE TRIGGER trg_message_attempts_append_only BEFORE UPDATE OR DELETE ON public.message_attempts
  FOR EACH ROW EXECUTE FUNCTION public.crm_append_only_guard();

-- Seguranca: RLS ligado, sem policies; so o backend, so o necessario ------------
ALTER TABLE public.message_templates     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaigns             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_messages     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_attempts      ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.message_templates, public.whatsapp_suppressions, public.campaigns,
              public.campaign_messages, public.message_attempts
  FROM anon, authenticated, service_role, PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.message_templates, public.campaigns, public.campaign_messages TO service_role;
GRANT SELECT, INSERT ON public.whatsapp_suppressions, public.message_attempts TO service_role;

REVOKE ALL ON FUNCTION public.crm_set_updated_at(), public.crm_append_only_guard() FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.message_templates     IS 'Central de Campanhas: modelos de mensagem (012). Desativar em vez de apagar.';
COMMENT ON TABLE public.whatsapp_suppressions IS 'Central de Campanhas: lista global de supressao por telefone (012). Somente insercao.';
COMMENT ON TABLE public.campaigns             IS 'Central de Campanhas: campanhas (012). Cancelar em vez de apagar.';
COMMENT ON TABLE public.campaign_messages     IS 'Central de Campanhas: fila, 1 linha por telefone por campanha (012).';
COMMENT ON TABLE public.message_attempts      IS 'Central de Campanhas: tentativas de envio (012). Somente insercao.';

COMMIT;

NOTIFY pgrst, 'reload schema';
