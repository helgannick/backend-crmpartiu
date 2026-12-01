-- APLICADA em producao em 2026-12-01 pelo SQL Editor do Supabase (projeto wwonufjoqiqrowvngnfs).
-- Substitui a 006_create_audit_log.sql original (nunca aplicada, incompativel com o codigo).
-- Idempotente. Rollback: docs/sql/006_audit_logs_rollback.sql (raiz do projeto) -- APAGA o historico.
-- ============================================================
-- 006_audit_logs.sql (REVISADA em 2026-12-01)
-- Historico de atividades: cadastros, edicoes, exclusoes e restauracoes de clientes
-- (e execucoes do cron, quando existir). Substitui a 006 original do repositorio, que
-- nunca foi aplicada e era incompativel com o codigo.
--
-- - Cria UMA tabela nova. Nao altera nenhuma tabela/dado existente.
-- - Somente o backend (service_role) le e INSERE. Ninguem edita ou apaga (2 camadas:
--   sem privilegio de UPDATE/DELETE + trigger que bloqueia ate o dono).
-- - anon/authenticated sem acesso (RLS ligado, sem policies, REVOKE).
-- - Idempotente.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name  TEXT        NOT NULL,
  record_id   UUID,                         -- NULL em eventos de sistema (cron)
  action      TEXT        NOT NULL
              CHECK (action IN ('INSERT', 'UPDATE', 'DELETE') OR action LIKE 'cron\_%'),
  old_values  JSONB,                        -- so os campos alterados (ver auditService.js)
  new_values  JSONB,
  user_id     UUID,                         -- NULL = sistema / cadastro publico
  user_email  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_record  ON public.audit_logs (table_name, record_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user    ON public.audit_logs (user_id);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- O Supabase concede tudo a anon/authenticated/service_role em tabelas novas (default
-- privileges). Zera e concede so o necessario: backend le e insere.
REVOKE ALL ON public.audit_logs FROM anon, authenticated, service_role, PUBLIC;
GRANT SELECT, INSERT ON public.audit_logs TO service_role;

CREATE OR REPLACE FUNCTION public.audit_logs_immutable()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs e somente-insercao (% bloqueado)', TG_OP;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_logs_immutable() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.audit_logs_immutable();

COMMENT ON TABLE public.audit_logs IS
  'Historico de atividades (somente insercao). Leitura/escrita so pelo backend (006 revisada).';

COMMIT;

NOTIFY pgrst, 'reload schema';
