import { supabaseAdmin } from '../../supabase/supabaseClient.js';
import { chunk } from '../../utils/fetchAll.js';
import { normalizePhone } from '../../utils/phone.js';

// Quem pode receber campanha de marketing pelo WhatsApp — regras do dono (2026-12-01):
//   - Opção A: SÓ com autorização comprovável. Compra, evento ou cadastro antigo NÃO contam.
//   - Consentimento é POR NÚMERO (contact_consents.phone_normalized). Não há herança entre
//     clientes que compartilham telefone: o que vale é o histórico daquele número.
//   - Lista global de supressão por telefone (whatsapp_suppressions):
//       complaint / manual / invalid_number → bloqueio permanente
//       opt_out → bloqueia, salvo novo opt-in posterior (ex.: aceitou de novo no cadastro)
//   - Deve ser chamada IMEDIATAMENTE ANTES de cada envio (não só ao montar a fila).
export const PERMANENT_SUPPRESSIONS = new Set(['complaint', 'manual', 'invalid_number']);

export const INELIGIBLE = {
  INVALID_PHONE: 'telefone_invalido',
  NO_CONSENT: 'sem_consentimento',
  OPTED_OUT: 'opt_out',
  SUPPRESSED: 'suprimido',
};

/** Decide a partir do histórico já carregado (função pura — usada pelos testes). */
export function decideEligibility(phoneNormalized, consents = [], suppressions = []) {
  if (!phoneNormalized) return { eligible: false, reason: INELIGIBLE.INVALID_PHONE };

  if (suppressions.some((s) => PERMANENT_SUPPRESSIONS.has(s.reason))) {
    return { eligible: false, reason: INELIGIBLE.SUPPRESSED };
  }

  const latest = [...consents].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  if (!latest) return { eligible: false, reason: INELIGIBLE.NO_CONSENT };
  if (latest.status !== 'opted_in') return { eligible: false, reason: INELIGIBLE.OPTED_OUT };

  const optOutAfter = suppressions.some(
    (s) => s.reason === 'opt_out' && String(s.created_at) >= String(latest.created_at)
  );
  if (optOutAfter) return { eligible: false, reason: INELIGIBLE.OPTED_OUT };

  return { eligible: true, reason: null, consent: { version: latest.text_version, at: latest.created_at } };
}

/**
 * Verifica vários telefones (formato original ou normalizado). Devolve Map<telefone original,
 * { phoneNormalized, eligible, reason, consent? }>. Lança se o banco falhar — quem envia deve
 * tratar falha como "não enviar".
 */
export async function checkEligibility(rawPhones) {
  const normalized = new Map(rawPhones.map((p) => [p, normalizePhone(p)]));
  const unique = [...new Set([...normalized.values()].filter(Boolean))];

  const consentsByPhone = new Map();
  const suppressionsByPhone = new Map();
  for (const part of chunk(unique, 200)) {
    const [c, s] = await Promise.all([
      supabaseAdmin.from('contact_consents')
        .select('phone_normalized, status, text_version, created_at')
        .eq('channel', 'whatsapp')
        .in('phone_normalized', part),
      supabaseAdmin.from('whatsapp_suppressions')
        .select('phone_normalized, reason, created_at')
        .in('phone_normalized', part),
    ]);
    if (c.error) throw c.error;
    if (s.error) throw s.error;
    c.data.forEach((r) => consentsByPhone.set(r.phone_normalized, [...(consentsByPhone.get(r.phone_normalized) ?? []), r]));
    s.data.forEach((r) => suppressionsByPhone.set(r.phone_normalized, [...(suppressionsByPhone.get(r.phone_normalized) ?? []), r]));
  }

  const result = new Map();
  for (const [raw, n] of normalized) {
    result.set(raw, { phoneNormalized: n, ...decideEligibility(n, consentsByPhone.get(n), suppressionsByPhone.get(n)) });
  }
  return result;
}
