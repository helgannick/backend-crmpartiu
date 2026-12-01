import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import request from 'supertest';

// POST /public/register — caixa de consentimento (LGPD) e Instagram.
let db;
let consentFails = false;
let uid = 0;

function builder(table) {
  const q = { filters: [], op: 'select', payload: null, single: false };
  const rows = () => db[table].filter((r) => q.filters.every(([k, v]) => String(r[k]).toLowerCase() === String(v).toLowerCase()));
  const run = () => {
    if (q.op === 'insert') {
      if (table === 'contact_consents' && consentFails) return { data: null, error: { code: 'PGRST205', message: 'not found' } };
      const inserted = [].concat(q.payload).map((r) => ({ id: r.id ?? `${table}-${++uid}`, ...r }));
      db[table].push(...inserted);
      return { data: q.single ? inserted[0] : inserted, error: null };
    }
    const data = rows();
    return { data: q.single ? (data[0] ?? null) : data, error: null };
  };
  const b = {
    select: () => b, insert: (p) => { q.op = 'insert'; q.payload = p; return b; },
    eq: (k, v) => { q.filters.push([k, v]); return b; }, ilike: (k, v) => { q.filters.push([k, v]); return b; },
    maybeSingle: () => { q.single = true; return b; }, single: () => { q.single = true; return b; },
    then: (resolve) => resolve(run()),
  };
  return b;
}

jest.unstable_mockModule('../../src/supabase/supabaseClient.js', () => ({
  createAuthClient: () => ({ auth: {} }),
  supabase: { auth: { getUser: jest.fn() }, from: (t) => builder(t) },
  supabaseAdmin: { auth: { getUser: jest.fn() }, from: (t) => builder(t) },
}));

const { default: app } = await import('../../src/app.js');
const { CONSENT_TEXTS } = await import('../../src/services/consentService.js');
const VERSION = 'cadastro-2026-12-v1';

const base = (over = {}) => ({
  name: 'Ana Teste', email: `ana${++uid}@x.com`, city: 'Rio de Janeiro', phone: '21999990000',
  birth_date: '1990-05-10', bought_with_partiu: false, music_genres: [], ...over,
});
const send = (body) => request(app).post('/public/register').set('X-Forwarded-For', `10.0.0.${uid % 250}`).send(body);

beforeEach(() => {
  consentFails = false;
  db = { clients: [], music_genres: [], events: [], client_music_genres: [], client_events: [], contact_consents: [], audit_logs: [] };
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('cadastro público — consentimento de WhatsApp', () => {
  it('caixa marcada: registra opt-in com o texto oficial da versão', async () => {
    const res = await send(base({ marketing_consent: true, consent_version: VERSION }));
    expect(res.status).toBe(201);
    expect(res.body.consent_recorded).toBe(true);
    expect(db.contact_consents).toHaveLength(1);
    expect(db.contact_consents[0]).toMatchObject({
      client_id: db.clients[0].id, channel: 'whatsapp', status: 'opted_in',
      source: 'cadastro_publico', text_version: VERSION, consent_text: CONSENT_TEXTS[VERSION],
    });
  });

  it('caixa desmarcada (padrão): nada é registrado', async () => {
    const res = await send(base({ marketing_consent: false, consent_version: VERSION }));
    expect(res.status).toBe(201);
    expect(res.body.consent_recorded).toBe(false);
    expect(db.contact_consents).toHaveLength(0);
  });

  it('versão de texto desconhecida: cadastra, mas não registra consentimento', async () => {
    const res = await send(base({ marketing_consent: true, consent_version: 'inventada' }));
    expect(res.status).toBe(201);
    expect(res.body.consent_recorded).toBe(false);
    expect(db.contact_consents).toHaveLength(0);
  });

  it('tabela ainda não criada (010 não aplicada): o cadastro continua funcionando', async () => {
    consentFails = true;
    const res = await send(base({ marketing_consent: true, consent_version: VERSION }));
    expect(res.status).toBe(201);
    expect(res.body.consent_recorded).toBe(false);
    expect(db.clients).toHaveLength(1);
  });

  it('marketing_consent precisa ser booleano', async () => {
    const res = await send(base({ marketing_consent: 'sim' }));
    expect(res.status).toBe(400);
    expect(db.clients).toHaveLength(0);
  });
});

describe('cadastro público — Instagram', () => {
  it('agora é salvo (antes era descartado)', async () => {
    const res = await send(base({ instagram: '  @ana.teste ' }));
    expect(res.status).toBe(201);
    expect(db.clients[0].instagram).toBe('@ana.teste');
  });
});
