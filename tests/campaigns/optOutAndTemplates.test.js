import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const inserted = { contact_consents: [], whatsapp_suppressions: [] };
let failTable = null;
jest.unstable_mockModule('../../src/supabase/supabaseClient.js', () => ({
  supabaseAdmin: {
    from: (t) => ({
      insert: (row) => {
        if (t === failTable) return Promise.resolve({ error: { code: '42501', message: 'denied' } });
        inserted[t].push(row);
        return Promise.resolve({ error: null });
      },
    }),
  },
}));
const { isOptOutMessage, recordOptOut } = await import('../../src/services/campaigns/optOut.js');
const { validateTemplate, renderTemplate, templateVariables } = await import('../../src/services/campaigns/templates.js');

beforeEach(() => { inserted.contact_consents = []; inserted.whatsapp_suppressions = []; failTable = null; });

describe('isOptOutMessage', () => {
  it.each(['SAIR', 'sair', ' Sair! ', 'PARAR', 'stop', 'Cancelar', 'não quero', 'Descadastrar'])('"%s" é opt-out', (t) => {
    expect(isOptOutMessage(t)).toBe(true);
  });
  it.each(['Quero sair hoje à noite', 'oi', '', null, 'sair cedo', 'vou parar aí'])('"%s" NÃO é opt-out (frase, não comando)', (t) => {
    expect(isOptOutMessage(t)).toBe(false);
  });
});

describe('recordOptOut', () => {
  it('grava evento de consentimento E supressão global, pelo número normalizado', async () => {
    const r = await recordOptOut({ phone: '(21) 99999-0000', source: 'resposta_sair' });
    expect(r).toEqual({ recorded: true, phoneNormalized: '5521999990000' });
    expect(inserted.contact_consents[0]).toMatchObject({ phone_normalized: '5521999990000', status: 'opted_out', client_id: null });
    expect(inserted.whatsapp_suppressions[0]).toMatchObject({ phone_normalized: '5521999990000', reason: 'opt_out' });
  });
  it('telefone inválido → erro (nunca silencioso)', async () => {
    await expect(recordOptOut({ phone: '123', source: 'crm' })).rejects.toMatchObject({ code: 'INVALID_PHONE' });
  });
  it('falha no banco → erro (o chamador precisa saber)', async () => {
    failTable = 'whatsapp_suppressions';
    await expect(recordOptOut({ phone: '21999990000', source: 'crm' })).rejects.toMatchObject({ code: '42501' });
  });
});

describe('modelos de mensagem', () => {
  it('aceita variáveis conhecidas', () => {
    expect(validateTemplate('Oi {{primeiro_nome}}, tudo bem em {{ cidade }}?')).toEqual([]);
    expect(templateVariables('{{nome}} {{cidade}}')).toEqual(['nome', 'cidade']);
  });
  it('recusa variável desconhecida, texto vazio e chaves mal formadas', () => {
    expect(validateTemplate('Oi {{telefone}}')[0]).toContain('{{telefone}}');
    expect(validateTemplate('   ')).toContain('O texto do modelo não pode ficar vazio');
    expect(validateTemplate('Oi {{primeiro_nome}')).toContain('Há chaves {{ }} mal formadas no texto');
    expect(validateTemplate('x'.repeat(4001))).toContain('O texto pode ter no máximo 4000 caracteres');
  });
  it('renderiza com dados do cliente', () => {
    expect(renderTemplate('Oi {{primeiro_nome}}! Bora curtir em {{cidade}}?', { name: 'Ana Maria Silva', city: 'Niterói' }))
      .toBe('Oi Ana! Bora curtir em Niterói?');
  });
  it('valor ausente não deixa buraco feio', () => {
    expect(renderTemplate('Oi {{primeiro_nome}}, novidades!', { name: '' })).toBe('Oi, novidades!');
  });
});
