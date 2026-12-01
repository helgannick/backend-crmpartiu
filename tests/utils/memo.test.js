import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { memo, clearMemo } from '../../src/utils/memo.js';

const flush = () => new Promise((r) => setImmediate(r));

describe('memo (stale-while-revalidate)', () => {
  beforeEach(() => {
    clearMemo();
    jest.restoreAllMocks();
  });

  it('reaproveita o resultado dentro do TTL', async () => {
    const fn = jest.fn().mockResolvedValue(42);
    expect(await memo('k', 1000, fn)).toBe(42);
    expect(await memo('k', 1000, fn)).toBe(42);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('chamadas simultâneas sem valor compartilham a mesma execução', async () => {
    let resolve;
    const fn = jest.fn(() => new Promise((r) => { resolve = r; }));
    const a = memo('s', 1000, fn);
    const b = memo('s', 1000, fn);
    resolve('ok');
    expect(await a).toBe('ok');
    expect(await b).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('não guarda erro em cache quando ainda não há valor', async () => {
    const fn = jest.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(1);
    await expect(memo('e', 1000, fn)).rejects.toThrow('x');
    expect(await memo('e', 1000, fn)).toBe(1);
  });

  it('TTL vencido: devolve o valor antigo na hora e atualiza em segundo plano', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(0);
    const fn = jest.fn().mockResolvedValueOnce('v1').mockResolvedValueOnce('v2');
    expect(await memo('w', 1000, fn)).toBe('v1');

    now.mockReturnValue(5000); // venceu
    expect(await memo('w', 1000, fn)).toBe('v1'); // não espera o recálculo
    expect(fn).toHaveBeenCalledTimes(2);
    await flush();
    expect(await memo('w', 1000, fn)).toBe('v2'); // atualizado
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('atualização em segundo plano não dispara duas vezes', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(0);
    let resolve;
    const fn = jest.fn().mockResolvedValueOnce('v1').mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    await memo('d', 1000, fn);
    now.mockReturnValue(5000);
    await memo('d', 1000, fn);
    await memo('d', 1000, fn);
    expect(fn).toHaveBeenCalledTimes(2);
    resolve('v2');
    await flush();
  });

  it('falha na atualização mantém o valor antigo', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(0);
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const fn = jest.fn().mockResolvedValue('v3').mockResolvedValueOnce('v1').mockRejectedValueOnce(new Error('banco fora'));
    await memo('f', 1000, fn);
    now.mockReturnValue(5000);
    expect(await memo('f', 1000, fn)).toBe('v1');
    await flush();
    expect(await memo('f', 1000, fn)).toBe('v1');
  });
});
