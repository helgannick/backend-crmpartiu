import { timingSafeEqual } from 'node:crypto';

// Autenticação do webhook da Evolution API (POST /api/webhooks/whatsapp).
// SEGURO POR PADRÃO (decisão do dono, 2026-12-01): sem autenticação válida, NENHUM evento é aceito.
//
// - WHATSAPP_WEBHOOK_SECRET definido → exige o mesmo valor no header `x-webhook-secret`
//   (preferível: não aparece em logs de URL) ou em `?token=`; comparação em tempo constante.
// - Variável ausente → recusa TUDO (401) e loga erro. Configuração: ver CLAUDE.md
//   ("Webhook da Evolution").
// A variável é lida a cada requisição, para valer assim que for criada.
const LOG_EVERY_MS = 60 * 1000; // no máximo 1 log por minuto por motivo (evita inundar o log)
const lastLog = {};
function logThrottled(key, fn, msg) {
  const now = Date.now();
  if ((lastLog[key] ?? 0) + LOG_EVERY_MS > now) return;
  lastLog[key] = now;
  fn(msg);
}

export function webhookAuth(req, res, next) {
  const secret = process.env.WHATSAPP_WEBHOOK_SECRET;

  if (!secret) {
    logThrottled('missing', console.error,
      '[webhook] WHATSAPP_WEBHOOK_SECRET não configurado — eventos RECUSADOS (seguro por padrão)');
    return res.status(401).json({ received: false, reason: 'webhook_not_configured' });
  }
  if (secret.length < 32) {
    logThrottled('short', console.warn, '[webhook] WHATSAPP_WEBHOOK_SECRET curto — use pelo menos 32 caracteres aleatórios');
  }

  const given = String(req.get('x-webhook-secret') ?? req.query.token ?? '');
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    logThrottled('invalid', console.warn, '[webhook] chamada recusada: segredo ausente ou inválido');
    return res.status(401).json({ received: false });
  }
  return next();
}
