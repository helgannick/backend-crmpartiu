import { supabaseAdmin } from "../supabase/supabaseClient.js";
import { withoutDeleted, onlyDeleted, softDelete, restore } from "../utils/softDelete.js";
import { logAction } from "../services/auditService.js";
import { recordConsent } from "../services/consentService.js";
import { birthMonthOrFilter, safeBirthOutlierYears } from "../utils/birthDate.js";

// clientsController usa supabaseAdmin: operações tocam lookup tables (events, music_genres)
// que exigem bypass de RLS para criar registros dinamicamente via importação/registro público
const supabase = supabaseAdmin;

const isUUID = (val) => /^[0-9a-fA-F-]{36}$/.test(val);

// Acha pelo nome (sem diferenciar maiúsculas) ou cria — mesma regra do cadastro.
async function resolveGenreId(name) {
  if (isUUID(name)) return name;
  const { data: existing } = await supabase.from("music_genres").select("id").ilike("name", name).maybeSingle();
  if (existing) return existing.id;
  const { data: created, error } = await supabase.from("music_genres").insert([{ name }]).select().single();
  if (error) throw error;
  return created.id;
}

async function resolveEventId(name) {
  if (isUUID(name)) return name;
  const { data: existing } = await supabase.from("events").select("id").ilike("name", name).maybeSingle();
  if (existing) return existing.id;
  const { data: created, error } = await supabase.from("events").insert([{ name }]).select().single();
  if (error) throw error;
  return created.id;
}

/* ============================= */
/* CREATE CLIENT */
/* ============================= */

export async function createClient(payload, user = null) {
  const {
    name,
    email,
    phone,
    city,
    gender,
    lead_source,
    bought_with_partiu,
    favorite_event_id,
    favorite_event,
    music_genres,
    other_genre,
    music_genre_other,
    last_event,
    birth_date,
    contacted,
    instagram,
    marketing_consent,
    consent_version,
  } = payload;

  // Normaliza campos que o frontend pode enviar com nomes diferentes
  const resolvedFavoriteEvent = favorite_event_id || favorite_event || null;
  const resolvedOtherGenre = other_genre || music_genre_other || null;

  const { data: existing } = await supabase
    .from("clients")
    .select("id")
    .eq("email", email)
    .maybeSingle();

  if (existing) throw new Error("Email already registered");

  /* =====================
     RESOLVE favorite_event_id
     Aceita UUID ou nome (string)
  ===================== */
  let resolvedFavoriteEventId = null;

  if (resolvedFavoriteEvent && !isUUID(resolvedFavoriteEvent)) {
    if (isUUID(resolvedFavoriteEvent)) {
      resolvedFavoriteEventId = resolvedFavoriteEvent;
    } else {
      const { data: existingEvent } = await supabase
        .from("events")
        .select("id")
        .ilike("name", resolvedFavoriteEvent)
        .maybeSingle();

      if (existingEvent) {
        resolvedFavoriteEventId = existingEvent.id;
      } else {
        const { data: newEvent, error: eventCreateError } = await supabase
          .from("events")
          .insert([{ name: resolvedFavoriteEvent }])
          .select()
          .single();

        if (eventCreateError) {
          console.error("createClient: could not create favorite_event (skipping FK):", eventCreateError.message);
        } else {
          resolvedFavoriteEventId = newEvent.id;
        }
      }
    }
  }

  const { data: client, error } = await supabase
    .from("clients")
    .insert([
      {
        name,
        email,
        phone,
        city: city || null,
        gender: gender || null,
        lead_source: lead_source || null,
        bought_with_partiu: bought_with_partiu ?? false,
        favorite_event_id: resolvedFavoriteEventId,
        birth_date: birth_date || null,
        // Antes o cadastro público mandava "Instagram" e o campo era descartado
        instagram: instagram?.trim() || null,
      },
    ])
    .select("*")
    .single();

  if (error) throw error;

  const clientId = client.id;

  /* =====================
     GENEROS MUSICAIS
     Aceita UUIDs ou nomes (strings)
  ===================== */

  let genres = music_genres || [];

  if (resolvedOtherGenre) {
    genres.push(resolvedOtherGenre);
  }

  if (genres.length) {
    const resolvedGenreIds = await Promise.all(
      genres.map(async (genre) => {
        if (isUUID(genre)) return genre;

        const { data: existingGenre } = await supabase
          .from("music_genres")
          .select("id")
          .ilike("name", genre)
          .maybeSingle();

        if (existingGenre) return existingGenre.id;

        const { data: newGenre, error: genreError } = await supabase
          .from("music_genres")
          .insert([{ name: genre }])
          .select()
          .single();

        if (genreError) {
          console.error("createClient: could not create music_genre (skipping):", genreError.message);
          return null;
        }
        return newGenre.id;
      })
    );

    const rows = resolvedGenreIds
      .filter(Boolean)
      .map((genreId) => ({ client_id: clientId, genre_id: genreId }));

    if (rows.length) {
      const { error: genreInsertError } = await supabase
        .from("client_music_genres")
        .insert(rows);

      if (genreInsertError) console.error("createClient: could not link music_genres:", genreInsertError.message);
    }
  }

  /* =====================
     ULTIMO EVENTO
     Aceita UUID ou nome (string)
  ===================== */

  if (last_event) {
    let eventId = last_event;

    if (!isUUID(last_event)) {
      const { data: existingEvent } = await supabase
        .from("events")
        .select("id")
        .ilike("name", last_event)
        .maybeSingle();

      if (existingEvent) {
        eventId = existingEvent.id;
      } else {
        const { data: newEvent, error: eventCreateError } = await supabase
          .from("events")
          .insert([{ name: last_event }])
          .select()
          .single();

        if (eventCreateError) {
          console.error("createClient: could not create last_event (skipping):", eventCreateError.message);
          eventId = null;
        } else {
          eventId = newEvent.id;
        }
      }
    }

    if (eventId) {
      const { error: eventError } = await supabase
        .from("client_events")
        .insert([{ client_id: clientId, event_id: eventId, attended_at: new Date() }]);

      if (eventError) console.error("createClient: could not link last_event:", eventError.message);
    }
  }

  logAction({ tableName: 'clients', recordId: client.id, action: 'INSERT', newValues: client, user });

  // Consentimento de WhatsApp (caixa opcional, desmarcada por padrão). Falha não derruba o cadastro.
  let consent = { recorded: false, reason: 'not_given' };
  if (marketing_consent === true) {
    consent = await recordConsent({
      clientId,
      phone, // telefone de destino no momento do aceite (consentimento vale por número)
      source: user === 'public' ? 'cadastro_publico' : 'crm',
      version: consent_version,
    });
  }

  return { ...client, consent_recorded: consent.recorded }; // ← a rota usa .id
}

/* ============================= */
/* LIST CLIENTS */
/* ============================= */

export async function listClients() {
  const { data, error } = await withoutDeleted(
    supabase.from("clients").select("*")
  ).order("created_at", { ascending: false });

  if (error) throw error;
  return data || [];
}

/* ============================= */
/* GET CLIENT BY ID */
/* ============================= */

export async function getClientById(id) {
  const { data, error } = await supabase
    .from("clients")
    .select(`
      *,
      favorite_event:events!clients_favorite_event_id_fkey (*),
      client_music_genres!client_music_genres_client_id_fkey (
        music_genres!client_music_genres_genre_id_fkey (*)
      ),
      client_events!client_events_client_id_fkey (
        attended_at,
        events!client_events_event_id_fkey (*)
      )
    `)
    .eq("id", id)
    .single();

  if (error) throw error;
  return data;
}

/* ============================= */
/* LIST WITH FILTER */
/* ============================= */

export async function listClientsFiltered(query) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(Math.max(1, Number(query.limit) || 20), 100);
  const { search, month } = query;

  const offset = (page - 1) * limit;

  let supa = withoutDeleted(supabase.from("clients").select("*", { count: "exact" }));

  if (search) {
    supa = supa.or(
      `name.ilike.%${search}%,email.ilike.%${search}%,phone.ilike.%${search}%,city.ilike.%${search}%`
    );
  }

  // Antes: gte 1900-MM-01 / lte 2100-MM-31 — um intervalo de 200 anos que pegava quase todo
  // mundo (e dava erro em meses de 30 dias). Agora filtra o mês em cada ano, incluindo os
  // anos digitados errado que existem na base — mesma regra do indicador do dashboard.
  const monthNum = Number(month);
  if (Number.isInteger(monthNum) && monthNum >= 1 && monthNum <= 12) {
    supa = supa.or(birthMonthOrFilter(monthNum, undefined, await safeBirthOutlierYears()));
  }

  // Ordenação obrigatória: sem ORDER BY o Postgres devolve as linhas em ordem arbitrária,
  // então .range() pagina em cima de uma ordem instável — cadastros novos não caem na
  // página 1 e registros repetem/somem ao trocar de página.
  // O desempate por id é necessário porque a importação em massa grava milhares de linhas
  // com created_at idêntico, o que sozinho não define uma ordem total.
  supa = supa
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + limit - 1);

  const { data, count, error } = await supa;

  if (error) throw error;

  return {
    page: Number(page),
    limit: Number(limit),
    total: count,
    data,
  };
}

/* ============================= */
/* UPDATE CLIENT (BLINDADO) */
/* ============================= */

export async function updateClient(id, payload, user = null) {
  const {
    music_genres,
    name,
    email,
    phone,
    city,
    gender,
    lead_source,
    bought_with_partiu,
    favorite_event_id,
    favorite_event,
    birth_date,
    contacted,
    other_genre,
    music_genre_other,
    last_event,
  } = payload;

  // "Outro gênero" e "Último evento" não são colunas de clients: viram vínculo em
  // client_music_genres / client_events — mesma regra do cadastro (createClient).
  // null/vazio = não faz nada (apagar o texto não remove histórico de eventos/gêneros).
  const extraGenre = typeof (other_genre ?? music_genre_other) === "string"
    ? (other_genre ?? music_genre_other).trim() : "";
  const lastEventName = typeof last_event === "string" ? last_event.trim() : "";
  const extraChanges = {};

  // captura estado anterior para audit log
  const { data: oldClient } = await supabase.from("clients").select("*").eq("id", id).maybeSingle();

  const resolvedFavoriteEvent = favorite_event_id || favorite_event;

  let resolvedFavoriteEventId = resolvedFavoriteEvent;

  if (resolvedFavoriteEvent !== undefined && resolvedFavoriteEvent !== null && !isUUID(resolvedFavoriteEvent)) {

    const { data: existingEvent } = await supabase
      .from("events")
      .select("id")
      .ilike("name", resolvedFavoriteEvent)
      .maybeSingle();

    if (existingEvent) {
      resolvedFavoriteEventId = existingEvent.id;
    } else {
      const { data: newEvent, error: eventCreateError } = await supabase
        .from("events")
        .insert([{ name: resolvedFavoriteEvent }])
        .select()
        .single();

      if (eventCreateError) throw eventCreateError;
      resolvedFavoriteEventId = newEvent.id;
    }
  }

  const allowedFields = {
    name,
    email,
    phone,
    city,
    gender,
    lead_source,
    bought_with_partiu,
    favorite_event_id: resolvedFavoriteEventId,
    birth_date,
    contacted,
  };

  const cleanFields = Object.fromEntries(
    Object.entries(allowedFields).filter(([_, v]) => v !== undefined)
  );

  if (Object.keys(cleanFields).length > 0) {
    const { error } = await supabase
      .from("clients")
      .update(cleanFields)
      .eq("id", id);

    if (error) throw error;
  }

  if (music_genres !== undefined) {
    await supabase
      .from("client_music_genres")
      .delete()
      .eq("client_id", id);

    // "Outro gênero" entra junto na lista que substitui os gêneros
    const genreList = extraGenre ? [...music_genres, extraGenre] : music_genres;
    if (extraGenre) extraChanges.genre_added = extraGenre;

    if (genreList.length > 0) {
      const resolvedGenreIds = [...new Set(await Promise.all(genreList.map(resolveGenreId)))];

      const rows = resolvedGenreIds.map((genreId) => ({
        client_id: id,
        genre_id: genreId,
      }));

      const { error } = await supabase
        .from("client_music_genres")
        .insert(rows);

      if (error) throw error;
    }
  }

  // Só "Outro gênero" (sem mexer na lista): adiciona o vínculo se ainda não existir
  if (music_genres === undefined && extraGenre) {
    const genreId = await resolveGenreId(extraGenre);
    const { data: linked } = await supabase
      .from("client_music_genres").select("genre_id").eq("client_id", id).eq("genre_id", genreId).maybeSingle();
    if (!linked) {
      const { error } = await supabase.from("client_music_genres").insert([{ client_id: id, genre_id: genreId }]);
      if (error) throw error;
    }
    extraChanges.genre_added = extraGenre;
  }

  // "Último evento": registra presença (hoje). Não duplica se já é o último evento do cliente.
  if (lastEventName) {
    const eventId = await resolveEventId(lastEventName);
    const { data: latest } = await supabase
      .from("client_events").select("event_id")
      .eq("client_id", id)
      .order("attended_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    if (latest?.event_id !== eventId) {
      const { error } = await supabase
        .from("client_events")
        .insert([{ client_id: id, event_id: eventId, attended_at: new Date() }]);
      if (error) throw error;
      extraChanges.last_event = lastEventName;
    }
  }

  const updated = await getClientById(id);
  logAction({ tableName: 'clients', recordId: id, action: 'UPDATE', oldValues: oldClient, newValues: updated, extraChanges, user });
  return updated;
}

/* ============================= */
/* DELETE CLIENT */
/* ============================= */

export async function deleteClient(id, user = null) {
  const { data: oldClient } = await supabase.from("clients").select("*").eq("id", id).maybeSingle();
  const { error } = await softDelete(supabase, 'clients', id);
  if (error) throw error;
  logAction({ tableName: 'clients', recordId: id, action: 'DELETE', oldValues: oldClient, user });
  return true;
}

export async function restoreClient(id, user = null) {
  const { error } = await restore(supabase, 'clients', id);
  if (error) throw error;
  logAction({ tableName: 'clients', recordId: id, action: 'INSERT', newValues: { restored: true }, user });
  return true;
}

// Lixeira paginada. Antes devolvia a lista inteira sem .range() — acima de 1.000 excluídos o
// Supabase cortaria em silêncio (mesmo problema da Etapa 0).
export async function listDeletedClients(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(Math.max(1, Number(query.limit) || 20), 100);
  const offset = (page - 1) * limit;

  const { data, count, error } = await onlyDeleted(
    supabase.from("clients").select("*", { count: "exact" })
  )
    .order("deleted_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) throw error;
  return { data: data || [], total: count ?? 0, page, limit };
}