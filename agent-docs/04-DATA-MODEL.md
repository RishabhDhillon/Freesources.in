# 04 — Data model

The database is SQLite-compatible and runs on either local SQLite (`better-sqlite3`) or
Cloudflare D1. Schemas live in `db/`. All access goes through `lib/db.ts`.

- `db/schema.sql` — 22 base tables (catalogue, users, support, settings, audit).
- `db/acquisition.sql` — 22 acquisition tables (institutions, documents, discovery, jobs, copilot, research).
- `db/d1/0001…0008` — ordered migrations for D1 (`wrangler d1 migrations apply`).
- `db/local-verification-seed.sql` — local test fixture.
- `db/d1-data/data.sql` — generated export (when present) for seeding D1.

**Count carefully:** the two schema files define 44 tables in total (22 base + 22 acquisition);
`db/d1/0001` + `0002` reproduce 22 + 20 of them, and `0004` adds the remaining two research
tables. D1 migrations then add six tables that exist nowhere else (`revision_sheets`,
`learner_profiles`, `learner_events`, `learner_bookmarks`, `learner_ai_usage`,
`learner_ingestions`), four `resources` columns, and `users.google_sub`. Counting
`CREATE TABLE` across `db/d1/*.sql` therefore yields 50 statements (22 + 20 + 2 + 1 + 4 + 1).
A naive `grep -c "CREATE TABLE"` reports 51 because `0004` has a comment line containing the
phrase; ignore comment lines when recounting.
Do not trust the "D1 schema (41 tables)" figure in `docs/ARCHITECTURE.md`; it is stale.

---

## 1. Conventions

- Primary keys are `TEXT` (UUIDs or prefixed ids). No autoincrement.
- Timestamps are `TEXT` in SQLite `datetime('now')` format (UTC, `YYYY-MM-DD HH:MM:SS`).
- Booleans are `INTEGER` 0/1.
- JSON is stored in `TEXT` columns (`payload`, `scope`, `stats`, `detail`, `meta`, `tool_calls`).
- Foreign keys use `ON DELETE CASCADE` or `SET NULL` deliberately; check before deleting.
- Money/credits are `TEXT` or `REAL` depending on the table; no decimal type.
- `slug` columns are unique and URL-safe; renames must add a `resource_slug_aliases` row.
- `is_sample` marks fabricated fixture data. Public queries filter it out; cleanup scripts
  target it.

---

## 2. Base schema (`db/schema.sql`)

### 2.1 Identity

**`users`** — accounts.
`id`, `email` (unique, NOCASE), `name`, `password_hash` (`scrypt:<salt>:<hash>`), `role`
(`student`|`admin`), `created_at`. Migration `0008` adds nullable `google_sub` (unique partial
index).

**`sessions`** — cookie sessions.
`id`, `user_id` → users, `token_hash` (unique), `expires_at`, `created_at`.

### 2.2 Academic catalogue

**`universities`** — `id`, `slug`, `name`, `short_name`, `aliases`, `state`, `city`, `type`
(Central/State/Deemed/Private/Autonomous), `description`, `website`, `logo_url`, `featured`,
`status` (published/draft).

**`colleges`** — `id`, `slug`, `name`, `university_id`, `city`, `state`, `status`.

**`programmes`** — `id`, `slug`, `name`, `short_name`, `level`
(Undergraduate/Postgraduate/Diploma/Doctorate), `description`.

**`branches`** — `id`, `slug`, `name`, `code`, `university_id`, `programme_id`, `status`.

**`academic_years`** — `id`, `label`, `ordinal` (unique), `semester_from`, `semester_to`.

**`subjects`** — `id`, `slug`, `name`, `code`, `university_id`, `programme_id`, `branch_id`,
`semester` (1–12), `credits`, `description`, `syllabus_text`, `is_sample`, `status`.

**`categories`** — `id`, `slug`, `name`, `group_slug`
(`pyq`|`notes`|`syllabus`|`practical`|`other`), `description`, `sort_order`.
`0006` seeds `formula-sheet` and `key-concept-sheet` in group `notes`.

**`resources`** — the public catalogue item.
`id`, `slug` (unique), `title`, `description`, `subject_id`, `category_id`, `university_id`,
`college_id`, `programme_id`, `branch_id`, `semester`, `session`, `status` (draft/published),
`is_sample`, `featured`, `contributor_name`, `uploaded_by`, `view_count`, `download_count`,
`published_at`, `created_at`, `updated_at`.
Migration `0006` adds `unit_no`, `content_origin` (default `external-collected`),
`verification_status` (default `unverified`), `content_hash` (unique partial index).

**`resource_files`** — files attached to a resource.
`id`, `resource_id`, `storage_key`, `original_name`, `mime_type`, `size_bytes`, `label`,
`is_primary`, `created_at`.

**`downloads`** — download event log. `id`, `resource_id`, `file_id`, `created_at`.

### 2.3 Contributions, requests, support

**`contributions`** — public uploads awaiting review.
`id`, `public_id`, `title`, university/college/programme/branch/semester, `subject_name`,
`subject_code`, `category_id`, `session`, `description`, `contributor_name`, `email`, `user_id`
(added later), `file_path`, `file_name`, `file_size`, `status` (pending/approved/rejected),
`review_notes`, `resource_id`, `created_at`, `reviewed_at`.

**`requests`** — student requests. `id`, `public_id`, university/programme/branch/semester,
`subject_name`, `subject_code`, `category_id`, `email`, `details`, `status`
(new/in_progress/fulfilled/closed), `admin_notes`, `created_at`.

**`tickets`** — support. `id`, `public_id`, `name`, `email`, `category`, `subject`, `message`,
`resource_id`, `status` (open/in_progress/resolved/closed), `admin_reply`, timestamps.

### 2.4 Site content and telemetry

**`community_links`** — `id`, `university_id`, `label`, `platform`, `url`, `sort_order`, `active`.
**`advertisements`** — `id`, `slot`, `title`, `body`, `image_url`, `target_url`, `active`,
`impressions`, `clicks`.
**`faqs`** — `id`, `question`, `answer`, `category`, `sort_order`, `published`.
**`announcements`** — `id`, `title`, `body`, `tone` (info/success/warning), `active`, `created_at`.
**`site_settings`** — key/value.
**`search_queries`** — `id`, `query`, `result_count`, `created_at`.
**`audit_log`** — `id`, `user_id`, `action`, `entity`, `entity_id`, `detail` (JSON), `created_at`.

---

## 3. Acquisition schema (`db/acquisition.sql`)

### 3.1 Institutions and canonical curricula

**`institutions`** — a university/college/institute identity used for mapping.
`id`, `slug` (unique), `name`, `kind` (university/affiliated_college/autonomous/institute/other),
`university_id`, `college_id` (unique partial), `city`, `state`, `website`, `status`
(active/archived/needs_verification), `notes`, `created_at`.

**`institution_aliases`** — `id`, `institution_id`, `alias`, `created_at`; unique per pair.

**`curricula`** — a scheme/regulation for a programme/branch.
`id`, `university_id`, `programme_id`, `branch_id`, `scheme_label`, `scheme_year`,
`effective_from`, `effective_to`, `status` (draft/active/superseded), `created_at`.
Unique on `(university_id, programme_id, branch_id-or-empty, scheme_label)`.

**`curriculum_subjects`** — maps subjects into a curriculum/semester.
`id`, `curriculum_id`, `subject_id`, `semester`, `sequence`, `is_elective`,
`credits_override`; unique `(curriculum_id, subject_id, semester)`.

**`syllabus_versions`** — a verified/in-review syllabus document version.
`id`, `curriculum_id`, `subject_id`, `version_label`, `academic_year`, `regulation`, `status`
(draft/in_review/verified/superseded), `source_asset_id`, `confidence`, `verified_by`,
`verified_at`, `notes`, `created_at`.

**`syllabus_units`** — parsed unit headings.
`id`, `syllabus_version_id`, `subject_id`, `unit_no`, `title`, `topics`, `page_ref`,
`created_at`.

**`institution_curricula`** — how an institution's syllabus relates to a canonical curriculum.
`id`, `institution_id`, `curriculum_id`, `relation`
(exact/modified/partial/independent/pending_verification), `verification_status`
(unverified/verified/rejected), `evidence_url`, `evidence_note`, `academic_year`,
`verified_by`, `verified_at`, `created_at`.

### 3.2 Documents

**`document_assets`** — the canonical acquired document (deduped by hash).
`id`, `sha256` (unique), `original_filename`, `mime_type`, `size_bytes`, `page_count`,
`storage_key`, `source_url`, `source_domain`, `rights`, `text_content`, `extracted`,
`document_type`, `covers_semesters`, `import_method`, `text_pages`, `is_scanned`, `fetched_at`,
`created_at`.

**`document_versions`** — original/optimized files.
`id`, `asset_id`, `kind` (original/optimized), `storage_key`, `size_bytes`, `sha256`, `profile`,
`page_count`, `valid`, `notes`, `created_at`; unique `(asset_id, kind)`.

**`document_repairs`** — Ghostscript repair records.
`id`, `asset_id`, `job_id`, `method`, `status` (applied/failed/unavailable),
`original_storage_key`, `original_sha256`, `derivative_storage_key`, `derivative_sha256`,
`size_bytes`, `page_count`, `original_page_count`, `notes`, `created_at`.

**`resource_slug_aliases`** — old slug → resource redirect. `slug` PK, `resource_id`, `reason`,
`created_at`.

### 3.3 Discovery

**`discovery_sources`** — domains the crawler may use.
`id`, `domain` (unique), `label`, `kind`
(official/college/repository/search/manual), `institution_id`, `credibility` (0–1),
`access_status` (allowed/restricted/blocked/unknown), `robots_status`, `policy` (JSON probe),
`last_probe_at`, `last_checked_at`, `next_check_at`, `success_count`, `failure_count`,
`restrictions`, `index_url`, `enabled`, `created_at`.

**`discovery_runs`** — one discovery batch.
`id`, `mode` (gap/manual/scheduled/source), `scope` (JSON), `status`
(queued/running/paused/cancelled/completed/failed), `stats` (JSON), `triggered_by`, `error`,
`started_at`, `finished_at`, `created_at`.

**`discovered_candidates`** — a found URL.
`id`, `run_id`, `url`, `domain`, `title`, `snippet`, `source_id`, `score`, `reason` (JSON),
`status` (candidate/selected/rejected/duplicate/failed), `job_id`, `created_at`;
unique `(run_id, url)`.

### 3.4 Jobs

**`ingestion_jobs`** — the durable work item.
`id`, `candidate_id`, `asset_id`, `document_version_id`, `stage` (one of the 19), `state`
(check-constrained), `progress` (0–100), `attempt`, `max_attempts` (default 3), `lease_owner`,
`lease_expires_at`, `next_run_at`, `last_error`, `payload` (JSON), `outcome`, `outcome_detail`,
`retryable`, `published_resource_id`, `approved_by`, `created_at`, `updated_at`, `completed_at`.

**`ingestion_job_events`** — append-only timeline.
`id`, `job_id`, `stage`, `state`, `level` (info/warn/error), `message`, `detail` (JSON),
`created_at`.

### 3.5 Settings, copilot, research

**`acquisition_settings`** — key/value with `updated_at`.
Seeded defaults (`lib/acquisition/store.ts`):
`discovery_enabled=0`, `discovery_interval_minutes=1440`, `source_recheck_hours=168`,
`compression_profile=balanced`, `max_download_mb=40`, `auto_select_threshold=0.75`,
`ai_review_threshold=0.45`, `ocr_enabled=0`, `scheduler_enabled=0`,
`last_daily_run_at=""`, `last_weekly_run_at=""`.
Additional keys used at runtime: `autonomous_publishing_enabled`,
`autonomous_publishing_until`, `autonomous_last_tick_at`, `autonomous_last_tick_result`.

**`copilot_conversations`** — `id`, `user_id`, `title`, `context_page`, timestamps.
**`copilot_messages`** — `id`, `conversation_id`, `role` (user/assistant/tool/system),
`content`, `tool_calls` (JSON), `created_at`.
**`copilot_actions`** — proposed/executed actions. `id`, `conversation_id`, `tool`, `input`
(JSON), `status` (proposed/executed/failed/rejected/expired), `result`, `proposed_by`,
`executed_by`, `created_at`, `executed_at`.

**`source_recommendations`** — research output.
`id`, `research_query`, `subject_id`, `semester`, `name`, `domain`, `url`, `category`,
`rationale`, `document_types`, `coverage`, `quality`, `collection_method`, `limitations`,
`direct_download`, `robots_allowed`, `duplicate_of`, `status`
(pending/approved/rejected/collected), `created_by`, timestamps, `decided_by`, `decided_at`.

**`research_runs`** — `id`, `command`, `subject_id`, `kinds`, `year_from`, `year_to`, `status`
(running/completed/failed/not_configured), `provider`, `search_provider`, `error`, `found`,
`created_by`, `created_at`.

---

## 4. D1 migration additions (`db/d1/`)

| Migration | Adds |
| --- | --- |
| `0001_baseline.sql` | base schema (D1-safe, no PRAGMAs) |
| `0002_acquisition.sql` | acquisition schema **minus** `source_recommendations`/`research_runs` (20 of the 22 tables; those two arrive in `0004`) |
| `0003_remove_demo_academic_data.sql` | removes demo rows |
| `0004_research_tables.sql` | `source_recommendations`, `research_runs` (idempotent) |
| `0005_revision_sheets.sql` | `revision_sheets` |
| `0006_catalogue_units.sql` | `resources.unit_no/content_origin/verification_status/content_hash`, indexes, two categories |
| `0007_learners.sql` | `learner_profiles`, `learner_events`, `learner_bookmarks`, `learner_ai_usage` |
| `0008_google_oauth.sql` | `users.google_sub`, `learner_ingestions` |

**`revision_sheets`** — one generated study sheet per `(subject, unit, kind)`.
`id`, `subject_id`, `subject_code`, `syllabus_version_id`, `unit_no`, `unit_title`, `kind`
(one-page-notes/formula-sheet/key-concept-sheet), `title`, `storage_key`, `size_bytes`,
`page_count`, `content_origin` (default `oknotes-self-made`), `source_refs`,
`syllabus_version`, `units_covered`, `verification_status`
(unverified/source-grounded/reviewed), `model`, timestamps.

**Learner tables:**

- `learner_profiles` — `user_id` PK, `display_name`, `public_listing`, `course`, `branch`,
  `semester`, `language`, timestamps.
- `learner_events` — `id`, `user_id`, `kind` (view/download/bookmark/parrot/pdf), `resource_id`,
  `subject_id`, `unit_no`, `meta`, `created_at`.
- `learner_bookmarks` — composite PK `(user_id, resource_id)`, `created_at`.
- `learner_ai_usage` — composite PK `(user_id, day)`, `requests`, `prompt_tokens`,
  `completion_tokens`, `pdfs`, `images`.
- `learner_ingestions` — Send-to-OKNotes audit: `id`, `user_id`, `file_name`, `size_bytes`,
  `content_hash`, `subject_id`, `category_slug`, `unit_no`, `resource_id`, `status`, `reason`,
  `created_at`.

---

## 5. Relationships (ER sketch)

```
universities 1─N colleges
universities 1─N branches
programmes   1─N branches
universities 1─N subjects
programmes   1─N subjects
branches     1─N subjects
subjects     1─N resources
categories   1─N resources
resources    1─N resource_files
resources    1─N downloads

institutions 1─N institution_aliases
institutions N─N curricula  (institution_curricula)
universities 1─N curricula
curricula    1─N curriculum_subjects ─N subjects
curricula    1─N syllabus_versions
syllabus_versions 1─N syllabus_units
syllabus_versions N─1 document_assets

institutions 1─N discovery_sources
discovery_sources 1─N discovered_candidates
discovery_runs 1─N discovered_candidates
discovered_candidates 1─1 ingestion_jobs (candidate_id)
document_assets 1─N document_versions
document_assets 1─N document_repairs
ingestion_jobs 1─N ingestion_job_events
ingestion_jobs N─1 resources (published_resource_id)

subjects 1─N source_recommendations
research_runs 1─N source_recommendations (logically, via research_query/domain)

users 1─N sessions
users 1─N learner_* (profiles/events/bookmarks/usage)
users 1─N copilot_conversations 1─N copilot_messages
users 1─N copilot_actions
```

`discovered_candidates.job_id` and `ingestion_jobs.candidate_id` are reciprocal but not a
declared FK on `job_id` (SQLite avoids the cycle). Treat them as a pair.

---

## 6. Lifecycle state machines

### 6.1 Job

```
queued ──lease──▶ running ──advance──▶ running (next stage)
  ▲                  │
  │                  ├─fail(retry)──▶ retry_scheduled ──lease──▶ running
  │                  ├─fail(final)──▶ failed
  │                  ├─outcome(hold)─▶ awaiting_approval / needs_review
  │                  └─admin cancel──▶ cancelled
  └──retryJob────────┘
```

Stage progression is linear (`STAGES`), except that `metadata` jumps to `awaiting_approval`,
and approval jumps to `uploading`. `publishing` sets `completed`.

### 6.2 Discovery run

`queued → running → completed | failed`; also `paused`/`cancelled` via admin actions.
Worker claims the oldest `queued` run.

### 6.3 Candidate

`candidate → selected → (job)`, or `rejected`, `duplicate`, `failed`.

### 6.4 Recommendation

`pending → approved | rejected`; approved domains may later produce collected rows.

### 6.5 Contribution/request/ticket

Contribution: `pending → approved | rejected` (approval links `resource_id`).
Request: `new → in_progress → fulfilled | closed`.
Ticket: `open → in_progress → resolved | closed`.

---

## 7. Migration and bootstrap strategy (read before schema edits)

There are **three** schema mechanisms and they do not fully agree.

### 7.1 Runtime SQLite (local/Node)

`lib/database/sqlite.ts` on first connect:

1. `exec` `db/schema.sql`
2. `exec` `db/acquisition.sql`
3. apply each `addColumnIfMissing()` entry from `lib/database/shared.ts` (13 columns)
4. bootstrap admin if needed

It does **not** run `db/d1/0003…0008`. Consequences on a fresh local DB:

- no `revision_sheets`;
- no `learner_profiles`/`learner_events`/`learner_bookmarks`/`learner_ai_usage`;
- no `learner_ingestions`;
- no `users.google_sub`;
- no `resources.unit_no`, `content_origin`, `verification_status`, `content_hash`.

Features touching those will fail or degrade locally until the migrations are applied
manually. D1 deployments are unaffected. If you add a feature that needs new columns/tables,
either add them to the bootstrap path (and `shared.ts`) or document that the migration must be
applied — preferably both.

### 7.2 D1 (Cloudflare)

`wrangler d1 migrations apply <db> --config wrangler.jsonc` applies `db/d1/*` in order.
`db/d1-data/data.sql` is a generated data export; it is not schema. Keep migrations additive
and idempotent (`CREATE TABLE IF NOT EXISTS`, guarded `ALTER` where possible).

### 7.3 `scripts/migrate.mjs`

Applies `db/schema.sql` and patches only `resources.college_id` + `contributions.user_id`.
It is a convenience for an existing DB, not a full migration runner. Do not rely on it for
new schema.

### 7.4 Adding a table/column safely

1. Add to `db/schema.sql` (base) or `db/acquisition.sql` (acquisition), with
   `CREATE TABLE IF NOT EXISTS` and indexes.
2. Add a new `db/d1/000N_*.sql` for D1.
3. If local SQLite needs it at boot, add an `addColumnIfMissing` entry (columns only) or extend
   the SQLite bootstrap to exec the migration (tables).
4. Add seed/verification data if applicable.
5. Update this document and `06-FILE-MAP.md`.

---

## 8. Seeds and fixtures

- `scripts/seed.mjs` — reference metadata only (universities, programmes, categories,
  academic years, settings, FAQs). **No resources/subjects by default.**
- `scripts/seed.mjs --with-fixtures` — adds the fabricated SAMPLE catalogue (subjects, sample
  PDFs, fake counters) marked `is_sample=1`.
- `scripts/seed-aktu-acquisition.mjs` — AKTU institution, canonical curricula, existing
  subjects attached, official discovery source. Idempotent.
- `scripts/seed-aktu-sem3.ts` — verified AKTU B.Tech CSE sem-3 scheme into D1; `--apply` writes.
- `db/local-verification-seed.sql` — local verification rows.
- `data/aktu/manifest.json` — real AKTU document metadata (used by `data-aktu-*` scripts).
- `data/self-made/*.json` — authored OKNotes study content.

Never mix fixture data into production. Cleanup:
`scripts/cleanup-sample-data.mjs` (dry-run by default; `--apply` deletes; `--remove-files`
also removes PDFs).

---

## 9. Common query patterns

```ts
import { all, one, run } from "@/lib/db";

const rows = await all<{ id: string; title: string }>(
  "SELECT id, title FROM resources WHERE status = 'published' AND is_sample = 0 LIMIT ?",
  [20],
);

const row = await one<{ count: number }>("SELECT COUNT(*) AS count FROM ingestion_jobs WHERE state = ?", ["failed"]);

await run("UPDATE resources SET status = 'published', published_at = datetime('now') WHERE id = ?", [id]);
```

Rules:

- Always parameterise. Never interpolate user input into SQL.
- Use `batch([...])` for atomic multi-statement writes on D1.
- `transaction(fn)` is not a real transaction on D1; keep writes idempotent.
- Prefer `datetime('now')` over JS timestamps for consistency with defaults.
- Beware `ON CONFLICT ... DO UPDATE` (supported by both SQLite and D1).
- `COLLATE NOCASE` is used for emails/slugs; preserve it.

---

## 10. Data integrity checklist

- A published resource has at least one `resource_files` row (or a revision sheet source).
- `document_assets.sha256` is unique; duplicate detection relies on it.
- `ingestion_jobs.published_resource_id` points at a real `resources` row after publishing.
- `syllabus_versions.source_asset_id` is one version per source asset (publishing checks).
- Deleting a user cascades sessions, learner rows, copilot conversations; it sets
  `resources.uploaded_by` and `contributions.user_id` to NULL.
- Deleting a resource cascades files/downloads and nulls job/contribution links.
- Deleting a curriculum cascades subjects/versions/units/mappings.
- `discovery_runs` deletion cascades candidates (and nulls job candidate_id).
- `audit_log` is append-only; never update/delete rows for normal operations.
