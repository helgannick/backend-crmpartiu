import { supabaseAdmin } from '../../supabase/supabaseClient.js';
import { normalizePhone } from '../../utils/phone.js';

// Opt-out: vale para TODAS as campanhas, por número (regras do dono, 2026-12-01).
// Grava (1) evento opted_out em contact_consents — histórico de consentimento — e
// (2) supressão opt_out em whatsapp_suppressions — bloqueio global. A elegibilidade checa os dois.
export const OPT_OUT_VERSION = 'opt-out-v1';

// Palavras que, sozinhas na mensagem, contam como pedido de descadastro.
const OPT_OUT_WORDS = ['sair', 'parar', 'pare', 'stop', 'cancelar', 'descadastrar', 'remover', 'nao quero'];

export function isOptOutMessage(text) {
  if (!text) return false;
  const t = String(text)
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return OPT_OUT_WORDS.includes(t);
}

/**
 * Registra o descadastro de um número. `source`: resposta_sair | crm | outro.
 * Retorna { recorded, phoneNormalized } ou lança (falha aqui NÃO pode ser silenciosa: o
 * chamador precisa saber que o opt-out não foi gravado).
 */
export async function recordOptOut({ phone, clientId = null, source, note = null, createdBy = null }) {
  const phoneNormalized = normalizePhone(phone);
  if (!phoneNormalized) throw Object.assign(new Error('Telefone inválido para opt-out'), { code: 'INVALID_PHONE' });

  const description = `Pedido de descadastro de mensagens de WhatsApp (origem: ${source}).`;
  const c = await supabaseAdmin.from('contact_consents').insert({
    client_id: clientId,
    phone_normalized: phoneNormalized,
    channel: 'whatsapp',
    status: 'opted_out',
    source,
    text_version: OPT_OUT_VERSION,
    consent_text: description,
  });
  if (c.error) throw c.error;

  const s = await supabaseAdmin.from('whatsapp_suppressions').insert({
    phone_normalized: phoneNormalized,
    reason: 'opt_out',
    source,
    note,
    created_by: createdBy,
  });
  if (s.error) throw s.error;

  return { recorded: true, phoneNormalized };
}
