import { describe, it, expect } from '@jest/globals';
import { clientUpdateSchema } from '../../src/schemas/clientSchema.js';

const ok = (body) => clientUpdateSchema.safeParse(body).success;

describe('clientUpdateSchema (edição de cliente)', () => {
  it('aceita null nos campos limpáveis — o erro "expected string, received null"', () => {
    expect(ok({
      music_genre_other: null, lead_source: null, favorite_event: null, last_event: null,
      gender: null, birth_date: null, phone: null, city: null,
    })).toBe(true);
  });

  it('aceita envio só do campo alterado (o resto ausente)', () => {
    expect(ok({ city: 'Niterói' })).toBe(true);
    expect(ok({})).toBe(true);
  });

  it('continua validando o que foi enviado', () => {
    expect(ok({ phone: '(21) 99999-0000' })).toBe(false);
    expect(ok({ phone: '21999990000' })).toBe(true);
    expect(ok({ email: 'nao-e-email' })).toBe(false);
    expect(ok({ gender: 'Qualquer' })).toBe(false);
    expect(ok({ birth_date: '2999-01-01' })).toBe(false);
  });

  it('nome e email não podem ser apagados (null recusado)', () => {
    expect(ok({ name: null })).toBe(false);
    expect(ok({ email: null })).toBe(false);
  });
});
