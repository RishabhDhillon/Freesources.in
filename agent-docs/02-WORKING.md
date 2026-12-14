# 02 — How it works (runtime behaviour)

This is the behavioural companion to `01-ARCHITECTURE.md`. It explains what actually happens
when the app boots, when a student browses, when a document is acquired, and when an admin
approves it.

All file references are relative to the repository root.

---

## 1. Boot sequence

### 1.1 Node web process

1. `next start` / `next dev` loads `instrumentation.ts` once per server instance. Its
   `register()` calls `ensureAdminAccount()` through the DB port (skipped when
   `NEXT_RUNTIME !== "nodejs"`). This opens the DB, which is where the SQLite driver applies
   the schema. The D1 driver assumes migrations have been applied.
2. The SQLite driver on first connect:
   - opens `DATABASE_PATH` (default `db/freeresources.db`),
   - enables WAL, foreign keys, and a 5 s busy timeout,
   - executes `db/schema.sql` and `db/acquisition.sql` if tables are absent,
   - applies the 13 `addColumnIfMissing` patches from `lib/database/shared.ts`,
   - creates a bootstrap admin if `users` has no admin.
3. First request resolves `lib/db.ts` → `createSqliteClient()` (cached promise for the process).
4. Pages/route handlers import domain modules and query through the port.

### 1.2 Node worker process

`npm run worker` → `tsx scripts/worker.ts`:

1. `loadEnv()` reads `.env` **before** any module reads `process.env`. This matters: storage,
   AI, and search config are captured lazily but assume env is loaded.
2. Builds a `WORKER_ID` from hostname + pid + random suffix.
3. Loop:
   - `processOneJob()` → `leaseNextJob(WORKER_ID, 300)` → `processJob(jobId)`;
   - if no ingestion job, `runDiscoveryQueue()` drains one `discovery_runs` row with
     `status='queued'`;
   - `schedulerTick()` (settings-driven);
   - sleep `WORKER_POLL_MS` (default 2000).
4. `--once` drains up to 400 iterations then exits (used by acceptance tests/CI).
5. SIGINT/SIGTERM set a `stopping` flag; the current unit finishes, then the loop exits.

### 1.3 Cloudflare web Worker

`workers/web-entry.js` delegates `fetch` to OpenNext (with a five-minute edge cache for public,
cookie-less pages and a refusal for known AI crawlers). It still handles `scheduled` by calling the
autonomous tick handler, but `wrangler.web.jsonc` has **no** cron trigger now: the `*/15 * * * *`
tick ran 96 times a day and no-oped unless the 14-day window was active. Manual ticks come from
`/admin/acquisition`.

### 1.4 Cloudflare acquisition Worker

`workers/acquisition/src/index.ts` default-exports an object with:

- `queue()` for `DISCOVERY_QUEUE` and `INGESTION_QUEUE`;
- `scheduled()` for the daily/weekly crons;
- `fetch()` for health, job listing/inspection, manual enqueue, approval and manual runs;
- a named re-export of the `IngestionWorkflow` class (the `workflows` binding points at it).

It writes D1 rows and R2 objects; it does not create catalogue `resources`.

---

## 2. Public site behaviour

### 2.1 Catalogue reads

`lib/queries.ts` is the read layer for almost every public page. It assembles:

- universities, colleges, programmes, branches, academic years;
- subjects with resource counts;
- categories grouped into `pyq`, `notes`, `syllabus`, `practical`, `other`;
- resources + primary file + counts;
- search results and suggestions;
- sitemap data.

`lib/catalogue.ts` adds presentation-level assembly (sections, subject catalogue, related
resources). `lib/catalogue-health.ts` audits broken links/files. `lib/catalogue-publish.ts` is
the write path used by acquisition and Send-to-OKNotes.

### 2.2 Page map (high level)

- `/` home — featured universities/resources, announcements, FAQs.
- `/universities`, `/universities/[slug]` — institutions and their programmes.
- `/subjects/[slug]` — subject list for a university.
- `/subjects/[slug]/[category]` — resources filtered by category (notes/pyqs/syllabus/…).
- `/subjects/[slug]/[category]/[unit]` — unit-filtered resources.
- `/subjects/[slug]/unit/[unit]` — alternate unit route.
- `/resources` — searchable/filterable catalogue.
- `/notes`, `/notes/[subject]`, `/pyqs`, `/pyqs/[subject]` — focused shelves.
- `/resource/[slug]` — detail page, preview/download, related items.
- `/read/[fileId]` — in-browser reader.
- `/search` — full search; `/api/search/suggest` powers autocomplete.
- `/send` — student upload/detection flow.
- `/contribute`, `/request`, `/support` — forms.
- `/learner`, `/learners`, `/my-learning`, `/dashboard`, `/profile` — learner areas.
- `/revision` and `/api/revision/[id]` — generated revision sheets.
- Static/content: `/about`, `/blog`, `/community`, `/contact`, `/courses/[slug]`, `/faq`,
  `/privacy`, `/terms`, `/disclaimer`, `/dmca`, `/advertise`, `/syllabus`, `/aktu-semester-3`.

### 2.3 Downloads and previews

- `GET /api/download/[fileId]` increments `resources.download_count`, records `downloads`, then
  streams from storage (local `STORAGE_DIR` or R2 `FILES` binding).
- `GET /api/preview/[fileId]` streams inline with `Content-Type: application/pdf`.
- `GET /api/parrot/download` streams a generated revision PDF.
- A resource may have multiple files (`resource_files`), one primary (`is_primary=1`).

### 2.4 Search

`/api/search/suggest?q=` returns lightweight suggestions (subjects, universities, resources).
Full search reads `lib/queries.ts` and may write `search_queries` for analytics. Results are
bounded and parameterised.

### 2.5 Sitemap/robots

`app/sitemap.ts` enumerates static routes + published universities/subjects/resources.
`app/robots.ts` allows public routes and disallows `/admin`, `/api`, `/dashboard`, etc.
Canonical origin comes from `NEXT_PUBLIC_SITE_URL` (`lib/site.ts`).

---

## 3. Auth, learner, and account flows

### 3.1 Email/password

- `POST /api/auth/signup` — zod validation, unique email (case-insensitive), scrypt hash,
  creates `student`; may create a learner profile.
- `POST /api/auth/login` — verifies scrypt hash, creates a session row and cookie.
- `POST /api/auth/logout` — deletes the session.
- `lib/auth.ts` exposes `getCurrentUser()` and session helpers; `lib/http.ts` exposes
  `apiUser()` / `requireAdminApi()`.

### 3.2 Google OAuth

- `GET /api/auth/google/start` — builds the consent URL (`lib/oauth.ts`), stores state.
- `GET /api/auth/google/callback` — exchanges the code, reads the id token, links/creates a user
  via `users.google_sub`, then creates a session.

### 3.3 Learner features

`lib/learners.ts` manages profiles, bookmarks, events, and AI usage. Tables:
`learner_profiles`, `learner_events`, `learner_bookmarks`, `learner_ai_usage`. APIs:
`/api/learner`, `/api/learner/bookmark`. UI: `/learner`, `/learners`, `/my-learning`,
`/profile`, `/dashboard`.

### 3.4 AI quota

`lib/ai-quota.ts` checks/records per-learner usage in `learner_ai_usage` before Parrot calls.
When the quota is exhausted the API returns a clear message, not a silent failure.

---

## 4. "Send to OKNotes" and contributions

### 4.1 Send (student upload)

Two-step, privacy-conscious:

1. **`POST /api/send/analyse`**
   - Requires a signed-in user.
   - Browser extracts the text layer with pdf.js and sends text + optional page images.
   - Server runs `detectDocument()` (`lib/doc-classify.ts`): course code, subject, unit,
     session, document type.
   - If the document is a scan, the browser sends 1–2 page images; the configured vision model
     transcribes the header (no native OCR needed). Nothing is stored yet.
   - Returns the detection for the student to confirm/correct.

2. **`POST /api/send`**
   - Validates size (20 MB), MIME, and PDF bytes (`pdf-lib` loads/repairs).
   - Rejects sensitive filenames (Aadhaar/PAN/marksheet/admit card/receipt/bank/passport/CV).
   - Deduplicates by SHA-256 against `resource_files` / `document_assets`.
   - Resolves the destination (subject/category/unit).
   - Compresses losslessly (`lib/pdf/compress.ts`).
   - If `SEND_AUTO_PUBLISH=0`, the route refuses with `503` **before** reading the file (Send is
     paused, not just auto-publish).
   - Otherwise publishes through `publishCatalogPdf()` and writes an audit row.

### 4.2 Contribute (public form)

`POST /api/contribute` accepts `multipart/form-data`, validates with zod, stores the PDF via
`lib/storage.ts` (`savePdfUpload`), and inserts a `contributions` row with
`status='pending'`. Admin review is at `/admin/contributions`; approval creates a `resources`
row and links `contributions.resource_id`.

### 4.3 Requests and support

- `POST /api/requests` → `requests` with `status='new'`.
- `POST /api/support` → `tickets` with `status='open'`.
- Admin pages update status/notes; `audit_log` records sensitive changes.

---

## 5. Acquisition: the job lifecycle

### 5.1 Entities

| Entity | Table | Role |
| --- | --- | --- |
| Source | `discovery_sources` | A domain/index the crawler may use; enabled, policy, next check |
| Discovery run | `discovery_runs` | One crawl/search batch, queued → running → completed/failed |
| Candidate | `discovered_candidates` | A URL found by a run, with score, provider, status |
| Job | `ingestion_jobs` | The durable work item; stage, state, lease, payload |
| Event | `ingestion_job_events` | Append-only timeline for a job |
| Asset | `document_assets` | The canonical acquired document + metadata |
| Version | `document_versions` | Original/optimized file variants |
| Repair | `document_repairs` | Ghostscript repair records |
| Research run | `research_runs` | Source-research agent execution |
| Recommendation | `source_recommendations` | Suggested domains with scores/status |

### 5.2 Stage-by-stage

The dispatcher is `processJob()` in `lib/acquisition/pipeline.ts`. Each call handles exactly
one stage, then advances the job (or applies an outcome). The worker loop re-leases until
terminal/hold.

| Stage | What happens | Produces |
| --- | --- | --- |
| `discovering` | Discovery-side label: a run is executing and candidates are being written. Not dispatched as an ingestion job stage. | `discovered_candidates` |
| `candidate_found` | Discovery-side label: a URL has been scored and stored. Not dispatched. | `discovered_candidates` |
| `source_evaluation` | Discovery-side label: candidate metadata/context is checked (relevance, domain, type). Not dispatched. | score, reason |
| `awaiting_selection` | **Hold.** Admin chooses or rejects a candidate. Never leased. | — |
| `selected` | Admin accepted; dispatcher advances immediately | — |
| `downloading` | Fetch via SSRF/robots-guarded `fetchPdf`, or Google Drive API, or staged manual upload; max size from settings | staged bytes in storage |
| `validating` | `inspectPdf` (pdf-lib/pdfjs); encrypted → `needs_authorization`; damaged → Ghostscript repair (original preserved); non-PDF → `invalid_document` | `pageCount`, hashes, repair row |
| `safety_check` | Scans risky PDF markers; active content → `quarantined`; benign `/URI` allowed | — |
| `text_extraction` | Extracts text + detects scanned docs; may OCR | `text_content`, `text_pages`, `is_scanned` |
| `ai_classification` | Optional LLM classification; otherwise evidence classifier | `ai` payload |
| `duplicate_check` | SHA-256 against existing assets/versions; exact duplicate → `duplicate` | — |
| `optimization` | Lossless + Ghostscript profile compression; keeps original | `document_versions` |
| `naming` | Builds a deterministic filename/slug from evidence | `suggestedName` |
| `metadata` | Merges evidence + AI + discovery context + admin overrides; assigns category; writes draft asset; decides `verified` vs `awaiting_review` | `document_assets`, payload metadata |
| `awaiting_approval` | **Hold.** Human approves/rejects/edits | — |
| `uploading` | Writes the serving copy to the site file store | `servedKey` |
| `indexing` | Creates/updates `resources` + `resource_files` (draft) | `published_resource_id` |
| `publishing` | Flips resource to `published`, sets `verification_status='verified'`, attaches syllabus version/units when applicable, verifies catalogue visibility, marks job `completed` | public catalogue row |
| `completed` | Terminal | — |

`processJob()` dispatches `selected` → `publishing`. The first three stage names exist for
discovery/candidate display; if a job were ever created at one of them, the dispatcher's
default case would record it and move on. `awaiting_approval` and `awaiting_selection` have
explicit cases that re-assert the hold state (`awaiting_approval` / `needs_review`) — defensive
only, since the lease query never returns them. Jobs are created at `selected`
(`createJob` in `discovery.ts`, `select_candidate`, `add_manual_url`) or at `validating`
(`startManualUpload` in `pipeline.ts`).

Important behaviours embedded in that table:
- **Encrypted PDFs are not corrupt.** They stop as `needs_authorization` with
  `reason: pdf_encrypted`; an admin can `supply_password` and resume.
- **Damaged PDFs are repaired, never overwritten.** The original bytes are hashed and stored
  under `derivatives/…-original.pdf`; the repair is recorded in `document_repairs`.
- **Active content is quarantined**, not auto-rejected. `/URI` is considered benign because
  official syllabi are hyperlinked.
- **Duplicates are skipped**, not failed; the existing asset is reused.
- **Metadata evidence wins over the discovery query.** A document found during a "Data
  Structures" run is not labelled Data Structures if its own text says VLSI.
- **Low confidence / scans / semester mismatch / unknown type → `awaiting_review`**, which is
  still approvable but explicitly flagged.
- **Only single-subject documents (≤12 pages) auto-attach unit headings.** A 100-page course
  structure does not scatter units across a subject; the syllabus version is `in_review`.

### 5.3 Job payload

`ingestion_jobs.payload` is JSON. Keys are added/removed as the job advances. Key groups:

- context: `subjectId`, `subjectName`, `subjectCode`, `semester`, `universitySlug`,
  `programmeSlug`, `branchSlug`, `curriculumId`, `kind`, `categorySlug`, `confidence`
- source: `sourceUrl`, `finalUrl`, `importMode`, `importMethod`, `originalFilename`,
  `driveFileId`, `driveMetadata`
- file: `stagedKey`, `sha256`, `sizeBytes`, `pageCount`, `textKey`, `text_content`,
  `scannedLikely`, `encrypted`, `riskyMarkers`, `repaired`, `repairKey`, `originalKey`
- classification: `evidence`, `ai`, `aiSkipped`, `suggestedName`
- publication: `metadata`, `adminMetadata`, `servedKey`, `servedSize`, `unitNo`
- secrets: `pdfPassword` (removed after metadata)

Never log the full payload; it may contain a password or internal URLs.

---

## 6. Queue mechanics

`lib/acquisition/queue.ts` is the durable state machine.

### 6.1 Lease

```sql
SELECT * FROM ingestion_jobs
 WHERE state IN ('queued','running','retry_scheduled')
   AND stage NOT IN ('awaiting_selection','awaiting_approval')
   AND (lease_expires_at IS NULL OR lease_expires_at < datetime('now'))
   AND (next_run_at IS NULL OR next_run_at <= datetime('now'))
 ORDER BY created_at ASC LIMIT 1
```

Then a **conditional UPDATE** claims it only if the lease is still expired, increments
`attempt`, sets `state='running'`. Two workers cannot both win.

Default lease is 120 s; `scripts/worker.ts` requests 300 s. Long stages should call
`heartbeat()`.

### 6.2 Retry/backoff

`failJob(jobId, error, retry)`:

- If `retry && attempt < max_attempts`:
  `state='retry_scheduled'`, `next_run_at = now + min(30 * 2^(attempt-1), 900)` seconds.
- Otherwise `state='failed'`.
- Both append an `ingestion_job_events` row.

### 6.3 Hold stages

`awaiting_selection` and `awaiting_approval` are excluded from leasing. They are resumed only
by explicit admin actions (`select_candidate`, `approve_job`, `retry_job`, …). `resumeJob()`
refuses to resume a hold-stage job because it is waiting for a decision, not paused.

### 6.4 Other transitions

- `createRun` / `setRunStatus` — discovery runs.
- `addCandidate` — dedupes by URL per run.
- `createJob` — creates with payload + initial stage.
- `advanceJob` — stage+state+progress+message+event.
- `cancelJob`, `retryJob`, `setJobState`, `pausedJobCount`, `expiredLeaseCount`.
- `recordEvent` — the only sanctioned way to append timeline rows.

---

## 7. Worker loop and scheduler

`scripts/worker.ts` (Node):

```
loop:
  if processOneJob() -> continue        # jobs have priority
  if runDiscoveryQueue() -> continue    # then queued discovery runs
  schedulerTick()                       # then time-based work
  sleep(WORKER_POLL_MS)
```

Scheduler settings (in `acquisition_settings`):

- `scheduler_enabled` must be `"1"`.
- Daily coverage discovery when `now - last_daily_run_at >= discovery_interval_minutes`
  (default 1440, minimum 5).
- Weekly source recheck when `now - last_weekly_run_at >= source_recheck_hours`
  (default 168, minimum 1).
- Daily inserts a `discovery_runs` row with mode `scheduled`, scope
  `{ universitySlug: "aktu", limit: 10, reason: "daily" }`.
- Weekly updates `discovery_sources.last_checked_at` / `next_check_at` and inserts a run with
  mode `source`, reason `weekly-source-recheck`.

The worker logs each lease/process/discovery step with `[timestamp] [workerId]`.

---

## 8. Discovery (crawling) flow

`lib/acquisition/discovery.ts` — detailed in `03-ACQUISITION.md`; behaviour summary:

1. Load subject context for the run (university, programme, branch, semester, subject).
2. Build queries (`queriesForSubject`) and/or crawl configured `discovery_sources`.
3. Providers:
   - `official_sitemap` — fetch `sitemap.xml` (recursive, bounded), filter academic URLs.
   - `official_index` — crawl an index page up to 80 pages/domain, depth 2, 700 ms delay,
     collect ≤40 PDFs.
   - `tavily` — if configured.
   - `brave` — if `BRAVE_SEARCH_API_KEY` is set.
4. Filter with `isAcademicDocument` (extension/content heuristics, kind keywords).
5. Score with `scoreCandidate` (relevance, domain credibility, recency, provider).
6. Deduplicate by URL; insert `discovered_candidates`.
7. Run completes; candidates wait at `source_evaluation` / `awaiting_selection` for an admin.

The crawler is **robots.txt-bound** and SSRF-guarded. Admin-supplied URLs bypass robots as a
policy choice (`importMode = admin`) but not SSRF/size/content checks.

---

## 9. Source research agent

`lib/acquisition/research.ts` — detailed in `03-ACQUISITION.md`. Behaviour:

1. `POST /api/admin/acquisition/research` or admin action `run_research` starts a run.
2. Builds deterministic queries from subject/institution tokens.
3. Runs searches, groups by domain, probes domains (bounded), scores them.
4. Optionally asks the LLM to refine/annotate (`refineWithAi`); AI output is merged, never
   trusted blindly (`mergeAiRefinement`).
5. Writes `research_runs` + `source_recommendations` (`status='pending'`).
6. Admin approves/rejects; approval can create a `discovery_sources` row
   (`ensureDiscoverySource`).

Research is about **where to crawl next**, not about downloading documents.

---

## 10. Classification and metadata

- Deterministic classifier: `lib/acquisition/doctype.ts`. Evidence-only: it reads the
  extracted text and filename. Types include `syllabus`, `question_paper`, `notes`,
  `course_structure`, `complete_curriculum`, `branch_syllabus`, `subject_syllabus`, `lab_manual`,
  `unknown`.
- Optional LLM: `lib/acquisition/ai.ts` + prompt in `aiClassification`. It returns strict JSON;
  failures fall back to evidence.
- `metadata()` merges, in priority order: admin overrides → AI fields → payload evidence →
  discovery context. It never claims a subject/semester the document contradicts.
- `naming.ts` builds a human-readable, filesystem-safe name from type/subject/semester/session.

---

## 11. Publication path

Two related but distinct paths:

### 11.1 Acquisition publication (admin-approved)

`approveJob()` sets `stage='uploading'`, `state='queued'`, records `approved_by`. The worker
then runs uploading → indexing → publishing:

- `uploading` writes a serving copy (`storePdfBuffer`) and records `servedKey`.
- `indexing` creates a **draft** `resources` row (unique slug) and a `resource_files` row.
- `publishing`:
  - `resources.status='published'`, `published_at=now`, `verification_status='verified'`,
    `unit_no` from payload if valid;
  - verifies the resource is visible through `getSubjectCatalogue`, logs a warning if not;
  - for curriculum-linked jobs, creates a `syllabus_versions` row (one per source asset) and
    parses units only for documents ≤12 pages;
  - marks the job `completed` and records the event.

### 11.2 Send-to-OKNotes publication (student, optional)

`lib/catalogue-publish.ts` (`publishCatalogPdf`) performs the same insertion steps in one call:
dedupe, optional compression, resource + file rows, slug, counts, audit. `SEND_AUTO_PUBLISH=0`
pauses Send entirely (`503`) before the file is read; it is not a "publish later" mode.

### 11.3 Unpublish / reprocess

- `unpublish_document` sets `resources.status='draft'` but keeps history.
- `reprocess_document` re-runs classification/optimization on an existing asset.
- `replace_document` creates a new version, preserving the old one.

---

## 12. Admin console

### 12.1 Pages

- `/admin` — overview.
- `/admin/catalogue` — catalogue health/repair.
- `/admin/resources`, `/admin/resources/new`, `/admin/resources/[id]` — CRUD.
- `/admin/entities/[entity]` (+ new/[id]) — universities, colleges, programmes, branches,
  subjects, categories.
- `/admin/contributions`, `/admin/contributions/[id]` — review queue.
- `/admin/requests`, `/admin/tickets` — support queues.
- `/admin/settings` — site settings.
- `/admin/analytics` — counts/usage.
- `/admin/acquisition` — dashboard.
- `/admin/acquisition/{pipeline,documents,sources,institutions,curricula,coverage,research,hunter,jobs/[id]}`.

### 12.2 The action switchboard

`app/api/admin/acquisition/actions/route.ts` is one POST endpoint with a `switch (action)`.
Groups:

- **Discovery:** `start_discovery`, `pause_discovery`, `resume_discovery`, `cancel_discovery`,
  `add_manual_url`, `probe_url`, `start_collection`.
- **Candidates/jobs:** `select_candidate`, `reject_candidate`, `approve_job`, `reject_job`,
  `retry_job`, `cancel_job`, `retry_jobs`, `quarantine_job`, `move_to_review`,
  `update_metadata`, `reprocess_document`, `replace_document`, `unpublish_document`,
  `upload_manual`, `supply_password`, `drive_import`, `drive_status`.
- **Sources/research:** `save_source`, `toggle_source`, `approve_source`, `reject_source`,
  `approve_all_sources`, `run_research`.
- **Academic entities:** `save_institution`, `set_institution_status`, `save_mapping`,
  `verify_mapping`, `save_curriculum`, `add_curriculum_subject`, `save_syllabus_version`.
- **Settings/cache:** `save_settings`, `delete_asset_cache`.

Each action validates input, checks admin auth, performs the write/transition, records an audit
or job event, and returns JSON. See `05-API-REFERENCE.md` for the exact contract.

### 12.3 Copilot

`lib/acquisition/copilot.ts` + `components/admin/copilot.tsx`:

- Admin asks a question; the copilot calls read-only tools over catalogue/acquisition data.
- For mutating requests, it writes a **proposal** to `copilot_actions` (`status='proposed'`).
- An admin approves/rejects the proposal; only then is the underlying action executed.
- Conversations/messages persist in `copilot_conversations` / `copilot_messages`.

---

## 13. Revision sheets and Parrot

- `lib/academic/revision-content.ts` generates short revision sheets from subject/unit content
  (`revision_sheets` table via migration `0005`).
- `lib/academic/revision-pdf.ts` renders a PDF; `lib/pdf/*` provides primitives.
- `app/api/admin/revision/generate` triggers generation; `/revision` and `/api/revision/[id]`
  serve them.
- The autonomous tick (`/api/admin/acquisition/tick`) generates at most 2 pending sheets per
  tick inside the 14-day window.
- Parrot (`/api/parrot`, `/api/parrot/download`, `components/parrot-*`) is a tutor chat
  implemented in the route itself with the OpenAI-compatible AI client. `lib/parrot-context.ts`
  assembles catalogue context; `lib/ai-quota.ts` enforces limits. There is no external Parrot
  backend in this code (`.env.example`'s `PARROT_API_BASE_URL` is stale).

---

## 14. Cloudflare durable workflow

`workers/acquisition/src/`:

- `index.ts` — queue consumers, scheduled handler, fetch handler.
- `discovery.ts` — Worker-side discovery.
- `workflow.ts` — `IngestionWorkflow`:
  - instance id `job-<jobId>` (idempotent);
  - deterministic job ids via SHA-256;
  - steps for download/validate/classify/store;
  - writes `R2_ORIGINALS`, `R2_DERIVATIVES`, `R2_PUBLISHED`;
  - `waitForEvent("approval")` up to 7 days;
  - on completion marks the job completed and records the published object.
- `container.ts` — calls the `PDF_PROCESSOR` service / container for PDF work.
- `types.ts` — Worker env/binding types.

It intentionally **does not** insert into `resources`; the catalogue publication path is the
Next.js/admin side. Treat the two paths as separate implementations that share the schema.

---

## 15. Failure semantics cheat sheet

| Situation | Result |
| --- | --- |
| Network/5xx during download | retry with exponential backoff (up to `max_attempts`) |
| 404 / permanent 4xx | `failed_download` outcome, failed state |
| Login/paywall/Drive auth | `needs_authorization`, reviewable, never bypassed |
| HTML page instead of PDF | `invalid_document` (`html_page`) |
| Encrypted PDF, no password | `needs_authorization` (`pdf_encrypted`), password can be supplied |
| Damaged PDF | repaired if possible; else `invalid_document` |
| Active PDF content | `quarantined` |
| Exact duplicate hash | `duplicate`, skipped |
| Low confidence / scan / mismatch | `awaiting_review` (approvable) |
| Admin rejects | `rejected` |
| Worker crashes mid-stage | lease expires; job is re-leased and the stage re-runs |
| Two workers race | conditional lease UPDATE lets only one claim |

---

## 16. Idempotency and concurrency notes

- Job creation is keyed by candidate/URL; `addCandidate` dedupes per run.
- `document_assets` is keyed by SHA-256; re-imports update metadata rather than duplicate.
- Cloudflare workflow id `job-<jobId>` prevents duplicate workflow instances.
- R2 object keys are content-addressed by hash prefixes, so retries overwrite the same object.
- The SQLite driver uses WAL; long transactions are avoided.
- D1 has no interactive transactions; use `batch()` for atomic multi-statement writes.
- Uploads use unique filenames + sanitisation; dedupe checks happen before insert.
