import { describe, it, expect, jest, beforeEach, afterAll } from '@jest/globals';
import request from 'supertest';

// Proteção do webhook da Evolution (WHATSAPP_WEBHOOK_SECRET).
const from = jest.fn(() => {
  const b = { update: () => b, eq: () => b, neq: () => b, then: (r) => r({ error: null }) };
  return b;
});
jest.unstable_mockModule('../../src/supabase/supabaseClient.js', () => ({
  createAuthClient: () => ({ auth: {} }),
  supabase: { auth: { getUser: jest.fn() } },
  supabaseAdmin: { auth: { getUser: jest.fn() }, from },
}));
const handleIncoming = jest.fn();
jest.unstable_mockModule('../../src/services/birthdayService.js', () => ({ birthdayService: { handleIncomingMessage: handleIncoming } }));

const { default: app } = await import('../../src/app.js');
const SECRET = 'a'.repeat(40);
const statusEvent = { event: 'messages.update', data: [{ key: { id: 'msg-1' }, update: { status: 3 } }] };
const hook = (q = '') => request(app).post(`/api/webhooks/whatsapp${q}`).send(statusEvent);

const original = process.env.WHATSAPP_WEBHOOK_SECRET;
beforeEach(() => {
  from.mockClear();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterAll(() => { process.env.WHATSAPP_WEBHOOK_SECRET = original; });

describe('webhook sem segredo configurado (seguro por padrão)', () => {
  beforeEach(() => { jest.spyOn(console, 'error').mockImplementation(() => {}); });

  it('recusa (401) e não toca no banco', async () => {
    delete process.env.WHATSAPP_WEBHOOK_SECRET;
    const res = await hook();
    expect(res.status).toBe(401);
    expect(res.body.reason).toBe('webhook_not_configured');
    expect(from).not.toHaveBeenCalled();
  });

  it('recusa mesmo se a chamada mandar algum token', async () => {
    delete process.env.WHATSAPP_WEBHOOK_SECRET;
    const res = await hook('?token=qualquer');
    expect(res.status).toBe(401);
    expect(from).not.toHaveBeenCalled();
  });

  it('variável vazia conta como ausente', async () => {
    process.env.WHATSAPP_WEBHOOK_SECRET = '';
    expect((await hook()).status).toBe(401);
  });
});

describe('webhook com segredo configurado', () => {
  beforeEach(() => { process.env.WHATSAPP_WEBHOOK_SECRET = SECRET; });

  it('sem segredo → 401 e não toca no banco', async () => {
    const res = await hook();
    expect(res.status).toBe(401);
    expect(from).not.toHaveBeenCalled();
  });

  it('segredo errado → 401', async () => {
    const res = await hook().set('x-webhook-secret', 'b'.repeat(40));
    expect(res.status).toBe(401);
    expect(from).not.toHaveBeenCalled();
  });

  it('segredo de tamanho diferente → 401 (sem erro)', async () => {
    expect((await hook('?token=curto')).status).toBe(401);
  });

  it('segredo certo no header → processa', async () => {
    const res = await request(app).post('/api/webhooks/whatsapp').set('x-webhook-secret', SECRET).send(statusEvent);
    expect(res.status).toBe(200);
    expect(from).toHaveBeenCalled();
  });

  it('segredo certo em ?token= → processa', async () => {
    const res = await hook(`?token=${SECRET}`);
    expect(res.status).toBe(200);
    expect(from).toHaveBeenCalled();
  });

  it('mesmo autenticado, envio suspenso: mensagem recebida não dispara resposta', async () => {
    const res = await request(app).post('/api/webhooks/whatsapp').set('x-webhook-secret', SECRET).send({
      event: 'messages.upsert',
      data: { key: { fromMe: false, remoteJid: '5521999999999@s.whatsapp.net' }, message: { conversation: 'oi' } },
    });
    expect(res.status).toBe(200);
    expect(handleIncoming).not.toHaveBeenCalled();
  });
});
