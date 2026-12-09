# 05 — API reference

All route handlers live under `app/api/**/route.ts` and run with `runtime = "nodejs"` unless
noted. They return JSON unless they stream a PDF.

---

## 1. Conventions

### 1.1 Response helpers (`lib/http.ts`)

- `ok(data, status = 200)` → JSON + `Cache-Control: no-store`.
- `fail(message, status = 400, fields?)` → `{ error, fields? }`.
- Validation errors are `422` with `fields` keyed by form field.
- `parseJson(request, zodSchema)` parses/validates JSON.
- `guardOrigin(request)` rejects cross-site browser writes with `403`. Requests without an
  `Origin` header (CLI/tests) are allowed.
- `rateLimit(key, limit, windowMs)` returns `429` when exceeded (in-process, per instance).
- `requireAdminApi()` → `401` if not signed in, `403` if not admin.

### 1.2 Auth

- Session cookie set by `/api/auth/login`, `/api/auth/signup`, Google callback.
- `getCurrentUser()` resolves the session; admin = `users.role = 'admin'`.
- Public catalogue pages are open, but **preview/download require a learner name/session**
  (they redirect to `/learner?next=…`).

### 1.3 Common shapes

Success: the route's JSON object. Error: `{ "error": "message", "fields": { "field": "reason" } }`.
All JSON responses are `no-store` unless explicitly cacheable (catalogue, suggestions,
revision PDFs).

---

## 2. Public catalogue and files

### `GET /api/catalogue`

Returns exactly what subject/unit pages render.

Query: `subject=<slug>` or `code=<course code>`; optional `unit=<n>`.

```
200 { subject, units, total, items, sections }
400 { error }   missing subject/code
404 { error }   unknown subject/unit
```

Cache: `public, max-age=60`, header `X-Catalogue: oknotes`.

### `GET /api/search/suggest?q=`

Returns `{ items }` for queries ≥ 2 chars. Cache `private, max-age=15`.

### `GET /api/download/[fileId]`

Requires a signed-in learner (307 redirect to `/learner?next=…` if not). Resolves the file,
streams it as an attachment, increments `resources.download_count`, inserts `downloads`, and
records a learner event.

```
200 PDF (Content-Disposition: attachment)
404 { error }  not found / unpublished
410 { error }  stored file missing
```

### `GET /api/preview/[fileId]`

Same auth gate. Streams inline PDF, supports `Range` (`206` with `Content-Range`).

### `GET /api/revision/[id]`

Serves a persisted revision sheet. `id` must match `rev_[a-z0-9]{6,40}`. Optional
`?preview=1` for inline. `404` unknown, `410` missing file.

### `GET /api/parrot/download?key=<uuid>.pdf`

Serves a generated Parrot PDF from the public file store. Key must be a UUID filename.

---

## 3. Auth

### `POST /api/auth/signup`

JSON: `{ name (2–80), email, password (8–100) }`. Rate limit 5/min/IP. Creates a `student`,
starts a session.

```
201 { user: { id, email, name, role } }
409 { error, fields.email }  email exists
422 { error, fields }
```

### `POST /api/auth/login`

JSON: `{ email, password }`. Rate limit 10/min/IP.

```
200 { user: { id, email, name, role } }
401 { error }
```

### `POST /api/auth/logout`

Deletes the session and clears the cookie. `200`.

### `GET /api/auth/google/start`

Redirects to Google's consent screen (state stored). Fails honestly if OAuth is not configured.

### `GET /api/auth/google/callback`

Exchanges the code, validates the id token, links/creates the user by `google_sub`, starts a
session, redirects to the app.

---

## 4. Learner

### `GET /api/learner`

Returns the current profile or a null profile:

```
{ name, publicListing, course, branch, semester, joined, googleLinked }
```

### `POST /api/learner`

JSON `{ name }`. Rate limit 6 / 10 min / IP. Creates a guest/learner user + profile and starts a
session; validates the name (`cleanName`, `nameLooksUsable`).

### `PATCH /api/learner`

Updates profile fields (`displayName`, `publicListing`, `course`, `branch`, `semester`) and/or
clears history (`clearHistory: true`). Requires a session.

### `POST /api/learner/bookmark`

JSON `{ resourceId, action? }`, `action: "remove"` to unbookmark. Requires a session; the
resource must be published.

```
{ bookmarked: true|false }
```

---

## 5. Send to OKNotes

### `POST /api/send/analyse`

Requires a session. Rate limit 40/hour/IP.

Body (JSON):
`{ fileName, text, pageLines?, pageCount?, pagesWithText?, images? }`
where `images` are PNG/JPEG data URLs (≤ 3 MB each, max 2).

Returns `{ detection: SendDetection, ocr: { used, error } }` — course code, subject, unit,
session, type. Does **not** store the file.

### `POST /api/send`

Requires a session. Accepts multipart form data (`file`, `subjectId`, `categorySlug`, `unitNo?`,
`sourceUrl?`, `title?`, `documentText`, `pagesWithText`). Max 20 MB. If `SEND_AUTO_PUBLISH=0`
the route returns `503` before reading the file. Rejects sensitive filenames (422) and non-PDFs
(415), deduplicates by SHA-256, compresses losslessly, publishes through
`publishCatalogPdf()`, and writes `learner_ingestions` for accepted/refused attempts.

Typical responses: `201 { resourceId, slug, message }`, `409` duplicate, `422` invalid
destination, `413` too large.

---

## 6. Public submissions

### `POST /api/contribute`

`multipart/form-data`. Fields: title, university (slug), college?, programme (slug), branch?,
semester, subjectSlug?, subjectName?, subjectCode?, category (slug), session?, description?,
contributorName, email, plus `file`. Validates with zod, stores the PDF (`savePdfUpload`),
inserts `contributions` with `status='pending'`.

```
201 { reference, message }
422 { error, fields }
```

### `POST /api/requests`

JSON: `{ university, programme, branch?, semester?, subjectName, subjectCode?, category?, email, details? }`.
Rate limit 6/min/IP. Inserts `requests` with `status='new'`.

```
201 { reference, message }
422 { error, fields }
```

### `POST /api/support`

JSON: `{ name, email, category, subject, message, resourceId? }`.
`category` ∈ `broken-download`, `incorrect-resource`, `missing-resource`, `copyright`,
`technical-issue`, `general-enquiry`, `business-enquiry`. Rate limit 6/min/IP. Inserts `tickets`.

```
201 { reference, message }
422 { error, fields }
```

---

## 7. Parrot tutor

### `POST /api/parrot`

Rate-limited, origin-guarded. Body includes `session_id`, `message`, `mode`
(`explain`|`quiz`|`plan`|`notes`|`revision`|`pyq`|`formula`), `focus_topic`, `force_pdf`,
quiz answer fields, page context (`page`, `page_title`, `page_number`, `selected_text`), an open
document descriptor + `document_page_text`, and optional private `attachments`
(image/PDF data URLs or text). Requires an AI provider; quota is enforced per learner via
`lib/ai-quota.ts`. May return a generated PDF reference for `/api/parrot/download`.

The exact payload is large; read `app/api/parrot/route.ts` before changing it.

---

## 8. Admin — catalogue, resources, entities

All require an admin session.

### `GET /api/admin/catalogue/health`

Runs catalogue health checks (broken files/links, counts). Returns a report.

### `POST /api/admin/catalogue/health`

Runs the safe repair (`repairCatalogue()`) and returns `{ ok, repair, health }`. Records an
audit entry.

### `DELETE /api/admin/catalogue/health`

Deliberately returns `405`: the catalogue is repaired, never bulk-deleted.

### `POST /api/admin/resources`

`multipart/form-data` via `saveResourceFromForm`. Creates a resource + file. `201 { id, slug }`.

### `PATCH /api/admin/resources/[id]`

Same form shape; updates. `200 { id, slug }`.

### `DELETE /api/admin/resources/[id]`

Deletes the resource (cascades files/downloads). `200`.

### `GET /api/admin/resources/[id]/files/[fileId]`

Streams an admin copy of a file. `DELETE` removes the file row (and storage object).

### `POST /api/admin/entities/[entity]`

JSON body validated by `saveEntity(entity, body)`. `entity` ∈ universities, colleges,
programmes, branches, subjects, categories. `201 { id }`.

### `PATCH /api/admin/entities/[entity]/[id]`

Updates. `200 { id }`.

### `DELETE /api/admin/entities/[entity]/[id]`

Deletes (respects FKs). `200`.

### `PATCH /api/admin/contributions/[id]`

JSON `{ action: "approve"|"reject", notes? }`. Approval publishes via
`reviewContribution()` and links `resource_id`.

```
200 { status, resourceId, resourceSlug, message }
```

### `GET /api/admin/contributions/[id]/file`

Streams the submitted file for review.

### `PATCH /api/admin/requests/[id]`

JSON `{ status, notes? }`, status ∈ new/in_progress/fulfilled/closed.

### `PATCH /api/admin/tickets/[id]`

JSON `{ status, notes? }`, status ∈ open/in_progress/resolved/closed; `notes` becomes
`admin_reply`.

### `PATCH /api/admin/settings`

JSON `{ home_headline, home_subhead }` (both required, length-capped). Upserts
`site_settings`.

---

## 9. Admin — revision

### `GET /api/admin/revision/generate`

Returns pending sheets + generation status.

### `POST /api/admin/revision/generate`

Generates revision sheets (bounded). Body may select subjects/units/kinds. Records provenance.

### `DELETE /api/admin/revision/generate`

Deletes generated sheet records (and files, depending on implementation). Admin only.

---

## 10. Admin — acquisition

### `POST /api/admin/acquisition/actions`

The switchboard. JSON `{ action, ...fields }`. Admin session required.

| Action | Key inputs | Effect |
| --- | --- | --- |
| `start_discovery` | `subjectId`, `kinds?`, `limit?`, `sourceDomains?` | Creates a `gap` run, queued |
| `pause_discovery` / `resume_discovery` / `cancel_discovery` | `runId` | Run status transition |
| `add_manual_url` | `url`, `subjectId`, `kind?` | Creates a manual run + job at `selected` |
| `probe_url` | `url` | Returns SSRF/robots/content probe (no store) |
| `start_collection` | `subjectId`, `kinds`, `sourceDomains`, `limit?` | Creates a `source` run scoped to approved domains |
| `select_candidate` | `candidateId` | Creates a job at `selected` |
| `reject_candidate` | `candidateId`, `reason?` | Candidate rejected |
| `approve_job` | `jobId`, optional metadata overrides | Job → `uploading`, queued |
| `reject_job` | `jobId`, `reason` | Outcome `rejected` |
| `retry_job` | `jobId` | Resets to queued |
| `retry_jobs` | `jobIds[]` | Bulk retry; `{ retried, skipped }` |
| `cancel_job` | `jobId`, `reason` | Cancelled |
| `quarantine_job` | `jobId`, `reason` | Outcome `quarantined` |
| `move_to_review` | `jobId`, `reason` | Outcome `awaiting_review` |
| `update_metadata` | `jobId`, fields | Updates admin metadata (and payload metadata after metadata stage) |
| `reprocess_document` | `assetId` | Re-runs classification/optimization |
| `replace_document` | `jobId`/`assetId`, file | New version, old preserved |
| `unpublish_document` | `jobId` | Resource → draft |
| `upload_manual` | multipart file + subject/kind/source | `startManualUpload` |
| `supply_password` | `jobId`, `password` | Unlocks encrypted PDF and resumes |
| `drive_import` | `url`, `subjectId` | Drive download job |
| `drive_status` | — | Drive configuration status |
| `save_source` | `domain`, `label`, `kind`, `indexUrl?`, `enabled?`, `credibility?` | Upserts source |
| `toggle_source` | `sourceId`, `enabled` | Enable/disable |
| `approve_source` / `reject_source` | `recommendationId` | Recommendation decision |
| `approve_all_sources` | — | Approves all pending recommendations |
| `run_research` | `command`, `subjectId?`, `kinds?`, `yearFrom?`, `yearTo?` | Runs the research agent |
| `save_institution` | institution fields | Upserts institution |
| `set_institution_status` | `institutionId`, `status` | active/archived/needs_verification |
| `save_mapping` | institution/curriculum/relation/evidence | Upserts `institution_curricula` |
| `verify_mapping` | `mappingId` | Marks verified |
| `save_curriculum` | university/programme/branch/scheme | Upserts curriculum |
| `add_curriculum_subject` | curriculum/subject/semester/sequence | Links subject |
| `save_syllabus_version` | curriculum/subject/version/status | Upserts syllabus version |
| `save_settings` | acquisition settings key/values | Upserts `acquisition_settings` |
| `delete_asset_cache` | `assetId` | Clears cached derivatives |

Responses vary per action but are always `{ ok: true, ... }` or `{ error }`. Read the switch
case before changing an action's contract.

### `POST /api/admin/acquisition/tick`

Autonomous tick. Auth: `x-acquisition-tick: ACQUISITION_TICK_TOKEN` **or** admin session.
No-ops unless `autonomous_publishing_enabled=1` and the window is unexpired. Generates at most
2 revision sheets per tick. Records `autonomous_last_tick_at` / `_result`.

```
200 { ok: true, skipped?, reason?, until?, ...summary }
```

`GET` (admin only) returns `{ enabled, until, active, remainingMs, lastTickAt, lastResult,
recent }` for the dashboard.

### `GET /api/admin/acquisition/autonomous`

Returns `{ enabled, until, active }`. Admin only.

### `PATCH /api/admin/acquisition/autonomous`

JSON `{ enabled?: boolean, days?: number, kill?: boolean }`. Enables a 1–30 day window (default
14) or disables immediately. Records an audit entry.

### `GET /api/admin/acquisition/health`

Admin only. Configuration-only by default; `?probe=1` performs live AI/search checks. Secrets
are redacted.

```
{ probed, ai: { configured, provider, model, status, ok, message }, search: {...} }
```

### `GET /api/admin/acquisition/research`

Returns `{ ai, search, pending, approved, rejected }` recommendations.

### `POST /api/admin/acquisition/research`

JSON `{ command, subjectId?, kinds?, yearFrom?, yearTo? }`. Runs the research agent.

```
{ runId, status, message, recommendations, aiUsed, searchProvider, queries }
```

### `GET /api/admin/acquisition/commands`

Returns `{ subjects, kinds, templates, coverage }`.

### `POST /api/admin/acquisition/commands`

JSON `{ command, execute?: boolean }`. Parses a free-text command; with `execute` queues a
collection run or performs research. Returns the parsed plan and, if executed, run/job ids.
Nothing is published.

### `GET /api/admin/acquisition/files/[versionId]`

Streams a `document_versions` file for an admin. 404 if unknown.

### `POST /api/admin/acquisition/copilot`

JSON `{ message, conversationId?, page?, actionId? }`.
- Without `actionId`: streams an assistant response (SSE/text) using read tools; mutating
  intents produce a proposal.
- With `actionId`: executes a previously proposed mutating action after confirmation.

`GET` returns conversation/tool metadata for the UI.

---

## 11. Status codes used

| Code | Meaning |
| --- | --- |
| 200 | OK |
| 201 | Created |
| 206 | Partial content (range) |
| 307 | Redirect (auth gate for files) |
| 400 | Bad request / missing field |
| 401 | Not signed in |
| 403 | Forbidden (origin or role) |
| 404 | Not found |
| 409 | Conflict (duplicate email/file) |
| 410 | File gone |
| 413 | Too large |
| 422 | Validation failed (`fields`) |
| 429 | Rate limited |
| 500 | Unexpected server error |
| 501 | Feature not configured (e.g. copilot without AI key) |

---

## 12. Endpoint index

Public:
`GET /api/catalogue`, `GET /api/search/suggest`, `GET /api/download/[fileId]`,
`GET /api/preview/[fileId]`, `GET /api/revision/[id]`, `GET /api/parrot/download`,
`POST /api/send`, `POST /api/send/analyse`, `POST /api/parrot`, `POST /api/contribute`,
`POST /api/requests`, `POST /api/support`.

Auth:
`POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`,
`GET /api/auth/google/start`, `GET /api/auth/google/callback`.

Learner:
`GET|POST|PATCH /api/learner`, `POST /api/learner/bookmark`.

Admin:
`GET|POST|DELETE /api/admin/catalogue/health`,
`POST /api/admin/resources`, `PATCH|DELETE /api/admin/resources/[id]`,
`GET|DELETE /api/admin/resources/[id]/files/[fileId]`,
`POST /api/admin/entities/[entity]`, `PATCH|DELETE /api/admin/entities/[entity]/[id]`,
`PATCH /api/admin/contributions/[id]`, `GET /api/admin/contributions/[id]/file`,
`PATCH /api/admin/requests/[id]`, `PATCH /api/admin/tickets/[id]`,
`PATCH /api/admin/settings`, `GET|POST|DELETE /api/admin/revision/generate`,
`POST /api/admin/acquisition/actions`, `POST /api/admin/acquisition/tick`,
`GET|PATCH /api/admin/acquisition/autonomous`, `GET /api/admin/acquisition/health`,
`GET|POST /api/admin/acquisition/research`, `GET|POST /api/admin/acquisition/commands`,
`GET /api/admin/acquisition/files/[versionId]`, `GET|POST /api/admin/acquisition/copilot`.
