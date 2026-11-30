import { fetchAllRows } from './fetchAll.js';
import { memo } from './memo.js';

// O Postgres não filtra "mês/dia de aniversário" via PostgREST sem uma view ou RPC
// (mudança de schema, não autorizada). Em vez disso, gera um filtro por ano: um intervalo
// por ano para o mês, ou a lista de datas exatas para o dia.
//
// Anos plausíveis: [FIRST_YEAR, ano atual]. A base também tem anos digitados errado
// (1196, 2063, 2064…). Esses anos são descobertos no banco (birthOutlierYears) e entram no
// filtro também, para indicador, lista e automação contarem exatamente as mesmas pessoas.
const FIRST_YEAR = 1900;
const pad = (n, len = 2) => String(n).padStart(len, '0');
const currentYear = () => new Date().getUTCFullYear();

function yearsToCover(lastYear, extraYears) {
  const years = new Set(extraYears);
  for (let y = FIRST_YEAR; y <= lastYear; y++) years.add(y);
  return [...years].sort((a, b) => a - b);
}

/** String para .or(): birth_date dentro do mês `month` (1–12) em cada ano coberto. */
export function birthMonthOrFilter(month, lastYear = currentYear(), extraYears = []) {
  return yearsToCover(lastYear, extraYears)
    .map((y) => {
      const start = `${pad(y, 4)}-${pad(month)}-01`;
      const end = month === 12 ? `${pad(y + 1, 4)}-01-01` : `${pad(y, 4)}-${pad(month + 1)}-01`;
      return `and(birth_date.gte.${start},birth_date.lt.${end})`;
    })
    .join(',');
}

/** Datas para .in('birth_date', …): dia/mês em cada ano coberto (29/02 só em ano bissexto). */
export function birthDayDates(month, day, lastYear = currentYear(), extraYears = []) {
  return yearsToCover(lastYear, extraYears)
    .filter((y) => {
      const d = new Date(Date.UTC(2000, month - 1, day));
      d.setUTCFullYear(y);
      return d.getUTCMonth() === month - 1;
    })
    .map((y) => `${pad(y, 4)}-${pad(month)}-${pad(day)}`);
}

/** Anos de nascimento fora de [1900, ano atual] presentes na base (poucos registros). */
export function birthOutlierYears() {
  const lastYear = currentYear();
  return memo(`birth-outlier-years:${lastYear}`, 10 * 60 * 1000, async () => {
    const rows = await fetchAllRows('clients', 'birth_date', (q) =>
      q.is('deleted_at', null)
        .or(`birth_date.lt.${FIRST_YEAR}-01-01,birth_date.gt.${lastYear}-12-31`)
    );
    return [...new Set(rows.map((r) => Number(r.birth_date.slice(0, 4))))];
  });
}

/**
 * Todos os clientes (não excluídos) que fazem aniversário no mês — ou no dia, se `day`
 * for passado. `applyFilters` acrescenta filtros extras (telefone, cidade...).
 */
export async function fetchClientsByBirthday({ month, day = null }, columns, applyFilters = (q) => q) {
  const lastYear = currentYear();
  const extraYears = await birthOutlierYears();

  return fetchAllRows('clients', columns, (q) => {
    const base = applyFilters(q.is('deleted_at', null));
    return day == null
      ? base.or(birthMonthOrFilter(month, lastYear, extraYears))
      : base.in('birth_date', birthDayDates(month, day, lastYear, extraYears));
  });
}
