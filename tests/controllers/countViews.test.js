import { describe, it, expect, jest, beforeEach } from '@jest/globals';

// Clientes por cidade/origem: usa as views da migration 009 quando existem; senão varredura.
let scenario; // 'view' | 'missing' | 'timeout'
const calls = [];

const VIEW_ROWS = {
  dashboard_city_counts: [{ city: 'Rio de Janeiro', total: 10 }, { city: 'rj', total: 5 }, { city: null, total: 2 }, { city: 'Niterói', total: 3 }],
  dashboard_lead_source_counts: [{ lead_source: null, total: 15 }, { lead_source: 'Evento', total: 5 }],
};
const SCAN_ROWS = [{ city: 'Rio de Janeiro', lead_source: null }, { city: 'Niterói', lead_source: 'Evento' }];

function builder(table) {
  const q = { table, head: false, limit: null };
  const b = {
    select: (_c, o) => { q.head = !!o?.head; return b; },
    is: () => b, order: () => b,
    range: () => b,
    limit: (n) => { q.limit = n; return b; },
    then: (resolve) => {
      calls.push({ ...q });
      const isView = table.startsWith('dashboard_');
      if (isView && scenario === 'missing') {
        return resolve(q.head ? { count: null, error: null, status: 204 }
          : { data: null, error: { code: 'PGRST205', message: 'not found' }, status: 404 });
      }
      if (isView && scenario === 'timeout') {
        return resolve({ data: null, error: { code: '57014', message: 'statement timeout' } });
      }
      const rows = isView ? VIEW_ROWS[table] : SCAN_ROWS;
      return resolve(q.head ? { count: rows.length, error: null, status: 200 } : { data: rows, error: null, status: 200 });
    },
  };
  return b;
}

jest.unstable_mockModule('../../src/supabase/supabaseClient.js', () => ({
  supabaseAdmin: { from: (t) => builder(t) },
  supabase: { from: (t) => builder(t) },
}));

const load = async () => {
  jest.resetModules();
  return import('../../src/controllers/dashboardController.js');
};

beforeEach(() => { calls.length = 0; jest.spyOn(console, 'warn').mockImplementation(() => {}); });

describe('contagens por cidade/origem', () => {
  it('com a view: soma por cidade normalizada, sem varrer clients', async () => {
    scenario = 'view';
    const { getClientsByCity } = await load();
    const r = await getClientsByCity();
    expect(r).toEqual([{ city: 'Rio de Janeiro', total: 15 }, { city: 'Niterói', total: 3 }]);
    expect(calls.some((c) => c.table === 'clients')).toBe(false);
  });

  it('com a view: origens com "Não informado" e percentuais', async () => {
    scenario = 'view';
    const { getTopSources } = await load();
    expect(await getTopSources()).toEqual([
      { source: 'Não informado', count: 15, percentage: 75 },
      { source: 'Evento', count: 5, percentage: 25 },
    ]);
  });

  it('sem a view (009 não aplicada): cai para a varredura e não devolve vazio', async () => {
    scenario = 'missing';
    const { getClientsByCity } = await load();
    const r = await getClientsByCity();
    expect(r).toEqual([{ city: 'Rio de Janeiro', total: 1 }, { city: 'Niterói', total: 1 }]);
    expect(calls.some((c) => c.table === 'clients')).toBe(true);
  });

  it('timeout na view NÃO dispara a varredura pesada (propaga o erro)', async () => {
    scenario = 'timeout';
    const { getClientsByCity } = await load();
    await expect(getClientsByCity()).rejects.toMatchObject({ code: '57014' });
    expect(calls.some((c) => c.table === 'clients')).toBe(false);
  });
});
