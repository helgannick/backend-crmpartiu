import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { memo, clearMemo } from '../../src/utils/memo.js';

describe('memo', () => {
  beforeEach(() => clearMemo());

  it('reaproveita o resultado dentro do TTL', async () => {
    const fn = jest.fn().mockResolvedValue(42);
    expect(await memo('k', 1000, fn)).toBe(42);
    expect(await memo('k', 1000, fn)).toBe(42);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('não guarda erro em cache', async () => {
    const fn = jest.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(1);
    await expect(memo('e', 1000, fn)).rejects.toThrow('x');
    expect(await memo('e', 1000, fn)).toBe(1);
  });
});
