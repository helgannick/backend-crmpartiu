// Telefone normalizado — chave de deduplicação, consentimento e supressão da Central de
// Campanhas (regras do dono, 2026-12-01). NUNCA altera o telefone original da base: é
// calculado na hora (montagem da fila, registro de consentimento, opt-out).
//
// Formato: "55" + DDD + número, só dígitos (ex.: 5521999990000).
//   - aceita formatação: "(21) 99999-0000", "+55 21 99999-0000", "021999990000"? (não: zero de
//     tronco não é tratado — vira inválido)
//   - 10 dígitos (fixo ou celular antigo sem o 9) são válidos; `kind` diz qual parece ser
//   - fora de 10/11 dígitos (após tirar o 55) → null (inválido; ignorado na fila)

const DDD_MIN = 11;
const DDD_MAX = 99;

export function normalizePhone(raw) {
  if (raw === null || raw === undefined) return null;
  let d = String(raw).replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return null;
  const ddd = Number(d.slice(0, 2));
  if (ddd < DDD_MIN || ddd > DDD_MAX) return null;
  if (d.length === 11 && d[2] !== '9') return null; // celular com 11 dígitos começa com 9
  return `55${d}`;
}

/** 'mobile' (11 dígitos), 'landline_or_old_mobile' (10 dígitos) ou null se inválido. */
export function phoneKind(raw) {
  const n = normalizePhone(raw);
  if (!n) return null;
  return n.length === 13 ? 'mobile' : 'landline_or_old_mobile';
}
