import { timingSafeEqual } from 'node:crypto';

// Autenticação do webhook da Evolution API (POST /api/webhooks/whatsapp).
//
// Com WHATSAPP_WEBHOOK_SECRET definido, a chamada precisa trazer o mesmo valor no header
// `x-webhook-secret` (preferível: não aparece em logs de URL) ou em `?token=`.
// Sem a variável, o webhook segue aberto (comportamento antigo) e loga um aviso — ativar é
// decisão do dono: criar a variável no Render e configurar o mesmo valor na Evolution.
// Lida a cada requisição (não no import), para valer assim que a variável existir.
let warnedMissing = false;
let warnedShort = false;

export function webhookAuth(req, res, next) {
  const secret = process.env.WHATSAPP_WEBHOOK_SECRET;

  if (!secret) {
    if (!warnedMissing) {
      console.warn('[webhook] WHATSAPP_WEBHOOK_SECRET não configurado — webhook SEM autenticação');
      warnedMissing = true;
    }
    return next();
  }
  if (secret.length < 32 && !warnedShort) {
    console.warn('[webhook] WHATSAPP_WEBHOOK_SECRET curto — use pelo menos 32 caracteres aleatórios');
    warnedShort = true;
  }

  const given = String(req.get('x-webhook-secret') ?? req.query.token ?? '');
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    console.warn('[webhook] chamada recusada: segredo ausente ou inválido');
    return res.status(401).json({ received: false });
  }
  return next();
}
