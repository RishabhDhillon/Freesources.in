# 08 — Deployment and operations

There are three deployment topologies. Pick one deliberately; they do not share a runtime.

| Topology | Web | Acquisition worker | Database | Files |
| --- | --- | --- | --- | --- |
| **Node / Docker / Render** | `next start` | `tsx scripts/worker.ts` | SQLite file on a persistent disk | local filesystem |
| **Cloudflare (split)** | OpenNext Worker (`wrangler.web.jsonc`) | Cloudflare Worker (`wrangler.jsonc`) | D1 | R2 |
| **Hybrid** | Node web | Cloudflare acquisition Worker | SQLite for web, D1 for acquisition (not recommended) | local + R2 |

The Node topology is the reference implementation and the simplest. The Cloudflare topology
scales and survives restarts without a disk, but requires paid Workers/Queues/Workflows/
Containers and careful D1/R2 setup. The hybrid is only useful for migration; avoid it for new
deployments because the two databases diverge.

---

## 1. Node / Docker Compose

### 1.1 Build

```bash
docker compose up -d --build
```

`Dockerfile`:

- base `node:22-bookworm-slim`;
- installs `ghostscript`, `ca-certificates`, `python3`, `make`, `g++` (native build for
  `better-sqlite3`);
- `npm ci`, copies the repo, `npm run build`;
- `ENV NODE_ENV=production PORT=3100`;
- `CMD ["/usr/local/bin/docker-entrypoint.sh"]`.

`docker-entrypoint.sh`:

- creates the DB dir and storage dirs;
- runs `node scripts/seed.mjs` (idempotent reference seed);
- `exec npx next start -H 0.0.0.0 -p $PORT`.

> **Important:** `docker-compose.yml` sets an explicit `command:` for both services. That
> overrides the Dockerfile `CMD`, so the entrypoint script (and its seed) does **not** run under
> Compose. Seed explicitly on first boot:
> `docker compose run --rm web node scripts/seed.mjs`
> or run `npm run db:migrate && npm run db:seed` inside the container.

### 1.2 Services

```yaml
web:    command: npm run start -- -p 3100
        ports: 3100:3100
        env: DATABASE_PATH=/data/db/freeresources.db
             ACQUISITION_STORAGE_DIR=/data/acquisition
        volumes: fr-data:/data, fr-storage:/app/storage
worker: command: npm run worker
        env: DATABASE_PATH=/data/db/freeresources.db
             ACQUISITION_STORAGE_DIR=/data/acquisition
             GHOSTSCRIPT_BIN=/usr/bin/gs
        volumes: fr-data:/data, fr-storage:/app/storage
```

Both mount the **same** `fr-data` (SQLite) and `fr-storage`. If they diverge, the worker stores
files the web app cannot serve.

`restart: unless-stopped` is the only supervision; there is no external queue daemon.

### 1.3 First boot checklist

```bash
docker compose up -d --build
docker compose exec web node scripts/migrate.mjs      # if the DB is new
docker compose exec web node scripts/seed.mjs
docker compose exec web node scripts/seed-aktu-acquisition.mjs   # optional AKTU seed
docker compose logs -f worker
```

Set `ADMIN_EMAIL` / `ADMIN_PASSWORD` before first boot, or use the dev fallback locally.

---

## 2. Render

`render.yaml` defines:

- Docker service `freeresources`, `plan: starter` (paid; the free plan has an ephemeral disk);
- persistent disk `freeresources-data` at `/data`, 5 GB;
- `DATABASE_PATH=/data/freeresources.db`;
- `STORAGE_DIR=/data/storage/uploads`;
- `ACQUISITION_STORAGE_DIR=/data/storage/acquisition`;
- `ADMIN_EMAIL`, `ADMIN_PASSWORD` (set in dashboard), `NEXT_PUBLIC_SITE_URL`, optional AI vars.

Render runs the Dockerfile `CMD` (the entrypoint), so the first boot seeds reference data. Set
`ADMIN_PASSWORD` in the dashboard before the first deploy (≥ 12 chars, not the dev default),
otherwise bootstrap refuses to create an admin in production.

**The worker is not defined in `render.yaml`.** Render's blueprint has one web service. To run
the acquisition queue on Render you must either:
- add a second worker service using the same image and `command: npm run worker` with the same
  disk (Render disks attach to one service; a shared disk across services is not supported), or
- run the queue elsewhere (a small VM/container) pointed at the same SQLite file (not possible
  across hosts), or
- use the Cloudflare acquisition Worker with D1/R2 instead.

This is a real architectural constraint: **SQLite on a Render disk is single-service.** If you
need a separate worker, use Cloudflare, or run web + worker in one container/process group on a
VM with a shared volume. Document the chosen topology rather than assuming it works.

---

## 3. Cloudflare web Worker (OpenNext)

### 3.1 Build and deploy

```bash
npm run cf:build:web          # node scripts/build-worker.mjs (next build + strip better-sqlite3 + copy pdf.worker)
npx opennextjs-cloudflare build
npm run cf:deploy:web         # opennextjs-cloudflare deploy --config wrangler.web.jsonc
```

`workers/web-entry.js` wraps the OpenNext fetch handler with three things: a five-minute edge
cache for public pages (`caches.default`, no extra service), a refusal for known AI crawlers, and
a `scheduled` handler that `wrangler.web.jsonc` no longer schedules. If automatic generation is
turned on again, add `"triggers": { "crons": ["*/15 * * * *"] }` back; the handler then calls
`/api/admin/acquisition/tick` in-process with `x-acquisition-tick`.

### 3.2 Bindings (`wrangler.web.jsonc`)

- `DB` — D1, `freeresources-production`, `database_id` is a real-looking id in this file;
  replace it with the id from **your** `wrangler d1 create`.
- `FILES` — R2 bucket `freeresources-files` for public PDFs.
- `ASSETS` — `.open-next/assets`.
- vars: `MAX_UPLOAD_MB=20`, `NEXT_PUBLIC_SITE_URL=https://oknotes.in`.
- routes: `oknotes.in` (custom domain), `www.oknotes.in/*`, `freesources.pghunter.in`.
- cron: **none.** The `*/15 * * * *` trigger was removed. Manual generation still works through
  `/api/admin/acquisition/tick` and `/api/admin/revision/generate`; see §8.

### 3.3 Why the build wrapper exists

Next's standalone tracing copies `better-sqlite3` (a native addon) into
`.next/standalone/node_modules`. Workerd cannot load it and OpenNext must not upload it.
`scripts/build-worker.mjs` removes the package and strips it from `.nft.json` trace manifests,
then copies `pdf.worker.min.mjs` into `public/` for the browser reader. Run `cf:build:web`, not
raw `next build`, before OpenNext.

### 3.4 Runtime selection

On Workers, `lib/db.ts` detects `navigator.userAgent === "Cloudflare-Workers"` and uses the D1
driver. On Node it uses SQLite. No build-time flag is needed, but ensure no route imports
`better-sqlite3` directly.

---

## 4. Cloudflare acquisition Worker

### 4.1 Bindings (`wrangler.jsonc`)

- `DB` — D1 (`freeresources-dev` placeholders; production env has its own).
- `R2_ORIGINALS`, `R2_DERIVATIVES`, `R2_PUBLISHED`.
- `DISCOVERY_QUEUE`, `INGESTION_QUEUE` producers; consumers with DLQ
  `freeresources-dead-letter-dev`, retries 3/4, concurrency 2/3.
- `INGESTION_WORKFLOW` → `IngestionWorkflow`.
- `PDF_PROCESSOR` service → `freeresources-pdf-container`.
- cron: `0 2 * * *` daily, `0 3 * * 1` weekly.
- vars: `ENVIRONMENT`, `ACQUISITION_UNIVERSITY_SLUG=aktu`,
  `ACQUISITION_MAX_CANDIDATES_PER_RUN`, `ACQUISITION_MAX_DOWNLOAD_MB`.

The file comment says "nothing here is deployed" and uses zero/placeholder ids for the
acquisition worker. Replace them per account before deploying.

### 4.2 Secrets

```bash
npx wrangler secret put ADMIN_API_TOKEN --config wrangler.jsonc
# optional, for AI/search inside the Worker:
npx wrangler secret put AI_API_KEY --config wrangler.jsonc
npx wrangler secret put BRAVE_SEARCH_API_KEY --config wrangler.jsonc
```

`ADMIN_API_TOKEN` protects the Worker's `fetch` mutation/health API. It is **not** an R2 key and
is never stored in a file.

### 4.3 Deploy

```bash
npm run cf:deploy             # wrangler deploy --config wrangler.jsonc
```

### 4.4 Workflow behaviour

- Instance id `job-<jobId>`; creating it twice is treated as "already running" (idempotent).
- Job ids are deterministic: SHA-256 of `${sourceUrl}\n${subjectId}`, truncated to 16 bytes and
  formatted as a UUID, so re-posting the same pair reuses the job.
- Steps: `mark-running`, `download-and-store`, `process-pdf`, `classify`, `persist-metadata`,
  then `waitForEvent("await-approval", { type: "approval", timeout: "7 days" })`, an
  `approval-timeout` step if nobody approves, and `publish-to-cloudflare`.
  Steps persist progress; retries are Workflow-level.
- `POST /jobs/:id/approve` sends the `approval` event that resumes the instance.
- Writes R2 originals (`assets/<xx>/<sha>.pdf`), derivatives, and published objects; updates
  D1 job state, `document_assets`, and `document_versions`.
- **Does not insert `resources`.** Publication to the catalogue happens through the Next/admin
  path, not this Worker. Do not assume a completed Cloudflare job is visible on the site.

### 4.5 Crons

- Both crons insert a `discovery_runs` row (`mode='scheduled'`) and enqueue
  `{ type: "discover", runId }`.
- Daily (`0 2 * * *`) records `scope.reason = "daily"`.
- Weekly (`0 3 * * 1`) records `scope.reason = "weekly-source-recheck"`.
- **The Worker does not yet branch on that reason.** `runDiscovery` always reads the top 5
  enabled sources ordered by `credibility DESC` and scans each `index_url`; the weekly cron is
  therefore a second, identical scan, not a `next_check_at`-driven recheck. `next_check_at` is
  only honoured by the Node crawler (`lib/acquisition/store.ts`).
- Each run is bounded by `ACQUISITION_MAX_CANDIDATES_PER_RUN` (default 5) inserted candidates.
- The Worker's `scheduled` handler is in `workers/acquisition/src/index.ts`; the scan is
  `workers/acquisition/src/discovery.ts`.

---

## 5. PDF container Worker

`wrangler.pdf.jsonc`:

- Worker `freeresources-pdf-container`;
- Durable Object `PdfContainer` (`workers/pdf-container/src/index.ts`);
- container image `./containers/pdf/Dockerfile`, `max_instances: 2`,
  `instance_type: standard-1`;
- migration tag `v1` with `new_sqlite_classes: ["PdfContainer"]`.

Requires a Workers **paid** plan with Containers enabled and Docker for the image build.
Deploy:

```bash
npm run cf:deploy:pdf
```

The acquisition Worker reaches it through the `PDF_PROCESSOR` service binding. If Containers
are unavailable, the Node pipeline still works with local Ghostscript; the Worker path degrades
honestly.

`containers/pdf/server.mjs` is the HTTP service inside the container (Node + PDF tooling).

---

## 6. D1 setup and data

### 6.1 Create resources

```bash
npx wrangler d1 create freeresources-production
npx wrangler r2 bucket create freeresources-files
npx wrangler r2 bucket create freeresources-originals
npx wrangler r2 bucket create freeresources-derivatives
npx wrangler r2 bucket create freeresources-published
# queues + DLQ, workflow, container worker per wrangler.jsonc
```

Update `database_id` / bucket names in the relevant `wrangler*.jsonc`.

### 6.2 Migrations

```bash
npx wrangler d1 migrations apply freeresources-production --config wrangler.web.jsonc
# or acquisition worker:
npx wrangler d1 migrations apply freeresources-production --config wrangler.jsonc --env production
```

Migrations are `db/d1/0001…0008`, ordered and additive. Never edit an applied migration; add a
new one.

### 6.3 Import data

```bash
npm run d1:export                 # SQLite -> db/d1-data/data.sql (FK order)
npm run d1:verify                 # compare counts / FK check
export CLOUDFLARE_ACCOUNT_ID=... D1_CONFIG=...   # or pass the database by name, see the script
npx wrangler d1 execute freeresources-production --file=db/d1-data/data.sql --remote
```

`scripts/d1-export.mjs` orders tables by `PRAGMA foreign_key_list`, so foreign keys stay valid.
`scripts/d1-verify.mjs` checks row counts, admins, and relationships.

AKTU-specific:

```bash
npm run data:aktu:verify
npm run data:aktu:import
npm run data:aktu:export
```

### 6.4 Upload public files to R2

`resource_files.storage_key` is a bare filename. If files live locally:

```bash
npm run r2-upload-library
```

Then verify with `/api/admin/catalogue/health` or `npm run reconcile-catalogue`.

### 6.5 Local D1

```bash
npm run d1:migrate:local
npm run d1:import:local
npm run cf:dev:web            # port 8788
npm run cf:dev                # acquisition worker, port 8787
```

---

## 7. Environment matrix

| Variable | Node | Cloudflare web | Cloudflare acquisition | Notes |
| --- | --- | --- | --- | --- |
| `DATABASE_PATH` | ✔ | — | — | SQLite file |
| `STORAGE_DIR` | ✔ | — | — | public uploads |
| `ACQUISITION_STORAGE_DIR` | ✔ | — | — | acquired docs |
| `NEXT_PUBLIC_SITE_URL` | ✔ | ✔ | — | canonical origin |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | ✔ | ✔ (bootstrap) | — | production password rules |
| `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL` | ✔ | ✔ | ✔ (secrets) | optional |
| `BRAVE_SEARCH_API_KEY` / `TAVILY_API_KEY` | ✔ | ✔ | ✔ (secret) | optional |
| `R2_*` | ✔ (local worker) | — | — | Worker uses bindings |
| `GHOSTSCRIPT_BIN` | ✔ | — | — | container uses its own |
| `ACQUISITION_TICK_TOKEN` | ✔ | ✔ | — | web cron auth |
| `ADMIN_API_TOKEN` | — | — | ✔ (secret) | Worker fetch auth |
| `SEND_AUTO_PUBLISH` | ✔ | ✔ | — | `0` pauses Send (503) |
| `MAX_UPLOAD_MB` | ✔ | ✔ | — | public uploads |
| `GOOGLE_*` | ✔ | ✔ | — | OAuth / Drive |
| `PARROT_API_BASE_URL` | stale | stale | — | unused; Parrot calls the AI endpoint directly |
| `CLOUDFLARE_D1_*` | legacy | — | — | REST read path |

`NEXT_PUBLIC_*` is baked at build time; rebuild after changing it.

---

## 8. Cron and automation

| Target | Cron | Effect |
| --- | --- | --- |
| Web Worker | none | The `*/15 * * * *` trigger was removed: with autonomous publishing disabled it ran 96 times a day to read two settings and return "skipped". Run the tick from `/admin/acquisition`, which posts to `/api/admin/acquisition/tick`. |
| Acquisition Worker | `0 2 * * *` | queue daily discovery |
| Acquisition Worker | `0 3 * * 1` | weekly source recheck |
| Node worker | loop + settings | daily/weekly scheduler when `scheduler_enabled=1` |

The autonomous window is controlled by:
`PATCH /api/admin/acquisition/autonomous` `{ enabled, days }` or `{ kill: true }`.
It only generates revision sheets (max 2/tick); it never publishes scraped documents.

---

## 9. Health, observability, and verification

- `/api/admin/acquisition/health` — AI/search config; `?probe=1` for live checks. Secrets
  redacted.
- `/admin/acquisition` — dashboard counts, last run, next source check.
- `/admin/catalogue` — broken files/links; safe repair.
- `npm run storage:check` — storage backend round trip.
- `npm run pdf:check` — real compression numbers.
- `npm run reconcile-catalogue` — D1 + R2 consistency via admin API.
- Worker logs: `[timestamp] [workerId] …`.
- Cloudflare: `wrangler tail --config wrangler.jsonc` / `wrangler.web.jsonc`;
  observability is enabled in both configs.

### Post-deploy smoke test

1. `GET /` returns 200.
2. `GET /api/catalogue?subject=<known-slug>` returns items.
3. Sign in; `GET /admin` loads.
4. `/api/admin/acquisition/health?probe=1` (if AI configured).
5. Upload/preview/download a PDF (learner gate).
6. Add a manual URL; confirm the worker processes it.
7. Approve; confirm the resource appears on the subject page.
8. Re-run the same URL; confirm duplicate rejection.
9. Check cron logs for the tick/discovery.

---

## 10. Backup and restore

### SQLite

```bash
sqlite3 db/freeresources.db ".backup '/backup/freeresources-$(date +%F).db'"
```

Back up the DB **and** the storage directories (`uploads`, `acquisition`) together; a DB row
without its file is broken. Docker: back up the `fr-data` and `fr-storage` volumes.

Restore: stop web+worker, replace the DB file and storage dirs, start worker first, then web.

### D1

```bash
npx wrangler d1 export freeresources-production --output backup.sql --remote
```

R2: use `rclone`/`aws s3 sync` against the S3 endpoint, or Cloudflare's backup tooling.

### Restore checklist

- Apply migrations to the target DB first.
- Import data in FK order (`d1-export` output is ordered).
- Restore R2 objects with the same keys.
- Run `d1:verify` / `reconcile-catalogue`.
- Bootstrap admin only if `users` has no admin.

---

## 11. Rollback

- **Node:** redeploy the previous image tag; keep the same volumes. Schema changes are additive,
  so an older binary usually works against a newer schema (verify before relying on it).
- **Cloudflare:** `wrangler rollback` (or deploy the previous version); D1 migrations are not
  automatically reversible — restore from export if a migration is destructive.
- **Never** roll back by deleting tables/columns in production. Add a forward migration.

---

## 12. Scaling and concurrency

- Node worker: one process is enough for small volumes; run multiple workers safely (leases
  prevent double-claims). Each worker polls every 2 s.
- SQLite: WAL allows concurrent readers + one writer. Heavy multi-worker writes can contend;
  keep transactions short.
- D1: use `batch` for multi-statement writes; avoid long interactive transactions (unsupported).
- Cloudflare Queues: consumers already have `max_concurrency` 2/3 and DLQs; tune per volume.
- Rate limits are in-process; for global limits put a WAF/rate-limit rule in front.
- Crawler politeness: 700 ms delay, page/PDF caps. Do not remove them to "go faster".

---

## 13. Security checklist

- [ ] `ADMIN_PASSWORD` is unique, ≥ 12 chars, not the dev default.
- [ ] `ACQUISITION_TICK_TOKEN` set on the web Worker; cron skips without it.
- [ ] `ADMIN_API_TOKEN` set on the acquisition Worker (fails closed without it).
- [ ] `AI_API_KEY` / search keys are Worker secrets, never in `wrangler.jsonc`.
- [ ] `ACQUISITION_ALLOW_LOCAL_FETCH` is unset/0.
- [ ] R2 buckets are not public unless intended; `FILES` is the delivery bucket.
- [ ] D1 `database_id`s are replaced; no placeholder ids in production.
- [ ] `NEXT_PUBLIC_SITE_URL` matches the real origin (origin guard/canonical).
- [ ] Backups of DB + storage are scheduled.
- [ ] Logs do not contain tokens, PDF passwords, or signed URLs.
- [ ] `SEND_AUTO_PUBLISH` matches policy.
- [ ] Admin routes are behind auth (they are; verify no proxy strips cookies).

---

## 14. Known deployment traps

1. **Docker Compose overrides the entrypoint CMD**, so the seed does not run automatically.
2. **Render has no worker service** in the blueprint; SQLite-on-disk is single-service.
3. **`wrangler.jsonc` ids are placeholders**; `wrangler.web.jsonc` has a real-looking id that
   must be yours.
4. **OpenNext build must strip `better-sqlite3`**; use `cf:build:web`.
5. **The acquisition Worker does not publish to `resources`**; approval/publication is the
   Next/admin path.
6. **`ghostscript` is required for repair/compression**; without it those steps degrade, not
   fail, but output differs.
7. **`NEXT_PUBLIC_*` is build-time**; rebuild for changes.
8. **Two DBs in a hybrid deployment diverge**; pick one topology.
9. **The web Worker's cron only generates revision sheets**, never scraped documents.
10. **Local SQLite misses D1 migrations 0003–0008**; D1 is fine, local dev needs care.
