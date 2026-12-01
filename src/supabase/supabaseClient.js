import 'dotenv/config';

import { createClient } from "@supabase/supabase-js";

if (!process.env.SUPABASE_URL) {
  throw new Error("Missing env SUPABASE_URL");
}
if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("Missing env SUPABASE_SERVICE_ROLE_KEY");
}
if (!process.env.SUPABASE_ANON_KEY) {
  console.warn("Warning: SUPABASE_ANON_KEY not set — supabase (anon) client unavailable");
}

// No servidor nenhum cliente guarda sessão: o supabase-js usa o token da SESSÃO (se houver) no
// lugar da chave em toda consulta ao banco (SupabaseClient._getAccessToken).
const SERVER_AUTH = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

// Bypassa RLS — usar apenas para operações admin e lookup tables (events, music_genres).
// NUNCA chamar .auth.signInWithPassword / refreshSession / setSession neste cliente.
// Bug de 2026-12-01: o login era feito aqui; depois do 1º login, TODAS as consultas do backend
// rodavam como o usuário logado (papel authenticated) e falhavam nas tabelas restritas ao
// service_role (audit_logs, message_logs, views 009) com "permission denied".
export const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  SERVER_AUTH
);

// Trava: se algum código fizer login no cliente admin por engano, remove a sessão e loga.
// (signOut adiado: o supabase-js não permite chamar métodos de auth dentro do callback.)
supabaseAdmin.auth.onAuthStateChange((event, session) => {
  if (!session) return;
  console.error(`[supabase] supabaseAdmin recebeu sessão de usuário (${event}) — removida. Use createAuthClient() para login/refresh.`);
  setTimeout(() => supabaseAdmin.auth.signOut({ scope: 'local' }).catch(() => {}), 0);
});

/**
 * Cliente descartável para login/refresh de usuário (cria um por chamada: a sessão fica
 * presa a ele e não contamina o admin nem mistura usuários em requisições simultâneas).
 */
export function createAuthClient() {
  return createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY,
    SERVER_AUTH
  );
}

// Respeita RLS — usar para operações normais autenticadas (requer SUPABASE_ANON_KEY)
export const supabase = process.env.SUPABASE_ANON_KEY
  ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, SERVER_AUTH)
  : supabaseAdmin; // fallback temporário até a variável ser configurada

// Cria cliente com JWT do usuário para operações onde RLS deve validar por usuário
export function getSupabaseForUser(accessToken) {
  return createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_ANON_KEY,
    {
      ...SERVER_AUTH,
      global: {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    }
  );
}
