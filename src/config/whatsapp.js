// ─────────────────────────────────────────────────────────────────────────────
// ENVIO DE WHATSAPP SUSPENSO — decisão do dono do produto em 2026-11-30.
//
// Todo envio automático (cron de aniversários D-7/D-0, disparos manuais, respostas do
// webhook, rota de teste) fica desligado até existir a Central de Campanhas: um único
// módulo com fila persistente, limites, deduplicação e opt-out
// (ver docs/central-de-campanhas.md na raiz do projeto).
//
// A identificação e listagem de aniversariantes continua funcionando.
//
// É uma constante no código, não variável de ambiente, de propósito: religar exige
// mudança revisada + deploy, e não um clique no painel do Render.
// ─────────────────────────────────────────────────────────────────────────────
export const WHATSAPP_SENDING_ENABLED = false;

export const WHATSAPP_SUSPENDED_MESSAGE =
  'Envios de WhatsApp suspensos até a implantação da Central de Campanhas.';
