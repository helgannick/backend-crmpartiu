# CRM Partiu Pra Boa — Backend

## Regras de desenvolvimento

> **TESTAR ANTES DE COMMITAR — OBRIGATÓRIO**
> Antes de qualquer `git commit` ou `git push`:
> 1. Subir o servidor: `node src/server.js`
> 2. Testar os endpoints modificados com curl ou chamada real
> 3. Corrigir qualquer erro antes de commitar
> Nunca subir código sem validação local.

## Stack
- **Runtime:** Node.js (ESModules)
- **Framework:** Express 5
- **Banco:** Supabase (PostgreSQL)
- **Hosting:** Render (free tier)
- **WhatsApp:** Evolution API (Railway) — instância `crmpartiu`
- **IA:** OpenAI GPT-4o-mini

## Infraestrutura
- **Backend:** https://backend-crmpartiu.onrender.com
- **Keep-alive:** UptimeRobot → `GET /health` a cada 5 min
- **Cron diário:** ~~cron-job.org → `POST /api/birthday/cron` às 09:00~~ — **apagado em 2026-11-30** (ver "cron-job.org — jobs … APAGADOS")

## Variáveis de ambiente (.env)
```
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
SUPABASE_ANON_KEY
JWT_SECRET
PORT
FRONTEND_URL
EVOLUTION_API_URL
EVOLUTION_API_KEY
EVOLUTION_INSTANCE_NAME
EVOLUTION_WEBHOOK_URL
OPENAI_API_KEY
CRON_SECRET
```

## Estrutura de arquivos relevantes
```
src/
  app.js                          # Express app, rotas registradas
  server.js                       # Entry point
  auth/
    authMiddleware.js             # Valida JWT Supabase via cookie ou Bearer
  services/
    evolutionService.js           # Integração Evolution API (sendText, checkConnection, getWhatsAppName)
    aiMessageService.js           # GPT-4o-mini — gera { opener, body } para cada tipo de mensagem
    birthdayService.js            # Jobs D-7 e D-0, controle de envio, conversão, limpeza
    messageService.js             # sendWhatsApp genérico com log no Supabase
    auditService.js
    statusService.js
  routes/
    whatsapp.js                   # /api/whatsapp/status, send-test, check-number
    webhooks.js                   # /api/webhooks/whatsapp — recebe eventos Evolution
    birthday.js                   # /api/birthday/cron, run, preview, convert, cleanup
    auth.js                       # /auth/login, logout, me, refresh
    clients.js
    interactions.js
    dashboard.js
    musicGenres.js
    audit.js
  supabase/
    supabaseClient.js             # supabase (anon+RLS), supabaseAdmin (service role)
scripts/
  check-evolution.js              # Lista instâncias da Evolution API
```

## Tabelas Supabase relevantes
| Tabela | Uso |
|--------|-----|
| `clients` | Clientes com `birth_date`, `phone`, `name`, `city`, `gender`, `bought_with_partiu` |
| `message_logs` | Log de todos os envios — status: `pending_reply`, `sending`, `sent`, `failed`, `expired` |

### Valores aceitos em `clients.gender`

`Masculino` | `Feminino` | `Outro` | `Não Quero Identificar`

Definidos em **três lugares que precisam andar juntos** — alterar um só quebra o cadastro:
1. `supabase/migrations/007_gender_nao_quero_identificar.sql` — CHECK constraint no DB
2. `src/schemas/clientSchema.js` — `z.enum` em `clientCreateSchema` **e** `clientBulkSchema`
3. `src/docs/swagger.js` — dois `enum` de `gender`

`Outro` é legado (nenhuma tela do frontend oferece esse valor); mantido para não invalidar
registros antigos. O cadastro público grava `Não Quero Identificar` com o texto literal.

**Atenção:** a migration 007 dropa o CHECK de gender buscando o nome real em `pg_constraint`,
porque o CHECK original de `001_create_tables.sql` é inline e recebe nome automático.

### Campos importantes em `message_logs.metadata`
```json
{
  "campaign": "birthday_d7 | birthday_d0 | birthday_d0_simple | birthday_converted",
  "campaign_year": 2026,
  "phone": "5521999999999",
  "messageId": "...",
  "pending_body": "texto do body aguardando resposta"
}
```

## Rate limiting e `trust proxy`

`src/middleware/rateLimiter.js` — limitadores em memória, chaveados por `req.ip`:

| Limitador | Janela | Máx | Onde |
|-----------|--------|-----|------|
| `general` | 15 min | 100 | global, `app.use(general)` |
| `publicRegister` | 1 h | 30 | `POST /public/register` |
| `login` | 15 min | 10 | `POST /auth/login` |
| `dashboard` | 1 min | 60 | rotas de dashboard |

**`app.set('trust proxy', true)` em `src/app.js` — não trocar por um número.**

Em produção a cadeia é Cloudflare → Render, ou seja mais de um hop. Com `trust proxy = 1`
o Express parava num IP interno da infra (`10.x.x.x`), **igual para todos os visitantes**:
todos os limitadores viravam globais em vez de por pessoa. Na prática o site inteiro tinha
5 cadastros públicos por hora — uma leva de ~50 pessoas de um grupo de WhatsApp esgotava o
balde e o resto recebia `429 "Muitas requisições"`. Bug encontrado em 2026-09-06, quando
apenas 1 cliente foi criado em 7 dias.

Como verificar se voltou a quebrar: mandar dois requests com `X-Forwarded-For` diferentes e
conferir se cada um abre seu próprio contador.

```bash
curl -si localhost:3001/health -H "X-Forwarded-For: 200.1.1.1, 172.71.10.5" | grep -i ratelimit-remaining
curl -si localhost:3001/health -H "X-Forwarded-For: 200.2.2.2, 172.71.10.5" | grep -i ratelimit-remaining
# correto: os dois devolvem remaining=99. Compartilhando balde: 99 e 98.
```

**Não baixar `publicRegister` de volta para 5.** Operadoras móveis brasileiras usam CGNAT,
então dezenas de pessoas do mesmo grupo chegam pelo mesmo IP público. `trust proxy = true`
aceita o `X-Forwarded-For` do cliente (forjável) — trade-off consciente: para um formulário
público de leads, perder cadastro é pior que alguém burlar o limite.

## Endpoints principais

### WhatsApp
| Método | Rota | Auth | Descrição |
|--------|------|------|-----------|
| GET | `/health` | Pública | Keep-alive para UptimeRobot |
| GET | `/api/whatsapp/status` | Cookie/Bearer | Status da conexão Evolution |
| POST | `/api/whatsapp/send-test` | Cookie/Bearer | Envio manual de teste |
| POST | `/api/webhooks/whatsapp` | Pública | Recebe eventos da Evolution |

### Aniversários
| Método | Rota | Auth | Descrição |
|--------|------|------|-----------|
| POST | `/api/birthday/cron` | `?key=CRON_SECRET` | Disparo diário (cron-job.org) |
| POST | `/api/birthday/run` | Cookie/Bearer | Disparo manual completo |
| POST | `/api/birthday/run/d7` | Cookie/Bearer | Só job D-7 |
| POST | `/api/birthday/run/d0` | Cookie/Bearer | Só job D-0 |
| POST | `/api/birthday/test/d7` | `?key=CRON_SECRET` | Teste D-7 fluxo real: envia opener + salva pending_reply. Body `{ phone, name }` |
| GET | `/api/birthday/preview` | Cookie/Bearer | Lista aniversariantes sem enviar |
| POST | `/api/birthday/:clientId/convert` | Cookie/Bearer | Marca cliente como convertido |
| POST | `/api/birthday/cleanup` | Cookie/Bearer | Expira pending_reply antigos |

## Fluxo de automação de aniversários

```
09:00 (cron-job.org)
  ↓
🧹 Expira pending_reply > 10 dias
  ↓
🎂 D-7: busca aniversariantes em 7 dias
  → shuffle + limite 50
  → busca nome real do WhatsApp (fallback: nome do CRM)
  → variação fixa de PRE_BIRTHDAY_VARIATIONS
  → envia opener via Evolution API
  → salva body como pending_reply (campaign: birthday_d7)
  → delay aleatório 3-8 min entre clientes
  ↓
🎉 D-0: busca aniversariantes hoje
  → se já converteu → mensagem simples de parabéns
  → se não converteu → mensagem com upsell
  → mesmo fluxo de 2 etapas

Cliente responde no WhatsApp
  ↓
Evolution API → POST /api/webhooks/whatsapp
  ↓
birthdayService.handleIncomingMessage(phone, messageText)
  → busca pending_reply mais recente do cliente
  → roteia pelo campo campaign:

  [birthday_d7 / birthday_d0 / birthday_d0_simple]
    → sendPendingBody: envia body, marca como sent
    → D-7: salva novo pending_reply (campaign: birthday_d7_step2)

  [birthday_d7_step2]
    → detecta intenção (isAffirmative)
    → sim → envia lista de 5 eventos (1 de 10 variações), salva step3
    → não → expira, humano assume

  [birthday_d7_step3]
    → detecta venue no texto (aldeia / caza / villa / parque / dedge)
    → detectado → envia vantagens do venue, marca como sent
    → não detectado → expira, humano assume
```

### Eventos disponíveis (conversationFlowService.js)
- **Aldeia Lagoa** — sexta e sábado, VIP + benefícios por vendas
- **Caza Lagoa** — sexta e sábado, VIP + benefícios por vendas
- **Villa Gávea** — quinta e sexta, VIP + benefícios por vendas
- **Parque** — sábado e domingo, VIP + benefícios por pagantes
- **D-Edge** — placeholder (aguarda conteúdo das vantagens)

## Proteções anti-spam WhatsApp
- Delay aleatório 3-8 min entre envios
- Ordem embaralhada (shuffle) a cada job
- Máximo 50 envios por job
- Verifica `pending_reply` antes de re-enviar (evita opener duplicado)
- Guard atômico no webhook (evita body duplicado em respostas rápidas)
- Filtra mensagens de grupos (`@g.us`)

## Conversão de aniversário

`POST /api/birthday/:clientId/convert` chama `birthdayService.markConverted(clientId)` que:
1. Atualiza `clients`: `bought_with_partiu = true` + `birthday_converted_year = ano atual`
2. Insere log em `message_logs` com `campaign: 'birthday_converted'`

Campo `birthday_converted_year` (int4, nullable) criado manualmente no Supabase.
Usado no frontend para distinguir conversão deste ano vs. cliente histórico.

## Endpoint GET /api/birthday/panel

Retorna D-7/D-0 enriquecido com status de mensagem por cliente + stats do ano:
```json
{
  "d7": { "count": 3, "clients": [...] },
  "d0": { "count": 1, "clients": [...] },
  "stats": { "sentThisYear": 12, "convertedThisYear": 3, "year": 2026 }
}
```
Cada cliente tem `messageStatus: { status, campaign } | null`.
Status possíveis: `pending_reply`, `sent`, `failed`, `expired`, `birthday_converted`.

## Edição de cliente (PUT/PATCH /clients/:id) — `clientUpdateSchema`

Schema próprio (não é mais `clientCreateSchema.partial()`): todos os campos opcionais e os
limpáveis aceitam **null** (= apagar o valor; `updateClient` grava null). Nome/email não aceitam
null. Antes, campo vazio vindo do formulário dava `expected string, received null` e a edição
falhava para quase toda a base (2026-12-01).

- `music_genres` presente **substitui** todos os gêneros do cliente (delete + insert). O front
  só envia se a seleção mudou — nunca enviar `[]` sem ter carregado os gêneros atuais.
- `last_event` e `music_genre_other` (não são colunas) — corrigido em 2026-12-01, mesma regra do
  cadastro: **último evento** → acha/cria o evento e registra presença em `client_events`
  (attended_at = agora), sem duplicar se já é o último; **outro gênero** → acha/cria o gênero e
  liga ao cliente (sozinho: adiciona sem mexer nos outros; com `music_genres`: entra na lista).
  null/vazio não faz nada — **não remove** presenças nem gêneros. Registrar presença muda o
  estágio do funil (engajando/recorrente). No histórico: `last_event` / `genre_added`.
- `getClientById` traz `client_events(attended_at, events(*))` — o front usa para mostrar o
  último evento atual no formulário.

## Endpoint GET /clients/deleted (Lixeira)

Paginado desde 2026-12-01: `?page=&limit=` (máx. 100) → `{ data, total, page, limit }`, ordem
`deleted_at DESC, id DESC`. Antes devolvia array sem `.range()` (cortaria em 1.000 em silêncio).
Restaurar: `POST /clients/:id/restore` (limpa `deleted_at`).

## Endpoint GET /api/whatsapp/status

`{ connected, state, instance, error?, sending_enabled }` — só lê `connectionState` na Evolution
(não reconecta nem envia). `sending_enabled` = `WHATSAPP_SENDING_ENABLED`.

## Histórico de atividades (audit_logs — migration 006 revisada, APLICADA em 2026-12-01)

- **Minimização (LGPD)** em `src/services/auditService.js`: INSERT → `{ name }` (restauração:
  `{ restored: true }`), UPDATE → só colunas simples de `clients` que mudaram (antes/depois),
  DELETE → `{ name }`. Nunca gravar o cadastro inteiro. Mudanças em gêneros/eventos (tabelas
  ligadas) não entram no detalhe.
- Importação em massa (`/clients/bulk`) **não** gera histórico.
- `GET /audit/logs?page=&limit=&table=&action=` (limit ≤ 100) → `{ total, page, limit, data }`,
  cada item com `record_name` / `record_deleted` (buscados em `clients`).
- `GET /audit/clients/:id/history` (≤ 100). Tabela inexistente → **503 `AUDIT_UNAVAILABLE`**.
- Tabela é somente-inserção: backend só tem SELECT/INSERT + trigger bloqueia UPDATE/DELETE.

## Migrations aplicadas fora do script

`008_message_logs_rls.sql` e `009_dashboard_count_views.sql` foram aplicadas em 2026-12-01 pelo
SQL Editor (não pelo `apply-migrations.sh`) e copiadas para `supabase/migrations/` para o repo
refletir o banco. Ambas idempotentes. A `006` antiga (`006_create_audit_log.sql`, nunca aplicada)
foi substituída por `006_audit_logs.sql`, também aplicada pelo SQL Editor em 2026-12-01.
`010_contact_consents.sql` idem (aplicada em 2026-12-01; anon negado, backend só SELECT/INSERT).
`011_consent_phone.sql` e `012_campaigns_fase_a.sql` idem (aplicadas em 2026-12-01).

## Endpoint GET /clients/:id/messages

Retorna até 50 registros de `message_logs` do cliente, ordenados por `sent_at DESC`.
Campos: `id, status, message_body, sent_at, metadata`.

## ⛔ ENVIO DE WHATSAPP SUSPENSO (desde 2026-11-30)

`src/config/whatsapp.js` → `WHATSAPP_SENDING_ENABLED = false`. Decisão do dono: toda
comunicação via WhatsApp será centralizada na futura **Central de Campanhas**
(`docs/central-de-campanhas.md` na raiz do projeto). Até lá:

| Caminho | Comportamento suspenso |
|---|---|
| `POST /api/birthday/cron` (cron-job.org) | 200 `{ suspended: true }`, **não roda nada** (nem limpeza) |
| `POST /api/birthday/run`, `/run/d7`, `/run/d0`, `/test/d7` | 423 Locked |
| `POST /api/whatsapp/send-test` | 423 Locked |
| Webhook `messages.upsert` | recebe, não responde (pending_reply intacto) |
| `evolutionService.sendText` | trava final: retorna `{ success:false, suspended:true }` sem HTTP |

Continua funcionando: `GET /api/birthday/panel`, `/preview`, `/dashboard/birthdays`, status
de entrega no webhook, `/api/whatsapp/status`.

**Constante no código, não env var, de propósito:** religar exige revisão + deploy.
Não religar sem a fila persistente da Central (dedup, opt-out, limites, retomada).
Teste: `tests/routes/whatsappSuspended.test.js`.

**Rollback do backend para antes do commit da suspensão religa o cron de envios.** Procedimento
seguro em `docs/publicacao-etapa0.md`: a suspensão vai num commit próprio, publicado antes, e
nenhum rollback volta para antes dele.

### cron-job.org — jobs de aniversários e relatório semanal APAGADOS (2026-11-30)

O dono apagou o job que chamava `POST /api/birthday/cron` (em vez de só pausar). Nada chama
mais os jobs de envio. Para recriar no futuro (só quando a Central de Campanhas existir):
- URL: `https://backend-crmpartiu.onrender.com/api/birthday/cron?key=<CRON_SECRET>`
  (o valor está nas variáveis de ambiente do Render — nunca colar em print/chat)
- Método: **POST** · Agenda: diário 09:00 · Fuso: America/Sao_Paulo
- Alternativa à `?key=`: header `x-cron-key: <CRON_SECRET>` (não aparece na URL/histórico)
- Com a suspensão ativa a rota responde `{ suspended: true }` e não executa nada.

O job do **relatório semanal** também foi apagado no mesmo dia. Para recriar:
- URL: `https://backend-crmpartiu.onrender.com/api/birthday/weekly-report?key=<CRON_SECRET>`
- Método: **POST** · Agenda: segunda-feira 06:00 · Fuso: America/Sao_Paulo
- Só envia email (resumo de cadastros/edições/exclusões a partir de `audit_logs`), sem WhatsApp.
  Depende da migration 006 — sem `audit_logs` a rota falha. Recriar junto com o histórico de atividades.

Os dois jobs estavam configurados no **cron-job.org**, que é externo ao repositório. Nenhum
job de cron roda dentro do backend (não há `node-cron` agendado em `server.js`).

## ⚠️ NUNCA fazer login no `supabaseAdmin` (bug encontrado em 2026-12-01)

O supabase-js usa o **token da sessão** (se o cliente tiver uma) no lugar da chave em toda
consulta (`SupabaseClient._getAccessToken`). O `authController` fazia `signInWithPassword` e
`refreshSession` no `supabaseAdmin`: depois do 1º login, **todo o backend** passava a consultar
como o usuário logado (papel `authenticated`), não como `service_role`. Ficou invisível enquanto
as tabelas eram abertas; com 006/008/009 apareceu como `permission denied for table audit_logs`
(e quebrava também message_logs — painel de aniversários, leads, aba Mensagens — e as views).

**How to apply:**
- Login/refresh → `createAuthClient()` (cliente **descartável**, um por chamada).
- `supabaseAdmin` e os demais clientes: `persistSession/autoRefreshToken: false`.
- Trava em `supabaseClient.js`: se o admin receber sessão, ela é removida e loga
  `[supabase] supabaseAdmin recebeu sessão de usuário`. Ver isso no log = bug novo.
- `getUser(token)` é seguro (não guarda sessão).
- Teste: `tests/routes/auth.test.js` (login e refresh não chamam o admin).

## Webhook da Evolution — `WHATSAPP_WEBHOOK_SECRET` (2026-12-01)

`src/middleware/webhookAuth.js` no `POST /api/webhooks/whatsapp`. **Seguro por padrão** (decisão
do dono): exige o valor da variável no header `x-webhook-secret` (preferível) ou em `?token=`
(comparação em tempo constante). **Sem a variável, recusa tudo (401)** e loga
`[webhook] ... não configurado — eventos RECUSADOS` (no máx. 1×/min). Status de entrega da
Evolution não são gravados enquanto não configurar — sem impacto com o envio suspenso.

**Ativar (decisão do dono — muda env do Render e config da Evolution):**
1. Gerar segredo: `openssl rand -hex 32`.
2. Render → Environment → `WHATSAPP_WEBHOOK_SECRET=<segredo>` (redeploy automático).
3. Painel da Evolution → webhook da instância `crmpartiu`: header `x-webhook-secret: <segredo>`,
   ou URL `https://backend-crmpartiu.onrender.com/api/webhooks/whatsapp?token=<segredo>`.
   Fazer os passos 2 e 3 juntos: entre um e outro os eventos da Evolution recebem 401.
4. Conferir no log que não aparece mais "SEM autenticação" nem "chamada recusada".

Passo a passo completo: `docs/webhook-evolution.md`. Fazer antes de religar envios. Quando os envios
voltarem, avaliar tirar o webhook do limitador `general` (100/15 min por IP) — a Evolution chama
sempre do mesmo IP.

## Consentimento de contato (LGPD) — `contact_consents` (migration 010, APLICADA em 2026-12-01)

- Tabela de **histórico** (somente inserção): cada linha = opt-in/opt-out por canal, com
  `source`, `text_version` e `consent_text` (texto exato exibido = prova). Estado atual = linha
  mais recente por (client_id, channel). Só o backend lê/insere.
- Cadastro público: `marketing_consent: true` + `consent_version` → `recordConsent()`
  (`src/services/consentService.js`, `CONSENT_TEXTS`). Versão desconhecida ou tabela ausente →
  **não registra, loga e o cadastro segue** (`consent_recorded: false` na resposta).
- A Central de Campanhas deve usar esta tabela para filtrar quem pode receber e gravar opt-out.
- `instagram` agora é aceito/salvo no cadastro (antes o público mandava `Instagram` e sumia).

## Central de Campanhas — Fase A (migrations 011 e 012 APLICADAS em 2026-12-01)

Regras do dono e fases: `docs/central-de-campanhas.md`. Código (sem nenhuma rota de envio):
- `src/utils/phone.js` → `normalizePhone()` ("55"+DDD+número; 10 ou 11 dígitos; celular de 11
  começa com 9; DDD 11–99) e `phoneKind()`. Chave de dedup/consentimento/supressão. Nunca
  alterar `clients.phone` — normalizar na hora.
- `src/services/campaigns/eligibility.js` → `checkEligibility(phones)` / `decideEligibility()`:
  opção A (só opt-in comprovável **por número**); supressão `complaint/manual/invalid_number`
  bloqueia sempre; `opt_out` bloqueia salvo novo opt-in posterior. Chamar **antes de cada envio**.
- `src/services/campaigns/optOut.js` → `isOptOutMessage()` (palavra sozinha: SAIR, PARAR, STOP…)
  e `recordOptOut()` (evento `opted_out` + supressão `opt_out`; **lança** se falhar).
- `src/services/campaigns/templates.js` → variáveis `{{primeiro_nome}}`, `{{nome}}`, `{{cidade}}`;
  `validateTemplate()` / `renderTemplate()`.
- Migrations em `docs/sql/`: **011** (`contact_consents.phone_normalized`, `client_id` opcional) e
  **012** (`message_templates`, `whatsapp_suppressions`, `campaigns`, `campaign_messages`,
  `message_attempts`). Nada se apaga (status/somente-inserção); só o backend acessa.
- Consentimento: texto **v2** (`cadastro-2026-12-v2`) e telefone gravado no aceite; v1 mantido
  para histórico (1 aceite sem telefone — não vale para campanhas).

## POST /auth/change-password (troca de senha pelo próprio usuário)

`authMiddleware` + mesmo limitador do login (10 / 15 min) + `changePasswordSchema`
(`src/schemas/authSchema.js`: ≥ 10, letra e número, ≠ atual, ≤ 72). Fluxo no controller:
login com a senha atual num `createAuthClient()` → `updateUser({ password })` com essa sessão
(sem admin) → `signOut({ scope: 'others' })` (derruba outros dispositivos e o login antigo deste
navegador) → grava cookies da sessão nova → `logAction` em `users` com `{ password_changed: true }`
(nunca a senha). Erros do Supabase traduzidos (`same_password`, `weak_password`/`pwned`).

## Supabase corta respostas em 1000 linhas — SEMPRE paginar varreduras

O `Max rows` do PostgREST neste projeto é **1000** (verificado em 2026-11-30). Qualquer
`select` sem `.range()` sobre `clients` (63k+) devolve só 1000 linhas em ordem arbitrária,
**sem erro**. Até 2026-11-30 isso fazia:
- gráficos/listas do dashboard (cidades, origens, aniversariantes, funil, retenção, inativos)
  calcularem sobre uma amostra de 1000;
- a automação de aniversários ver ~1000 dos ~45k clientes do Rio (≈2% dos aniversariantes).

**How to apply:**
- Varredura/agregação → `fetchAllRows(table, columns, applyFilters)` de `src/utils/fetchAll.js`
  (conta, depois busca páginas de 1000 em paralelo, ordenadas por `id`). `applyFilters` é
  chamado por página: não colocar `.order/.range` nele.
- Só precisa de número → `select('id', { count: 'exact', head: true })`, nunca trazer linhas.
- `.in('id', lista)` com milhares de ids estoura a URL → usar `chunk(lista, 200)`.
- `message_logs` também já passou de 1000 linhas.
- Varreduras pesadas do dashboard (cidades, origens, clientes p/ inativos) ficam em cache de
  **1 h** (`FULL_SCAN_TTL_MS`, `src/utils/memo.js`, em memória, por processo). Medido em
  2026-12-01 com **313 mil clientes**: ~32 s por varredura sem cache, ~40 ms com cache.
- `memo` é **stale-while-revalidate**: vencido o TTL, devolve o valor antigo na hora e recalcula
  em segundo plano (erro na atualização mantém o valor antigo). Ninguém espera a varredura
  depois que o cache esquentou uma vez. Dados de cidades/origens podem ter até ~1 h de atraso.
- `server.js` → `warmDashboardCache()`: ao ligar (deploy, sleep do Render), pré-carrega anos
  inválidos, cidades e origens **em sequência** (não disputar CPU do plano gratuito). Só leitura.
- As varreduras sobrecarregam o banco do plano gratuito: outras consultas podem bater
  **statement timeout** enquanto elas rodam (visto em 2026-12-01). Consultas auxiliares não
  podem derrubar telas — ver `safeBirthOutlierYears()`.
- **Cidades e origens via views (migration 009, APLICADA em 2026-12-01 — `docs/proposta-009-views-contagem.md`)**:
  `countByColumn()` sonda a view com GET (`dashboard_city_counts` / `dashboard_lead_source_counts`)
  e, se ela não existir (`PGRST205`/`42P01`/`42501`), volta à varredura e só tenta a view de
  novo após 10 min. Timeout na view **propaga** (não dispara a varredura pesada). Com view,
  TTL do cache = 5 min. A normalização de cidade continua em JS (`normalizeCity`).
- **HEAD esconde erro**: `select(..., { count: 'exact', head: true })` em tabela/view inexistente
  volta 204 com `count: null` e `error: null`. `fetchAllRows` agora lança `COUNT_UNAVAILABLE`
  nesse caso — nunca devolver `[]` em silêncio. Para checar existência, usar GET (`.limit(1)`).

### GET /dashboard/birthdays/summary — usado pelo dashboard

`?month=12&day=1` (opcionais; padrão = hoje em America/Sao_Paulo; inválidos → 400).
Retorna `{ month, day, month_total, today_total, today: [{ id, name, city, birth_date }] }`
— contagens com `head: true` + amostra de até 20 (ordem por nome). ~0,5 s e ~3 KB.
Validado contra a busca completa (2026-12-01): 01/12 → mês 25.133 / dia 823; 29/02 e 17/11
também idênticos. O front manda month/day do navegador (o servidor roda em UTC).
`GET /dashboard/birthdays` (mês inteiro, todas as colunas — 25 mil linhas / 7 s) continua
existindo, mas **não deve ser usado em telas**.

### Aniversariantes: filtro no banco por ano (`src/utils/birthDate.js`)

Sem view/RPC (mudança de schema), o filtro de mês/dia é gerado ano a ano de 1900 até o ano
atual: `birthMonthOrFilter(m)` → `.or(...)` com um intervalo por ano; `birthDayDates(m, d)`
→ `.in('birth_date', ...)` (29/02 só em ano bissexto). Anos fora desse intervalo (erro de digitação: 1196, 1888,
2061, 2063, 2064) são descobertos por `birthOutlierYears()` (cache 10 min) e entram no filtro
também — dashboard, lista (`GET /clients?month=`) e automação contam as mesmas pessoas.
`birthOutlierYears` faz 2 consultas pelo índice de `birth_date` (uma por ponta); paginar por
`id` varria a tabela e deu timeout. Quem consome usa **`safeBirthOutlierYears()`**: se o banco
estiver ocupado, segue sem os anos inválidos (≤ 7 pessoas fora da contagem) e loga aviso.

Validado contra varredura completa: novembro = 4734 (indicador e lista); 07/12 RJ c/ telefone = 122.

## GET /dashboard/status — definições

`{ customers, active_90d, interactions_total }`
- `customers` — `bought_with_partiu = true`
- `active_90d` — clientes distintos com `interactions` nos últimos 90 dias
- `interactions_total` — se 0, `active_90d` não tem base: o front mostra "Clientes cadastrados"

Antes contava `status = 'active'/'inactive'` — valores que nem o CHECK de 001 aceita.

## Divergências entre migrations e o banco de PRODUÇÃO (verificado 2026-11-30)

- `clients.status` **não existe** em produção (001 cria; nunca foi aplicada assim). Não filtrar por ela.
- `audit_logs` **existe desde 2026-12-01** (006 revisada, aplicada pelo SQL Editor). Antes não
  existia e `logAction`/`GET /audit/*` falhavam em silêncio. O arquivo antigo
  `006_create_audit_log.sql` (nunca aplicado) foi substituído por `006_audit_logs.sql`.
- `message_logs` **protegida desde 2026-12-01 (migration 008, aplicada no SQL Editor)**: RLS
  ligado, **nenhuma policy**, `anon`/`authenticated` sem privilégio; só `service_role` acessa.
  Antes, a policy "service role full access" valia para `{public}` com `USING (true)` e a chave
  anon lia/gravava/apagava tudo. SQL e rollback em `docs/sql/008_*` (raiz do projeto).
  **Todo acesso a `message_logs` precisa usar `supabaseAdmin`** — o cliente anon recebe 42501.
  Ao criar policy no Supabase, sempre usar `TO <papel>`: sem isso ela vale para `public`.
- `client_events` e `client_music_genres` também legíveis pela anon (só ids).
  `clients` e `interactions` estão protegidas.
- `interactions` está **vazia** (não há tela que registre interações) — engajamento, retenção
  e inativos (100%) não têm base real.
- `lead_source` vazio em ~99,8% da base.
- Evolution API: instância `crmpartiu` com `state: close` (WhatsApp desconectado). Todo envio
  falha com HTTP 500 desde ~2026-05-19 (940 `failed` em `message_logs`). Reconectar via QR
  code no painel da Evolution — não é problema de código.

## Endpoint GET /clients — ordenação

`listClientsFiltered` ordena por `created_at DESC, id DESC` **antes** do `.range()`.

Os dois critérios são obrigatórios e não devem ser removidos:

- Sem `ORDER BY`, o Postgres devolve as linhas em ordem arbitrária e o `.range()` pagina
  em cima disso — cadastros novos não caem na página 1 e registros repetem ou somem ao
  navegar entre páginas.
- O desempate por `id` é necessário porque a importação em massa grava milhares de linhas
  com `created_at` idêntico (a carga de 2026-08-24 tem ~15 mil linhas no mesmo timestamp).
  Só `created_at` não define uma ordem total, então a paginação volta a ser instável.

## Regras da IA de mensagens (`aiMessageService.js`)

- A IA faz **apenas o primeiro contato** — desperta curiosidade e convida a responder
- **Nunca** mencionar desconto, percentual, valor ou oferta concreta
- Após o cliente responder, um humano assume a conversa e negocia
- Fallback de segurança: `.replace(/\[nome\]/gi, name)` em todos os retornos

### D-7 (`PRE_BIRTHDAY_VARIATIONS`)
- 10 variações fixas, sem IA, sem nome do cliente
- Tom casual, pergunta aberta sobre planos de aniversário
- Padrão aprovado: opener curto (saudação) + body com pergunta sobre onde vai comemorar

## Próximos passos pendentes
1. **Templates editáveis** — tabela `message_templates` no Supabase, prompts via interface
2. **Relatório mensal** — métricas de envio, resposta e conversão
