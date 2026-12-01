import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import request from 'supertest';

// Envio de WhatsApp suspenso (src/config/whatsapp.js): nenhum caminho pode disparar mensagem.
process.env.CRON_SECRET = 'test-cron-key';

const mockGetUser = jest.fn();
const mockFrom = jest.fn(() => { throw new Error('banco não deveria ser tocado'); });
jest.unstable_mockModule('../../src/supabase/supabaseClient.js', () => ({
  createAuthClient: () => ({ auth: {} }),
  supabase: { auth: { getUser: mockGetUser } },
  supabaseAdmin: { auth: { getUser: mockGetUser }, from: mockFrom },
}));

const jobs = {
  runPreBirthdayJob: jest.fn(),
  runBirthdayJob: jest.fn(),
  expireStaleReplies: jest.fn(),
  handleIncomingMessage: jest.fn(),
  sendOpenerAndSavePending: jest.fn(),
};
jest.unstable_mockModule('../../src/services/birthdayService.js', () => ({ birthdayService: jobs }));

const axiosPost = jest.fn();
jest.unstable_mockModule('axios', () => ({
  default: { create: () => ({ post: axiosPost, get: jest.fn() }) },
}));

const { default: app } = await import('../../src/app.js');
const { evolutionService } = await import('../../src/services/evolutionService.js');

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({
    data: { user: { id: 'u1', email: 'a@b.com', user_metadata: {} } }, error: null,
  });
});

const noJobRan = () => {
  for (const fn of Object.values(jobs)) expect(fn).not.toHaveBeenCalled();
  expect(axiosPost).not.toHaveBeenCalled();
};

describe('WhatsApp suspenso', () => {
  it('cron diário responde 200 e não executa nada', async () => {
    const res = await request(app).post('/api/birthday/cron?key=test-cron-key');
    expect(res.status).toBe(200);
    expect(res.body.suspended).toBe(true);
    noJobRan();
  });

  it.each(['/api/birthday/run', '/api/birthday/run/d7', '/api/birthday/run/d0'])(
    '%s responde 423 e não executa nada', async (path) => {
      const res = await request(app).post(path).set('Authorization', 'Bearer t');
      expect(res.status).toBe(423);
      noJobRan();
    });

  it('rota de teste D-7 responde 423', async () => {
    const res = await request(app).post('/api/birthday/test/d7?key=test-cron-key').send({ phone: '21999999999' });
    expect(res.status).toBe(423);
    noJobRan();
  });

  it('send-test responde 423', async () => {
    const res = await request(app).post('/api/whatsapp/send-test')
      .set('Authorization', 'Bearer t').send({ phone: '21999999999', message: 'oi' });
    expect(res.status).toBe(423);
    noJobRan();
  });

  it('webhook recebe mensagem mas não responde automaticamente', async () => {
    process.env.WHATSAPP_WEBHOOK_SECRET = 'w'.repeat(40); // webhook é seguro por padrão
    const res = await request(app).post('/api/webhooks/whatsapp').set('x-webhook-secret', 'w'.repeat(40)).send({
      event: 'messages.upsert',
      data: { key: { fromMe: false, remoteJid: '5521999999999@s.whatsapp.net' }, message: { conversation: 'sim' } },
    });
    expect(res.status).toBe(200);
    noJobRan();
  });

  it('sendText é bloqueado na origem, sem chamada HTTP', async () => {
    const r = await evolutionService.sendText('21999999999', 'oi');
    expect(r).toMatchObject({ success: false, suspended: true });
    expect(axiosPost).not.toHaveBeenCalled();
  });
});
