# AGENTS.md — operating manual for AI agents editing OKNotes / Freesources.in

This directory is the **authoritative, code-derived documentation set** for this repository.
Read this file first, then the specific document for the area you are about to change.

> The repository root also contains older `docs/ARCHITECTURE.md`, `docs/CLOUDFLARE.md`,
> `docs/DEPLOY-CLOUDFLARE.md` and `ACQUISITION.md`. They describe intent and history and
> contain stale claims. When they disagree with the code, **the code and `agent-docs/` win.**

---

## 1. What this project is

OKNotes (branded `Freesources.in` in older code) is a Next.js 16 / React 19 app that publishes
university study material (notes, previous-year papers, syllabi, practicals) plus an
**automated document-acquisition platform** that discovers, downloads, validates, classifies,
stores, and publishes academic PDFs — with a human approval gate.

Two things share one repository and one database:

1. **The public catalogue / website** — Next.js App Router pages and JSON APIs, rendered on
   Node (Docker/Render) or on Cloudflare Workers through OpenNext.
2. **The acquisition platform** — a durable job pipeline, crawlers/discovery, an LLM-assisted
   source research agent, an admin console, a Node worker, and a separate Cloudflare Worker
   with Queues + Workflows + Cron + a PDF container.

There are **four runtimes** (one Node, three Cloudflare Workers) across **three deployment
topologies** (see `08-DEPLOYMENT.md`):

| Target | Entry point | Config |
| --- | --- | --- |
| Node web + Node worker | `next start`, `tsx scripts/worker.ts` | `Dockerfile`, `docker-compose.yml`, `render.yaml` |
| Cloudflare web Worker (OpenNext) | `workers/web-entry.js` | `wrangler.web.jsonc` |
| Cloudflare acquisition Worker | `workers/acquisition/src/index.ts` | `wrangler.jsonc` |
| Cloudflare PDF container Worker | `workers/pdf-container/src/index.ts` | `wrangler.pdf.jsonc` |

---

## 2. Non-negotiable invariants

Break one of these and you have broken the product, not just a test.

1. **Nothing is auto-published from a scrape.**
   Scraped documents stop at `awaiting_approval` (job state) and become `document_assets` with
   `status = 'pending'`. A human/admin action moves them into the catalogue. The autonomous
   tick only generates *revision sheets*, never scraped documents.
2. **The pipeline never bypasses authentication, paywalls, robots.txt, or quotas.**
   `lib/acquisition/safety.ts` enforces SSRF, redirect, size, and content rules. Discovery
   crawling is hard-blocked by `robots.txt`; admin-supplied manual URLs are fetched with a
   warning (`importMode`) but still pass SSRF/size checks. Never "fix" a blocked fetch by
   disabling these checks.
3. **Hold stages are sacred.**
   `awaiting_selection` and `awaiting_approval` are never leased by the worker.
   `leaseNextJob()` in `lib/acquisition/queue.ts` excludes them.
4. **Every terminal/hold decision goes through `applyOutcome()`** (`lib/acquisition/outcomes.ts`).
   It keeps job state, outcome, detail, and timeline consistent. Do not update
   `ingestion_jobs.state` directly for outcome decisions.
5. **SQLite and D1 are both production databases.**
   All data access goes through `lib/db.ts` (`all`, `one`, `run`, `transaction`), which selects
   the SQLite or D1 driver. Never import `better-sqlite3` in app/worker code, and never assume
   synchronous DB calls. D1 has no interactive transactions in the same shape as SQLite; use
   the helpers.
6. **Schema changes must land in three places where relevant:**
   `db/schema.sql` (base), `db/acquisition.sql` (acquisition), and a new ordered migration in
   `db/d1/`. Local SQLite bootstrap deliberately applies only `schema.sql` + `acquisition.sql`
   plus a small column patcher; see the migration-drift warning in `04-DATA-MODEL.md` §7.
7. **Acquisition storage keys are bare filenames.**
   `document_assets.storage_key` / `resource_files.storage_key` are object keys, not paths.
   Local driver writes under `ACQUISITION_STORAGE_DIR`; R2 driver writes to the bound bucket.
8. **Preserve audit history.** Documents are versioned (`document_versions`), slug changes add
   `resource_slug_aliases`, and repairs are logged (`document_repairs`). Do not delete rows to
   "clean up" unless the user explicitly asks and you have checked the cascade rules.

---

## 3. Where to look before editing

| You are changing… | Read first |
| --- | --- |
| Overall flow / module boundaries | `01-ARCHITECTURE.md` |
| Any pipeline stage, queue, crawler, worker | `02-WORKING.md`, `03-ACQUISITION.md` |
| Tables, columns, migrations, seeds | `04-DATA-MODEL.md` |
| An API route or admin action | `05-API-REFERENCE.md`, `01-ARCHITECTURE.md` §7 |
| Which file does what | `06-FILE-MAP.md` |
| Local setup, tests, common tasks | `07-DEV-GUIDE.md` |
| Docker / Render / Cloudflare / env vars | `08-DEPLOYMENT.md` |
| Known bugs and stale references | `00-INDEX.md` §5, `07-DEV-GUIDE.md` §9 |

---

## 4. Fast orientation (30 seconds)

- Public catalogue read layer: `lib/queries.ts` (~1,100 lines).
- Catalogue assembly/publish: `lib/catalogue.ts`, `lib/catalogue-publish.ts`.
- DB port: `lib/db.ts` → `lib/database/sqlite.ts` | `lib/database/d1.ts` + `shared.ts`.
- Acquisition stage dispatcher: `lib/acquisition/pipeline.ts` (~1,370 lines).
- Discovery/crawlers: `lib/acquisition/discovery.ts` (~700 lines).
- Source research agent: `lib/acquisition/research.ts` (~740 lines).
- Durable queue: `lib/acquisition/queue.ts`.
- Safety/SSRF: `lib/acquisition/safety.ts`.
- Node worker loop + scheduler: `scripts/worker.ts`.
- Admin action switchboard: `app/api/admin/acquisition/actions/route.ts` (~880 lines, ~40 actions).
- Cloudflare durable path: `workers/acquisition/src/{index,workflow,discovery,container}.ts`.

---

## 5. Editing rules for AI agents

- **Read the whole file before a non-trivial edit.** Several files are large and have coupled
  helpers at the bottom.
- **Match the local style.** TypeScript strict-ish, 2-space indent, double quotes, named exports,
  async/await, `type` aliases, comments explaining *why*.
- **Prefer existing helpers** over new abstractions: `lib/http.ts` for responses/guards,
  `lib/acquisition/store.ts` for acquisition reads/writes, `applyOutcome` for outcomes,
  `recordEvent` for timelines, `loadEnv` for env.
- **Do not add dependencies casually.** The runtime is deliberately small: `better-sqlite3`,
  `next`, `react`, `zod`, `pdf-lib`, `pdfjs-dist`, `lucide-react`, plus dev tooling. Cloudflare
  Workers cannot run native addons.
- **`git` is unavailable in this checkout** (it is a tarball extract, no `.git`). Make changes
  carefully and summarize them; do not rely on `git diff`.
- **Never commit secrets.** The only real-looking identifier in the repo is a D1 `database_id`
  in `wrangler.web.jsonc`; treat it as configuration, not a credential, and do not print
  tokens/passwords.
- **Do not run destructive scripts** (`cleanup-sample-data.mjs --apply`, D1 imports, R2
 uploads, publish scripts) against a real database unless the user explicitly asks.

---

## 6. Definition of done for a change

1. `npm run typecheck` passes (Next app + libs).
2. `npm run typecheck:workers` passes if you touched `workers/`.
3. Relevant tests pass: `npm run test:agent` (fast, offline) and, when applicable,
   `npm run test:acquisition` / `npm run test:admin` (need a running dev server).
4. If you changed schema: a new `db/d1/000N_*.sql` migration exists and local bootstrap still
   works (`npm run db:migrate`, `npm run db:seed`).
5. If you changed the pipeline: a job still reaches `completed` in `test:acquisition`, and hold
   stages are still not leased.
6. If you changed public URLs: `app/sitemap.ts`, `app/robots.ts`, canonical metadata, and
   `lib/site.ts` are consistent.
7. Update the relevant `agent-docs/` file in the same change. Documentation drift is a bug.
