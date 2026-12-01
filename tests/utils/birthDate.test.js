import { describe, it, expect } from '@jest/globals';
import { birthMonthOrFilter, birthDayDates } from '../../src/utils/birthDate.js';

describe('birthMonthOrFilter', () => {
  it('gera um intervalo [dia 1, dia 1 do mês seguinte) por ano', () => {
    const f = birthMonthOrFilter(11, 1901);
    expect(f).toBe(
      'and(birth_date.gte.1900-11-01,birth_date.lt.1900-12-01),' +
      'and(birth_date.gte.1901-11-01,birth_date.lt.1901-12-01)'
    );
  });

  it('inclui anos extras, com 4 dígitos', () => {
    expect(birthMonthOrFilter(11, 1900, [999])).toBe(
      'and(birth_date.gte.0999-11-01,birth_date.lt.0999-12-01),' +
      'and(birth_date.gte.1900-11-01,birth_date.lt.1900-12-01)'
    );
  });

  it('dezembro termina em 1º de janeiro do ano seguinte', () => {
    expect(birthMonthOrFilter(12, 1900)).toBe('and(birth_date.gte.1900-12-01,birth_date.lt.1901-01-01)');
  });
});

describe('birthDayDates', () => {
  it('lista a data em cada ano', () => {
    expect(birthDayDates(12, 7, 1902)).toEqual(['1900-12-07', '1901-12-07', '1902-12-07']);
  });

  it('29/02 só existe em ano bissexto (1900 não é)', () => {
    expect(birthDayDates(2, 29, 1908)).toEqual(['1904-02-29', '1908-02-29']);
  });

  it('inclui anos digitados errado que existem na base', () => {
    expect(birthDayDates(11, 17, 1900, [2063, 1196])).toEqual(['1196-11-17', '1900-11-17', '2063-11-17']);
  });
});

describe('safeBirthOutlierYears', () => {
  it('não derruba quem chama quando o banco dá timeout', async () => {
    const { jest } = await import('@jest/globals');
    jest.resetModules();
    jest.unstable_mockModule('../../src/supabase/supabaseClient.js', () => {
      const fail = { select: () => fail, is: () => fail, lt: () => fail, gt: () => fail, order: () => fail,
        limit: () => Promise.resolve({ data: null, error: new Error('canceling statement due to statement timeout') }) };
      return { supabaseAdmin: { from: () => fail } };
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { safeBirthOutlierYears } = await import('../../src/utils/birthDate.js');
    await expect(safeBirthOutlierYears()).resolves.toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
