import { Router } from 'express';
import { supabaseAdmin } from '../supabase/supabaseClient.js';
import { chunk } from '../utils/fetchAll.js';

const router = Router();

const isUUID = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v));
const ACTIONS = new Set(['INSERT', 'UPDATE', 'DELETE']);

// Tabela audit_logs inexistente (migration 006 não aplicada / revertida) → 503 com código
// próprio, para o front mostrar "histórico ainda não ativado" em vez de erro genérico.
const TABLE_MISSING = new Set(['PGRST205', '42P01']);
function sendError(res, err) {
  if (TABLE_MISSING.has(err?.code)) {
    return res.status(503).json({ code: 'AUDIT_UNAVAILABLE', message: 'Histórico de atividades ainda não ativado' });
  }
  return res.status(500).json({ message: err?.message || 'Erro ao consultar o histórico' });
}

// Acrescenta o nome do cliente (inclusive excluídos) a cada registro de `clients`.
// O histórico guarda só o mínimo (ver auditService.js) — o nome vem da tabela de clientes.
async function withClientNames(rows) {
  const ids = [...new Set(rows.filter((r) => r.table_name === 'clients' && r.record_id).map((r) => r.record_id))];
  const names = new Map();
  for (const part of chunk(ids, 200)) {
    const { data, error } = await supabaseAdmin.from('clients').select('id, name, deleted_at').in('id', part);
    if (error) throw error;
    data.forEach((c) => names.set(c.id, c));
  }
  return rows.map((r) => {
    const c = names.get(r.record_id);
    return { ...r, record_name: c?.name ?? r.new_values?.name ?? r.old_values?.name ?? null, record_deleted: !!c?.deleted_at };
  });
}

// GET /audit/clients/:id/history — histórico de um cliente (até 100, mais recente primeiro)
router.get('/clients/:id/history', async (req, res) => {
  if (!isUUID(req.params.id)) return res.status(400).json({ message: 'id inválido' });
  try {
    const { data, error } = await supabaseAdmin
      .from('audit_logs')
      .select('*')
      .eq('table_name', 'clients')
      .eq('record_id', req.params.id)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(100);

    if (error) throw error;
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

// GET /audit/logs?page=&limit=&table=&action= — atividades gerais, paginadas (limit máx. 100)
// → { total, page, limit, data: [... , record_name, record_deleted] }
router.get('/logs', async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(Math.max(1, Number(req.query.limit) || 50), 100);
  const { table, user_id, action } = req.query;
  if (action && !ACTIONS.has(action)) return res.status(400).json({ message: 'action inválida' });
  if (user_id && !isUUID(user_id)) return res.status(400).json({ message: 'user_id inválido' });

  try {
    const offset = (page - 1) * limit;
    let query = supabaseAdmin
      .from('audit_logs')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + limit - 1);

    if (table)   query = query.eq('table_name', String(table));
    if (user_id) query = query.eq('user_id', user_id);
    if (action)  query = query.eq('action', action);

    const { data, count, error } = await query;
    if (error) throw error;

    res.json({ total: count ?? 0, page, limit, data: await withClientNames(data || []) });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
