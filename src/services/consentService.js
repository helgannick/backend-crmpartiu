import { supabaseAdmin } from '../supabase/supabaseClient.js';

// Consentimento de contato (LGPD) — tabela contact_consents (migration 010).
// Cada versão guarda o TEXTO EXATO exibido ao contato: é a prova do que ele aceitou.
// Ao mudar o texto da caixa no cadastro público, criar uma NOVA versão aqui (nunca editar
// uma existente) e atualizar o front (src/lib/consent.ts) com a mesma versão e texto.
export const CONSENT_TEXTS = {
  'cadastro-2026-12-v1':
    'Quero receber novidades, eventos e ofertas da Partiu Pra Boa pelo WhatsApp. Posso cancelar quando quiser.',
};

/**
 * Registra um evento de consentimento. Nunca lança: falha no registro não pode derrubar o
 * cadastro — devolve { recorded, reason } e loga.
 */
export async function recordConsent({ clientId, channel = 'whatsapp', status = 'opted_in', source, version }) {
  const text = CONSENT_TEXTS[version];
  if (!text) {
    console.error(`[consent] versão de texto desconhecida: "${version}" — consentimento NÃO registrado`);
    return { recorded: false, reason: 'unknown_version' };
  }
  const { error } = await supabaseAdmin.from('contact_consents').insert({
    client_id: clientId,
    channel,
    status,
    source,
    text_version: version,
    consent_text: text,
  });
  if (error) {
    console.error('[consent] falha ao registrar consentimento:', error.code || error.message);
    return { recorded: false, reason: error.code || 'error' };
  }
  return { recorded: true };
}
