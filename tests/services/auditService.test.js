import { describe, it, expect, jest } from '@jest/globals';

const inserts = [];
jest.unstable_mockModule('../../src/supabase/supabaseClient.js', () => ({
  supabaseAdmin: { from: () => ({ insert: (row) => { inserts.push(row); return Promise.resolve({ error: null }); } }) },
}));
const { minimizeAuditValues, changedFields, logAction } = await import('../../src/services/auditService.js');

const OLD = { id: 'c1', name: 'Ana', email: 'ana@x.com', phone: '21999990000', city: 'Rio', birth_date: '1990-01-02',
  bought_with_partiu: false, updated_at: '2026-01-01', created_at: '2025-01-01' };

describe('minimização do histórico (LGPD)', () => {
  it('UPDATE guarda só os campos que mudaram', () => {
    const NEW = { ...OLD, phone: '21988887777', updated_at: '2026-12-01', favorite_event: { id: 'e1', name: 'X' }, client_music_genres: [] };
    expect(minimizeAuditValues('UPDATE', OLD, NEW)).toEqual({
      oldValues: { phone: '21999990000' },
      newValues: { phone: '21988887777' },
    });
  });

  it('UPDATE ignora id/created_at/updated_at e objetos aninhados', () => {
    const { before, after } = changedFields(OLD, { ...OLD, updated_at: 'x', created_at: 'y', extra: 1 });
    expect(before).toEqual({});
    expect(after).toEqual({});
  });

  it('UPDATE detecta booleano e valor que virou nulo', () => {
    const r = minimizeAuditValues('UPDATE', OLD, { ...OLD, bought_with_partiu: true, city: null });
    expect(r).toEqual({ oldValues: { bought_with_partiu: false, city: 'Rio' }, newValues: { bought_with_partiu: true, city: null } });
  });

  it('INSERT e DELETE guardam só o nome; restauração mantém a marca', () => {
    expect(minimizeAuditValues('INSERT', null, OLD)).toEqual({ oldValues: null, newValues: { name: 'Ana' } });
    expect(minimizeAuditValues('DELETE', OLD, null)).toEqual({ oldValues: { name: 'Ana' }, newValues: null });
    expect(minimizeAuditValues('INSERT', null, { restored: true })).toEqual({ oldValues: null, newValues: { restored: true } });
  });

  it('logAction de clients grava sem email/telefone do cadastro', () => {
    inserts.length = 0;
    logAction({ tableName: 'clients', recordId: 'c1', action: 'INSERT', newValues: OLD, user: { id: 'u1', email: 'op@crm.com' } });
    expect(inserts[0]).toMatchObject({ table_name: 'clients', action: 'INSERT', new_values: { name: 'Ana' }, user_email: 'op@crm.com' });
    expect(JSON.stringify(inserts[0])).not.toContain('ana@x.com');
    expect(JSON.stringify(inserts[0])).not.toContain('21999990000');
  });
});
