import { describe, it, expect, jest, beforeEach } from '@jest/globals';

// updateClient: "Último evento" e "Outro gênero" (antes ignorados na edição).
const CID = '11111111-1111-1111-1111-111111111111';
let db;
let uid;

function reset() {
  uid = 0;
  db = {
    clients: [{ id: CID, name: 'Ana', city: 'Rio' }],
    music_genres: [{ id: '22222222-2222-2222-2222-222222222222', name: 'Funk' }],
    events: [{ id: '44444444-4444-4444-4444-444444444444', name: 'Parque' }],
    client_music_genres: [],
    client_events: [],
    audit_logs: [],
  };
}

function builder(table) {
  const q = { filters: [], op: 'select', payload: null, single: false, order: null, limit: null };
  const rows = () => db[table].filter((r) => q.filters.every(([k, op, v]) =>
    op === 'eq' ? r[k] === v : String(r[k]).toLowerCase() === String(v).toLowerCase()));
  const run = () => {
    if (q.op === 'insert') {
      const inserted = [].concat(q.payload).map((r) => ({ id: r.id ?? `${table}-${++uid}`, ...r }));
      db[table].push(...inserted);
      return { data: q.single ? inserted[0] : inserted, error: null };
    }
    if (q.op === 'delete') { db[table] = db[table].filter((r) => !rows().includes(r)); return { error: null }; }
    if (q.op === 'update') { rows().forEach((r) => Object.assign(r, q.payload)); return { error: null }; }
    let data = rows();
    if (q.order) data = [...data].sort((a, b) => String(b[q.order]).localeCompare(String(a[q.order])));
    if (q.limit) data = data.slice(0, q.limit);
    return { data: q.single ? (data[0] ?? null) : data, error: null };
  };
  const b = {
    select: () => b,
    insert: (p) => { q.op = 'insert'; q.payload = p; return b; },
    delete: () => { q.op = 'delete'; return b; },
    update: (p) => { q.op = 'update'; q.payload = p; return b; },
    eq: (k, v) => { q.filters.push([k, 'eq', v]); return b; },
    ilike: (k, v) => { q.filters.push([k, 'ilike', v]); return b; },
    order: (k) => { q.order = k; return b; },
    limit: (n) => { q.limit = n; return b; },
    maybeSingle: () => { q.single = true; return b; },
    single: () => { q.single = true; return b; },
    then: (resolve) => resolve(run()),
  };
  return b;
}

jest.unstable_mockModule('../../src/supabase/supabaseClient.js', () => ({
  supabaseAdmin: { from: (t) => builder(t) },
  supabase: { from: (t) => builder(t) },
}));
const { updateClient } = await import('../../src/controllers/clientsController.js');
const flush = () => new Promise((r) => setImmediate(r));

beforeEach(reset);

describe('updateClient — Último evento', () => {
  it('evento novo: cria o evento, registra presença e anota no histórico', async () => {
    await updateClient(CID, { last_event: 'Villa Gávea' }, { id: 'u1', email: 'op@crm.com' });
    await flush();
    expect(db.events.map((e) => e.name)).toContain('Villa Gávea');
    expect(db.client_events).toHaveLength(1);
    expect(db.client_events[0]).toMatchObject({ client_id: CID });
    expect(db.audit_logs[0].new_values).toMatchObject({ last_event: 'Villa Gávea' });
  });

  it('evento existente (maiúsculas diferentes) é reaproveitado', async () => {
    await updateClient(CID, { last_event: 'parque' });
    expect(db.events).toHaveLength(1);
    expect(db.client_events[0].event_id).toBe('44444444-4444-4444-4444-444444444444');
  });

  it('não duplica se já é o último evento do cliente', async () => {
    db.client_events.push({ id: 'ce1', client_id: CID, event_id: '44444444-4444-4444-4444-444444444444', attended_at: '2026-11-01' });
    await updateClient(CID, { last_event: 'Parque' });
    expect(db.client_events).toHaveLength(1);
  });

  it('null / vazio não faz nada (não apaga histórico)', async () => {
    db.client_events.push({ id: 'ce1', client_id: CID, event_id: '44444444-4444-4444-4444-444444444444', attended_at: '2026-11-01' });
    await updateClient(CID, { last_event: null });
    await updateClient(CID, { last_event: '   ' });
    expect(db.client_events).toHaveLength(1);
  });
});

describe('updateClient — Outro gênero', () => {
  it('sozinho: cria o gênero e adiciona ao cliente sem mexer nos outros', async () => {
    db.client_music_genres.push({ client_id: CID, genre_id: '22222222-2222-2222-2222-222222222222' });
    await updateClient(CID, { music_genre_other: 'Forró' }, { id: 'u1' });
    await flush();
    const novo = db.music_genres.find((g) => g.name === 'Forró');
    expect(novo).toBeTruthy();
    expect(db.client_music_genres.map((l) => l.genre_id).sort()).toEqual(['22222222-2222-2222-2222-222222222222', novo.id].sort());
    expect(db.audit_logs[0].new_values).toMatchObject({ genre_added: 'Forró' });
  });

  it('não duplica vínculo que já existe', async () => {
    db.client_music_genres.push({ client_id: CID, genre_id: '22222222-2222-2222-2222-222222222222' });
    await updateClient(CID, { music_genre_other: 'funk' });
    expect(db.client_music_genres).toHaveLength(1);
  });

  it('junto com a seleção de gêneros: entra na lista que substitui', async () => {
    db.client_music_genres.push({ client_id: CID, genre_id: '33333333-3333-3333-3333-333333333333' });
    await updateClient(CID, { music_genres: ['22222222-2222-2222-2222-222222222222'], music_genre_other: 'Samba' });
    const samba = db.music_genres.find((g) => g.name === 'Samba');
    expect(db.client_music_genres.map((l) => l.genre_id).sort()).toEqual(['22222222-2222-2222-2222-222222222222', samba.id].sort());
  });

  it('null não faz nada', async () => {
    db.client_music_genres.push({ client_id: CID, genre_id: '22222222-2222-2222-2222-222222222222' });
    await updateClient(CID, { music_genre_other: null });
    expect(db.client_music_genres).toHaveLength(1);
    expect(db.music_genres).toHaveLength(1);
  });
});
