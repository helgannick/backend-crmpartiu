import { describe, it, expect } from '@jest/globals';
import { normalizePhone, phoneKind } from '../../src/utils/phone.js';

describe('normalizePhone', () => {
  it.each([
    ['21999990000', '5521999990000'],
    ['(21) 99999-0000', '5521999990000'],
    ['+55 21 99999-0000', '5521999990000'],
    ['5521999990000', '5521999990000'],
    ['2133334444', '552133334444'],
    ['552133334444', '552133334444'],
  ])('%s → %s', (raw, expected) => expect(normalizePhone(raw)).toBe(expected));

  it.each([
    [null], [undefined], [''], ['123'], ['219999900001234'], ['00999990000'],
    ['21899990000'], // 11 dígitos sem o 9 de celular
    ['1099990000'],  // DDD 10 não existe
  ])('inválido: %s → null', (raw) => expect(normalizePhone(raw)).toBeNull());

  it('classifica celular e fixo/celular antigo', () => {
    expect(phoneKind('21999990000')).toBe('mobile');
    expect(phoneKind('2133334444')).toBe('landline_or_old_mobile');
    expect(phoneKind('123')).toBeNull();
  });
});
