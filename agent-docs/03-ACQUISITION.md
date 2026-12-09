# 03 — Acquisition: scraping, crawlers, and automation

This is the deep dive for everything that finds, fetches, validates, classifies, stores, and
publishes study documents. It deliberately overlaps with `02-WORKING.md` §5–§11; this file
focuses on the acquisition subsystem's policies, providers, and automation surfaces.

---

## 1. What the acquisition system guarantees

1. **No unattended publication of externally collected documents.** Scraped jobs stop at
   `awaiting_approval`; only an admin action publishes.
2. **No bypassing access controls.** Logins, paywalls, quotas, Drive permissions, and
   robots.txt are respected. Blocked sources become reviewable outcomes, not bypasses.
3. **No unbounded fetching.** SSRF guards, redirect cap (3), size cap (default 40 MB),
   per-run candidate caps, crawler page/depth/PDF caps, and timeouts.
4. **No silent data loss.** Originals are preserved; repairs are recorded; re-imports are
   idempotent by SHA-256; rejections keep their reason.
5. **No fabricated metadata.** Evidence from the document outranks the discovery query.

---

## 2. Component map

| Concern | Module |
| --- | --- |
| Stage dispatcher / publication | `lib/acquisition/pipeline.ts` |
| Discovery runs, providers, scoring | `lib/acquisition/discovery.ts` |
| Source research agent | `lib/acquisition/research.ts` |
| Durable queue/state machine | `lib/acquisition/queue.ts` |
| Outcome vocabulary | `lib/acquisition/outcomes.ts` |
| SSRF/robots/redirect/size | `lib/acquisition/safety.ts` |
| PDF inspection/repair/compress/OCR | `lib/acquisition/pdf.ts` |
| Storage (local/R2) | `lib/acquisition/storage.ts` |
| Google Drive import | `lib/acquisition/drive.ts` |
| Deterministic document classifier | `lib/acquisition/doctype.ts` |
| AI client/classification | `lib/acquisition/ai.ts` |
| Naming | `lib/acquisition/naming.ts` |
| Command parser | `lib/acquisition/commands.ts` |
| Coverage recommendations | `lib/acquisition/coverage.ts` |
| Admin copilot | `lib/acquisition/copilot.ts` |
| Provider health/presets | `lib/acquisition/providers.ts` |
| Settings/audit | `lib/acquisition/store.ts` |
| .env loader for worker/scripts | `lib/acquisition/env.ts` |
| Worker loop/scheduler | `scripts/worker.ts` |
| Cloudflare worker/workflow | `workers/acquisition/src/*` |

---

## 3. Discovery providers

`lib/acquisition/discovery.ts` defines providers through `searchProviders()`.

| Provider id | What it does | Config | Limits / notes |
| --- | --- | --- | --- |
| `official_sitemap` | Fetches `sitemap.xml` (recursive, bounded), filters academic URLs | Always available for configured sources | Depth-bounded; respects robots/SSRF |
| `official_index` | Crawls an index page for PDF links | `discovery_sources.index_url` | ≤80 pages/domain, depth 2, 700 ms delay, ≤40 PDFs |
| `tavily` | Web search API | `TAVILY_API_KEY` | Basic depth, ≤20 results, 25 s timeout |
| `brave` | Web search API | `BRAVE_SEARCH_API_KEY` | ≤20 results, 20 s timeout |

Every **configured** provider runs, in this fixed order: `official_sitemap`, `official_index`,
`tavily`, `brave` (`searchProviders()` returns them in that order). The two official crawlers
are always configured; a missing search key simply removes that provider. There is no
"precedence" or fallback between them during a run — results are pooled and scored.
`providerStatus()` reports which are usable without leaking keys.

**Fixed in Crawler v2 Phase 0.** `webSearch(query, { provider })` now takes an explicit
provider: `TavilyProvider` passes `provider: "tavily"` and always calls Tavily, and the Brave
provider calls Brave. With both keys set a run makes exactly one Brave call per query. Callers
that omit `provider` (the research agent) keep the historical preference: Brave, then Tavily,
then `SearchNotConfigured`. `braveSearch()` and `tavilySearch()` are exported for direct use.

### 3.1 Crawling algorithm (`official_index`)

1. Start from `index_url` (or the source domain root).
2. Fetch, extract `<a href>` values (`extractHrefs`), resolve against the base URL.
3. Keep links whose hostname `endsWith(bareDomain)` and whose URL string contains the bare
   domain. Note this is a suffix test, so subdomains pass and so do lookalikes such as
   `not-aktu.ac.in`; the candidate is still SSRF-checked and scored but is not restricted to the
   exact host. Approved `sourceDomains` are applied *after* discovery when filtering results,
   not while crawling.
4. Recurse to depth 2, at most 80 pages per domain.
5. Sleep 700 ms between requests (politeness).
6. Collect direct `.pdf` links up to 40 per domain.
7. Filter with `isAcademicDocument(url, kind)`.
8. Score, dedupe, and insert candidates.

### 3.2 Sitemap crawler (`official_sitemap`)

`readSitemap()` fetches and parses `<loc>` entries (including nested sitemaps up to a depth
bound). URLs are filtered and scored exactly like index results.

### 3.3 URL filtering

`isAcademicDocument` combines:

- `.pdf` extension / PDF content hints;
- kind-specific keyword regexes (`KIND_KEYWORDS`): notes, pyq, syllabus, lab, etc.;
- exclusion of obvious non-documents (images, login pages, cart/checkout, etc.);
- academic host/path signals.

The goal is to avoid downloading HTML pages and unrelated files.

### 3.4 Scoring

`scoreCandidate(url, provider, domainCredibility, context)` is arithmetic, not a model:

```
score = 0.15
      + 0.25  if the URL ends in .pdf
      + min(credibility, 1) * 0.35          // from discovery_sources, default 0.3
      + relevance(url, context) * 0.40      // 0 when the kind keyword is absent
      + 0.05  if provider is brave
      + 0.03  if isAcademicDocument(url)
      + recencyBoost(url)                   // +0.12 current, +0.06 last year,
                                            // -0.05 / -0.12 older, 0 if no year
      - 0.25  if the URL contains "ordinance"
// clamped to 1, rounded to 2 decimals
```

`relevance()` requires a kind keyword (`KIND_KEYWORDS[kind]`) in the URL before it returns
anything, then scores subject-name word hits (0.6 weight), "syllabus/curriculum/scheme"
(0.25), `sem(ester) N` (0.1) and the branch slug (0.05). Practical consequence: a notes run
ignores a URL that never mentions notes, even if it names the subject exactly.

Candidates above the run threshold are auto-queued (up to `AUTO_QUEUE_PER_RUN`, default 5, hard
max 30); the rest remain selectable. **Auto-queued still means "processed", never "published".**

### 3.5 Run lifecycle

`discovery_runs.status`: `queued` → `running` → `completed` | `failed`. Scope JSON includes
`universitySlug`, `subjectId(s)`, `kinds`, `limit`, optional `sourceDomains`, `reason`.
Each run writes candidates and an audit event; failures record `error`.

Modes (schema-constrained): `gap`, `manual`, `scheduled`, `source`. A `source` run is used for
admin-approved collection scoped to approved domains (`start_collection`).

---

## 4. Safety and fetch policy (`lib/acquisition/safety.ts`)

### 4.1 SSRF / URL rules (`assertFetchableUrl`)

Rejected:

- non-`http(s)` schemes;
- URLs with embedded username/password;
- non-standard ports (anything other than 80/443) unless `ACQUISITION_ALLOW_LOCAL_FETCH=1`;
- IP literals or DNS answers in private/reserved ranges:
  - IPv4: `0/8`, `10/8`, `127/8`, `169.254/16`, `172.16/12`, `192.168/16`, `100.64/10`;
  - IPv6: `::`, `::1`, `fc00::/7`, `fe80::/10`, IPv4-mapped private addresses;
- `localhost` (unless local fetch is explicitly enabled);
- unresolvable hosts.

DNS is resolved with `dns.lookup(..., { all: true })` and **every** answer is checked.

### 4.2 Robots

- `ACQUISITION_USER_AGENT = "FreeResourcesBot/1.0 (+https://freeresources.in/about)"`.
- `robots.txt` is fetched per origin, cached 6 hours, capped at 200 KB.
- Rules are parsed for the bot user-agent and `*`. Any matching `Allow` permits the path;
  otherwise a matching `Disallow` blocks it. Prefix matching treats a trailing `*` as a
  prefix wildcard.
- `RobotsPolicy`:
  - `crawler` (default): a disallowed path **throws** `FetchBlocked("robots_disallowed")`.
  - `admin`: a disallowed path is fetched with a `robotsWarning`, because an administrator
    explicitly supplied the URL. This is recorded on the job event, not hidden.
- `robotsDecision()` returns allow/deny + the matching rule for the admin `probe_url` UI.

> robots.txt is a crawling convention, not a copyright licence. Admin-supplied URLs still
> require the operator to have the right to store the document.

### 4.3 Fetch (`fetchPdf`)

- `redirect: "manual"`; at most 3 redirects; each hop re-runs SSRF checks.
- 30 s default timeout.
- Size cap from settings (`max_download_mb`, default 40 MB), enforced both on
  `Content-Length` and while streaming.
- Rejects HTML/text responses.
- Requires the first five bytes to be `%PDF-`.
- Returns `{ bytes, finalUrl, contentType, robotsWarning }`.

### 4.4 Probe (`probeUrl`)

Used by the admin `probe_url` action. It reports reachability, HTTP status, content type,
file type (`pdf`/`html`/`other`), size, auth requirement, robots decision, whether download is
possible, and recovery actions. It does not store the document.

---

## 5. Source research agent (`lib/acquisition/research.ts`)

Purpose: **find and rank domains worth crawling**, not download documents.

### 5.1 Input

`ResearchInput`: institution/university, programme, branch, semester, subject name/code,
document types, optional command text. `commandSubjectCode()` extracts a code like `BCS301`
from an operator command.

### 5.2 Query building

`researchQueries()` produces deterministic queries from tokens, e.g. subject + university +
"pdf", subject + "syllabus", subject + "previous year papers", site-restricted variants. This
works without AI.

### 5.3 Search and grouping

`webSearch()` (Brave/Tavily) returns `SearchResult[]`. `groupByDomain()` groups hits. For each
domain, `probeDomain()` performs a bounded fetch/probe to learn reachability, PDF availability,
and robots permission.

### 5.4 Scoring

`scoreSource()` starts at 0.25 and adds:

| Signal | Delta |
| --- | --- |
| HTTPS | +0.15 |
| official university domain | +0.30 |
| academic/university domain | +0.20 |
| public repository | +0.10 |
| unclassified domain | −0.10 |
| direct PDF results | +0.20 |
| responded to probe | +0.10 |
| robots permits | +0.05 |
| robots disallows | −0.35 |

`qualityBand(score)` maps to a human label. Scores are clamped to [0, 1].

### 5.5 Deterministic recommendation

`deterministicRecommendation()` builds the full recommendation skeleton: name, domain, URL,
category (`official`, `university`, `faculty`, `educational`, `repository`, `other`),
rationale, document types, coverage, quality, collection method, limitations,
`directDownload`, `robotsAllowed`, `duplicateOf`.

### 5.6 AI refinement (optional)

`refineWithAi()` sends the search hits to the configured LLM with a strict JSON schema
(`AiRecommendationSchema`, max 12 recommendations). `mergeAiRefinement()`:

- only enriches **known domains** from the evidence set;
- normalises categories against `ALLOWED_CATEGORIES`;
- never invents a domain or a download right;
- keeps deterministic scores/signals.

AI failure is non-fatal: the deterministic recommendations are returned.

### 5.7 Persistence and decisions

- `research_runs`: mode, input, status, counts, error, timestamps.
- `source_recommendations`: one row per domain with score, category, status
  (`pending`, `approved`, `rejected`, `collected`), rationale, limitations, etc.
- `decideRecommendation()` approves/rejects.
- `ensureDiscoverySource(domain, userId)` creates an **enabled** `discovery_sources` row on
  approval (domain, credibility, policy, index URL if known).
- `researchStatus()` returns whether AI/search are configured and recent counts.

### 5.8 Admin surfaces

- Page: `/admin/acquisition/research`.
- API: `POST /api/admin/acquisition/research`.
- Actions: `run_research`, `approve_source`, `reject_source`, `approve_all_sources`,
  `start_collection`.

---

## 6. Deterministic command parser (`lib/acquisition/commands.ts`)

Operators can type plain English; the parser is local, testable, and needs no API key.

Intents: `research`, `collect`, `coverage`, `unknown`.

Recognises:

- **Kinds:** notes, PYQ/previous year/past paper, solved papers/solutions, question bank,
  lab/practical/manual, syllabus/curriculum/scheme.
- **Years:** `2020-2024`, `2020 to 2024`, `since 2021`, single year.
- **Semester:** `sem 3`, `semester 3`, `3rd semester`.
- **Limit:** `limit 10`, `top 5`.
- **Subjects:** matches against real published AKTU subjects (name words, code, and aliases
  such as `ds`, `coa`, `os`, `dbms`, `cn`, `se`, `toc`, `dstl`, `de`). It never invents an id.

Output `ParsedCommand` includes `subjectId`, `kinds`, `yearFrom/To`, `limit`,
`needsSourceApproval` (true when a collection needs an approved source), and a human
explanation.

The admin `commands` API and the copilot both use this parser.

---

## 7. Coverage automation (`lib/acquisition/coverage.ts`)

Coverage answers "what is missing?" rather than "what can we scrape?".

- `subjectCoverage(subjectId)` — counts per category/kind, available years, gaps.
- `subjectCoverageAll(semester)` — all subjects for a semester.
- `pyqYears(subjectId)` — years present.
- `recommendNextJob(semester)` — the highest-value missing document (e.g. a PYQ for a subject
  with none).
- `coverageSummary(semester)` / `categoryCoverage()` — dashboard aggregates.

Used by `/admin/acquisition/coverage` and the `coverage` command intent.

---

## 8. The ingestion pipeline (acquisition-specific notes)

Stage list and per-stage behaviour: `02-WORKING.md` §5. Acquisition-specific details:

### 8.1 Download sources

- **HTTP(S):** `fetchPdf` with SSRF/robots/size/signature rules.
- **Google Drive:** `parseDriveUrl` recognises `/file/d/<id>`, `open?id=`, `uc?id=`;
  `downloadDriveFile` uses an API key or OAuth refresh token. Errors map to outcomes:
  - not configured / auth required / not authorized → `needs_authorization`
  - folder / unsupported / not PDF → `invalid_document`
  - not found → `failed_download`
  - too large → `too_large` handling
  It never attempts to bypass permissions.
- **Manual upload:** `startManualUpload` stores the file in staging, creates a job at
  `validating`, and records attribution/source URL.
- **Manual URL:** `addManualCandidate` creates a run + job with `importMode: "manual_url"`;
  robots is advisory, SSRF/size still enforced.

### 8.2 Validation (`lib/acquisition/pdf.ts`)

`inspectPdf` uses pdf-lib/pdfjs to determine:

- container (`pdf` / `html` / `unknown`);
- validity, page count, truncation;
- encryption (`needsPassword`);
- risky markers (`/JS`, `/JavaScript`, `/Launch`, `/EmbeddedFile`, `/OpenAction`, `/RichMedia`,
  `/URI`, …).

Repair (`repairPdf`) uses Ghostscript when available:

- original bytes are written to `derivatives/<hash>-original.pdf`;
- repair to `derivatives/<hash>-repaired.pdf`;
- a `document_repairs` row records both hashes, sizes, page counts, method, notes;
- the job payload points at the repaired derivative.

If Ghostscript is unavailable, `repairPdf` returns `unavailable` and the job becomes
`invalid_document` with a clear reason.

### 8.3 Text extraction / OCR

`extractText` pulls up to 120 pages / 200k chars. `analyseText` decides whether the document is
scanned (little/no text) and extracts evidence (subject codes, unit headings, document type).
`ocrAvailability()` reports Tesseract/Ghostscript availability; the admin `send/analyse` route
uses a vision model instead of native OCR for scanned uploads.

### 8.4 Classification

- `classifyDocument(text, pageCount)` → `DocumentEvidence` with a `DocumentType`, confidence,
  subject codes, semester coverage, unit count.
- `inferResourceKind()` maps evidence to a library kind.
- Optional AI classification (`ai.ts`) returns strict JSON; it is merged as a hint, never as
  ground truth.

### 8.5 Duplicate detection

SHA-256 of the original/derived bytes is compared against `document_assets` and
`document_versions`. Exact matches → `duplicate` outcome; the job is skipped, not failed.
Near-duplicates are not auto-merged.

### 8.6 Optimization

`compressPdf` supports profiles in `COMPRESSION_PROFILES`:

| Profile | Ghostscript preset | DPI | Use |
| --- | --- | --- | --- |
| `balanced` | `/ebook` | 150 | default born-digital academic PDFs |
| `scanned` | `/ebook` | 220 | image-heavy scans |
| `archive` | `/printer` | 300 | preservation |
| `economy` | `/screen` | 110 | smallest usable |

It also performs lossless compression where possible. The original is always retained as a
`document_versions` row; the optimized derivative is preferred for serving.

### 8.7 Naming

`buildDocumentName()` + `sanitizeFilename()` produce a deterministic, human-readable filename
from type/subject/semester/session, stripping unsafe characters and limiting length.

### 8.8a Verification stage (`verifying`, Crawler v2 Phase 1)

Runs only when `acquisition_settings.verification_enabled` is on (default `0`). With the flag
off, `stageFetched()` advances `downloading → validating` exactly as before and the stage never
appears.

With the flag on:

1. `stageFetched()` sets the job to stage `verifying` (progress 19) instead of advancing.
2. `verifying()` in `lib/acquisition/pipeline.ts` reads the staged bytes and calls
   `runVerification()` (`lib/acquisition/verify/index.ts`).
3. The report is stored in `candidate_verifications` and summarised into the job payload
   (`payload.verification`) and the job event timeline.
4. `decision: "reject"` → `applyOutcome(..., "rejected")`; the staging file is kept for audit.
   Any other decision → the job continues into the unchanged v1 chain (`validating` …).
5. At `awaiting_approval`, a `full_review` report appends its reasons to the existing review
   reasons. Nothing skips human approval.

The verifier never throws: an internal failure returns `decision: "full_review"` with veto
`VERIFY_ERROR`, so the file still reaches a human.

`verifying` is declared in `OPTIONAL_STAGES`, not in `STAGES` (`lib/acquisition/types.ts`).
This keeps the v1 stage order and every `progressFor()` percentage identical when the flag is
off; `stageIndex("verifying")` returns -1 by design.

Verification modules (`lib/acquisition/verify/`):

| File | Role |
| --- | --- |
| `config.ts` | Every threshold, weight, marker list; `PROFILES` (aktu + generic) and `resolveProfile()` |
| `pdf-inspect.ts` | Pages, producer/creator, encryption, sampled page text/emoji stats, image area, 10 s budget |
| `raster.ts` | pdfjs-dist + @napi-rs/canvas: sampled pages to PNG, greyscale, DPI (§18B) |
| `classify.ts` | `born_digital` / `scanned` / `hybrid` / `slides` / `unknown` |
| `kind-rules.ts` | Per-kind page/text/marker minimums and completeness |
| `authenticity.ts` | Producer signals, thin/repetitive text, web boilerplate |
| `subject-match.ts` | Code match, syllabus topic coverage, topic extraction, `subject_topics` I/O |
| `security.ts` | Encryption, active-content byte markers, optional ClamAV (`CLAMD_HOST`) |
| `scan-quality.ts` | Cheap scan-quality proxy (real blur/skew/DPI is Phase 4) |
| `trust.ts` | Weighted trust score and the three-way decision |
| `store.ts` | `saveVerification()`, `latestVerification()` |
| `index.ts` | `runVerification(input)` — orchestration, never throws |

Trust: `100 × (0.20·source + 0.25·subject + 0.20·authenticity + 0.15·completeness + 0.10·scan
+ 0.10·uniqueness)`. Decisions: `quick_review` at ≥ `verify_quick_review_min` (80),
`full_review` at ≥ `verify_full_review_min` (55), else `reject`. A scan is capped at trust 79
and can never be `quick_review`. Hard vetoes always reject.

### 8.8 Metadata decision

`metadata()` (see `02-WORKING.md` §10) writes a draft `document_assets` row and chooses:

- `verified` (job state `awaiting_approval`) when confidence ≥ threshold, not a scan, semester
  consistent, type known;
- `awaiting_review` otherwise, with explicit reasons.

Both are approvable; `awaiting_review` is a flag, not a rejection.

---

## 9. Outcomes and recovery

`lib/acquisition/outcomes.ts`:

| Outcome | Job state | Meaning | Recovery |
| --- | --- | --- | --- |
| `verified` | `awaiting_approval` | processed cleanly | review + approve |
| `awaiting_review` | `needs_review` | processed with doubts | confirm metadata/type, then approve |
| `quarantined` | `needs_review` | active content | inspect/replace/reject |
| `needs_authorization` | `needs_review` | login/paywall/Drive/encrypted | configure access or upload manually |
| `needs_manual_import` | `needs_review` | source not fetchable | download in browser + upload |
| `duplicate` | `skipped` | identical file exists | reuse existing asset |
| `failed_download` | `failed` | transient/permanent fetch failure | retry or upload |
| `invalid_document` | `failed` | not a usable PDF | check URL/upload genuine PDF |
| `rejected` | `rejected` | admin decision | re-queue if mistaken |

`applyOutcome(jobId, outcome, message, options)` writes state + outcome + detail + event in one
place. **Always use it** for terminal/hold decisions.

---

## 10. Durable queue and retries

Detailed in `02-WORKING.md` §6. Acquisition-specific:

- Leases: 120 s default; Node worker uses 300 s; `heartbeat()` for long stages.
- Conditional claim prevents double-processing.
- Backoff: `min(30 * 2^(attempt-1), 900)` s.
- `max_attempts` per job (default from schema; typically 3–5).
- Hold stages are never leased.
- `expiredLeaseCount()` and `pausedJobCount()` feed the dashboard health.

---

## 11. Storage (`lib/acquisition/storage.ts`)

Config (`storageConfig()`):

- Driver: `ACQUISITION_STORAGE_DRIVER=local|r2`.
- Local dir: `ACQUISITION_STORAGE_DIR` (default `storage/acquisition`).
- R2: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`,
  optional `R2_ENDPOINT`, optional `R2_PUBLIC_BASE_URL`.

Operations: `put`, `get`, `exists`, `delete`, `signedUrl`, `head`/metadata. Keys are bare
filenames/content hashes. `assetKey(hash, kind)` builds `original`/`optimized` keys.

The Cloudflare acquisition Worker uses native R2 bindings (`R2_ORIGINALS`,
`R2_DERIVATIVES`, `R2_PUBLISHED`) instead of S3 credentials.

**Never** log R2 keys or signed URLs. `npm run storage:check` is the verification tool.

---

## 12. Google Drive

`lib/acquisition/drive.ts`:

- `parseDriveUrl` → target `{ fileId, kind }`.
- `driveConfig()` reads `GOOGLE_DRIVE_API_KEY` and/or OAuth client/refresh token.
- `driveAvailability()` reports configured state for the admin UI.
- `getDriveMetadata(fileId)` + `downloadDriveFile(fileId, { maxBytes })`.
- Errors are typed (`DriveError`) and mapped to outcomes by `outcomeForDriveError`.

If only an API key is configured, public files work; private files require OAuth. The pipeline
never asks for or stores user credentials.

---

## 13. Autonomous mode

Two distinct things share the word "autonomous":

### 13.1 Autonomous publishing window (revision sheets only)

- Settings: `autonomous_publishing_enabled` (`"1"`), `autonomous_publishing_until` (ISO date,
  max 30 days).
- Enabled/disabled via `PATCH /api/admin/acquisition/autonomous` (admin only; `kill` disables
  immediately).
- Tick: `POST /api/admin/acquisition/tick`, authorised by
  `x-acquisition-tick: ACQUISITION_TICK_TOKEN` **or** an admin session.
- When active, it generates at most **2** pending revision sheets per tick, records
  `autonomous_last_tick_at` / `autonomous_last_tick_result`, and stops.
- It **never** downloads or publishes scraped documents.

### 13.2 Scheduler (discovery)

`scripts/worker.ts` `schedulerTick()` (settings-driven) queues daily coverage discovery and
weekly source rechecks. This is *discovery*, not publishing. Both scheduled runs read
`acquisition_settings.default_university` (seed `aktu`) instead of a hard-coded slug, as does
`executeDiscoveryRun()` when a run names no university.

### 13.3 Cloudflare crons

- Acquisition Worker: `0 2 * * *` (daily), `0 3 * * 1` (weekly).
- Kill switch: `acquisition_settings.cloudflare_crawler_enabled` (default `1`). When `0`,
  `scheduled()` returns without creating a run and `queue()` acknowledges the batch without
  starting a workflow. A missing row or a failed read keeps the crawler on.
- robots.txt: `workers/acquisition/src/robots.ts` honours `Allow`/`Disallow` **paths for our
  user-agent group** (falling back to `*`) with longest-match precedence, for the index page and
  for each candidate PDF URL. It used to honour only a blanket `Disallow: /`.
- **Known limitation:** this Worker does **not** share the Node profile code
  (`lib/acquisition/universities/*`), query templates, verification, dedupe or the planner. It
  has its own discovery and its own robots parser, so a change to one path does not reach the
  other. Its download step also skips `lib/acquisition/safety.ts`, so keep `POST /jobs` behind
  `ADMIN_API_TOKEN`.
- Web Worker: `*/15 * * * *` → autonomous tick; the tick itself enforces the window.

---

## 14. Cloudflare durable ingestion

`workers/acquisition/src/`:

- `index.ts`: default export with `fetch`, `queue`, `scheduled`; also re-exports
  `IngestionWorkflow`.
  - Discovery queue consumer runs `runDiscovery()` and inserts `discovered_candidates` rows.
    It does **not** enqueue ingestion: nothing automatically turns a discovered candidate into
    a job on this path.
  - Ingestion queue consumer calls `startWorkflow()` (creates instance `job-<jobId>`, tolerates
    duplicate delivery).
  - Scheduled handler inserts a `discovery_runs` row and enqueues discovery (daily/weekly).
  - Fetch handler exposes `/health`, `/jobs`, `/jobs/:id`, `POST /jobs`, `POST /jobs/:id/approve`,
    `POST /runs`; mutations require `ADMIN_API_TOKEN`.
- `workflow.ts`: `IngestionWorkflow extends WorkflowEntrypoint`.
  - Instance id `job-<jobId>` (created in `index.ts` with `env.INGESTION_WORKFLOW.create`).
  - `jobIdFor(sourceUrl, subjectId)` = SHA-256 of `${sourceUrl}\n${subjectId}`, first 16 bytes
    rendered as a UUID-shaped hex string. Re-posting the same URL+subject is idempotent.
  - Steps, in order: `mark-running` (sets `stage='downloading'`, `state='running'`,
    `attempt=attempt+1`) → `download-and-store` (retries 3, 5 min; https-only, 40 MB cap,
    `%PDF-` check, content-addressed R2 key `assets/<xx>/<sha>.pdf`) → `process-pdf`
    (retries 2, 10 min; container compression) → `classify` → `persist-metadata` (upsert
    `document_assets` by `sha256`, insert `document_versions`) →
    `waitForEvent("await-approval", { type: "approval", timeout: "7 days" })` → on timeout an
    `approval-timeout` step → `publish-to-cloudflare`.
  - Approval is delivered by `POST /jobs/:id/approve`, which calls the instance's
    `sendEvent({ type: "approval", payload: { approvedAt } })`.
  - Download checks only `https:`, size cap (40 MB) and `%PDF-` signature. It does **not**
    run `lib/acquisition/safety.ts`: `redirect: "follow"` and plain `fetch` mean no
    robots, private-IP, or per-hop redirect validation, unlike the Node pipeline. Only
    `POST /jobs` checks the scheme. Never expose that endpoint without `ADMIN_API_TOKEN`.
  - R2 writes: originals (`assets/`), derivatives (`derivatives/`, `text/`), published
    (`published/<sha>.pdf`).
  - Writes `document_assets` + `document_versions`, never a `resources` row.
- `container.ts`: calls `PDF_PROCESSOR` for heavy PDF work (compression/OCR/repair).
- `discovery.ts`: Worker-side discovery implementation (mirrors `lib/acquisition/discovery.ts`
  in intent).
- `types.ts` / `cloudflare-containers.d.ts`: env bindings.

If you change acquisition behaviour, check whether the change belongs in `lib/acquisition/*`,
`workers/acquisition/*`, or both. They are not generated from one another.

---

## 15. Admin copilot

`lib/acquisition/copilot.ts`:

- `COPILOT_TOOLS` — read-only tools (catalogue counts, job status, coverage, sources, etc.).
- `systemPrompt(page)` — scopes the assistant to the current admin page.
- `runReadTool(name, input)` — executes a read tool with validation.
- `proposeAction(conversationId, name, input, userId)` — writes `copilot_actions`
  (`status='proposed'`); returns the proposal id.
- `executeConfirmedAction(actionId, userId)` — runs a **mutating** tool only after explicit
  approval; records the result.
- `isMutatingTool` / `COPILOT_MUTATING_TOOLS` — the allowlist boundary.
- Conversations/messages persist in `copilot_conversations` / `copilot_messages`.

The copilot cannot publish a document, approve a job, or run discovery without an admin
clicking approve on the proposal.

---

## 16. Admin acquisition surfaces

Pages:

- `/admin/acquisition` — dashboard (counts, health, recent runs/jobs).
- `/admin/acquisition/pipeline` — jobs by stage/state, approve/retry/cancel.
- `/admin/acquisition/documents` — assets, versions, classification, reprocess/replace.
- `/admin/acquisition/sources` — discovery sources, enable/disable, policy, probe.
- `/admin/acquisition/institutions` — institution records, aliases, mappings.
- `/admin/acquisition/curricula` — curricula, subjects, syllabus versions.
- `/admin/acquisition/coverage` — what is missing.
- `/admin/acquisition/research` — research runs, recommendations, approve.
- `/admin/acquisition/hunter` — command console / copilot / manual URL.
- `/admin/acquisition/jobs/[id]` — job detail + timeline.

APIs:

- `/api/admin/acquisition/actions` — the switchboard (see §17).
- `/api/admin/acquisition/tick` — autonomous tick.
- `/api/admin/acquisition/autonomous` — enable/disable window.
- `/api/admin/acquisition/health` — provider/storage/queue health.
- `/api/admin/acquisition/research` — research run/status/decisions.
- `/api/admin/acquisition/files/[versionId]` — download a stored version.
- `/api/admin/acquisition/commands` — parse/execute operator commands.
- `/api/admin/acquisition/copilot` — chat + proposals + approvals.

---

## 17. Action switchboard reference

`POST /api/admin/acquisition/actions` with `{ action, ... }`. Admin session required.

| Group | Actions |
| --- | --- |
| Discovery | `start_discovery`, `pause_discovery`, `resume_discovery`, `cancel_discovery`, `add_manual_url`, `probe_url`, `start_collection` |
| Candidates/jobs | `select_candidate`, `reject_candidate`, `approve_job`, `reject_job`, `retry_job`, `cancel_job`, `retry_jobs`, `quarantine_job`, `move_to_review`, `update_metadata`, `reprocess_document`, `replace_document`, `unpublish_document`, `upload_manual`, `supply_password`, `drive_import`, `drive_status` |
| Sources/research | `save_source`, `toggle_source`, `approve_source`, `reject_source`, `approve_all_sources`, `run_research` |
| Academic | `save_institution`, `set_institution_status`, `save_mapping`, `verify_mapping`, `save_curriculum`, `add_curriculum_subject`, `save_syllabus_version` |
| Settings/cache | `save_settings`, `delete_asset_cache` |

Exact input/output schemas: `05-API-REFERENCE.md` §10.

---

## 18. Operational scripts (acquisition-relevant)

| Script | Purpose |
| --- | --- |
| `scripts/worker.ts` | Node worker + scheduler |
| `scripts/acquisition-e2e.mjs` | HTTP e2e: login → URL → worker → approve → publish → duplicate |
| `scripts/acquisition-acceptance.ts` | Offline outcome/state acceptance with a scratch DB + PDF |
| `scripts/acquisition-audit.ts` | Read-only data-quality audit from actual PDFs |
| `scripts/fix-aktu-data-quality.ts` | Evidence-backed corrections (dry-run by default) |
| `scripts/reclassify-documents.ts` | Re-run classifier on staged documents |
| `scripts/cleanup-sample-data.mjs` | Audit/remove sample catalogue data |
| `scripts/reconcile-catalogue.mjs` | D1+R2 reconciliation via admin health API |
| `scripts/seed-aktu-acquisition.mjs` | Seed institution/curriculum/source |
| `scripts/seed-aktu-sem3.ts` | Seed verified AKTU CSE sem-3 scheme into D1 |
| `scripts/publish-pyq.mjs` | Publish verified PYQs from a developer machine |
| `scripts/r2-upload-library.mjs` | Backfill local PDFs into R2 `FILES` |
| `scripts/storage-check.ts` | End-to-end storage verification |
| `scripts/pdf-compress-check.ts` | Real compression measurements |
| `scripts/send-pipeline-check.ts` | Real Send-to-OKNotes verification |
| `scripts/d1-export.mjs` / `d1-verify.mjs` | SQLite → D1 export/verification |

---

## 18A. Crawler v2 — what is implemented (Phases 0 to 4)

Spec: `agent-docs/Acquisition Crawler v2 Implementation Spec.md`. Phases 0 to 4 are
implemented, each behind a flag that defaults to `0`. With every flag off the behaviour is
the end of Phase 1. Nothing in this subsystem publishes without an admin approval.

**Phase 0 (always on, no flag)**

- `lib/acquisition/discovery/url.ts`: `canonicalizeUrl()` (lowercase scheme/host, no fragment,
  `utm_*`/click ids stripped, query sorted, default port and trailing slash dropped),
  `canonicalHost()`, `UrlDeduper`/`createUrlDeduper()`.
- `executeDiscoveryRun()` dedupes every provider result by canonical URL **inside the run**, in
  addition to the `(run_id, url)` uniqueness in `addCandidate()`.
- Explicit search provider (see §3).
- `acquisition_settings.default_university` (default `aktu`) replaces the hard-coded slug in
  discovery and the scheduler.

**Phase 1 (flag `verification_enabled`, default `0`)**

- Stage `verifying` and `lib/acquisition/verify/*` (see §8.8a).
- Tables `candidate_verifications` and `subject_topics` (`db/acquisition.sql`,
  `db/d1/0009_verification.sql`).
- Settings: `verification_enabled`, `verify_quick_review_min`, `verify_full_review_min`.
- Fixtures: `scripts/make-fixtures.ts` (`npm run verify:fixtures`) writes eight PDFs to
  `tests/fixtures/pdf/`; the tests build the same bytes in memory.
- Tests: `tests/agent/url.test.ts` (canonical URLs, deduper), `tests/agent/verify.test.ts`
  (acceptance cases), plus provider tests for the single-Brave-call rule.

### Phase 2 (flags `profiles_enabled`, `dedupe_enabled`, `hub_harvest_enabled`, `planner_enabled`)

- `lib/acquisition/universities/`: `types.ts` (zod schema, `isOfficialHost`), `registry.ts`
  (`resolveProfile`, `profileForDomain`, `validateProfile`, `listProfiles`), and profiles
  `aktu`, `hbtu` (stub), `generic`. `verify/config.ts` now re-exports the registry, so
  verification and discovery share one profile. Adding a university is one file plus one
  registry line.
- `isAcademicDocument(url, kind, profile)` and `relevance(url, context, profile, hints)` take
  the profile. `relevance()` also reads **anchor text and the parent page title**, so a link
  labelled "DBMS Unit 1" on a page titled "Notes" scores above zero. Kind aliases from the
  profile also satisfy the kind gate.
- `discovery/query-templates.ts`: code, branch, year, Hindi and `site:` templates per context;
  uses are counted in `query_template_stats`. One template per context is used (the
  highest-value one for the kind) — see deviations.
- `dedupe.ts`: SHA-256 exact match, 64-bit SimHash near match (Hamming ≤ 4), compared against
  `resource_fingerprints` and published `document_versions`. Wired into verification through an
  injected `dedupe` callback; a duplicate adds the `DUPLICATE_OF_BETTER` veto. Flag: `dedupe_enabled`.
- `safety.fetchHtml()`: same gates as `fetchPdf` (SSRF on every hop, robots policy, 1.5 MB cap,
  timeout, HTML content type).
- `hub-harvest.ts`: HTML search results become hubs (max 10 per context, one hop). Links become
  normal candidates with `reason.via_hub`; Drive links carry `requires_manual_download`. Nothing
  from a hub is auto-queued.
- `planner.ts`: `priority = demand × gap × freshness × backoff` over `coverage_targets`, demand
  from `search_queries`, cooldowns after 3 and 5 attempts. Used when `planner_enabled=1`, with a
  fallback to `listCoverageGaps()` on any error.
- Admin job page shows the verification decision, trust, class, vetoes and reasons. The worker
  prunes rejected staged files older than `rejected_file_retention_days` (14).

### Phase 3 (flags `focused_crawler_enabled`, `archive_cdx_enabled`)

- `discovery/focused-crawler.ts`: best-first crawl ordered by `link_score`
  (0.35 anchor + 0.25 URL tokens + 0.15 parent page + 0.15 domain yield + 0.10 depth decay),
  harvest-rate pruning after 15 fruitless pages, trap guards (calendar paths, `page` > 50,
  three URLs per path shape, repeated segments), per-host token bucket, `Crawl-delay`, jittered
  backoff on 429/503, conditional GET. Limits default to 80 pages / depth 2 / 40 PDFs and can be
  overridden per source (`discovery_sources.max_pages`, `max_depth`, `max_pdfs`).
- `domain-stats.ts`: `domain_stats` plus Thompson-sampled page-budget allocation
  (`allocateBudget`, Beta(accepted+1, rejected+1)).
- `discovery/archive-cdx.ts`: Wayback CDX and Common Crawl CDX. Parameters check against the
  public CDX docs. Results are candidates only; an archive URL is marked `provenance: archive`
  and is never auto-queued.
- `triage.ts`: HEAD-based (via `probeUrl`) heuristic score; features are stored in
  `discovered_candidates.triage_json`, skipped when the score is below 0.35.
- **Headless fallback (step 4, `headless_enabled`):** `discovery/headless.ts` opens a page in
  Playwright only when it has fewer than 3 anchors **and** shows SPA markers (`__NEXT_DATA__`,
  `id="root"`, `__NUXT__`, `id="app"`, `ng-version`, `data-reactroot`). It collects PDF URLs from
  the DOM and from JSON/XHR response bodies. Every request the page makes is intercepted and
  re-checked with `assertFetchableUrl()` and `robotsAllows()`; a failed gate aborts the request.
  No login, no form fill, no click-through. Bounded by `headless_daily_page_budget` (50) in
  `verify_usage` with kind `headless`. Playwright is an **optional dependency**: without it the
  step is a no-op that logs `[headless] Playwright is not installed` and returns
  `playwright_not_installed`.
  **Not implemented:** no JS waiting beyond `networkidle` (8 s), one page per call.

### Phase 4 (flags `ocr_enabled`, `vision_judge_enabled`, `learning_enabled`)

- `verify/ocr.ts`: `OcrProvider` interface, Tesseract.js implementation (eng + hin), sampled
  pages only (max 6, 150 DPI), daily budget in `verify_usage`. Pages come from `verify/raster.ts`
  (see §18B). When rendering or Tesseract is missing the result is `available: false` with the
  reason and the `NEEDS_OCR` path is unchanged.
- `verify/scan-quality.ts`: Laplacian variance (blur), projection-profile skew, DPI from the
  embedded image width, and page-number gaps. All are measured on the rendered pages.
- `verify/vision-judge.ts`: strict-JSON verdict parser, OpenAI-compatible call, `VISION_MODEL`,
  thumbnails only (max 6), called only for trust 50-85 with no veto. Failures never block a job.
- `learning.ts` + `review_feedback`: every admin approve/reject writes a label with a reason code
  from `REVIEW_REASON_CODES`; a nightly pass (`learning_enabled`) updates `domain_stats` and reports
  precision by trust band. No model training in the worker.
- `GET /api/admin/acquisition/metrics`: candidates by status, precision per trust band, OCR and
  vision units against accepted documents, yield per domain and per template, `autoPublished: 0`.

Deviations from the spec, and why:

1. `runVerification()` takes `bytes`, not `filePath`: documents live in the storage driver
   (local disk or R2), so the caller passes bytes it already read.
2. No `universities/` module yet. `verify/config.ts` holds `PROFILES` (`aktu`, `generic`) and
   `resolveProfile()` as the seam Phase 2 replaces with real profiles.
3. `verifying` lives in `OPTIONAL_STAGES`, not `STAGES`, so flag-off behaviour and progress
   numbers stay exactly v1.
4. No OCR, vision judge, dedupe, watermark or diagram/equation detection. Missing text layer →
   subject match `unknown`, trust capped at 79, reason `NEEDS_OCR`; never a rejection.
5. Reasons and vetoes surface through the payload and the job event timeline, not a new admin
   panel.
6. Two extra reason codes: `UNREADABLE_DOCUMENT` (file is not a readable PDF) and
   `NON_OFFICIAL_SYLLABUS` (a flag; the veto for a non-official syllabus is `NOT_ACADEMIC`).
7. ClamAV runs only when `CLAMD_HOST` is set; otherwise the report says `not_configured`.
8. Image "area" is measured from the operator list (the transform determinant of each image
   paint), not from rendered pixels, so it costs nothing. A build without an `OPS` table falls
   back to the Phase 1 boolean (one image = ratio 1.0).

## 18B. PDF rasterising, end-to-end test and wiring fixes

### Rasteriser (`lib/acquisition/verify/raster.ts`)

`renderPages(bytes, { pageNumbers?, maxPages?, dpi?, maxWidth?, timeoutMs?, grayscale? })`
returns the sampled pages as PNG buffers (for OCR and thumbnails) plus an 8-bit greyscale
buffer and the page's point width (for measurement).

Library choice, and why it is safe to ship:

| Piece | Licence | Role |
| --- | --- | --- |
| `pdfjs-dist` (already a dependency) | Apache-2.0 | Parses and paints the page |
| `@napi-rs/canvas` | MIT | Skia canvas, prebuilt binaries, no compiler at install |

No AGPL library is used (muPDF is AGPL and is deliberately rejected for a commercial site),
and there is no poppler or CLI subprocess. The module is Node/Bun only, loads both libraries
lazily, and returns `{ pages: [], reason }` instead of throwing when either is unavailable
(reasons: `no_canvas_module`, `pdfjs_unavailable`, `unreadable_pdf`, `timeout`, `render_failed`).

Bounds: at most 6 pages (hard cap, `VERIFY_CONFIG.raster.maxPages`), 150 DPI by default, a 12 s
per-file wall-clock limit checked before every page, and a thumbnail width cap of 1024 px. The
vision judge gets at most 6 `data:image/png;base64` thumbnails.

pdf.js v6 needs `Promise.withResolvers`, which Node 22 and Bun provide. The deploy target for
the worker is Node 22 (`@types/node` ^22); a Node 18 machine cannot run it.

`@napi-rs/canvas` is excluded from Next's output tracing (`next.config.ts`), like
`better-sqlite3`, so the Cloudflare Worker bundle never traces a native addon.

### Wiring

- `verify/index.ts` renders once per document when `input.raster.enabled` is set, then feeds the
  same pages to OCR (`runOcr(..., { images })`), to `metricsFromRenderedPages()` and to the
  vision judge. The report gains `scanMetrics` (`blurVariance`, `skewDegrees`, `dpiEstimate`,
  `pagesRendered`) only when pages were painted.
- `lib/acquisition/pipeline.ts` sets `raster.enabled` when `raster_enabled=1`, `ocr_enabled=1`
  or `vision_judge_enabled=1`.
- `scan-quality.ts` gains `estimateSkewDegrees()` and `metricsFromRenderedPages()`. Skew is the
  angle whose horizontal ink projection is sharpest; a page with under 40 ink samples returns
  `null` rather than a made-up number.
- `pdf-inspect.ts` `imageRatio` is now the painted image area over the page area, from the
  operator-list transform, so a full-page scan and a logo are distinguished without rendering.

### End-to-end test (`tests/agent/crawler-v2-e2e.test.ts`)

Builds a SQLite database from `db/schema.sql` + `db/acquisition.sql` + `db/d1/0002…0013` +
`addColumnIfMissing()`, turns `verification_enabled`, `dedupe_enabled` and `learning_enabled`
on, and drives real fixture bytes through `processJob()` with an in-memory storage driver and a
fake `fetch`. It asserts: stage transitions (`downloading → verifying → validating → … →`
`awaiting_approval`), `candidate_verifications` rows, `payload.verification`, approve →
`completed` with a published resource, a second copy → `DUPLICATE_OF_BETTER` rejection with the
staged file kept, retention deleting only rejected files older than the window, planner cooldown
filtering, `review_feedback` labels, and the metrics aggregation (`autoPublished: 0`).

`tests/agent/crawler-v2-raster.test.ts` proves the scanned-40p fixture renders, that scan metrics
are populated, and that OCR text reaches the subject matcher (`matched`, `BCS301`).
`tests/agent/crawler-v2-fixes.test.ts` covers archive subject inference, ETag/Last-Modified, and
migration 0013 applied to a pre-0013 database.

### Wiring fixes

- `discovered_candidates.template_id` (migration 0013) stores the query template that found a
  candidate; `runLearningPass()` then computes real `candidates` and `accepted` counts per
  template from candidates and approvals.
- Archive (CDX) rows infer the subject by matching the profile's `subjectCodeRegex` against the
  URL and looking the code up in `subjects` (`inferSubjectFromUrl`). A miss writes
  `manual_attach: true`; archive rows are still never auto-queued.
- `fetchHtml()` returns `etag` and `lastModified`; the focused crawler stores both and sends
  `If-None-Match` and `If-Modified-Since` on a repeat request.
- Retention runs on its own flag `retention_enabled` (default `0`), independent of
  `scheduler_enabled`.
- `/admin/acquisition/sources` edits per-source overrides (`max_pages`, `max_depth`, `max_pdfs`,
  `delay_ms`) through the `save_source_limits` action. Empty means "crawler default".

### Settings added

| Setting | Default | Meaning |
| --- | --- | --- |
| `raster_enabled` | `0` | Paint pages to measure scan quality |
| `retention_enabled` | `0` | Run rejected-file retention without the scheduler |
| `last_retention_run_at` | empty | Last retention run |
| `headless_daily_page_budget` | `50` | Pages the headless fallback may open per day |
| `cloudflare_crawler_enabled` | `1` | Cloudflare Worker `scheduled()` and `queue()` |

Operations, flag order, SQL and troubleshooting: `agent-docs/05-CRAWLER-V2-RUNBOOK.md`.

Tests run under **Bun** (`npm run test:agent`, one file at a time, stop on first failure).
`pdfjs-dist` v6 needs `Promise.withResolvers`, so Node 18 cannot run the verifier; the Node 22
deploy target can.

## 19. Extension recipes

### Add a discovery provider

1. Implement the `SearchProvider` shape in `lib/acquisition/discovery.ts` (id, label,
   `configured()`, `discover(query, context)`).
2. Add it to `searchProviders()` with correct precedence.
3. Add pricing/limit notes to `providers.ts` if it needs health reporting.
4. Update `providerStatus()` and the health route.
5. Add a unit test in `tests/agent/providers.test.ts`.
6. Document it here and in `05-API-REFERENCE.md` if it surfaces in the API.

### Add a document type

1. Add it to `DOCUMENT_TYPES` / `RESOURCE_KINDS` in `doctype.ts`.
2. Add evidence rules in `classifyDocument` (positive and negative signals).
3. Add a label + category mapping (`KIND_CATEGORY`, `categoryForKind`).
4. Update `metadata()` and naming if it affects publication.
5. Add tests in `tests/agent/doctype.test.ts`.
6. Check admin UI labels.

### Add an outcome

1. Add it to `OUTCOMES`, `OUTCOME_LABELS`, `OUTCOME_STATES`, `OUTCOME_RECOVERY`.
2. Route the decision through `applyOutcome`.
3. Add a dashboard filter/label.
4. Add acceptance coverage in `scripts/acquisition-acceptance.ts`.
5. Document the recovery path here.

### Add an admin action

1. Add a `case` to the switchboard with input validation.
2. Check the admin guard (already applied route-wide).
3. Use `lib/acquisition/*` helpers, not raw state changes.
4. Record an audit/event.
5. Add the UI control and the copilot tool if appropriate.
6. Document the contract in `05-API-REFERENCE.md` §10.

### Change fetch policy

Do **not** weaken `safety.ts` ad hoc. Add a named policy option, document its threat model,
cover it with tests, and default to the safe behaviour. `ACQUISITION_ALLOW_LOCAL_FETCH` is
test-only.

---

## 20. Legal/ethical policy encoded in the code

- robots.txt is honoured for crawler mode (hard block).
- Admin-supplied URLs are a deliberate, logged exception.
- Login/paywall/Drive permission errors become `needs_authorization`, never bypasses.
- The system records provenance (`sourceUrl`, `finalUrl`, `importMethod`, `rights`) on assets.
- Nothing is published without human approval.
- Downloads are size-capped and content-validated to avoid mirroring arbitrary files.
- The UI/outcomes explicitly tell the operator to use a manual upload when a publisher objects.
