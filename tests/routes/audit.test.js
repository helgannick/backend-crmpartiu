import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import request from 'supertest';

const mockGetUser = jest.fn();
let mode = 'ok'; // 'ok' | 'missing'
const calls = [];

const LOGS = [
  { id: 'l1', table_name: 'clients', record_id: '11111111-1111-1111-1111-111111111111', action: 'UPDATE', old_values: { phone: '1' }, new_values: { phone: '2' }, user_email: 'op@crm.com', created_at: '2026-12-01T10:00:00Z' },
  { id: 'l2', table_name: 'clients', record_id: '22222222-2222-2222-2222-222222222222', action: 'INSERT', old_values: null, new_values: { restored: true }, user_email: null, created_at: '2026-12-01T09:00:00Z' },
];

function builder(table) {
  const q = { table, filters: [], range: null, limit: null };
  const b = {
    select: () => b, order: () => b,
    eq: (...a) => { q.filters.push(['eq', ...a]); return b; },
    in: (...a) => { q.filters.push(['in', ...a]); return b; },
    range: (f, t) => { q.range = [f, t]; return b; },
    limit: (n) => { q.limit = n; return b; },
    then: (resolve) => {
      calls.push(q);
      if (table === 'audit_logs' && mode === 'missing') return resolve({ data: null, error: { code: 'PGRST205', message: 'not found' } });
      if (table === 'audit_logs') return resolve({ data: LOGS, count: 2, error: null });
      return resolve({ data: [
        { id: '11111111-1111-1111-1111-111111111111', name: 'Ana', deleted_at: null },
        { id: '22222222-2222-2222-2222-222222222222', name: 'Bruno', deleted_at: '2026-11-01' },
      ], error: null });
    },
  };
  return b;
}

jest.unstable_mockModule('../../src/supabase/supabaseClient.js', () => ({
  createAuthClient: () => ({ auth: {} }),
  supabase: { auth: { getUser: mockGetUser } },
  supabaseAdmin: { auth: { getUser: mockGetUser }, from: (t) => builder(t) },
}));
const { default: app } = await import('../../src/app.js');
const get = (p) => request(app).get(p).set('Authorization', 'Bearer t');

beforeEach(() => {
  mode = 'ok'; calls.length = 0;
  mockGetUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'a@b.com', user_metadata: {} } }, error: null });
});

describe('GET /audit/logs', () => {
  it('pagina, limita a 100 e acrescenta o nome do cliente', async () => {
    const res = await get('/audit/logs?page=2&limit=500');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 2, page: 2, limit: 100 });
    expect(calls[0].range).toEqual([100, 199]);
    expect(res.body.data[0]).toMatchObject({ record_name: 'Ana', record_deleted: false });
    expect(res.body.data[1]).toMatchObject({ record_name: 'Bruno', record_deleted: true });
  });

  it('valida action e user_id', async () => {
    expect((await get('/audit/logs?action=DROP')).status).toBe(400);
    expect((await get('/audit/logs?user_id=abc')).status).toBe(400);
  });

  it('tabela inexistente (006 não aplicada) → 503 AUDIT_UNAVAILABLE', async () => {
    mode = 'missing';
    const res = await get('/audit/logs');
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('AUDIT_UNAVAILABLE');
  });

  it('exige login', async () => {
    expect((await request(app).get('/audit/logs')).status).toBe(401);
  });
});

describe('GET /audit/clients/:id/history', () => {
  it('rejeita id que não é uuid', async () => {
    expect((await get('/audit/clients/abc/history')).status).toBe(400);
  });
  it('limita a 100 registros', async () => {
    const res = await get('/audit/clients/11111111-1111-1111-1111-111111111111/history');
    expect(res.status).toBe(200);
    expect(calls[0].limit).toBe(100);
  });
  it('tabela inexistente → 503', async () => {
    mode = 'missing';
    expect((await get('/audit/clients/11111111-1111-1111-1111-111111111111/history')).status).toBe(503);
  });
});
