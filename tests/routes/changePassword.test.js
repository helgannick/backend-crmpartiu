import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import request from 'supertest';

// POST /auth/change-password
const mockGetUser = jest.fn();
const authApi = {
  signInWithPassword: jest.fn(),
  updateUser: jest.fn(),
  signOut: jest.fn(),
  getSession: jest.fn(),
};
const adminSignIn = jest.fn();
const auditInserts = [];

jest.unstable_mockModule('../../src/supabase/supabaseClient.js', () => ({
  createAuthClient: () => ({ auth: authApi }),
  supabase: { auth: { getUser: mockGetUser } },
  supabaseAdmin: {
    auth: { getUser: mockGetUser, signInWithPassword: adminSignIn },
    from: () => ({ insert: (row) => { auditInserts.push(row); return Promise.resolve({ error: null }); } }),
  },
}));

const { default: app } = await import('../../src/app.js');
const post = (body, withAuth = true) => {
  const r = request(app).post('/auth/change-password').send(body);
  return withAuth ? r.set('Authorization', 'Bearer t') : r;
};
const GOOD = { current_password: 'senhaAntiga1', new_password: 'NovaSenhaForte2026' };

beforeEach(() => {
  Object.values(authApi).forEach((f) => f.mockReset());
  adminSignIn.mockReset();
  auditInserts.length = 0;
  mockGetUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'op@crm.com', user_metadata: {} } }, error: null });
  authApi.signInWithPassword.mockResolvedValue({ data: { session: { access_token: 'a1', refresh_token: 'r1' } }, error: null });
  authApi.updateUser.mockResolvedValue({ data: {}, error: null });
  authApi.signOut.mockResolvedValue({ error: null });
  authApi.getSession.mockResolvedValue({ data: { session: { access_token: 'a2', refresh_token: 'r2' } } });
});

describe('POST /auth/change-password', () => {
  it('exige login', async () => {
    expect((await post(GOOD, false)).status).toBe(401);
  });

  it.each([
    [{ current_password: 'x', new_password: 'curta1' }, 'pelo menos 10'],
    [{ current_password: 'x', new_password: 'somenteletrasaqui' }, 'número'],
    [{ current_password: 'x', new_password: '12345678901' }, 'letra'],
    [{ current_password: 'IgualIgual123', new_password: 'IgualIgual123' }, 'diferente'],
    [{ new_password: 'NovaSenhaForte2026' }, ''],
  ])('valida a nova senha (%o)', async (body, msg) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(msg);
    expect(authApi.updateUser).not.toHaveBeenCalled();
  });

  it('senha atual errada → 400 e não troca nada', async () => {
    authApi.signInWithPassword.mockResolvedValue({ data: { session: null }, error: { message: 'Invalid login' } });
    const res = await post(GOOD);
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Senha atual incorreta');
    expect(authApi.updateUser).not.toHaveBeenCalled();
  });

  it('sucesso: troca, encerra outras sessões, renova cookies e registra só o fato', async () => {
    const res = await post(GOOD);
    expect(res.status).toBe(200);
    expect(authApi.signInWithPassword).toHaveBeenCalledWith({ email: 'op@crm.com', password: 'senhaAntiga1' });
    expect(authApi.updateUser).toHaveBeenCalledWith({ password: 'NovaSenhaForte2026' });
    expect(authApi.signOut).toHaveBeenCalledWith({ scope: 'others' });
    expect(res.headers['set-cookie'].join(';')).toContain('auth_token=a2');
    expect(adminSignIn).not.toHaveBeenCalled();
    expect(auditInserts[0]).toMatchObject({ table_name: 'users', action: 'UPDATE', new_values: { password_changed: true } });
    expect(JSON.stringify(auditInserts)).not.toContain('NovaSenhaForte2026');
    expect(JSON.stringify(auditInserts)).not.toContain('senhaAntiga1');
  });

  it('Supabase recusa senha vazada → mensagem clara', async () => {
    authApi.updateUser.mockResolvedValue({ error: { code: 'weak_password', reasons: ['pwned'] } });
    const res = await post(GOOD);
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('vazamentos');
  });
});
