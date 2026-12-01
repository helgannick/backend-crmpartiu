import { supabaseAdmin } from '../supabase/supabaseClient.js';

// Histórico de atividades (tabela audit_logs, migration 006 revisada).
//
// Minimização de dados pessoais (LGPD), decidida em 2026-12-01: o histórico NÃO guarda o
// cadastro completo — o cadastro já está em `clients` (inclusive os excluídos, que são
// soft delete). Guarda só o necessário para entender o que aconteceu:
//   INSERT  → { name }            (restauração: { restored: true })
//   UPDATE  → só os campos simples que mudaram, antes/depois (ex.: { phone: "…" })
//   DELETE  → { name }
// Limitação conhecida: mudanças em tabelas ligadas (gêneros musicais, eventos) não entram no
// detalhe do UPDATE — só colunas próprias de `clients`.
const IGNORED = new Set(['id', 'created_at', 'updated_at']);
const isScalar = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
const pickName = (row) => (row?.name ? { name: row.name } : null);

export function changedFields(oldRow, newRow) {
  const before = {};
  const after = {};
  for (const key of Object.keys(oldRow || {})) {
    if (IGNORED.has(key) || !newRow || !(key in newRow)) continue;
    const a = oldRow[key];
    const b = newRow[key];
    if (!isScalar(a) || !isScalar(b) || a === b) continue;
    before[key] = a;
    after[key] = b;
  }
  return { before, after };
}

export function minimizeAuditValues(action, oldValues, newValues) {
  if (action === 'UPDATE') {
    const { before, after } = changedFields(oldValues, newValues);
    return { oldValues: before, newValues: after };
  }
  if (action === 'INSERT') {
    return { oldValues: null, newValues: newValues?.restored ? { restored: true } : pickName(newValues) };
  }
  if (action === 'DELETE') return { oldValues: pickName(oldValues), newValues: null };
  return { oldValues, newValues };
}

export function logAction({ tableName, recordId, action, oldValues = null, newValues = null, user = {} }) {
  const minimized = tableName === 'clients'
    ? minimizeAuditValues(action, oldValues, newValues)
    : { oldValues, newValues };

  // Fire-and-forget: falha no audit log nunca quebra a operação principal
  supabaseAdmin.from('audit_logs').insert({
    table_name:  tableName,
    record_id:   recordId,
    action,
    old_values:  minimized.oldValues,
    new_values:  minimized.newValues,
    user_id:     user?.id    ?? null,
    user_email:  user?.email ?? null,
  }).then(({ error }) => {
    if (error) console.error('[audit] failed to log:', error.message);
  });
}
