# 07 — Developer guide

Everything you need to run, test, debug, and extend the project locally.

---

## 1. Prerequisites

- **Node.js 22** (Docker uses `node:22-bookworm-slim`; Next 16 needs ≥ 20.9).
- **npm** (lockfile committed; use `npm ci` for reproducible installs).
- Optional: **Ghostscript** (`gs`) for PDF repair/compression. Without it those stages report
  "unavailable" and keep the original.
- Optional: **Python 3** for `scripts/pdf-pages.py` (page image rendering).
- Optional: **Docker** for the container/Cloudflare PDF path.
- No database server: SQLite is a file.
- No `git` in this checkout (tarball extract). Use copies/diffs manually.

---

## 2. First run

```bash
cd Freesources.in
npm install                 # or npm ci
cp .env.example .env        # edit as needed
npm run db:migrate          # base schema
npm run db:seed             # reference data (no sample resources)
# optional dev fixtures:
npm run db:seed:fixtures

npm run dev                 # http://localhost:3000
# in a second terminal:
npm run worker              # acquisition worker
```

A fresh database seeds an admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD`. Locally, an empty
`ADMIN_PASSWORD` falls back to the documented dev password (`FreeResources@2026`); production
refuses that. Log in at `/login`, then open `/admin`.

> The worker is a **separate process**. Without it, queued acquisition jobs never move. The web
> app alone can browse, submit, and administer, but not process the queue.

---

## 3. Commands (`package.json`)

### Development / build

| Command | Does |
| --- | --- |
| `npm run dev` | Next dev server. |
| `npm run build` | Next production build. |
| `npm start` | Next production server. |
| `npm run typecheck` | `tsc --noEmit`. |
| `npm run typecheck:workers` | Workers TS project. |
| `npm run worker` | Node acquisition worker (`tsx scripts/worker.ts`). |
| `npm run worker -- --once` | Drain queue then exit. |

### Database / seeds

| Command | Does |
| --- | --- |
| `npm run db:migrate` | Apply `db/schema.sql` (+ 2 columns). |
| `npm run db:seed` | Reference metadata. |
| `npm run db:seed:fixtures` | + fabricated sample catalogue. |
| `npm run db:seed:aktu` | AKTU institution/curricula/source. |
| `npm run d1:schema` | Regenerate D1 migrations from SQLite schema. |
| `npm run d1:export` | Export SQLite → `db/d1-data/data.sql` + `expected-counts.json` + `db/d1-data/text/` (gitignored; not in a fresh checkout). |
| `npm run d1:verify` | Verify D1 vs export. |
| `npm run data:aktu:export/import/verify` | AKTU manifest pipeline. |

### Tests

| Command | Does |
| --- | --- |
| `npm run test:agent` | Offline `node:test` suites (no server). |
| `npm run test:acquisition` | HTTP e2e against a running dev server (`scripts/acquisition-e2e.mjs`). |
| `npm run test:admin` | Admin e2e against a running dev server (`scripts/admin-e2e.mjs`). |
| `npm run test:api` | **Broken:** points at missing `scripts/e2e.mjs`. |
| `npm run test:acquisition:acceptance` | Offline scratch-DB acceptance (`tsx`). |

### Ops / verification

| Command | Does |
| --- | --- |
| `npm run storage:check` | Real storage put/get/dedupe/signed URL/delete. |
| `npm run pdf:check` | Real compression measurements. |
| `npm run catalog:audit` | Dry-run sample/broken audit. |
| `npm run catalog:cleanup` | Apply cleanup + remove files + report. |
| `npm run audit:aktu` | Read-only PDF/data-quality audit. |
| `npm run fix:aktu` | Evidence-backed corrections (dry-run by default). |
| `npm run docs:reclassify` | Re-run classifier on staged docs. |
| `npm run ai:rotate` | Rotate AI key without shell history. |

### Cloudflare

| Command | Does |
| --- | --- |
| `npm run cf:dev` | Acquisition Worker local (`wrangler dev`). |
| `npm run cf:build:web` | OpenNext build wrapper. |
| `npm run cf:dev:web` | Web Worker local. |
| `npm run cf:deploy:web` | Deploy web Worker. |
| `npm run cf:deploy` | Deploy acquisition Worker. |
| `npm run cf:deploy:pdf` | Deploy PDF container Worker. |
| `npm run d1:migrate:local` | Apply D1 migrations locally. |
| `npm run d1:import:local` | Import `db/d1-data/data.sql` locally. |

---

## 4. Environment variables

`.env` is read by Next automatically; `scripts/worker.ts` calls `loadEnv()` (`.env.local` then
`.env`) **before** other imports. Existing `process.env` values win.

### Core

| Var | Default | Purpose |
| --- | --- | --- |
| `DATABASE_PATH` | `db/freeresources.db` | SQLite file. |
| `STORAGE_DIR` | `storage/uploads` | Public uploads. |
| `ACQUISITION_STORAGE_DIR` | `storage/acquisition` | Acquired document store. |
| `NEXT_PUBLIC_SITE_URL` | `http://localhost:3000` | Canonical origin, metadata, origin guard. |
| `APP_ORIGIN` / `APP_URL` | — | Additional allowed origins. |
| `MAX_UPLOAD_MB` | 20 | Public upload cap. |
| `SEND_AUTO_PUBLISH` | on | `0` pauses Send entirely (503). |
| `WORKER_POLL_MS` | 2000 | Worker loop interval. |

### Admin

| Var | Purpose |
| --- | --- |
| `ADMIN_EMAIL` | Bootstrap admin email (default `admin@freeresources.in`). |
| `ADMIN_PASSWORD` | Bootstrap password; production needs ≥ 12 chars, not the dev default. |

### AI / search

| Var | Purpose |
| --- | --- |
| `AI_BASE_URL` | OpenAI-compatible base (default from `AI_PROVIDER` preset). |
| `AI_API_KEY` | Enables classification/copilot/Parrot. Empty = disabled. |
| `AI_MODEL` | Model id. |
| `AI_PROVIDER` | Preset: openai/gemini/openrouter/groq/custom. |
| `BRAVE_SEARCH_API_KEY` | Preferred web search. |
| `TAVILY_API_KEY` | Fallback web search. |

### Storage (acquisition R2)

| Var | Purpose |
| --- | --- |
| `ACQUISITION_STORAGE_DRIVER` | `local` (default) or `r2`. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | S3 credentials. |
| `R2_BUCKET_NAME` | Bucket. |
| `R2_ENDPOINT` | Optional custom endpoint. |
| `R2_PUBLIC_BASE_URL` | Optional public delivery domain. |

### PDF / OCR

| Var | Purpose |
| --- | --- |
| `GHOSTSCRIPT_BIN` | Ghostscript path; empty probes PATH/known paths. |
| `ACQUISITION_OCR` | Enable OCR where supported. |

### Google

| Var | Purpose |
| --- | --- |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Web OAuth sign-in. |
| `GOOGLE_REDIRECT_URI` | Optional explicit callback. |
| `GOOGLE_DRIVE_API_KEY` | Public Drive files. |
| `GOOGLE_DRIVE_ACCESS_TOKEN` | Short-lived OAuth token. |
| `GOOGLE_DRIVE_REFRESH_TOKEN` + `GOOGLE_DRIVE_CLIENT_ID` + `GOOGLE_DRIVE_CLIENT_SECRET` | Drive OAuth. |

### Parrot / internal

| Var | Purpose |
| --- | --- |
| `PARROT_API_BASE_URL` | **stale/unused** | The current Parrot route calls the AI endpoint directly; no external backend. |
| `ACQUISITION_TICK_TOKEN` | Shared secret for `x-acquisition-tick`. |
| `ADMIN_API_TOKEN` | Cloudflare acquisition Worker fetch auth. |
| `ACQUISITION_ALLOW_LOCAL_FETCH` | Test-only SSRF bypass (`1`). Never production. |
| `CLOUDFLARE_D1_*` | Legacy REST D1 read path. |
| `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_API_TOKEN` | Wrangler/scripts. |
| `D1_CONFIG` / `D1_DATABASE` | Script D1 selection. |
| `APP_ORIGIN` | Origin guard for hosted deployments. |
| `ACQUISITION_CRAWL_DEBUG` | Verbose crawler logs. |

**Never commit real values.** `wrangler.jsonc` secrets go through `wrangler secret put`.

---

## 5. How to work on the acquisition pipeline

### 5.1 Run one job end to end

1. `npm run dev` + `npm run worker` (or `npm run worker -- --once`).
2. Log in as admin → `/admin/acquisition/hunter`.
3. Paste a real PDF URL for a subject and submit (manual URL). This creates a run + job at
   `selected`.
4. Watch `npm run worker` logs; the job advances stage by stage.
5. At `awaiting_approval`, open `/admin/acquisition/pipeline`, review metadata, approve.
6. Verify the resource appears in `/subjects/...` and `/api/catalogue?subject=...`.
7. Run the same URL again to confirm duplicate rejection.

### 5.2 Inspect a job

```bash
sqlite3 db/freeresources.db \
  "select id,stage,state,attempt,outcome,last_error from ingestion_jobs order by created_at desc limit 5;"
sqlite3 db/freeresources.db \
  "select stage,state,level,message,created_at from ingestion_job_events where job_id='...' order by created_at;"
```

The job payload is JSON in `ingestion_jobs.payload`; it may contain a PDF password, so avoid
dumping it into logs.

### 5.3 Force a retry

Admin action `retry_job` resets to `queued`, `attempt=0`. Or:

```sql
UPDATE ingestion_jobs SET state='queued', attempt=0, next_run_at=datetime('now'),
  lease_owner=NULL, lease_expires_at=NULL WHERE id='...';
```

### 5.4 Clear a stuck lease

If a worker died mid-stage, the lease expires on its own. To force it:

```sql
UPDATE ingestion_jobs SET lease_owner=NULL, lease_expires_at=NULL WHERE id='...';
```

### 5.5 Test offline

`npm run test:acquisition:acceptance` uses a scratch DB, scratch storage, and a generated PDF.
It never touches the network or your dev catalogue. `npm run test:agent` is fully offline.

### 5.6 Test the real HTTP path

```bash
npm run dev
npm run test:acquisition     # logs in, adds a URL, runs the worker, approves, publishes
npm run test:admin
```

These expect a dev server; set `E2E_BASE` if not `http://localhost:3000`.

---

## 6. Recipes

### Add a public page

1. Create `app/<route>/page.tsx` (server component).
2. Read data through `lib/queries.ts` / `lib/catalogue.ts`.
3. Use existing components (`PageHeader`, `ResourceCard`, …).
4. Add metadata via `lib/site.ts` / `generateMetadata`.
5. Add the route to `app/sitemap.ts` if it is public/indexable.
6. Check mobile nav (`components/mobile-nav.tsx`) and desktop nav if it belongs there.

### Add an API route

1. `app/api/<path>/route.ts`.
2. `guardOrigin` for browser POSTs; `rateLimit` for public writes.
3. `parseJson` + zod for JSON bodies, or `request.formData()` for uploads.
4. `requireAdminApi` for admin.
5. Use `ok`/`fail` and `Cache-Control: no-store`.
6. Document it in `05-API-REFERENCE.md`.

### Add a table/column

1. `db/schema.sql` or `db/acquisition.sql` (`CREATE TABLE IF NOT EXISTS`, indexes).
2. New `db/d1/000N_*.sql` (additive/idempotent).
3. Update local SQLite bootstrap if it must exist at boot (columns → `addColumnIfMissing`;
   tables → extend `sqlite.ts`).
4. Update `04-DATA-MODEL.md` and `06-FILE-MAP.md`.

### Add an acquisition admin action

1. Add a `case` in `app/api/admin/acquisition/actions/route.ts`.
2. Validate inputs; use `lib/acquisition/*` helpers.
3. Record `recordEvent` (jobs) or `auditAcquisition` (admin).
4. Wire the UI in `app/admin/acquisition/**`.
5. Add a copilot tool only if it is safe; mutating tools must go through `proposeAction`.
6. Document in `05-API-REFERENCE.md` §10.

### Add a discovery provider

See `03-ACQUISITION.md` §19. Implement in `discovery.ts`, add to `searchProviders()`, test in
`tests/agent/providers.test.ts`, update health/status.

### Add a document type

See `03-ACQUISITION.md` §19. Update `doctype.ts`, `KIND_CATEGORY`, labels, tests, and metadata
mapping.

### Change storage

- Public uploads: `lib/storage.ts` (`savePdfUpload`, `readStoredFile`, `deleteStoredFile`).
- Acquisition: `lib/acquisition/storage.ts` (`storage().put/get/exists/delete/signedUrl`).
- On Cloudflare, use the R2 bindings (`FILES`, `R2_*`), not S3 keys.
- Run `npm run storage:check` after any change.

### Add an env var

1. Add to `.env.example` with a comment.
2. Read it lazily (module-level `process.env.X` is fine in Next, but worker scripts must call
   `loadEnv()` first).
3. Add to `08-DEPLOYMENT.md` and the relevant deployment config (Docker/Render/Wrangler).
4. Never log the value; redact in errors (`providers.redactSecrets`).

---

## 7. Debugging

### Worker not processing

- Is `npm run worker` running? The web app does not process jobs.
- Check `ingestion_jobs.state`/`lease_expires_at`; a live lease blocks re-claim.
- Is the job at `awaiting_selection`/`awaiting_approval`? Those are intentionally not leased.
- Check `next_run_at` (backoff).
- Check `last_error` and `ingestion_job_events`.

### Discovery finds nothing

- `discovery_enabled` setting and source `enabled`.
- Search provider key (`BRAVE_SEARCH_API_KEY`/`TAVILY_API_KEY`); without one only official
  sitemap/index crawling runs.
- `robots.txt` may block the crawler (check `probe_url`).
- SSRF guard may reject the host (private DNS, non-standard port).
- Check `discovery_runs.error` / `stats`.

### Download stage fails

- `failed_download` for 4xx/5xx; `invalid_document` for HTML/non-PDF.
- `needs_authorization` for Drive/login/encrypted.
- Size cap (`max_download_mb`) and redirect cap.
- Robots hard block in crawler mode; use an admin manual URL only if you have the right.

### PDF preview/download 404/410

- `resource_files.storage_key` must exist in the configured storage.
- Local: file under `STORAGE_DIR`; R2: object in `FILES`.
- `npm run storage:check` and `/api/admin/catalogue/health`.
- Files require a learner session (redirect to `/learner`).

### AI features say "not configured"

- `AI_API_KEY` empty or invalid. `/api/admin/acquisition/health?probe=1` gives a redacted
  diagnosis. Classification falls back to the evidence classifier.

### Local features fail with "no such table/column"

You hit the local-vs-D1 migration drift. See `04-DATA-MODEL.md` §7. Either apply the missing
`db/d1/000N` SQL manually to the SQLite file, or add it to the bootstrap path.

### Tests fail because the DB is dirty

`test:agent` uses scratch DBs; `test:acquisition`/`test:admin` use the running server's DB and
clean up their own rows. Use a disposable database for e2e:

```bash
DATABASE_PATH=/tmp/oknotes-e2e.db npm run db:migrate
DATABASE_PATH=/tmp/oknotes-e2e.db npm run db:seed
DATABASE_PATH=/tmp/oknotes-e2e.db npm run dev
```

---

## 8. Code style and conventions

- TypeScript, 2-space indent, double quotes, semicolons.
- Named exports; default exports only for Next pages/layouts where required.
- `type` over `interface` unless extending.
- Async/await; no floating promises.
- SQL: uppercase keywords, parameter placeholders `?`, one statement per call unless `batch`.
- Comments explain *why* (especially non-obvious policy decisions), not *what*.
- UI: server components by default; `"use client"` only for interactivity.
- Errors: return honest, actionable messages; never claim success you did not observe.
- No `any` unless wrapping an external untyped API; prefer `unknown` + narrowing.
- Keep route handlers thin; put logic in `lib/`.

---

## 9. Known pitfalls (verified)

1. **Local SQLite misses D1 migrations 0003–0008.** See `04-DATA-MODEL.md` §7.
2. **`scripts/migrate.mjs` is incomplete** (only two columns).
3. **`test:api` is broken** (missing `scripts/e2e.mjs`).
4. **`lib/d1-remote.ts` / `.env.example` reference a missing `lib/d1-hydrate.ts`.** The async
   DB port is the real mechanism.
5. **`transaction()` is not a real transaction on D1.** Use `batch`.
6. **`better-sqlite3` cannot run in workerd.** Never import it in code reachable from Workers;
   `scripts/build-worker.mjs` removes it from the OpenNext bundle for this reason.
7. **Rate limiting is per process.** Multiple instances do not share buckets.
8. **The Node worker and web process must share the DB and storage paths.** Docker Compose does
   this with volumes; a misconfigured `DATABASE_PATH` silently splits them.
9. **The worker loads `.env` itself.** If you add config read at import time before `loadEnv()`,
   it will be empty.
10. **`NEXT_PUBLIC_*` is baked at build time.** Changing it requires a rebuild.
11. **Two acquisition implementations** (`lib/acquisition` vs `workers/acquisition`). Check
    which one your deployment uses.
12. **The mock/sample catalogue is opt-in.** `db:seed` creates no resources; use
    `--with-fixtures` for demos and never in production.
13. **`ACQUISITION_ALLOW_LOCAL_FETCH=1` disables SSRF protection.** Tests only.
14. **D1 booleans/undefined are normalised by the driver**, but raw SQL still stores 0/1.
15. **Public files require a learner session**, so `curl` without a cookie gets a 307.

---

## 10. Where to add tests

| Change | Test |
| --- | --- |
| Command parsing | `tests/agent/commands.test.ts` |
| Provider/health/redaction | `tests/agent/providers.test.ts` |
| Research scoring/merge | `tests/agent/research.test.ts` |
| Coverage | `tests/agent/coverage.test.ts` |
| Classifier | `tests/agent/doctype.test.ts` |
| Document/stage helpers | `tests/agent/acquisition-documents.test.ts` |
| Cleanup | `tests/agent/catalog-cleanup.test.mjs` |
| Fixture isolation | `tests/agent/fixture-isolation.test.mjs` |
| End-to-end pipeline | `scripts/acquisition-e2e.mjs` |
| Outcome/state machine | `scripts/acquisition-acceptance.ts` |
| Admin flows | `scripts/admin-e2e.mjs` |

Tests use Node's built-in runner via `tsx`; no Jest/Vitest.
