import { describe, it, expect, jest } from '@jest/globals';

const tables = { contact_consents: [], whatsapp_suppressions: [] };
function builder(table) {
  const q = { eq: [], in: null };
  const b = {
    select: () => b,
    eq: (k, v) => { q.eq.push([k, v]); return b; },
    in: (k, v) => { q.in = [k, v]; return b; },
    then: (r) => r({ data: tables[table].filter((row) => q.eq.every(([k, v]) => row[k] === v) && (!q.in || q.in[1].includes(row[q.in[0]]))), error: null }),
  };
  return b;
}
jest.unstable_mockModule('../../src/supabase/supabaseClient.js', () => ({ supabaseAdmin: { from: (t) => builder(t) } }));
const { decideEligibility, checkEligibility } = await import('../../src/services/campaigns/eligibility.js');

const P = '5521999990000';
const IN = (at, v = 'cadastro-2026-12-v2') => ({ status: 'opted_in', created_at: at, text_version: v });
const OUT = (at) => ({ status: 'opted_out', created_at: at });
const SUP = (reason, at) => ({ reason, created_at: at });

describe('decideEligibility (opção A — só autorização comprovável)', () => {
  it('sem nenhum consentimento → não elegível (compra/evento/cadastro antigo não contam)', () => {
    expect(decideEligibility(P, [], [])).toMatchObject({ eligible: false, reason: 'sem_consentimento' });
  });
  it('telefone inválido → não elegível', () => {
    expect(decideEligibility(null)).toMatchObject({ eligible: false, reason: 'telefone_invalido' });
  });
  it('opt-in → elegível, com versão e data do aceite', () => {
    expect(decideEligibility(P, [IN('2026-12-01T10:00')])).toMatchObject({ eligible: true, consent: { version: 'cadastro-2026-12-v2' } });
  });
  it('opt-in e depois opt-out → não elegível', () => {
    expect(decideEligibility(P, [IN('2026-12-01'), OUT('2026-12-02')])).toMatchObject({ eligible: false, reason: 'opt_out' });
  });
  it('opt-out e depois novo opt-in explícito → elegível', () => {
    expect(decideEligibility(P, [OUT('2026-12-01'), IN('2026-12-05')], [SUP('opt_out', '2026-12-01')])).toMatchObject({ eligible: true });
  });
  it('supressão opt_out posterior ao opt-in → não elegível (mesmo sem evento de consentimento)', () => {
    expect(decideEligibility(P, [IN('2026-12-01')], [SUP('opt_out', '2026-12-03')])).toMatchObject({ eligible: false, reason: 'opt_out' });
  });
  it.each(['complaint', 'manual', 'invalid_number'])('supressão %s bloqueia SEMPRE, mesmo com opt-in depois', (reason) => {
    expect(decideEligibility(P, [IN('2026-12-10')], [SUP(reason, '2026-12-01')])).toMatchObject({ eligible: false, reason: 'suprimido' });
  });
});

describe('checkEligibility (consulta por número)', () => {
  it('consentimento vale por NÚMERO: cliente que compartilha telefone sem aceite não herda nada', async () => {
    tables.contact_consents = [
      { channel: 'whatsapp', phone_normalized: '5521999990000', status: 'opted_in', created_at: '2026-12-01', text_version: 'v2' },
    ];
    tables.whatsapp_suppressions = [];
    const r = await checkEligibility(['(21) 99999-0000', '21988880000', '123']);
    expect(r.get('(21) 99999-0000')).toMatchObject({ phoneNormalized: '5521999990000', eligible: true });
    expect(r.get('21988880000')).toMatchObject({ eligible: false, reason: 'sem_consentimento' });
    expect(r.get('123')).toMatchObject({ eligible: false, reason: 'telefone_invalido' });
  });

  it('registro v1 sem telefone (o existente em produção) não habilita ninguém', async () => {
    tables.contact_consents = [{ channel: 'whatsapp', phone_normalized: null, status: 'opted_in', created_at: '2026-12-01' }];
    const r = await checkEligibility(['21999990000']);
    expect(r.get('21999990000').eligible).toBe(false);
  });
});
