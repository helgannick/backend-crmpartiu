import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import request from 'supertest';

// GET /dashboard/birthdays/summary — contagens no banco + amostra de hoje (sem trazer o mês).
const mockGetUser = jest.fn();
const calls = [];

// Builder falso do supabase-js: registra o que foi pedido e responde conforme o tipo.
function builder(table) {
  const q = { table, head: false, filters: [], limit: null };
  const b = {
    select: (cols, opts) => { q.cols = cols; q.head = !!opts?.head; return b; },
    is: (...a) => { q.filters.push(['is', ...a]); return b; },
    or: (f) => { q.filters.push(['or', f]); return b; },
    in: (c, v) => { q.filters.push(['in', c, v]); return b; },
    order: () => b,
    limit: (n) => { q.limit = n; return b; },
    then: (resolve) => {
      calls.push(q);
      if (q.head) return resolve({ count: q.filters.some((f) => f[0] === 'or') ? 25133 : 776, error: null });
      return resolve({ data: [{ id: 'c1', name: 'Ana', city: 'Rio de Janeiro', birth_date: '1990-12-01' }], error: null });
    },
  };
  return b;
}

jest.unstable_mockModule('../../src/supabase/supabaseClient.js', () => ({
  createAuthClient: () => ({ auth: {} }),
  supabase: { auth: { getUser: mockGetUser } },
  supabaseAdmin: { auth: { getUser: mockGetUser }, from: (t) => builder(t) },
}));
jest.unstable_mockModule('../../src/utils/birthDate.js', () => ({
  fetchClientsByBirthday: jest.fn(),
  birthOutlierYears: jest.fn().mockResolvedValue([2063]),
  safeBirthOutlierYears: jest.fn().mockResolvedValue([2063]),
  birthMonthOrFilter: jest.fn(() => 'and(birth_date.gte.1990-12-01,birth_date.lt.1991-01-01)'),
  birthDayDates: jest.fn(() => ['1990-12-01']),
}));

const { default: app } = await import('../../src/app.js');
const get = (qs = '') => request(app).get(`/dashboard/birthdays/summary${qs}`).set('Authorization', 'Bearer t');

beforeEach(() => {
  calls.length = 0;
  mockGetUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'a@b.com', user_metadata: {} } }, error: null });
});

describe('GET /dashboard/birthdays/summary', () => {
  it('devolve contagens e amostra de hoje', async () => {
    const res = await get('?month=12&day=1');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ month: 12, day: 1, month_total: 25133, today_total: 776 });
    expect(res.body.today).toHaveLength(1);
  });

  it('contagens usam head:true (não trazem linhas) e a amostra tem limite', async () => {
    await get('?month=12&day=1');
    const heads = calls.filter((c) => c.head);
    const sample = calls.find((c) => !c.head);
    expect(heads).toHaveLength(2);
    expect(sample.limit).toBe(20);
    expect(sample.cols).toBe('id, name, city, birth_date');
    expect(calls.every((c) => c.filters.some((f) => f[0] === 'is' && f[1] === 'deleted_at'))).toBe(true);
  });

  it('sem parâmetros usa a data de hoje (São Paulo)', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body.month).toBeGreaterThanOrEqual(1);
    expect(res.body.day).toBeGreaterThanOrEqual(1);
  });

  it('aceita 29/02', async () => {
    expect((await get('?month=2&day=29')).status).toBe(200);
  });

  it.each(['?month=13&day=1', '?month=2&day=30', '?month=4&day=31', '?month=abc&day=1', '?month=12', '?day=5', '?month=0&day=0'])(
    'rejeita %s com 400', async (qs) => {
      const res = await get(qs);
      expect(res.status).toBe(400);
      expect(calls).toHaveLength(0);
    });

  it('exige login', async () => {
    const res = await request(app).get('/dashboard/birthdays/summary');
    expect(res.status).toBe(401);
  });
});
