# 01 — Architecture

This document describes the system's shape: runtimes, layers, how a request flows, how data is
stored, and where the security boundaries are. For behaviour in motion, read `02-WORKING.md`;
for the acquisition subsystem specifically, read `03-ACQUISITION.md`.

---

## 1. One repository, two products, four runtimes

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                                  USERS                                      │
│            students (public site)          administrators (/admin)          │
└───────────────────────────────────┬─────────────────────────────────────────┘
                                    │ HTTPS
┌───────────────────────────────────▼─────────────────────────────────────────┐
│                        NEXT.JS APPLICATION (app/)                            │
│  pages (67) · route handlers (39) · server components · Tailwind UI          │
│  lib/queries.ts · lib/catalogue*.ts · lib/auth.ts · lib/http.ts              │
└───────────────┬──────────────────────────────────────┬──────────────────────┘
                │ lib/db.ts (async port)                │ storage abstractions
      ┌─────────▼──────────┐                  ┌────────▼─────────────┐
      │ SQLite (Node)      │                  │ local filesystem     │
      │ better-sqlite3     │                  │ or Cloudflare R2     │
      │ OR D1 (Workers)    │                  │ (FILES / R2_* )      │
      └─────────▲──────────┘                  └────────▲─────────────┘
                │                                      │
┌───────────────┴──────────────────────────────────────┴──────────────────────┐
│                        ACQUISITION PLATFORM                                  │
│                                                                              │
│  Node worker (scripts/worker.ts)          Cloudflare acquisition Worker      │
│   ├─ lease + process ingestion jobs        ├─ Queue consumers                │
│   ├─ drain discovery_runs                  ├─ WorkflowEntrypoint (durable)   │
│   └─ scheduler (daily/weekly)              ├─ Cron (02:00, Mon 03:00)        │
│                                            └─ service binding → PDF container│
│                                                                              │
│  lib/acquisition/*  ── pipeline, discovery, research, safety, storage,       │
│                        queue, outcomes, AI, PDF, commands, copilot,          │
│                        coverage, doctype, providers, naming, drive           │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Why two runtimes for acquisition?**
The Node path is what actually runs in Docker/Render today and is the reference implementation.
The Cloudflare path is a durable, scale-out implementation (Queues + Workflows + R2 + Cron +
Containers) that is deployable with `wrangler.jsonc`. They share the schema and many library
modules but have separate entry points. When you change acquisition behaviour, decide which
runtime you are targeting.

---

## 2. Directory architecture

```
app/                 Next.js App Router: pages, layouts, API route handlers
  api/               JSON + file endpoints (public and admin)
  admin/             admin console pages (catalogue, acquisition, requests, …)
  (public pages)     home, resources, subjects, notes, pyqs, universities, send, …
components/          React client/server components (48 files)
lib/                 All domain logic (55 files)
  acquisition/       19 files — the acquisition platform
  academic/          revision-sheet content + PDF generation, AKTU scheme
  database/          driver implementations (sqlite, d1, shared constants)
  pdf/               PDF document/compression helpers
containers/pdf/      Dockerised PDF processing service (Node server.mjs)
workers/             Cloudflare Workers: acquisition, web entry, pdf container
db/                  schema.sql, acquisition.sql, d1 migrations, seeds
data/                committed manifests and self-made study content
scripts/             operational CLIs, worker, e2e/acceptance tests (34 files)
tests/               node:test suites (11 files) + fixtures
docs/                older prose docs + audit reports (partly stale)
agent-docs/          this code-derived documentation set
```

---

## 3. Runtime topology

### 3.1 Node (development, Docker Compose, Render)

- **Web process:** `next start` (Docker) or `next dev` (local). Synchronous filesystem and
  `better-sqlite3` are available. Database file: `DATABASE_PATH`, default
  `db/freeresources.db`.
- **Worker process:** `npm run worker` → `tsx scripts/worker.ts`. Long-lived loop. Same
  database file and same acquisition storage directory as the web process.
- **Persistence:** Docker Compose mounts `fr-data` (SQLite) and `fr-storage` (uploads +
  acquisition). Render mounts a 5 GB disk at `/data`.
- **Boot hook:** `instrumentation.ts` runs once per server start; it calls the DB bootstrap so
  schema and the first administrator exist.

### 3.2 Cloudflare web Worker (OpenNext)

- Entry: `workers/web-entry.js` wraps the OpenNext fetch handler and also receives Cron
  Triggers (`*/15 * * * *`). It calls the autonomous tick route internally.
- Bindings: `DB` (D1), `FILES` (R2), `ASSETS` (static assets), vars
  `MAX_UPLOAD_MB`, `NEXT_PUBLIC_SITE_URL`.
- Routes: `oknotes.in`, `www.oknotes.in/*`, `freesources.pghunter.in`.
- `lib/db.ts` detects workerd via `navigator.userAgent === "Cloudflare-Workers"` and loads the
  D1 driver dynamically. `lib/cloudflare-context.ts` exposes bindings to route handlers.

### 3.3 Cloudflare acquisition Worker

- Entry: `workers/acquisition/src/index.ts`. Bindings: `DB` (D1), three R2 buckets
  (`R2_ORIGINALS`, `R2_DERIVATIVES`, `R2_PUBLISHED`), two Queues
  (`DISCOVERY_QUEUE`, `INGESTION_QUEUE`), `INGESTION_WORKFLOW`, service `PDF_PROCESSOR`.
- Cron: daily `0 2 * * *` (coverage discovery) and weekly `0 3 * * 1` (source recheck).
- Durable Workflow: `IngestionWorkflow` (`workers/acquisition/src/workflow.ts`), instance id
  `job-<jobId>`, waits up to 7 days for an `approval` event.
- This Worker does **not** serve the site and does **not** create catalogue `resources` rows.

### 3.4 PDF container Worker

- `workers/pdf-container/src/index.ts` defines a Durable Object `PdfContainer` backed by
  `containers/pdf/Dockerfile` and `containers/pdf/server.mjs`.
- The acquisition Worker reaches it through the `PDF_PROCESSOR` service binding. If Containers
  are unavailable, acquisition still runs (the binding is optional at the Node layer).

---

## 4. Layering inside `lib/`

```
┌──────────────────────────────────────────────────────────────┐
│ presentation: app/**, components/**                          │
├──────────────────────────────────────────────────────────────┤
│ HTTP/API: lib/http.ts, app/api/**/route.ts                   │
│ auth: lib/auth.ts, lib/oauth.ts, lib/ai-quota.ts             │
├──────────────────────────────────────────────────────────────┤
│ domain services                                              │
│  catalogue: queries, catalogue, catalogue-publish, health    │
│  admin: admin, admin-write, admin-resources, admin-contrib.  │
│  learners: learners; academic: academic/*                    │
│  acquisition: acquisition/*                                  │
├──────────────────────────────────────────────────────────────┤
│ data port: lib/db.ts → lib/database/{sqlite,d1,shared}.ts    │
│ storage: lib/storage.ts, lib/resource-files.ts,              │
│          lib/acquisition/storage.ts                          │
├──────────────────────────────────────────────────────────────┤
│ externals: OpenAI-compatible API, Brave, Tavily, Google      │
│ Drive, Ghostscript, Tesseract, Parrot FastAPI, R2/S3         │
└──────────────────────────────────────────────────────────────┘
```

**Rule of thumb:** pages and route handlers should be thin. If logic involves more than one
query or any external call, it belongs in `lib/`.

---

## 5. Request flow

### 5.1 Public page (server component)

```
GET /subjects/aktu/btech-cse/semester-3
  → app/subjects/[slug]/[category]/page.tsx
  → lib/queries.ts (catalogue reads)
  → lib/db.ts → SQLite or D1
  → React server render (components/*)
```

Search params are parsed with `lib/params.ts`; formatting with `lib/format.ts`; site metadata
with `lib/site.ts`.

### 5.2 Public API route

```
POST /api/send/analyse
  → guardOrigin(request)         (lib/http.ts)
  → rateLimit(clientIp(request)) (in-process, per instance)
  → parseJson(request, zodSchema)
  → domain logic (lib/…)
  → ok() / fail() JSON with Cache-Control: no-store
```

### 5.3 Admin route

```
POST /api/admin/acquisition/actions
  → requireAdminApi()            (session cookie → users.role = 'admin')
  → switch (action)              (~40 actions)
  → lib/acquisition/* or direct SQL
  → ok({ … })
```

Admin *pages* live under `app/admin/**` and use `lib/admin.ts` / `lib/admin-*.ts` for reads.
Mutating admin actions mostly go through the JSON API routes, not server actions.

### 5.4 File delivery

```
GET /api/download/[fileId]
  → look up resource_files row
  → storage.get(storage_key)   (local FS or R2 FILES binding)
  → stream with Content-Disposition
GET /api/preview/[fileId]      → inline PDF
GET /api/parrot/download       → generated revision PDF
```

---

## 6. Database architecture

### 6.1 The port

`lib/db.ts` exports `one`, `all`, `run`, `exec`, `batch`, `transaction`, `ensureAdminAccount`.
It chooses exactly one driver per runtime:

- **workerd:** `createD1Client(env.DB)` — asynchronous, batches statements, normalises
  `undefined`/booleans, bootstraps admin.
- **Node:** `createSqliteClient()` — `better-sqlite3`, WAL, applies `db/schema.sql` +
  `db/acquisition.sql` + the 13 column patches in `lib/database/shared.ts`, bootstraps admin.

`transaction()` is **not** a real interactive transaction on D1; it only ensures the client
exists and runs the callback. Keep multi-statement writes idempotent/batched.

### 6.2 Schemas

- `db/schema.sql` — 22 base tables: users, sessions, universities, colleges, programmes,
  branches, academic_years, subjects, categories, resources, resource_files, downloads,
  contributions, requests, tickets, community_links, advertisements, faqs, announcements,
  site_settings, search_queries, audit_log.
- `db/acquisition.sql` — 22 acquisition tables: institutions, institution_aliases, curricula,
  curriculum_subjects, document_assets, document_versions, syllabus_versions, syllabus_units,
  institution_curricula, discovery_sources, discovery_runs, discovered_candidates,
  ingestion_jobs, ingestion_job_events, document_repairs, resource_slug_aliases,
  acquisition_settings, copilot_conversations, copilot_messages, copilot_actions,
  source_recommendations, research_runs.
- `db/d1/0001…0008` — ordered migrations used by `wrangler d1 migrations apply`. `0004` adds
  research tables, `0005` revision sheets, `0006` resources unit/content columns, `0007`
  learner tables, `0008` Google OAuth.
- `db/local-verification-seed.sql` — local-only verification fixture.

Full column-level detail: `04-DATA-MODEL.md`.

### 6.3 Data ownership

- **Catalogue truth:** `resources` + `resource_files`, joined to subjects/universities/etc.
- **Acquisition truth:** `document_assets` + `document_versions` (the acquired file and its
  metadata) and `ingestion_jobs` (the work item). A candidate becomes a job; a verified job
  becomes an asset; an approved asset is published into `resources`/`resource_files`.
- **Discovery truth:** `discovery_sources` → `discovery_runs` → `discovered_candidates`.
- **Audit truth:** `ingestion_job_events` (timeline), `document_repairs`, `audit_log`,
  `copilot_actions`.

---

## 7. Authentication and authorization

- Session cookie (`lib/auth.ts`) → `sessions` table → `users`.
- Passwords: `scrypt` with per-user salt (`scrypt:<salt>:<hash>`).
- Google OAuth: `lib/oauth.ts`, `users.google_sub`, routes under `/api/auth/google/*`.
- Roles: `student` and `admin`. Admin pages/APIs check `role === 'admin'`.
- Bootstrap admin: `ADMIN_EMAIL` / `ADMIN_PASSWORD`. In production the password must be
  ≥ 12 chars, not the documented dev password, or bootstrap refuses.
- Origin guard: `guardOrigin()` rejects cross-site browser writes for public POSTs. Non-browser
  clients without `Origin` are allowed (CLI/tests).
- Rate limiting: in-process token bucket (`rateLimit`) on public write endpoints. It is per
  instance, not global.
- Acquisition tick auth: `x-acquisition-tick: <ACQUISITION_TICK_TOKEN>` **or** an admin session.

---

## 8. Storage architecture

Two independent abstractions, deliberately separate:

| Concern | Module | Backends |
| --- | --- | --- |
| Public uploads / catalogue files | `lib/storage.ts`, `lib/resource-files.ts` | local `STORAGE_DIR`, Cloudflare `FILES` R2 binding |
| Acquired documents | `lib/acquisition/storage.ts` | local `ACQUISITION_STORAGE_DIR`, S3-compatible R2 via `R2_*` keys |

Acquisition storage supports put/get/exists/delete/signed URL and SHA-256 dedupe. Keys are bare
filenames (e.g. `abc123.pdf`). The Cloudflare acquisition Worker uses native bindings instead
of S3 keys (`workers/acquisition/src/container.ts` and workflow code).

---

## 9. AI architecture

- `lib/acquisition/ai.ts`: minimal OpenAI-compatible chat client. If `AI_API_KEY` is empty,
  callers get a clear "AI disabled" result; classification falls back to the deterministic
  evidence classifier in `lib/acquisition/doctype.ts`.
- `lib/acquisition/research.ts`: the source-research agent. It plans searches, parses results,
  scores domains, and optionally asks the LLM to refine. It writes `research_runs` and
  `source_recommendations`.
- `lib/acquisition/copilot.ts`: admin copilot. It has a read-only tool registry over catalogue
  and acquisition data and can *propose* actions (`copilot_actions`), which an admin must
  approve. It cannot execute directly.
- `lib/ai-quota.ts`: per-learner AI usage limits (`learner_ai_usage`).
- `lib/parrot-*.ts`, `lib/chat-format.ts`: the Parrot tutor. It is implemented directly in
  `/api/parrot` using the same OpenAI-compatible AI client (`lib/acquisition/ai.ts`), with
  optional web search and catalogue context. There is **no external Parrot backend in the
  current code**; `.env.example`'s `PARROT_API_BASE_URL` is stale.

---

## 10. Security boundaries (must survive refactors)

1. **SSRF/egress:** `lib/acquisition/safety.ts` blocks non-http(s), credentials in URL,
   non-standard ports, private/link-local IPv4/IPv6, DNS rebinding-ish cases, >3 redirects,
   >40 MB bodies, and non-`%PDF-` payloads. Applied to every automated fetch and to
   `probe_url`.
2. **robots.txt:** enforced for crawler/discovery mode. Manual admin imports are allowed but
   recorded as manual (`importMode`) and still SSRF/size-checked.
3. **No auth bypass:** Drive links that need a login produce `needs_authorization`, never a
   credential-guessing flow.
4. **Human gate:** scraped content cannot reach `resources` without an approval action.
5. **Upload validation:** MIME/size checks, `MAX_UPLOAD_MB`, filename sanitisation, PDF
   signature checks.
6. **JSON APIs:** zod validation, origin guard, rate limits, `Cache-Control: no-store`.
7. **Secrets:** only env/Worker secrets. `wrangler.jsonc` must not contain real tokens.

---

## 11. What is intentionally *not* here

- No ORM, no query builder. Raw SQL with parameter binding.
- No background job framework beyond the hand-rolled lease queue + Cloudflare Queues/Workflows.
- No client-side state library; React server components + forms.
- No auto-publishing of scraped documents, ever.
- No scraping of logins/paywalls.
- No test database server; tests use a scratch SQLite file or a running dev server.
