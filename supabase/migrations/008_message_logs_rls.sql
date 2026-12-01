-- APLICADA em producao em 2026-12-01 pelo SQL Editor do Supabase (projeto wwonufjoqiqrowvngnfs).
-- Idempotente: reexecutar nao altera dados. Rollback: docs/sql/008_message_logs_rls_rollback.sql (raiz do projeto).
-- ============================================================
-- 008_message_logs_rls.sql
-- Bloqueia o acesso da chave publica (anon) e de usuarios logados
-- (authenticated) a public.message_logs via API do Supabase.
-- O backend usa service_role, que ignora RLS: continua lendo e gravando.
-- Nao altera nem apaga nenhum registro. Idempotente.
-- Preparado em 2026-11-30.
-- ============================================================

BEGIN;

-- 1) Liga RLS (pre-check de 2026-11-30: ja estava ligado -> comando sem efeito, mantido
--    para a migration ser autossuficiente).
ALTER TABLE public.message_logs ENABLE ROW LEVEL SECURITY;

-- 1b) Remove a policy "service role full access". Pre-check de 2026-11-30: e a UNICA policy
--     da tabela e, apesar do nome, libera acesso para anon/authenticated (teste em producao:
--     anon le 1.149 linhas com RLS ligado). O service_role nao precisa dela: ignora RLS.
--     Sem nenhuma policy, RLS volta a negar tudo para quem esta sujeito a ele.
--     Definicao confirmada no pg_policies: PERMISSIVE, roles {public}, ALL, USING true.
DROP POLICY IF EXISTS "service role full access" ON public.message_logs;

-- 2) Remove os privilegios de tabela que o Supabase concede por padrao a anon/authenticated.
--    Com isso o acesso e negado antes mesmo de chegar no RLS (defesa em duas camadas),
--    inclusive se alguem criar uma policy permissiva no futuro por engano.
REVOKE ALL ON TABLE public.message_logs FROM anon, authenticated, PUBLIC;

-- 3) Garante explicitamente o acesso do backend.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.message_logs TO service_role;

COMMENT ON TABLE public.message_logs IS
  'Log de envios WhatsApp. Acesso somente pelo backend (service_role). RLS ligado sem policies; anon/authenticated sem privilegios (008).';

COMMIT;
