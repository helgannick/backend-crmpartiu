-- APLICADA em producao em 2026-12-01 pelo SQL Editor do Supabase (projeto wwonufjoqiqrowvngnfs).
-- Idempotente: reexecutar nao altera dados. Rollback: docs/sql/009_dashboard_count_views_rollback.sql (raiz do projeto).
-- ============================================================
-- 009_dashboard_count_views.sql
-- Contagens do dashboard (clientes por cidade e por origem) feitas no Postgres.
-- Antes: o backend lia a coluna de TODOS os clientes (313 mil linhas, ~30-60 s,
-- centenas de consultas) e contava em JS -- sobrecarregava o banco (statement timeout).
--
-- - Cria 2 VIEWS. Views nao guardam dados e nao alteram nenhuma tabela.
-- - security_invoker: a view roda com a permissao de QUEM consulta (respeita RLS de clients).
-- - Somente o backend (service_role) pode ler. anon/authenticated sem acesso.
-- - Idempotente (CREATE OR REPLACE / REVOKE / GRANT).
-- Preparado em 2026-12-01.
-- ============================================================

BEGIN;

CREATE OR REPLACE VIEW public.dashboard_city_counts
  WITH (security_invoker = true) AS
  SELECT city, count(*)::bigint AS total
    FROM public.clients
   WHERE deleted_at IS NULL
   GROUP BY city;

CREATE OR REPLACE VIEW public.dashboard_lead_source_counts
  WITH (security_invoker = true) AS
  SELECT lead_source, count(*)::bigint AS total
    FROM public.clients
   WHERE deleted_at IS NULL
   GROUP BY lead_source;

-- Sem acesso pela chave publica nem por usuarios logados direto na API.
REVOKE ALL ON public.dashboard_city_counts, public.dashboard_lead_source_counts
  FROM anon, authenticated, PUBLIC;
GRANT SELECT ON public.dashboard_city_counts, public.dashboard_lead_source_counts
  TO service_role;

COMMENT ON VIEW public.dashboard_city_counts IS
  'Clientes (nao excluidos) por cidade, sem normalizar. Leitura so pelo backend (009).';
COMMENT ON VIEW public.dashboard_lead_source_counts IS
  'Clientes (nao excluidos) por origem do lead. Leitura so pelo backend (009).';

COMMIT;

-- Faz a API do Supabase (PostgREST) enxergar as views novas imediatamente.
NOTIFY pgrst, 'reload schema';
