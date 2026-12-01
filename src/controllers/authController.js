import { supabaseAdmin as supabase, createAuthClient } from '../supabase/supabaseClient.js';
import { logAction } from '../services/auditService.js';

const isProd = process.env.NODE_ENV === 'production';

// Em produção frontend e backend estão em domínios diferentes (Vercel × Render),
// então sameSite precisa ser 'none' + secure para cookies cross-site funcionarem.
const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: isProd,
  sameSite: isProd ? 'none' : 'strict',
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

const REFRESH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: isProd,
  sameSite: isProd ? 'none' : 'strict',
  maxAge: 30 * 24 * 60 * 60 * 1000,
  path: '/auth/refresh',
};

export async function login(req, res) {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ message: 'Email e senha são obrigatórios' });
  }

  // Cliente descartável: login no supabaseAdmin faria o backend inteiro consultar como este usuário.
  const { data, error } = await createAuthClient().auth.signInWithPassword({ email, password });

  if (error || !data?.session) {
    return res.status(401).json({ message: 'Credenciais inválidas' });
  }

  res.cookie('auth_token', data.session.access_token, COOKIE_OPTIONS);
  res.cookie('refresh_token', data.session.refresh_token, REFRESH_COOKIE_OPTIONS);

  return res.json({
    user: {
      id: data.user.id,
      email: data.user.email,
      role: data.user.user_metadata?.role || 'staff',
    },
  });
}

export async function logout(req, res) {
  res.clearCookie('auth_token', COOKIE_OPTIONS);
  res.clearCookie('refresh_token', REFRESH_COOKIE_OPTIONS);
  return res.json({ success: true });
}

export async function refresh(req, res) {
  const refreshTokenValue = req.cookies?.refresh_token;

  if (!refreshTokenValue) {
    return res.status(401).json({ message: 'Refresh token ausente' });
  }

  const { data, error } = await createAuthClient().auth.refreshSession({ refresh_token: refreshTokenValue });

  if (error || !data?.session) {
    res.clearCookie('auth_token', COOKIE_OPTIONS);
    res.clearCookie('refresh_token', REFRESH_COOKIE_OPTIONS);
    return res.status(401).json({ message: 'Sessão expirada, faça login novamente' });
  }

  res.cookie('auth_token', data.session.access_token, COOKIE_OPTIONS);
  res.cookie('refresh_token', data.session.refresh_token, REFRESH_COOKIE_OPTIONS);

  return res.json({ success: true });
}

export async function me(req, res) {
  return res.json({ user: req.user });
}

export async function session(req, res) {
  const { data, error } = await supabase.auth.getUser(req.user.accessToken);

  if (error || !data?.user) {
    return res.status(401).json({ message: 'Sessão inválida' });
  }

  return res.json({
    user: {
      id: data.user.id,
      email: data.user.email,
      role: data.user.user_metadata?.role || 'staff',
      lastSignIn: data.user.last_sign_in_at,
    },
    expiresAt: data.user.session?.expires_at ?? null,
  });
}

// Mensagens do Supabase Auth → português (códigos de erro do GoTrue)
function passwordErrorMessage(err) {
  if (err?.code === 'same_password') return 'A nova senha precisa ser diferente da atual';
  if (err?.code === 'weak_password') {
    const reasons = err?.reasons ?? err?.weak_password?.reasons ?? [];
    if (reasons.includes('pwned')) return 'Esta senha aparece em vazamentos de dados conhecidos — escolha outra';
    return 'Senha fraca — use uma senha mais longa e variada';
  }
  return 'Não foi possível trocar a senha. Tente novamente.';
}

/**
 * POST /auth/change-password — o próprio usuário troca a senha.
 * 1. Confirma a senha atual (login num cliente descartável — nunca no supabaseAdmin).
 * 2. Troca a senha com a sessão desse login (sem poderes de admin).
 * 3. Encerra as OUTRAS sessões (outros dispositivos e o login antigo deste navegador) e grava
 *    os cookies da sessão nova, para o usuário continuar logado aqui.
 * 4. Registra no histórico só o fato ({ password_changed: true }), nunca a senha.
 */
export async function changePassword(req, res) {
  const { current_password, new_password } = req.body;
  const email = req.user?.email;
  if (!email) return res.status(401).json({ message: 'Sessão inválida' });

  const client = createAuthClient();
  const { data: signIn, error: signInError } = await client.auth.signInWithPassword({
    email,
    password: current_password,
  });
  if (signInError || !signIn?.session) {
    return res.status(400).json({ message: 'Senha atual incorreta' });
  }

  const { error: updateError } = await client.auth.updateUser({ password: new_password });
  if (updateError) {
    console.warn('[auth] troca de senha recusada:', updateError.code || updateError.message);
    return res.status(400).json({ message: passwordErrorMessage(updateError) });
  }

  const { error: othersError } = await client.auth.signOut({ scope: 'others' });
  if (othersError) console.warn('[auth] falha ao encerrar outras sessões:', othersError.message);

  const { data: current } = await client.auth.getSession();
  const sessionNow = current?.session ?? signIn.session;
  res.cookie('auth_token', sessionNow.access_token, COOKIE_OPTIONS);
  res.cookie('refresh_token', sessionNow.refresh_token, REFRESH_COOKIE_OPTIONS);

  logAction({
    tableName: 'users',
    recordId: req.user.id,
    action: 'UPDATE',
    newValues: { password_changed: true },
    user: req.user,
  });

  return res.json({ success: true });
}
