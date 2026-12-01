import { describe, it, expect, jest } from '@jest/globals';

// Tabela falsa com N linhas; respeita o corte de 1000 linhas do PostgREST.
let TABLE = [];
function builder() {
  const state = { head: false, from: 0, to: Infinity };
  const b = {
    select: (_cols, opts) => { state.head = !!opts?.head; return b; },
    is: () => b,
    order: () => b,
    range: (from, to) => { state.from = from; state.to = to; return b; },
    then: (resolve) => {
      if (state.head) return resolve({ count: TABLE.length, error: null });
      const end = Math.min(state.to + 1, state.from + 1000);
      return resolve({ data: TABLE.slice(state.from, end), error: null });
    },
  };
  return b;
}
jest.unstable_mockModule('../../src/supabase/supabaseClient.js', () => ({
  supabaseAdmin: { from: () => builder() },
}));

const { fetchAllRows, chunk } = await import('../../src/utils/fetchAll.js');

describe('fetchAllRows', () => {
  it.each([0, 1, 999, 1000, 1001, 63089])('devolve todas as %i linhas, sem repetir', async (n) => {
    TABLE = Array.from({ length: n }, (_, i) => ({ id: i }));
    const rows = await fetchAllRows('clients', 'id', (q) => q.is('deleted_at', null));
    expect(rows).toHaveLength(n);
    expect(new Set(rows.map((r) => r.id)).size).toBe(n);
  });
});

describe('chunk', () => {
  it('divide em pedaços', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe('fetchAllRows — contagem indisponível', () => {
  it('lança erro em vez de devolver [] quando o HEAD volta sem count (tabela/view inexistente)', async () => {
    const { jest: j } = await import('@jest/globals');
    j.resetModules();
    j.unstable_mockModule('../../src/supabase/supabaseClient.js', () => {
      const b = { select: () => b, is: () => b, then: (r) => r({ count: null, error: null, status: 204 }) };
      return { supabaseAdmin: { from: () => b } };
    });
    const { fetchAllRows: f } = await import('../../src/utils/fetchAll.js');
    await expect(f('nao_existe', 'id')).rejects.toMatchObject({ code: 'COUNT_UNAVAILABLE' });
  });
});
