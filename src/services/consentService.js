import { supabaseAdmin } from '../supabase/supabaseClient.js';
import { normalizePhone } from '../utils/phone.js';

// Consentimento de contato (LGPD) — tabela contact_consents (migration 010).
// Cada versão guarda o TEXTO EXATO exibido ao contato: é a prova do que ele aceitou.
// Ao mudar o texto da caixa no cadastro público, criar uma NOVA versão aqui (nunca editar
// uma existente) e atualizar o front (src/lib/consent.ts) com a mesma versão e texto.
export const CONSENT_TEXTS = {
  // v1: no ar de 2026-12-01 ~19h até a v2 (1 aceite, sem telefone — não vale para campanhas)
  'cadastro-2026-12-v1':
    'Quero receber novidades, eventos e ofertas da Partiu Pra Boa pelo WhatsApp. Posso cancelar quando quiser.',
  // v2: texto definido pelo dono em 2026-12-01
  'cadastro-2026-12-v2':
    'Aceito receber novidades, eventos e ofertas da Partiu Pra Boa pelo WhatsApp. Sei que posso cancelar o recebimento a qualquer momento.',
};

// Versão aceita em NOVOS cadastros (o front envia a versão que exibiu; versões antigas
// continuam reconhecidas para não perder um aceite feito com a página antiga em cache).
export const CURRENT_CONSENT_VERSION = 'cadastro-2026-12-v2';

/**
 * Registra um evento de consentimento. Nunca lança: falha no registro não pode derrubar o
 * cadastro — devolve { recorded, reason } e loga.
 */
export async function recordConsent({ clientId = null, phone = null, channel = 'whatsapp', status = 'opted_in', source, version }) {
  const text = CONSENT_TEXTS[version];
  if (!text) {
    console.error(`[consent] versão de texto desconhecida: "${version}" — consentimento NÃO registrado`);
    return { recorded: false, reason: 'unknown_version' };
  }
  // Consentimento vale POR NÚMERO (regra do dono). Telefone inválido → registra sem número
  // (fica como evidência, mas não habilita envio).
  const phoneNormalized = normalizePhone(phone);
  const row = {
    client_id: clientId,
    channel,
    status,
    source,
    text_version: version,
    consent_text: text,
    phone_normalized: phoneNormalized,
  };
  let { error } = await supabaseAdmin.from('contact_consents').insert(row);
  // Migration 011 ainda não aplicada (coluna inexistente): registra sem o telefone e avisa —
  // melhor guardar a prova do aceite do que perdê-la.
  if (error?.code === 'PGRST204') {
    console.warn('[consent] coluna phone_normalized ausente (011 não aplicada) — registrando sem telefone');
    const { phone_normalized: _omit, ...withoutPhone } = row;
    ({ error } = await supabaseAdmin.from('contact_consents').insert(withoutPhone));
  }
  if (error) {
    console.error('[consent] falha ao registrar consentimento:', error.code || error.message);
    return { recorded: false, reason: error.code || 'error' };
  }
  return { recorded: true, phoneNormalized };
}
