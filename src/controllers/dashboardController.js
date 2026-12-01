import { supabaseAdmin } from "../supabase/supabaseClient.js";
import { withoutDeleted } from "../utils/softDelete.js";
import { fetchAllRows, chunk } from "../utils/fetchAll.js";
import {
  fetchClientsByBirthday, birthMonthOrFilter, birthDayDates, safeBirthOutlierYears,
} from "../utils/birthDate.js";
import { memo } from "../utils/memo.js";
const supabase = supabaseAdmin;

// Contagens por cidade/origem: views da migration 009 (contam no Postgres, ~0,5 s) quando
// existirem; senão, varredura paginada (~30–60 s com 313 mil clientes). Ver countByColumn().
const VIEW_TTL_MS = 5 * 60 * 1000;
// Erros que significam "a view não existe / não está acessível" (009 não aplicada ou revertida).
// Só nesses casos cai para a varredura; timeout etc. propaga (o memo mantém o valor antigo).
const VIEW_MISSING = new Set(["PGRST205", "PGRST200", "42P01", "42501"]);
const viewMissingUntil = {};
const VIEW_RECHECK_MS = 10 * 60 * 1000; // após ver a view ausente, tenta de novo em 10 min

// Indicadores que varrem a base inteira ficam em cache por 1 h. Medido em 2026-12-01 com
// 313 mil clientes: ~32 s por varredura (cidades, origens). Antes eram 10 min com 63 mil.
const FULL_SCAN_TTL_MS = 60 * 60 * 1000;
const notDeleted = (q) => q.is("deleted_at", null);

function normalizeCity(city) {
  if (!city) return null;

  const normalized = city
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");


  if (normalized === "rj" || normalized === "rio") {
    return "Rio de Janeiro";
  }

  if (normalized.includes("rio de janeiro")) {
    return "Rio de Janeiro";
  }


  return city.trim();
}


export async function getTotalClients() {
  const { count, error } = await withoutDeleted(
    supabase.from("clients").select("*", { count: "exact", head: true })
  );

  if (error) throw error;
  return count || 0;
}

export async function getNewClientsWeek() {
  const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const { count, error } = await withoutDeleted(
    supabase.from("clients").select("*", { count: "exact", head: true })
  ).gte("created_at", lastWeek);

  if (error) throw error;
  return count || 0;
}

export async function getNewClientsMonth() {
  const now = new Date();
  const firstDay = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();

  const { count, error } = await withoutDeleted(
    supabase.from("clients").select("*", { count: "exact", head: true })
  ).gte("created_at", firstDay);

  if (error) throw error;
  return count || 0;
}

export async function getBirthdaysThisMonth() {
  const now = new Date();
  const month = now.getMonth() + 1;

  // Filtra o mês no banco. Antes buscava a base sem paginar e só via 1000 de 63k clientes.
  const data = await fetchClientsByBirthday({ month }, "*");

  // birth_date é DATE ("YYYY-MM-DD", meia-noite UTC): usar getUTC* para não cair no dia
  // anterior quando o servidor roda em fuso negativo.
  return data.sort(
    (a, b) =>
      new Date(a.birth_date).getUTCDate() - new Date(b.birth_date).getUTCDate() ||
      a.name.localeCompare(b.name)
  );
}


// Resumo leve para o dashboard: contagens no banco + amostra de quem faz aniversário no dia.
// Substitui o uso de /dashboard/birthdays no dashboard, que trazia o mês inteiro com todas as
// colunas (25 mil linhas / 7 s com 313 mil clientes) só para contar e achar os de hoje.
// month/day vêm do navegador (fuso do usuário); a mesma regra de anos de /birthdays.
export const BIRTHDAY_SAMPLE_LIMIT = 20;

export async function getBirthdaySummary({ month, day }) {
  const lastYear = new Date().getUTCFullYear();
  const extraYears = await safeBirthOutlierYears();
  const dates = birthDayDates(month, day, lastYear, extraYears);
  const count = () =>
    withoutDeleted(supabase.from("clients").select("id", { count: "exact", head: true }));

  const [monthRes, todayRes, sampleRes] = await Promise.all([
    count().or(birthMonthOrFilter(month, lastYear, extraYears)),
    count().in("birth_date", dates),
    withoutDeleted(supabase.from("clients").select("id, name, city, birth_date"))
      .in("birth_date", dates)
      .order("name", { ascending: true })
      .order("id", { ascending: true })
      .limit(BIRTHDAY_SAMPLE_LIMIT),
  ]);
  for (const r of [monthRes, todayRes, sampleRes]) if (r.error) throw r.error;

  return {
    month,
    day,
    month_total: monthRes.count || 0,
    today_total: todayRes.count || 0,
    today: sampleRes.data || [],
  };
}

export async function getRecentClients() {
  const { data, error } = await withoutDeleted(
    supabase.from("clients").select("id, name, email, created_at")
  ).order("created_at", { ascending: false }).limit(5);

  if (error) throw error;
  return data || [];
}

// Antes contava status = 'active'/'inactive', mas a coluna `clients.status` não existe em
// produção (a consulta dava erro e o card mostrava 0). Definições atuais:
//   customers  — contatos classificados como clientes (bought_with_partiu = true)
//   active_90d — clientes distintos com interação registrada nos últimos 90 dias
//   interactions_total — se for 0, `active_90d` não tem base e a tela não deve exibi-lo
export async function getStatusCount() {
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();

  const [customersRes, interactionsRes, recent] = await Promise.all([
    withoutDeleted(supabase.from("clients").select("id", { count: "exact", head: true }))
      .eq("bought_with_partiu", true),
    withoutDeleted(supabase.from("interactions").select("id", { count: "exact", head: true })),
    fetchAllRows("interactions", "client_id", (q) => notDeleted(q).gte("created_at", since)),
  ]);

  if (customersRes.error) throw customersRes.error;
  if (interactionsRes.error) throw interactionsRes.error;

  return {
    customers: customersRes.count || 0,
    active_90d: new Set(recent.map((i) => i.client_id)).size,
    interactions_total: interactionsRes.count || 0,
  };
}

export async function getClientsByMonth() {
  const now = new Date();
  const year = now.getFullYear();

  // Uma contagem por mês (exata, sem trazer linhas) em vez de buscar created_at da base
  // inteira — que vinha truncado em 1000 linhas.
  const months = await Promise.all(
    Array.from({ length: 12 }, async (_, m) => {
      const { count, error } = await withoutDeleted(
        supabase.from("clients").select("id", { count: "exact", head: true })
      )
        .gte("created_at", new Date(year, m, 1).toISOString())
        .lt("created_at", new Date(year, m + 1, 1).toISOString());
      if (error) throw error;
      return count || 0;
    })
  );

  return [
    { month: "Jan", total: months[0] },
    { month: "Fev", total: months[1] },
    { month: "Mar", total: months[2] },
    { month: "Abr", total: months[3] },
    { month: "Mai", total: months[4] },
    { month: "Jun", total: months[5] },
    { month: "Jul", total: months[6] },
    { month: "Ago", total: months[7] },
    { month: "Set", total: months[8] },
    { month: "Out", total: months[9] },
    { month: "Nov", total: months[10] },
    { month: "Dez", total: months[11] },
  ];
}


/* ============================= */
/* CONVERSION FUNNEL             */
/* ============================= */

export async function getConversionFunnel() {
  // Mesma regra de antes (vip = comprou; recorrente = 3+ eventos; engajando = 1–2; novo = 0),
  // mas sem buscar os 63k clientes com JOIN (vinha truncado em 1000). Conta vip e total no
  // banco e só carrega os clientes que têm algum evento em client_events.
  const [totalRes, vipRes, events] = await Promise.all([
    withoutDeleted(supabase.from("clients").select("id", { count: "exact", head: true })),
    withoutDeleted(supabase.from("clients").select("id", { count: "exact", head: true }))
      .eq("bought_with_partiu", true),
    fetchAllRows("client_events", "client_id"),
  ]);
  if (totalRes.error) throw totalRes.error;
  if (vipRes.error) throw vipRes.error;

  const eventsByClient = new Map();
  events.forEach(({ client_id }) =>
    eventsByClient.set(client_id, (eventsByClient.get(client_id) || 0) + 1)
  );

  const withEvents = [];
  for (const ids of chunk([...eventsByClient.keys()], 200)) {
    const { data, error } = await withoutDeleted(
      supabase.from("clients").select("id, bought_with_partiu")
    ).in("id", ids);
    if (error) throw error;
    withEvents.push(...data);
  }

  const counts = { novo: 0, engajando: 0, recorrente: 0, vip: vipRes.count || 0 };
  withEvents.forEach((c) => {
    if (c.bought_with_partiu) return; // já contado em vip
    const eventCount = eventsByClient.get(c.id);
    if (eventCount >= 3) counts.recorrente++;
    else counts.engajando++;
  });
  counts.novo = (totalRes.count || 0) - counts.vip - counts.recorrente - counts.engajando;

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const pct = (a, b) => (b > 0 ? +((a / b) * 100).toFixed(1) : 0);

  return {
    ...counts,
    total,
    conversion_rate: {
      novo_to_engajando: pct(counts.engajando, counts.novo),
      engajando_to_recorrente: pct(counts.recorrente, counts.engajando),
      recorrente_to_vip: pct(counts.vip, counts.recorrente),
    },
  };
}

/* ============================= */
/* ENGAGEMENT TRENDS             */
/* ============================= */

export async function getEngagementTrends(months = 6) {
  const since = new Date();
  since.setMonth(since.getMonth() - months);

  const data = await fetchAllRows('interactions', 'client_id, created_at', (q) =>
    notDeleted(q).gte('created_at', since.toISOString())
  );

  const byMonth = {};
  (data || []).forEach(({ client_id, created_at }) => {
    const key = created_at.slice(0, 7); // YYYY-MM
    if (!byMonth[key]) byMonth[key] = { clients: new Set(), count: 0 };
    byMonth[key].clients.add(client_id);
    byMonth[key].count++;
  });

  const result = Object.entries(byMonth)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, { clients, count }]) => ({
      month,
      active_clients: clients.size,
      avg_interactions: clients.size > 0 ? +(count / clients.size).toFixed(1) : 0,
    }));

  return result;
}

/* ============================= */
/* TOP SOURCES                   */
/* ============================= */

/**
 * Contagem de clientes (não excluídos) por valor de `column`: [{ value, total }].
 * Usa a view (`view`, migration 009) e, se ela não existir/estiver inacessível, a varredura
 * paginada — mesmo formato nos dois casos. Depois de ver a view ausente, só tenta de novo
 * após 10 min (evita uma consulta falha a cada chamada).
 */
async function countByColumn(column, view) {
  if ((viewMissingUntil[view] ?? 0) <= Date.now()) {
    // Sonda com GET: só ele reporta "não existe" (PGRST205); o HEAD do fetchAllRows esconde.
    const probe = await supabase.from(view).select(column).limit(1);
    if (!probe.error) {
      const rows = await fetchAllRows(view, `${column}, total`, (q) => q, { orderBy: column });
      return rows.map((r) => ({ value: r[column], total: Number(r.total) }));
    }
    if (!VIEW_MISSING.has(probe.error.code)) throw probe.error;
    viewMissingUntil[view] = Date.now() + VIEW_RECHECK_MS;
    console.warn(`[dashboard] view ${view} indisponível (${probe.error.code}) — usando varredura`);
  }
  const rows = await fetchAllRows("clients", column, notDeleted);
  const counts = new Map();
  rows.forEach((r) => counts.set(r[column], (counts.get(r[column]) || 0) + 1));
  return [...counts].map(([value, total]) => ({ value, total }));
}

const countsTtl = (view) =>
  (viewMissingUntil[view] ?? 0) > Date.now() ? FULL_SCAN_TTL_MS : VIEW_TTL_MS;

export async function getTopSources() {
  const view = 'dashboard_lead_source_counts';
  const data = await memo('top-sources', countsTtl(view), () => countByColumn('lead_source', view));

  const map = {};
  let total = 0;
  data.forEach(({ value, total: n }) => {
    const key = value || 'Não informado';
    map[key] = (map[key] || 0) + n;
    total += n;
  });

  return Object.entries(map)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 5)
    .map(([source, count]) => ({
      source,
      count,
      percentage: total > 0 ? +((count / total) * 100).toFixed(1) : 0,
    }));
}

/* ============================= */
/* INACTIVE CLIENTS              */
/* ============================= */

export async function getInactiveClients(days = 30) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  // Antes: clientes truncados em 1000 e um .in() com milhares de ids na URL. Agora pagina
  // tudo e calcula a última interação por cliente a partir da tabela de interações inteira.
  const [clients, interactions] = await Promise.all([
    memo('clients:id,name,created_at', FULL_SCAN_TTL_MS, () =>
      fetchAllRows('clients', 'id, name, created_at', notDeleted)
    ),
    fetchAllRows('interactions', 'client_id, created_at', notDeleted),
  ]);

  const lastByClient = {};
  interactions.forEach(({ client_id, created_at }) => {
    if (!lastByClient[client_id] || created_at > lastByClient[client_id]) {
      lastByClient[client_id] = created_at;
    }
  });

  const inactive = clients.filter((c) => !lastByClient[c.id] || lastByClient[c.id] < since);

  const now = Date.now();
  const enriched = inactive
    .map((c) => {
      const last = lastByClient[c.id] || null;
      const daysInactive = last
        ? Math.floor((now - new Date(last).getTime()) / 86400000)
        : Math.floor((now - new Date(c.created_at).getTime()) / 86400000);
      return { id: c.id, name: c.name, last_interaction: last, days_inactive: daysInactive };
    })
    .sort((a, b) => b.days_inactive - a.days_inactive)
    .slice(0, 20);

  const total = clients.length;

  return {
    count: inactive.length,
    percentage: total > 0 ? +((inactive.length / total) * 100).toFixed(1) : 0,
    clients: enriched,
  };
}

/* ============================= */
/* RETENTION COHORTS             */
/* ============================= */

export async function getRetentionCohorts(months = 6) {
  const since = new Date();
  since.setMonth(since.getMonth() - months);

  const [clients, interactions] = await Promise.all([
    fetchAllRows('clients', 'id, created_at', (q) =>
      notDeleted(q).gte('created_at', since.toISOString())
    ),
    fetchAllRows('interactions', 'client_id, created_at', notDeleted),
  ]);

  // Index interactions by client_id
  const interactionsByClient = {};
  interactions.forEach(({ client_id, created_at }) => {
    if (!interactionsByClient[client_id]) interactionsByClient[client_id] = [];
    interactionsByClient[client_id].push(new Date(created_at).getTime());
  });

  const cohorts = {};
  clients.forEach(({ id, created_at }) => {
    const key = created_at.slice(0, 7);
    if (!cohorts[key]) cohorts[key] = [];
    cohorts[key].push({ id, signupTs: new Date(created_at).getTime() });
  });

  const result = Object.entries(cohorts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cohort, members]) => {
      const retained = (window_days) =>
        members.filter(({ id, signupTs }) => {
          const ts = interactionsByClient[id];
          return ts?.some((t) => t >= signupTs && t <= signupTs + window_days * 86400000);
        }).length;

      return {
        cohort,
        total: members.length,
        retained_30d: retained(30),
        retained_60d: retained(60),
        retained_90d: retained(90),
      };
    });

  return result;
}

/* ============================= */
/* getClientsByCity              */
/* ============================= */

export async function getClientsByCity() {
  const view = "dashboard_city_counts";
  const data = await memo("clients-by-city", countsTtl(view), () => countByColumn("city", view));

  const map = new Map();

  // A view agrupa o texto cru; a normalização (trim, "rj" → Rio de Janeiro…) continua aqui.
  data.forEach(({ value, total }) => {
    const normalized = normalizeCity(value);
    if (!normalized) return;

    map.set(normalized, (map.get(normalized) || 0) + total);
  });

  const result = Array.from(map.entries()).map(
    ([city, total]) => ({ city, total })
  );

  result.sort((a, b) => b.total - a.total);

  return result;
}

export async function getHotLeads() {
  const currentYear = new Date().getFullYear();

  const { data: logs, error } = await supabase
    .from('message_logs')
    .select('client_id, sent_at, metadata')
    .eq('status', 'sent')
    .order('sent_at', { ascending: false })
    .limit(300);

  if (error) throw error;

  const birthdayLogs = (logs ?? []).filter(l => {
    const c = l.metadata?.campaign;
    return (c === 'birthday_d0' || c === 'birthday_d0_simple')
      && l.metadata?.campaign_year === currentYear;
  });

  if (!birthdayLogs.length) return [];

  const seenClients = new Map();
  for (const log of birthdayLogs) {
    if (!seenClients.has(log.client_id)) {
      seenClients.set(log.client_id, log.sent_at);
    }
  }

  const clientIds = [...seenClients.keys()];

  const { data: clients, error: clientsError } = await supabase
    .from('clients')
    .select('id, name, phone, birth_date')
    .in('id', clientIds)
    .or(`birthday_converted_year.is.null,birthday_converted_year.neq.${currentYear}`)
    .is('deleted_at', null);

  if (clientsError) throw clientsError;

  return (clients ?? [])
    .map(c => ({ ...c, contacted_at: seenClients.get(c.id) }))
    .sort((a, b) => new Date(b.contacted_at) - new Date(a.contacted_at));
}

