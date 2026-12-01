import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import request from 'supertest';

// Lixeira paginada (GET /clients/deleted) e status do WhatsApp com sending_enabled.
const mockGetUser = jest.fn();
const calls = [];

function builder(table) {
  const q = { table, filters: [], order: [], range: null, count: null };
  const b = {
    select: (_c, o) => { q.count = o?.count ?? null; return b; },
    is: (...a) => { q.filters.push(['is', ...a]); return b; },
    not: (...a) => { q.filters.push(['not', ...a]); return b; },
    order: (c, o) => { q.order.push([c, o?.ascending]); return b; },
    range: (f, t) => { q.range = [f, t]; return b; },
    then: (resolve) => {
      calls.push(q);
      return resolve({ data: [{ id: 'x1', name: 'Excluído', deleted_at: '2026-11-30T10:00:00Z' }], count: 7, error: null });
    },
  };
  return b;
}

jest.unstable_mockModule('../../src/supabase/supabaseClient.js', () => ({
  createAuthClient: () => ({ auth: {} }),
  supabase: { auth: { getUser: mockGetUser } },
  supabaseAdmin: { auth: { getUser: mockGetUser }, from: (t) => builder(t) },
}));

const axiosGet = jest.fn();
const axiosPost = jest.fn();
jest.unstable_mockModule('axios', () => ({ default: { create: () => ({ get: axiosGet, post: axiosPost }) } }));

const { default: app } = await import('../../src/app.js');
const auth = (r) => r.set('Authorization', 'Bearer t');

beforeEach(() => {
  calls.length = 0;
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'a@b.com', user_metadata: {} } }, error: null });
});

describe('GET /clients/deleted (Lixeira)', () => {
  it('pagina no banco e devolve { data, total, page, limit }', async () => {
    const res = await auth(request(app).get('/clients/deleted?page=2&limit=5'));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 7, page: 2, limit: 5 });
    expect(res.body.data).toHaveLength(1);
    const q = calls[0];
    expect(q.range).toEqual([5, 9]);
    expect(q.count).toBe('exact');
    expect(q.filters).toContainEqual(['not', 'deleted_at', 'is', null]);
    expect(q.order[0]).toEqual(['deleted_at', false]);
    expect(q.order[1]).toEqual(['id', false]);
  });

  it('limita o tamanho da página a 100', async () => {
    await auth(request(app).get('/clients/deleted?limit=5000'));
    expect(calls[0].range).toEqual([0, 99]);
  });

  it('exige login', async () => {
    expect((await request(app).get('/clients/deleted')).status).toBe(401);
  });
});

describe('GET /api/whatsapp/status', () => {
  it('informa o estado da conexão e que o envio está suspenso, sem enviar nada', async () => {
    axiosGet.mockResolvedValue({ data: { instance: { state: 'close' } } });
    const res = await auth(request(app).get('/api/whatsapp/status'));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ connected: false, state: 'close', sending_enabled: false });
    expect(axiosPost).not.toHaveBeenCalled();
  });

  it('Evolution fora do ar: responde 200 com connected false e o erro', async () => {
    axiosGet.mockRejectedValue(new Error('Application not found'));
    const res = await auth(request(app).get('/api/whatsapp/status'));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ connected: false, sending_enabled: false });
    expect(res.body.error).toBeTruthy();
  });
});
