# 00 — Index, quick facts, and known issues

This is the entry point for the `agent-docs/` set. Start at `AGENTS.md` for rules, then use the
table below.

---

## 1. Document map

| File | What it covers | Read when |
| --- | --- | --- |
| `AGENTS.md` | Agent rules, invariants, definition of done | Always first |
| `01-ARCHITECTURE.md` | System shape, runtimes, layers, request/data flow, security boundaries | Orientation, design changes |
| `02-WORKING.md` | How the product actually works end to end: boot, catalogue, pipeline stages, queue, worker, admin, publishing, AI | You need the runtime behaviour |
| `03-ACQUISITION.md` | Scraping, crawlers, discovery providers, research agent, safety, outcomes, commands, autonomous automation, Cloudflare workflow | Any acquisition change |
| `04-DATA-MODEL.md` | Every table, column groups, relationships, lifecycle, migrations, seeds, drift warning | Schema/query changes |
| `05-API-REFERENCE.md` | Every public/admin API route: method, auth, input, output | Route changes or integrations |
| `06-FILE-MAP.md` | File-by-file map of the repository | Finding code |
| `07-DEV-GUIDE.md` | Setup, commands, env, tests, recipes, debugging, pitfalls | Day-to-day development |
| `08-DEPLOYMENT.md` | Node/Docker/Render + Cloudflare topologies, env vars, migrations, operations | Shipping/running |

---

## 2. Stack at a glance

- **Framework:** Next.js `^16.4.5` App Router, React `19.3.1`, TypeScript `^5.9`.
- **Styling:** Tailwind CSS v4 via `@tailwindcss/postcss`; global CSS in `app/globals.css`.
- **Database:** SQLite (`better-sqlite3` `^13`) on Node; Cloudflare D1 on Workers. One async
  port (`lib/db.ts`) picks the driver.
- **Files:** local filesystem or Cloudflare R2. Acquisition storage has a separate abstraction
  (`lib/acquisition/storage.ts`); public uploads use `lib/storage.ts` / `lib/resource-files.ts`.
- **PDF:** `pdf-lib`, `pdfjs-dist`, optional Tesseract OCR, optional Ghostscript compression.
- **Validation:** `zod`.
- **AI:** any OpenAI-compatible chat-completions endpoint (`AI_BASE_URL`, `AI_API_KEY`,
  `AI_MODEL`). Optional — features degrade honestly when absent.
- **Icons:** `lucide-react`.
- **Deploy:** Docker Compose / Render (Node), OpenNext on Cloudflare (web), Wrangler Workers
  (acquisition, PDF container).
- **Tests:** Node's built-in test runner via `tsx`, plus HTTP end-to-end scripts.

**Scale (current checkout):** 328 source files (~4.4 MB excluding dependencies), plus this
documentation set. 67 page files, 39 API route files, 48 components, 55 library modules,
34 scripts, 11 tests.

---

## 3. The 19 pipeline stages (memorize these)

```
discovering → candidate_found → source_evaluation → awaiting_selection → selected
→ downloading → validating → safety_check → text_extraction → ai_classification
→ duplicate_check → optimization → naming → metadata → awaiting_approval
→ uploading → indexing → publishing → completed
```

Canonical list: `lib/acquisition/types.ts` (`STAGES`, `STAGE_LABELS`). Hold stages:
`awaiting_selection`, `awaiting_approval`. Job states (`STATES`): `queued`, `running`,
`paused`, `cancelled`, `failed`, `retry_scheduled`, `needs_review`, `rejected`, `skipped`,
`awaiting_approval`, `completed`.

Outcomes (`lib/acquisition/outcomes.ts`): `verified`, `awaiting_review`, `quarantined`,
`needs_authorization`, `needs_manual_import`, `duplicate`, `failed_download`,
`invalid_document`, `rejected`. Outcomes are the *why*; job state is the *where*.

---

## 4. Three ways acquisition runs

1. **Node worker** (`npm run worker` → `scripts/worker.ts`): leases ingestion jobs, processes
   them, drains queued discovery runs, and runs a settings-driven scheduler (daily coverage
   discovery, weekly source recheck). Default lease 300 s, poll 2 s.
2. **On-demand/admin** (Next API routes under `/api/admin/acquisition/*`): trigger discovery,
   run the research agent, tick the autonomous publisher, inspect health, run commands, use
   the copilot.
3. **Cloudflare durable path** (`workers/acquisition/src/`): Queue consumers + a
   `WorkflowEntrypoint` (`job-<jobId>` idempotent) + daily/weekly Cron. It writes originals,
   derivatives, and published objects to R2 and records job state, but **does not create
   catalogue `resources` rows** — that is the approval/publication path in `lib/catalogue-publish.ts`.

The two paths share the same SQL schema and much of the same library code, but they are
**separate runtimes**. A change to `lib/acquisition/pipeline.ts` affects the Node worker; a
change to `workers/acquisition/**` affects Cloudflare only.

---

## 5. Known issues, stale references, and traps

These are verified against the current checkout. Document them; do not silently "fix" them
unless the task calls for it.

1. **Missing `scripts/e2e.mjs`.** `package.json` has `"test:api": "node scripts/e2e.mjs"`, but
   the file does not exist. `test:acquisition` (`scripts/acquisition-e2e.mjs`) and `test:admin`
   (`scripts/admin-e2e.mjs`) do exist.
2. **Missing `lib/d1-hydrate.ts`.** `lib/d1-remote.ts` and `.env.example` refer to a Vercel
   hydration shim that is not in the tree. The current async DB port is the real mechanism;
   the hydration text is historical.
3. **Local SQLite vs D1 migration drift.** Runtime SQLite bootstrap applies `db/schema.sql`,
   `db/acquisition.sql`, and 13 `addColumnIfMissing` patches in `lib/database/shared.ts`.
   It does **not** apply D1 migrations `0003`–`0008`. As a result, a fresh local SQLite DB can
   lack `revision_sheets`, `learner_profiles`, `learner_events`, `learner_bookmarks`,
   `learner_ai_usage`, `learner_ingestions`, `users.google_sub`, and resource columns
   `unit_no`, `content_origin`, `verification_status`, `content_hash` unless those migrations
   are applied some other way. D1 deployments are fine. See `04-DATA-MODEL.md` §7.
4. **`scripts/migrate.mjs` is incomplete.** It applies `db/schema.sql` and only adds
   `resources.college_id` + `contributions.user_id`. It is not a substitute for the runtime
   bootstrap or D1 migrations.
5. **Older docs claim 41 D1 tables.** `docs/ARCHITECTURE.md` says "D1 schema (41 tables)".
   It no longer matches. The two schema files define 22 base tables and 22 acquisition tables
   (44 total); D1 migrations add six tables that live nowhere else, so 50 `CREATE TABLE`
   statements exist across `db/d1/*.sql`. Count from the SQL, not the prose (`04-DATA-MODEL.md`
   §4 explains why a naive grep says 51).
6. **Stale Vercel/D1 REST text.** `.env.example` describes a Vercel hydration shim and
   `CLOUDFLARE_D1_*` REST reads. Some of that remains in `lib/d1-remote.ts`, but the primary
   runtime uses bindings (Cloudflare) or local SQLite (Node).
7. **`wrangler.jsonc` uses placeholder D1 ids and says "nothing here is deployed."**
   `wrangler.web.jsonc` contains a real-looking production D1 id
   (`2c1471fb-24d1-4f08-b5d8-a52d43704fdc`) and live routes (`oknotes.in`, `www.oknotes.in/*`,
   `freesources.pghunter.in`). Treat these as config facts, not secrets.
8. **Two acquisition implementations.** `lib/acquisition/*` (Node/admin) and
   `workers/acquisition/*` (Cloudflare) overlap but are not generated from one another. Check
   which runtime your change targets.
9. **`ACQUISITION_ALLOW_LOCAL_FETCH`** exists for tests only. Never enable it in production.
10. **The admin copilot only proposes; it does not execute.** Proposals land in
    `copilot_actions` with `status = 'proposed'` and require an explicit admin approval action.
11. **`PARROT_API_BASE_URL` is stale.** The current Parrot tutor is implemented in
    `/api/parrot` with the OpenAI-compatible AI client; no external FastAPI backend is called.
12. **`scripts/d1-export.mjs`'s header comment names the wrong output path.** The comment says
    `db/d1/data.sql`; the code writes `db/d1-data/data.sql` (plus `expected-counts.json` and
    `text/`). `db/d1-data/` is gitignored, so it is absent from a fresh checkout and
    `npm run d1:verify` fails until `d1:export` has been run.

---

## 6. Canonical commands

```bash
npm install
npm run db:migrate          # apply db/schema.sql
npm run db:seed             # reference metadata only
npm run db:seed:fixtures    # + fabricated SAMPLE catalogue (dev only)
npm run dev                 # Next dev server
npm run worker              # acquisition worker (separate process)
npm run typecheck
npm run test:agent          # offline unit/integration tests
npm run test:acquisition    # HTTP e2e (needs dev server)
npm run test:admin          # admin e2e (needs dev server)
```

See `07-DEV-GUIDE.md` for the full list and `08-DEPLOYMENT.md` for production.

---

## 7. Reading order for a new agent

1. `AGENTS.md` (§2 invariants).
2. `01-ARCHITECTURE.md` (whole system).
3. `02-WORKING.md` §3–§6 (pipeline + worker behaviour).
4. `03-ACQUISITION.md` if you touch acquisition.
5. `04-DATA-MODEL.md` §2–§4 before writing SQL.
6. `06-FILE-MAP.md` to locate the file.
7. `07-DEV-GUIDE.md` §9 before debugging.

---

## 8. Keeping these docs true

These files were derived from the checkout, not from the older prose docs. When you change
code, re-run the cheap measurements below and update the affected document — drift here is
what sends the next agent down the wrong path.

```bash
# size / structure claims
find app -name 'page.tsx' | wc -l          # 67 pages
find app/api -name 'route.ts' | wc -l      # 39 route handlers
find components -type f | wc -l            # 48 components
find lib -type f -name '*.ts' | wc -l      # 55 library modules
ls scripts | wc -l                         # 34 scripts
find tests -type f | wc -l                 # 11 test files

# data model claims
grep -c 'CREATE TABLE' db/schema.sql db/acquisition.sql
for f in db/d1/*.sql; do echo "$f $(grep -c 'CREATE TABLE' $f)"; done

# pipeline claim
sed -n '/switch (job.stage/,/^  };/p' lib/acquisition/pipeline.ts | grep 'case "'

# declared package scripts (spot broken references such as test:api)
node -e 'console.log(Object.keys(require("./package.json").scripts).join("\n"))'
```

Also confirm that every relative link still resolves and that section numbers referenced as
"`NN-FILE.md` §N" still point at the right heading.
