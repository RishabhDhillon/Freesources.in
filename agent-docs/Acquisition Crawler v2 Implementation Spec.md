# Acquisition Crawler v2: Implementation Spec for the Coding Agent

*Derived from a code trace of crawler v1 (`scripts/worker.ts`, `lib/acquisition/*`, `workers/acquisition/*`). Verify every file and function name against the repo before editing. If the repo differs from this spec, follow the repo and note the deviation in your PR description.*

## 0. Rules of engagement

1. Read before coding: `agent-docs/03-ACQUISITION.md`, `scripts/worker.ts`, everything in `lib/acquisition/` (`discovery.ts`, `queue.ts`, `safety.ts`, `research.ts`), `workers/acquisition/src/`, the DB schema and migration mechanism, and the admin approval flow. Post a short plan (files to touch, deviations) before the first edit.
2. Work phase by phase (section 4). One commit or PR per phase. Do not start the next phase until the acceptance checklist of the current one passes.
3. Every new behaviour ships behind a flag in `acquisition_settings`, default `0`. With all flags off, behaviour must be identical to v1.
4. Migrations are additive only (new tables, nullable columns). Use the repo's existing migration mechanism.
5. Never weaken the safety layer. Every outbound fetch goes through `assertFetchableUrl()`, `robotsAllows()` and `fetchPdf()`, or through a new `fetchHtml()` that reuses the same gates (SSRF check on every redirect hop, size cap, timeout, robots policy).
6. Nothing auto-publishes. An unattended run ends at `awaiting_approval` or `rejected`.
7. Heavy work (PDF parsing, rendering, OCR) runs only in the Node worker. Never in the Cloudflare Worker.
8. All thresholds and weights live in one file, `lib/acquisition/verify/config.ts`, so they can be tuned without touching logic.
9. For each phase: unit tests, fixtures, structured logs, and an update to `agent-docs/03-ACQUISITION.md`. List any new dependency and why in the PR.

## 1. Goal

v1 scores URLs and never opens the PDF, so a 2-page SEO-farm 'notes' file can score as high as real material. v2 must:

- Open and verify every downloaded PDF before a human sees it (page count, scanned vs typed, subject match, authenticity, security).
- Prefer real scanned or handwritten notes and official material; reject thin, generated or mislabeled files with a stored reason code.
- Work for universities beyond AKTU through config profiles, not code changes.
- Find more candidates (hub pages, web archives, a smarter crawl) without wasting budget.
- Learn from reviewer approve/reject decisions.

Success metrics (track from Phase 1): precision of the review queue (approved / queued), distribution of reject reasons, cost per accepted document, and number of auto-published docs (must stay 0).

## 2. v1 facts to rely on (already verified)

- Worker loop (`scripts/worker.ts`, 2 s poll): lease an ingestion job, else run one queued `discovery_runs` row, else `schedulerTick()`.
- `executeDiscoveryRun()` builds subject contexts (`listCoverageGaps`), runs all configured providers (`official_sitemap`, `official_index`, `tavily`, `brave`), scores candidates by URL only, and auto-queues jobs at score >= 0.75 within `AUTO_QUEUE_PER_RUN`.
- Job flow: `selected` -> `downloading` (`fetchPdf`) -> ... -> `awaiting_approval`. Crawler jobs use `robotsPolicy: 'crawler'`, admin URLs use `'admin'`.
- Known defects to fix: `webSearch()` prefers Brave when its key is set, so the 'tavily' provider duplicates Brave; search providers drop every non-`.pdf` result; relevance is 0 unless the kind keyword is in the URL; the `isAcademicDocument()` filename heuristic is AKTU-specific; the Cloudflare crawler is a separate shallow implementation with a weak robots check.

## 3. Target pipeline and module layout

```
Plan -> Discover -> Triage -> Download -> VERIFY -> Dedupe -> Trust decision -> Human review
  ^                                                                              |
  +------------------------ Learning loop (reviewer feedback) <------------------+
```

Add a job stage `verifying` between download and `awaiting_approval` (confirm exact stage names in `queue.ts` and extend additively). A `reject` outcome moves the job to a terminal rejected state with reason codes; keep the file for N days for audit, then delete it.

```
lib/acquisition/
  universities/{types.ts, registry.ts, profiles/aktu.ts, profiles/generic.ts}
  planner.ts            # coverage planner
  discovery/{hub-harvest.ts, query-templates.ts, link-scorer.ts, focused-crawler.ts, archive-cdx.ts, url.ts}
  triage.ts
  verify/{index.ts, config.ts, pdf-inspect.ts, classify.ts, authenticity.ts, subject-match.ts,
          kind-rules.ts, security.ts, scan-quality.ts, ocr.ts, vision-judge.ts, trust.ts}
  dedupe.ts
  learning.ts
```

## 4. Phases

### Phase 0: quick fixes (do first)

1. Fix duplicate search: `webSearch()` takes an explicit `provider` argument; the 'tavily' provider always calls Tavily and 'brave' always calls Brave. Add `canonicalizeUrl()` in `discovery/url.ts` (lowercase host, strip fragment and `utm_*`, sort query params, drop default ports and trailing slash) and dedupe by canonical URL across all providers inside a run.
2. Remove the hard-coded default `'aktu'`; read the default university from `acquisition_settings` (`default_university`, seed value `aktu`).
3. Acceptance: unit tests for `canonicalizeUrl`; a run with both API keys set issues exactly one Brave call per query; behaviour is otherwise unchanged.

### Phase 1: verification pipeline (biggest quality jump)

Runs inside the worker after `fetchPdf()` succeeds. Flag: `verification_enabled`.

```ts
export type DocKind = 'syllabus'|'notes'|'pyq'|'solved-papers'|'question-bank'|'lab-manual';
export type PdfClass = 'born_digital'|'scanned'|'hybrid'|'slides'|'unknown';

export interface VerificationInput {
  jobId: string; filePath: string; sha256: string; sourceUrl: string;
  sourceCredibility: number;            // discovery_sources.credibility
  isOfficialDomain: boolean;
  kind: DocKind; subject: SubjectContext; university: UniversityProfile;
  importMode: 'crawler' | 'manual_url';
}

export interface VerificationReport {
  version: 1;
  pdf: { pages: number; sizeBytes: number; producer?: string; creator?: string; encrypted: boolean; sampledPages: number[] };
  pdfClass: PdfClass;
  subjectMatch: { status: 'matched'|'mismatch'|'unknown'; codeFound?: string; coverage?: number; unitsCovered?: number };
  authenticity: { score: number; flags: string[] };
  completeness: { score: number; flags: string[] };
  scanQuality?: { score: number; flags: string[] };
  uniqueness: { score: number; duplicateOf?: string };
  security: { ok: boolean; flags: string[] };
  components: Record<'source'|'subject'|'authenticity'|'completeness'|'scan'|'uniqueness', number>; // each 0..1
  trust: number;                          // 0..100
  vetoes: string[];                       // reason codes
  decision: 'reject'|'full_review'|'quick_review';
  reasons: string[];                      // human-readable, shown in admin UI
}
```

Entry point: `runVerification(input): Promise<VerificationReport>`. It must never throw. On an internal error return `decision: 'full_review'` with reason `VERIFY_ERROR` so a human still sees the file.

**1. `pdf-inspect.ts`**: page count, producer/creator, encrypted flag, and for up to 8 sampled pages (first 2, middle 3, last 2, plus one random) the text character count, image area ratio and page aspect ratio. Choose the library after checking what the repo already uses (`pdfjs-dist`, `pdf-lib`, `mupdf`, or poppler CLI via `pdftotext`/`pdftoppm`). Prefer pure JS if it meets the needs. Time budget: 10 s for a 50-page file.

**2. `classify.ts`**: `scanned` if at least 70% of sampled pages have under 50 text chars and image ratio above 0.5; `hybrid` if pages are mostly image but a text layer exists (typical OCR'd scans); `slides` if pages are landscape with low text density and many pages; otherwise `born_digital`.

**3. `kind-rules.ts`** (hard minimums and markers, tunable in config):

| Kind | Rules |
| --- | --- |
| syllabus | official domain required, 2 to 60 pages, subject code or unit headings present |
| pyq | 1 to 8 pages (short is legitimate), at least 2 paper markers (Roll No, Time, Max Marks, Printed Pages), exact subject code if the profile has a code regex, year detected |
| solved-papers | pyq markers plus answer text, 4 pages or more |
| question-bank | 5 pages or more, many `Q.` or numbered-question patterns |
| lab-manual | 10 pages or more, 'Experiment' and 'Aim' style headings |
| notes | 15 pages or more (or 3000 or more typed words), at least 2 units covered, authenticity pass |

**4. `subject-match.ts`**: the published syllabus is the ground truth.

- New table `subject_topics (subject_id, unit_no, topic_text)`, populated by a helper that extracts text from the subject's published syllabus resource, splits it by the profile's `unitHeadingRegex`, then by commas, semicolons and newlines. If no syllabus text exists, fall back to subject-name tokens plus code.
- Matching (no embeddings in this phase): normalize tokens (lowercase, stopwords removed, light stemming). A topic is matched when 60% or more of its content tokens occur in the sampled text. A unit is covered when 30% or more of its topics match. `coverage = matched topics / total topics`.
- Subject code: find all codes with the profile regex in the text and first page. A code that is present but different from the target means `mismatch`, a hard veto `WRONG_SUBJECT`.
- Scanned PDFs have no text, so `status: 'unknown'`: use a neutral 0.5 component, cap trust at 79 (never `quick_review`) and add reason `NEEDS_OCR`. Never reject a scan merely for lacking text.

**5. `authenticity.ts`** (typed or text-layer files; weights in config):

- Producer or creator: plus for CamScanner, Adobe Scan, Microsoft Lens, Office Lens, GoodNotes, Notability, Samsung Notes, phone-camera apps. Minus for Canva, wkhtmltopdf, 'Skia/PDF' (print-to-PDF of a web page). Metadata can be stripped, so this is a weak signal only.
- Thin or generated content: unique-token ratio under 0.25, boilerplate phrases ('in this article we will', 'in conclusion', 'let us discuss'), repeated sentences, a technical subject with zero diagrams or equations.
- Aggregator rehost: the same header or footer line on more than 60% of pages is a flag (`WATERMARK_REHOST`), a mild minus, not a veto.

**6. `security.ts`**: reject encrypted files (`ENCRYPTED`). Scan raw bytes for `/JavaScript`, `/JS`, `/Launch`, `/EmbeddedFile`, `/OpenAction` and flag them (`ACTIVE_CONTENT`, a veto unless sanitized). If `CLAMD_HOST` is configured, stream the file to ClamAV via clamd, otherwise skip. Optionally re-save through `qpdf` to sanitize when it is installed.

**7. `trust.ts`**:

```ts
trust = 100 * (0.20*source + 0.25*subject + 0.20*authenticity + 0.15*completeness + 0.10*scan + 0.10*uniqueness)
```

`source` = official domain ? 1 : min(credibility, 1). Hard vetoes (reject regardless of score): `MALWARE_OR_ACTIVE_CONTENT`, `ENCRYPTED`, `WRONG_SUBJECT`, `BELOW_MIN_PAGES`, `NOT_ACADEMIC` (ordinance, notification, circular), `ROBOTS_DISALLOWED`, `DUPLICATE_OF_BETTER`. Decision: trust 80 or more is `quick_review`, 55 to 79 is `full_review`, under 55 is `reject`. Store the full report.

New table `candidate_verifications (id, job_id, sha256, pdf_class, trust, decision, vetoes_json, report_json, created_at)`. Admin UI (minimal change): show the decision, reasons and vetoes on the approval screen.

**Fixtures and tests**: `scripts/make-fixtures.ts` generates PDFs (with `pdf-lib`) into `tests/fixtures/pdf/`: `fake-seo-2p-notes`, `typed-notes-30p`, `scanned-40p` (page images, no text layer), `pyq-3p-legit` (with markers), `wrong-subject`, `encrypted`, `active-content`.

**Acceptance checklist**:

- Fake 2-page notes are rejected (`BELOW_MIN_PAGES` or `THIN_CONTENT`).
- A 3-page PYQ is not rejected for length.
- Wrong-subject file is rejected `WRONG_SUBJECT`; encrypted and active-content files are rejected.
- The scanned file ends in `full_review` with `NEEDS_OCR`.
- Typed 30-page notes with the right topics reach `full_review` or better.
- Verifying a 50-page file finishes within 10 s.
- With `verification_enabled=0` the pipeline behaves exactly like v1.

### Phase 2: university profiles, better discovery, dedupe, planner

Flags: `profiles_enabled`, `hub_harvest_enabled`, `planner_enabled`, `dedupe_enabled`.

**University profiles** (`universities/types.ts`):

```ts
export interface UniversityProfile {
  slug: string; name: string;
  domains: string[]; indexUrls: string[];
  subjectCodeRegex?: string;     // detects codes in text, URLs and filenames
  schemeYearRegex?: string;
  paperMarkers: string[];        // pyq markers
  unitHeadingRegex?: string;
  kindAliases?: Partial<Record<DocKind, string[]>>;   // e.g. pyq: ['previous year', 'question paper']
  filenameHints?: string[];      // replaces the AKTU-flavoured token test
  rejectUrlPatterns: string[];   // 'ordinance', 'notification', 'circular'
}
```

Create `profiles/aktu.ts` by extracting every AKTU-specific literal from `discovery.ts` and `isAcademicDocument()`. Starting values (validate against real subject codes in the DB): `subjectCodeRegex: '(BCS|BAS|BEC|BME)-?[0-9]{3}|K[A-Z]{2}-?[0-9]{3}'`, `paperMarkers: ['Roll No', 'Printed Pages', 'Sub Code', 'Max Marks']`. `profiles/generic.ts` has no code regex, so subject match relies on name tokens and syllabus topics. `registry.ts` resolves by slug and validates profiles with zod. Adding a university means one profile file plus its subjects and `discovery_sources` rows. `isAcademicDocument()`, `relevance()` and the verifier all take the profile as a parameter.

**Relevance fix**: `relevance()` must also use anchor text and the parent-page title, not only the URL, so a link labelled 'DBMS Unit 1' on a page titled 'Notes' is not scored 0.

**Hub-page harvest** (`discovery/hub-harvest.ts`): search providers gain `includeHtml`. HTML results become hub candidates (not jobs). Fetch each hub through `fetchHtml()`, extract PDF links and public Google Drive file links, keep those that pass `isAcademicDocument` or relevance, and add them as normal candidates with `reason.via_hub = <hub url>`. Limits: 10 hubs per context, 1 hop, 1.5 MB per page. Drive links stay `requires_manual_download` unless `fetchPdf` already handles them; do not build Drive scraping.

**Query templates** (`query-templates.ts`): templates x subject aliases x code x language (include Hindi variants), for example `{subject} {code} unit 1 notes pdf`, `{subject} handwritten notes {branch} sem {n}`, `{code} previous year paper {year}`, `{subject} {kind} site:{domain}`. Table `query_template_stats (template_id, university, kind, runs, candidates, accepted)`; Phase 4 uses it for ranking.

**Coverage planner** (`planner.ts`), replacing `listCoverageGaps()` when enabled (fall back to the old call on error):

```
priority  = demand * gap * freshness * backoff
demand    = 1 + ln(1 + search_misses_30d)     # new table search_misses if the site has no such log
gap       = max(target_count - have_count, 0) / target_count
freshness = never attempted ? 1 : min(1, days_since_last_attempt / 7)
backoff   = attempts < 3 ? 1 : attempts < 5 ? 7-day cooldown : 30-day cooldown
```

Table `coverage_targets (university, subject_id, kind, target_count, have_count, attempts, last_attempt_at, next_attempt_at)`.

**Dedupe** (`dedupe.ts`): exact by `sha256`; near-duplicate by SimHash of text shingles (text layer) and a perceptual hash of page 1 (scans). Table `resource_fingerprints (sha256, simhash, phash, job_id, pages, quality, created_at)`. Within a near-duplicate cluster keep the best (more pages, higher quality, no watermark); the loser gets veto `DUPLICATE_OF_BETTER`. Compare against published resources too.

**Acceptance checklist**: a second university profile (any university already in the DB, or a stub) runs end to end with zero code changes; a hub-page fixture yields PDF candidates; the planner never schedules a target that is in cooldown; duplicate uploads are caught.

### Phase 3: focused crawler and extra channels

Flags: `focused_crawler_enabled`, `archive_cdx_enabled`, `headless_enabled`.

**Best-first crawler** replaces BFS inside `OfficialIndexProvider` when enabled. Priority queue keyed by:

```
link_score = 0.35*anchor_match + 0.25*url_tokens + 0.15*parent_page_score + 0.15*domain_yield + 0.10*depth_decay
```

- Harvest-rate pruning: after 15 consecutive pages with zero relevant PDFs, prune that URL path prefix.
- Trap guards: canonical URLs, drop calendar-style paths and `page` params above 50, cap pages per URL 'shape' (path with digits collapsed) at 3, ignore repeated path segments.
- Politeness: per-host token bucket (in-memory; DB-backed lock only if more than one worker). Delay is the larger of 700 ms and the site's `Crawl-delay`. Exponential backoff with jitter on 429/503. Conditional GET (`ETag`, `If-Modified-Since`) on recrawl. Keep the existing limits (80 pages, depth 2, 40 PDFs) as defaults but make them overridable per source.
- Domain bandit: table `domain_stats (domain, accepted, rejected, discovered, last_crawled_at)`. Allocate page budget by Thompson sampling from `Beta(accepted+1, rejected+1)`; unseen domains start from their credibility.

**Archive channel** (`archive-cdx.ts`): query Common Crawl CDX (`https://index.commoncrawl.org/<crawl-id>-index?url=*.<domain>&filter=mime:application/pdf&output=json`) and Wayback CDX (`https://web.archive.org/cdx/search/cdx?url=<domain>&matchType=domain&filter=mimetype:application/pdf&collapse=urlkey&output=json&limit=N`). Verify the exact parameters against the live docs before coding. Results are URL candidates only: fetch from the live origin through the normal gates. If it is gone, an archived copy may be fetched and marked `provenance: 'archive'`, which always forces human review.

**Headless fallback** (optional): Playwright, only when a page has fewer than 3 anchors and shows SPA markers (`__NEXT_DATA__`, `id='root'`). Collect PDF URLs from the DOM and from XHR/JSON responses. No logins, daily page budget, same SSRF and robots gates on every request.

**Triage** (`triage.ts`): before downloading, send a HEAD request (size, type, last-modified). A heuristic score from URL tokens, anchor text, parent title, size and domain yield decides whether a download is worth it. Log the features for every candidate so Phase 4 can train a model.

**Acceptance checklist**: crawling a fixture site with a calendar trap stays within budget; pruning triggers; 429 handling backs off; CDX results flow into the same candidate pipeline.

### Phase 4: OCR, vision judge, learning loop, metrics

Flags: `ocr_enabled`, `vision_judge_enabled`, `learning_enabled`.

**OCR** (`verify/ocr.ts`):

```ts
export interface OcrProvider { name: string; ocrPage(png: Buffer, langs: string[]): Promise<{ text: string; confidence: number }> }
```

Default Tesseract (languages `eng`, `hin`). Only sampled pages (at most 6, rendered at about 150 DPI), never the whole file. OCR text feeds `subject-match` and `authenticity`. Budget setting: `ocr_daily_page_budget`. A pluggable cloud OCR (Document AI, Azure Read) can be added later for handwriting.

**Scan quality** (`scan-quality.ts`): blur (Laplacian variance), skew angle, estimated DPI (150 or more is good), crop, page-number gaps. Produces the `scan` component.

**Vision judge** (`verify/vision-judge.ts`): for borderline files (trust 50 to 85, no veto) send up to 6 page thumbnails (max 1024 px) to a vision model. Model name from env `VISION_MODEL`, daily cap `vision_daily_budget`. Never send the full PDF. Require strict JSON:

```ts
interface VisionJudgeOutput {
  documentType: 'handwritten_notes'|'typed_notes'|'slides'|'question_paper'|'textbook_scan'|'spam_or_ad'|'other';
  subjectMatch: 'yes'|'no'|'unsure';
  looksLikeOriginalStudentWork: boolean;
  legible: boolean;
  confidence: number;   // 0..1
  reasons: string[];
}
```

Parse defensively; on any failure leave trust unchanged. `subjectMatch: 'no'` with confidence above 0.7 adds veto `WRONG_SUBJECT`; handwritten, legible and original adds up to +10 trust; spam or ad is veto `NOT_ACADEMIC`.

**Learning loop** (`learning.ts`): table `review_feedback (job_id, decision, reason_code, reviewer, created_at)`, written from the admin approve/reject handler (find that code path). The reject dialog offers these reason codes: `WRONG_SUBJECT`, `THIN_CONTENT`, `GENERATED_SEO`, `DUPLICATE`, `LOW_SCAN_QUALITY`, `ILLEGIBLE`, `WRONG_KIND`, `NOT_ACADEMIC`, `COPYRIGHT_CONCERN`, `OTHER`. A nightly task updates `domain_stats`, `query_template_stats` and a precision-by-trust-band report. After 200 or more labels, export features (from triage and the report) for offline training of a gradient-boosting triage model. Do not train inside the worker.

**Metrics**: `GET /api/admin/acquisition/metrics` returning candidates by status, precision per trust band, cost per accepted document (OCR pages plus vision calls), and yield per domain and per query template.

**Acceptance checklist**: OCR runs only on sampled pages and respects the daily budget; a scanned fixture now gets a subject-match result; vision judge failures never block a job; a feedback row is written on every approve and reject.

## 5. Settings keys to add (`acquisition_settings`)

All default off or conservative: `verification_enabled`, `default_university`, `profiles_enabled`, `hub_harvest_enabled`, `planner_enabled`, `dedupe_enabled`, `focused_crawler_enabled`, `archive_cdx_enabled`, `headless_enabled`, `ocr_enabled`, `vision_judge_enabled`, `learning_enabled`, `ocr_daily_page_budget`, `vision_daily_budget`, `verify_quick_review_min` (80), `verify_full_review_min` (55).

## 6. Compliance and legal guardrails

- Store `source_url`, `discovered_via` (provider or hub), `provenance` (`live` or `archive`), `license_status` (`unknown` by default) and the fetch timestamp with every resource.
- Tables `blocked_domains` and `blocked_hashes`; discovery and dedupe must consult them. A takedown endpoint adds the SHA-256 of a removed file to `blocked_hashes`.
- Third-party notes (anything not from an official domain) are never auto-published. Prefer link-out plus preview unless permission is recorded.
- Keep the bot user agent and respect `robots.txt` for crawler-mode fetches.

## 7. Out of scope: do not build

No scraping of WhatsApp, Telegram or private groups. No login, paywall or CAPTCHA bypass. No SERP scraping (use the search APIs). No auto-publish. Do not remove the Cloudflare worker without asking; propose disabling it or aligning it with the shared profile and robots code in a separate PR. No model training inside the worker process.

## 8. Starter prompt to paste to the agent

> Read this whole spec, then read the files listed in section 0. Do Phase 0 and Phase 1 only. First reply with a short plan: files you will touch, migrations, new dependencies, and any place where the repo differs from this spec. Then implement, with tests and fixtures, behind the flags described. Stop after Phase 1's acceptance checklist passes and summarize what changed, what you could not verify, and what you recommend for Phase 2.
