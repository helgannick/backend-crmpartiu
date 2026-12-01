import { supabaseAdmin } from '../supabase/supabaseClient.js';

// O Supabase (PostgREST) corta toda resposta em `Max rows` linhas — 1000 neste projeto
// (verificado em 2026-11-30). Uma consulta sem .range() sobre `clients` (63k linhas)
// devolvia só 1000 linhas em ordem arbitrária, e indicadores e automação eram calculados
// em cima dessa amostra. Toda consulta que agrega ou varre a base precisa passar por aqui.
export const PAGE_SIZE = 1000;
const CONCURRENCY = 6;

/**
 * Busca TODAS as linhas que casam com os filtros, paginando de PAGE_SIZE em PAGE_SIZE.
 *
 * @param {string} table
 * @param {string} columns  colunas do .select()
 * @param {(query) => query} applyFilters  aplica filtros (.is, .eq, .gte...) no builder.
 *        É chamado uma vez por página, então precisa ser puro. Não usar .order/.range aqui.
 * @param {{ orderBy?: string }} [options]  coluna única usada para paginação estável.
 */
export async function fetchAllRows(table, columns, applyFilters = (q) => q, { orderBy = 'id' } = {}) {
  const { count, error: countError, status } = await applyFilters(
    supabaseAdmin.from(table).select(orderBy, { count: 'exact', head: true })
  );
  if (countError) throw countError;
  // Consulta HEAD esconde erros: tabela/view inexistente volta 204 com count null e sem erro.
  // Sem esta checagem a função devolvia [] em silêncio — e o dashboard mostraria zeros.
  if (typeof count !== 'number') {
    throw Object.assign(new Error(`Contagem indisponível para "${table}" (HTTP ${status})`), {
      code: 'COUNT_UNAVAILABLE',
    });
  }

  const fetchPage = async (page) => {
    const from = page * PAGE_SIZE;
    const { data, error } = await applyFilters(supabaseAdmin.from(table).select(columns))
      .order(orderBy, { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    return data ?? [];
  };

  const pages = Math.ceil((count ?? 0) / PAGE_SIZE);
  const rows = [];

  for (let start = 0; start < pages; start += CONCURRENCY) {
    const batch = [];
    for (let p = start; p < Math.min(start + CONCURRENCY, pages); p++) batch.push(fetchPage(p));
    for (const data of await Promise.all(batch)) rows.push(...data);
  }

  // Linhas inseridas entre a contagem e a leitura: segue até achar uma página incompleta.
  let page = pages;
  let last = pages > 0 ? rows.length - (pages - 1) * PAGE_SIZE : 0;
  while (pages > 0 && last === PAGE_SIZE) {
    const data = await fetchPage(page++);
    rows.push(...data);
    last = data.length;
  }

  return rows;
}

/** Divide uma lista em pedaços — para filtros .in() sem estourar o tamanho da URL. */
export function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
