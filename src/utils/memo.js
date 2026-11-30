// Cache em memória com TTL para consultas caras (varredura da base inteira).
// Requisições simultâneas com a mesma chave compartilham a mesma promise.
// Por processo: reinício do servidor (deploy, sleep do Render) limpa o cache.
const store = new Map();

export function memo(key, ttlMs, fn) {
  const hit = store.get(key);
  if (hit && hit.expires > Date.now()) return hit.promise;

  const promise = fn().catch((err) => {
    store.delete(key); // não guarda erro em cache
    throw err;
  });
  store.set(key, { promise, expires: Date.now() + ttlMs });
  return promise;
}

export function clearMemo() {
  store.clear();
}
