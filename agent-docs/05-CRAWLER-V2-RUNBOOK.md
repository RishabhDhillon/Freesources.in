# 05 — Crawler v2 runbook

How to run, watch and debug the acquisition crawler on a developer machine.
Deep behaviour: `03-ACQUISITION.md`. Spec: `Acquisition Crawler v2 Implementation Spec.md`.

Repo in this checkout: `/home/taiyab/Documents/oknotes/Freesources.in`

---

## 1. Prerequisites

| Need | Why | Check |
| --- | --- | --- |
| **Bun** (1.3+) | The tests and the scripts run under Bun. `pdfjs-dist` v6 calls `Promise.withResolvers`, so Node 18 cannot run the verifier. | `bun --version` |
| Node 22 (deploy target) | The Node worker in production. Node 18 fails inside pdf.js. | `node -v` |
| Ghostscript (optional) | PDF repair and compression. Without it those steps report `unavailable` and the job continues. | `gs --version` |
| Tesseract data (optional) | OCR. `tesseract.js` downloads `eng`/`hin` data on first use. | see §7 |

Tests only work under Bun. `npm run test:agent` runs Bun for you; there is no
`node --test` path that works for the PDF tests.

---

## 2. Commands

```bash
cd /home/tayyab/Documents/oknotes/Freesources.in

# one-time database (creates/updates the local SQLite file)
npm run db:migrate

# typecheck (site and Cloudflare Worker)
npm run typecheck
npm run typecheck:workers

# every agent test file, one at a time, stop on first failure
npm run test:agent

# one test file, or a name filter
npm run test:agent -- crawler-v2-e2e
bun test tests/agent/verify.test.ts

# the worker: drain the queue and exit (best for a debug run)
bun scripts/worker.ts --once

# the worker: continuous
bun scripts/worker.ts
```

`.env` is loaded by `scripts/worker.ts` through `lib/acquisition/env.ts`. The
database path comes from `DATABASE_PATH`; storage from `ACQUISITION_STORAGE_DIR`
(default `storage/acquisition`).

---

## 3. Enable the flags in this order

Each flag is independent, but this order lets you see one new behaviour at a
time. Set a flag with:

```bash
bun -e '
const { setSetting } = await import("./lib/acquisition/store.ts");
await setSetting("verification_enabled", "1");
'
```

Read the current values:

```sql
SELECT key, value FROM acquisition_settings ORDER BY key;
```

| Order | Flag(s) | What to expect |
| --- | --- | --- |
| 1 | `verification_enabled=1` | Stage `verifying` appears; `candidate_verifications` gets a row per document. A scan stays at trust ≤ 79 and goes to review. |
| 2 | `dedupe_enabled=1` | `resource_fingerprints` fills; a second copy of the same file is rejected with `DUPLICATE_OF_BETTER`. |
| 3 | `hub_harvest_enabled=1`, then `planner_enabled=1` | HTML search hits become hubs (never jobs). The planner picks targets and keeps cooldowns. |
| 4 | `raster_enabled=1`, then `ocr_enabled=1`, then `vision_judge_enabled=1` | `scanMetrics` appear in the report; OCR fills the text gap for scans; the vision judge sees thumbnails for trust 50–85 only. |
| 5 | `focused_crawler_enabled=1`, then `archive_cdx_enabled=1` | Best-first crawl with trap guards; Wayback/Common Crawl add candidates (never auto-queued). |
| 6 | `headless_enabled=1` | A JavaScript page with fewer than 3 anchors is opened by Playwright. Needs `npm i playwright && npx playwright install chromium`. Without it the step logs `playwright_not_installed` and continues. |

Rules that never change:

- Nothing publishes itself. A job stops at `awaiting_approval`; an admin approves.
- `scheduler_enabled=1` also starts daily and weekly discovery runs. Leave it
  `0` while you debug a single job.
- `retention_enabled=1` deletes rejected staged files older than
  `rejected_file_retention_days`, without the scheduler.

---

## 4. Inspect a run

```sql
-- latest runs
SELECT id, mode, status, stats, error, created_at FROM discovery_runs ORDER BY created_at DESC LIMIT 5;

-- candidates of one run, with the template that found them
SELECT url, domain, status, score, template_id, provenance
  FROM discovered_candidates WHERE run_id = '<run-id>' ORDER BY score DESC;

-- one job: where it is and why
SELECT id, stage, state, attempt, outcome, last_error, updated_at
  FROM ingestion_jobs WHERE id = '<job-id>';

-- the verification report of one job
SELECT pdf_class, trust, decision, vetoes_json, report_json
  FROM candidate_verifications WHERE job_id = '<job-id>';

-- duplicate fingerprints
SELECT sha256, simhash, job_id, pages, quality FROM resource_fingerprints ORDER BY created_at DESC LIMIT 20;

-- domain yield
SELECT * FROM domain_stats ORDER BY accepted DESC, rejected DESC;

-- reviewer labels and precision inputs
SELECT rf.*, cv.trust FROM review_feedback rf
  LEFT JOIN candidate_verifications cv ON cv.job_id = rf.job_id
 ORDER BY rf.created_at DESC LIMIT 20;

-- what the flags cost today (OCR pages, vision calls, headless pages)
SELECT * FROM verify_usage ORDER BY day DESC, kind;

-- query-template yield
SELECT template_id, university, kind, runs, candidates, accepted FROM query_template_stats ORDER BY runs DESC;
```

---

## 5. Read a VerificationReport

`runVerification()` returns one JSON object; it is stored in
`candidate_verifications.report_json` and summarised in `ingestion_jobs.payload.verification`.

| Field | Meaning |
| --- | --- |
| `decision` | `quick_review` (trust ≥ 80), `full_review` (≥ 55, or any doubt), `reject` (below 55 or a hard veto). A scan is never `quick_review`. |
| `trust` | 0–100, weighted: source 0.20, subject 0.25, authenticity 0.20, completeness 0.15, scan 0.10, uniqueness 0.10. |
| `components` | The six weighted inputs. Read these first when the score surprises you. |
| `pdfClass` | `born_digital`, `scanned`, `hybrid`, `slides`, `unknown`. `scanned` caps trust at 79. |
| `subjectMatch` | `matched` (code or topic coverage), `mismatch` (wrong code → veto), `unknown` (no text layer → `NEEDS_OCR`). |
| `vetoes` | Hard reasons: `WRONG_SUBJECT`, `THIN_CONTENT`, `BELOW_MIN_PAGES`, `MALWARE_OR_ACTIVE_CONTENT`, `DUPLICATE_OF_BETTER`, … |
| `reasons` | Human sentences for the reviewer, built from vetoes, notes and the decision. |
| `notes` | Less severe observations (scan quality, OCR result, vision result). |
| `scanMetrics` | Present only when pages were painted: `blurVariance`, `skewDegrees`, `dpiEstimate`, `pagesRendered`. |
| `ocr` | Present when OCR ran: `pages`, `confidence`. |
| `vision` | Present when the vision judge ran: `documentType`, `confidence`, `trustDelta`. |
| `fingerprint` | Present when dedupe ran: `simhash`, optional `duplicateOf`. |

A `VERIFY_ERROR` veto means the verifier itself failed; the file still goes to a
human. It never drops a document silently.

---

## 6. Replay one PDF

```bash
bun scripts/verify-file.ts tests/fixtures/pdf/scanned-40p.pdf --kind notes --code BCS301

# with the rendered pages, OCR and the topics from the database
bun scripts/verify-file.ts file.pdf --kind pyq --code KCS301 --name "Data Structures" \
  --raster --ocr --topics db

# raw JSON for a bug report
bun scripts/verify-file.ts file.pdf --kind notes --code BCS301 --json
```

Options: `--kind`, `--code`, `--name`, `--university`, `--url`, `--ocr`,
`--raster`, `--vision`, `--topics db`, `--json`. It writes nothing and publishes
nothing.

---

## 7. Every settings key

Stored in `acquisition_settings` (`lib/acquisition/store.ts`). A missing row uses
the default.

| Key | Default | Meaning |
| --- | --- | --- |
| `default_university` | `aktu` | University used when a run names none |
| `discovery_enabled` | `0` | Allow discovery runs |
| `discovery_interval_minutes` | `1440` | Daily scheduler interval |
| `source_recheck_hours` | `168` | Weekly source recheck interval |
| `compression_profile` | `balanced` | Ghostscript profile |
| `max_download_mb` | `40` | Download size cap |
| `auto_select_threshold` | `0.75` | Score that auto-queues a candidate |
| `ai_review_threshold` | `0.45` | Classification confidence below which review is required |
| `ocr_enabled` | `0` | OCR for documents without a text layer |
| `ocr_daily_page_budget` | `200` | OCR pages per day |
| `scheduler_enabled` | `0` | Daily/weekly discovery runs |
| `verification_enabled` | `0` | Stage `verifying` |
| `verify_quick_review_min` | `80` | Trust for `quick_review` |
| `verify_full_review_min` | `55` | Trust for `full_review` (below is `reject`) |
| `profiles_enabled` | `0` | University profiles, query templates |
| `dedupe_enabled` | `0` | SHA-256 + SimHash duplicate checks |
| `hub_harvest_enabled` | `0` | One-hop hub harvest from HTML results |
| `planner_enabled` | `0` | Demand × gap planner |
| `rejected_file_retention_days` | `14` | Days a rejected staged file is kept |
| `retention_enabled` | `0` | Run retention without the scheduler |
| `last_retention_run_at` | empty | Last retention run |
| `focused_crawler_enabled` | `0` | Best-first focused crawler |
| `archive_cdx_enabled` | `0` | Wayback / Common Crawl candidates |
| `headless_enabled` | `0` | Playwright SPA fallback |
| `headless_daily_page_budget` | `50` | Pages the headless fallback may open per day |
| `raster_enabled` | `0` | Paint pages for scan-quality measurement |
| `vision_judge_enabled` | `0` | Vision review of borderline documents |
| `vision_daily_budget` | `100` | Vision calls per day |
| `learning_enabled` | `0` | Nightly learning pass (aggregation only) |
| `cloudflare_crawler_enabled` | `1` | Cloudflare Worker `scheduled()` and `queue()` |
| `last_daily_run_at` / `last_weekly_run_at` | empty | Scheduler bookkeeping |

The autonomous revision-sheet window (§13.1 of `03-ACQUISITION.md`) uses its own
keys, set by `PATCH /api/admin/acquisition/autonomous`.

---

## 8. Troubleshooting

| Symptom | Likely cause | Where to look |
| --- | --- | --- |
| Job stuck at `selected` | Worker not running, or `next_run_at` in the future | `SELECT state, next_run_at FROM ingestion_jobs`; worker log |
| Job at `verifying` forever | Worker crashed mid-stage; lease expired | `SELECT lease_owner, lease_expires_at FROM ingestion_jobs`; the job is re-leased after 300 s |
| `outcome = failed_download`, `robots_disallowed` | robots.txt disallows the path for our agent | `robotsDecision()` in `lib/acquisition/safety.ts`; the admin probe action |
| `outcome = needs_authorization` | Login, paywall or encrypted PDF | Job events; `needs_authorization` recovery text |
| Every scan says `NEEDS_OCR` | `ocr_enabled=0`, or no canvas module | `report.notes`; `bun -e 'await import("./lib/acquisition/verify/ocr.ts").then(m=>m.tesseractProvider().available())'` |
| `scanMetrics` missing | `raster_enabled=0` and OCR/vision off | `SELECT report_json FROM candidate_verifications`; expect `raster: {enabled:false}` in the input |
| `no_canvas_module` in notes | `@napi-rs/canvas` missing for this platform | `bun -e 'await import("@napi-rs/canvas")'`; reinstall dependencies |
| OCR text but `subjectMatch: unknown` | `subject_topics` empty | `SELECT COUNT(*) FROM subject_topics WHERE subject_id=?` |
| Duplicate not detected | `dedupe_enabled=0`, or text-less scan (no SimHash) | `resource_fingerprints`; exact hash needs the same bytes |
| Vision judge never runs | trust outside 50–85, a veto is present, or no `VISION_MODEL` | `report.notes` shows `vision_model_not_configured` / `no_thumbnails` |
| Headless never runs | flag off, Playwright missing, fewer than 3 anchors not met, or budget spent | worker log `[headless]`; `SELECT * FROM verify_usage WHERE kind='headless'` |
| Cloudflare cron does nothing | `cloudflare_crawler_enabled=0` | `wrangler tail`; the Worker logs `[cron] … skipped` |
| Test file fails under Node | pdf.js needs `Promise.withResolvers` | run with Bun: `npm run test:agent` |
| `db:migrate` keeps adding columns | an old database file; normal | `addColumnIfMissing()` in `lib/database/shared.ts` |

---

## 9. Known limitations

- **The Cloudflare Worker does not share the Node profile code.** It has its own
  discovery (`workers/acquisition/src/discovery.ts`) and its own robots parser
  (`robots.ts`). It knows nothing about `lib/acquisition/universities/*`,
  query templates, verification, dedupe or the planner. Change one path and the
  other does not follow.
- The Worker's download step does not run `lib/acquisition/safety.ts`: no
  per-hop SSRF check, no robots check for the document itself (only the index
  page and the candidate URLs in discovery are checked). Keep `POST /jobs`
  behind `ADMIN_API_TOKEN`.
- Headless is one page per call, no login, no click-through, no JS waiting
  beyond `networkidle` (8 s).
- There is no PDF rasteriser on Cloudflare Workers; OCR, scan quality and
  thumbnails are Node-worker only.
