// Cache em memória para consultas caras (varredura da base inteira), no padrão
// "stale-while-revalidate":
//   - dentro do TTL: devolve o valor guardado;
//   - TTL vencido: devolve o valor ANTIGO na hora e recalcula em segundo plano
//     (ninguém espera a varredura de ~30 s depois que o cache esquentou uma vez);
//   - sem valor ainda: calcula; chamadas simultâneas compartilham a mesma promise.
// Erro nunca é guardado: se a atualização em segundo plano falhar, o valor antigo continua.
// Por processo: reinício do servidor (deploy, sleep do Render) limpa o cache — ver
// warmDashboardCache() em server.js.
const store = new Map(); // key -> { value, hasValue, expires, inflight }

function refresh(key, ttlMs, fn) {
  const entry = store.get(key) ?? { hasValue: false, expires: 0, inflight: null };
  if (entry.inflight) return entry.inflight;

  const inflight = fn()
    .then((value) => {
      store.set(key, { value, hasValue: true, expires: Date.now() + ttlMs, inflight: null });
      return value;
    })
    .catch((err) => {
      const current = store.get(key);
      if (current?.hasValue) current.inflight = null; // mantém o valor antigo
      else store.delete(key);
      throw err;
    });

  store.set(key, { ...entry, inflight });
  return inflight;
}

export function memo(key, ttlMs, fn) {
  const entry = store.get(key);

  if (entry?.hasValue) {
    if (entry.expires <= Date.now()) {
      refresh(key, ttlMs, fn).catch((err) =>
        console.error(`[memo] falha ao atualizar "${key}" em segundo plano:`, err.message)
      );
    }
    return Promise.resolve(entry.value);
  }

  return refresh(key, ttlMs, fn);
}

export function clearMemo() {
  store.clear();
}
