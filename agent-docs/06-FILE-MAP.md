# 06 — File map

A file-by-file guide to the repository. Paths are relative to the repo root. Start with the
directory you are changing; use `grep`/`glob` for exact symbols.

```
.
├── app/                 Next.js App Router (pages + API)
├── components/          React components
├── lib/                 Domain logic (the bulk of the code)
├── workers/             Cloudflare Workers
├── containers/pdf/      Dockerised PDF service
├── db/                  Schemas, migrations, seeds
├── data/                Committed manifests / self-made content
├── scripts/             Operational CLIs, worker, tests
├── tests/               node:test suites + fixtures
├── docs/                Older prose docs + audit reports (partly stale)
├── agent-docs/          This documentation set
└── root config files
```

---

## 1. Root files

| File | Purpose |
| --- | --- |
| `package.json` | Scripts + dependencies. See `07-DEV-GUIDE.md` §3. |
| `package-lock.json` | Locked dependency tree. |
| `tsconfig.json` | Next app TS config, `@/*` path alias to root. |
| `next.config.ts` | Next config (server externals, images, headers). |
| `postcss.config.mjs` | Tailwind v4 PostCSS plugin. |
| `instrumentation.ts` | One-time DB bootstrap on server start. |
| `open-next.config.ts` | OpenNext/Cloudflare adapter config. |
| `wrangler.jsonc` | Acquisition Worker (D1, R2 ×3, Queues, Workflow, Cron, PDF service). |
| `wrangler.web.jsonc` | Next/OpenNext web Worker (D1, FILES R2, assets, routes, cron). |
| `wrangler.pdf.jsonc` | PDF container Worker (Durable Object + container image). |
| `Dockerfile` | Multi-stage Node image (web + worker), installs Ghostscript. |
| `docker-compose.yml` | `web` + `worker`, shared volumes. |
| `docker-entrypoint.sh` | Container entrypoint (migrate/seed/start). |
| `render.yaml` | Render Blueprint (Docker, 5 GB disk, env vars). |
| `.env.example` | Env var reference (some stale Vercel/D1 text). |
| `.dockerignore`, `.gitignore`, `.gitattributes` | Build/repo hygiene. |
| `ACQUISITION.md` | Older acquisition prose (stale in places). |
| `docs/*` | Older architecture/Cloudflare/audit docs (stale in places). |

---

## 2. `app/` — pages and layouts

### 2.1 Layouts and global

| File | Purpose |
| --- | --- |
| `app/layout.tsx` | Root layout: metadata, fonts, site chrome, providers. |
| `app/globals.css` | Tailwind v4 import + global design tokens. |
| `app/icon.svg` | Favicon. |
| `app/not-found.tsx` | 404 page. |
| `app/robots.ts` | Generated robots.txt. |
| `app/sitemap.ts` | Generated sitemap (static + published entities). |

### 2.2 Public pages

| File | Route / purpose |
| --- | --- |
| `app/page.tsx` | `/` home. |
| `app/about/page.tsx` | `/about`. |
| `app/advertise/page.tsx` | `/advertise`. |
| `app/blog/page.tsx` | `/blog`. |
| `app/community/page.tsx` | `/community`. |
| `app/contact/page.tsx` | `/contact`. |
| `app/contribute/page.tsx` | `/contribute` upload form. |
| `app/courses/[slug]/page.tsx` | `/courses/[slug]`. |
| `app/dashboard/page.tsx` | `/dashboard` learner overview. |
| `app/disclaimer/page.tsx` | `/disclaimer`. |
| `app/dmca/page.tsx` | `/dmca`. |
| `app/faq/page.tsx` | `/faq`. |
| `app/learner/page.tsx` | `/learner` name gate / profile. |
| `app/learners/page.tsx` | `/learners` public learner listing. |
| `app/login/page.tsx` | `/login`. |
| `app/my-learning/page.tsx` | `/my-learning` bookmarks/history. |
| `app/notes/page.tsx` | `/notes` shelf. |
| `app/notes/[subject]/page.tsx` | `/notes/[subject]`. |
| `app/privacy/page.tsx` | `/privacy`. |
| `app/profile/page.tsx` | `/profile`. |
| `app/pyqs/page.tsx` | `/pyqs` shelf. |
| `app/pyqs/[subject]/page.tsx` | `/pyqs/[subject]`. |
| `app/read/[fileId]/page.tsx` | `/read/[fileId]` PDF reader. |
| `app/request/page.tsx` | `/request` form. |
| `app/resource/[slug]/page.tsx` | `/resource/[slug]` detail. |
| `app/resources/page.tsx` | `/resources` catalogue. |
| `app/revision/page.tsx` | `/revision` self-made sheets. |
| `app/search/page.tsx` | `/search`. |
| `app/send/page.tsx` | `/send` student upload. |
| `app/signup/page.tsx` | `/signup`. |
| `app/subjects/[slug]/page.tsx` | `/subjects/[slug]`. |
| `app/subjects/[slug]/[category]/page.tsx` | `/subjects/[slug]/[category]`. |
| `app/subjects/[slug]/[category]/[unit]/page.tsx` | `/subjects/[slug]/[category]/[unit]`. |
| `app/subjects/[slug]/unit/[unit]/page.tsx` | `/subjects/[slug]/unit/[unit]` alternate. |
| `app/support/page.tsx` | `/support`. |
| `app/syllabus/page.tsx` | `/syllabus`. |
| `app/terms/page.tsx` | `/terms`. |
| `app/universities/page.tsx` | `/universities`. |
| `app/universities/[slug]/page.tsx` | `/universities/[slug]`. |
| `app/aktu-semester-3/page.tsx` | `/aktu-semester-3` landing. |

### 2.3 Admin pages

| File | Purpose |
| --- | --- |
| `app/admin/layout.tsx` | Admin shell/nav/guard. |
| `app/admin/page.tsx` | `/admin` overview. |
| `app/admin/analytics/page.tsx` | Usage/counts. |
| `app/admin/catalogue/page.tsx` | Catalogue health + repair UI. |
| `app/admin/resources/page.tsx` | Resource list. |
| `app/admin/resources/new/page.tsx` | Create resource. |
| `app/admin/resources/[id]/page.tsx` | Edit resource. |
| `app/admin/entities/[entity]/page.tsx` | Entity list (universities, …). |
| `app/admin/entities/[entity]/new/page.tsx` | Create entity. |
| `app/admin/entities/[entity]/[id]/page.tsx` | Edit entity. |
| `app/admin/contributions/page.tsx` | Contribution queue. |
| `app/admin/contributions/[id]/page.tsx` | Review contribution. |
| `app/admin/requests/page.tsx` | Requests queue. |
| `app/admin/requests/[id]/page.tsx` | Request detail. |
| `app/admin/tickets/page.tsx` | Tickets queue. |
| `app/admin/tickets/[id]/page.tsx` | Ticket detail. |
| `app/admin/settings/page.tsx` | Homepage copy settings. |
| `app/admin/acquisition/page.tsx` | Acquisition dashboard. |
| `app/admin/acquisition/pipeline/page.tsx` | Jobs by stage. |
| `app/admin/acquisition/documents/page.tsx` | Assets/versions. |
| `app/admin/acquisition/sources/page.tsx` | Discovery sources. |
| `app/admin/acquisition/institutions/page.tsx` | Institutions/mappings. |
| `app/admin/acquisition/curricula/page.tsx` | Curricula. |
| `app/admin/acquisition/curricula/[id]/page.tsx` | Curriculum detail. |
| `app/admin/acquisition/coverage/page.tsx` | Coverage gaps. |
| `app/admin/acquisition/research/page.tsx` | Research/recommendations. |
| `app/admin/acquisition/hunter/page.tsx` | Command console/copilot. |
| `app/admin/acquisition/jobs/[id]/page.tsx` | Job timeline. |
| `app/admin/acquisition/loading.tsx` | Loading UI. |
| `app/admin/acquisition/error.tsx` | Error UI. |
| `app/admin/error.tsx` | Admin error boundary. |

---

## 3. `app/api/` — route handlers

### 3.1 Public

| File | Methods |
| --- | --- |
| `app/api/catalogue/route.ts` | `GET` subject/unit catalogue |
| `app/api/search/suggest/route.ts` | `GET` suggestions |
| `app/api/download/[fileId]/route.ts` | `GET` attachment (auth gate) |
| `app/api/preview/[fileId]/route.ts` | `GET` inline/range (auth gate) |
| `app/api/revision/[id]/route.ts` | `GET` revision PDF |
| `app/api/parrot/download/route.ts` | `GET` generated PDF |
| `app/api/parrot/route.ts` | `POST` tutor chat |
| `app/api/send/analyse/route.ts` | `POST` detect uploaded doc |
| `app/api/send/route.ts` | `POST` publish uploaded doc |
| `app/api/contribute/route.ts` | `POST` contribution |
| `app/api/requests/route.ts` | `POST` resource request |
| `app/api/support/route.ts` | `POST` ticket |

### 3.2 Auth and learner

| File | Methods |
| --- | --- |
| `app/api/auth/signup/route.ts` | `POST` |
| `app/api/auth/login/route.ts` | `POST` |
| `app/api/auth/logout/route.ts` | `POST` |
| `app/api/auth/google/start/route.ts` | `GET` |
| `app/api/auth/google/callback/route.ts` | `GET` |
| `app/api/learner/route.ts` | `GET`, `POST`, `PATCH` |
| `app/api/learner/bookmark/route.ts` | `POST` |

### 3.3 Admin (catalogue/support)

| File | Methods |
| --- | --- |
| `app/api/admin/catalogue/health/route.ts` | `GET`, `POST`, `DELETE` |
| `app/api/admin/resources/route.ts` | `POST` |
| `app/api/admin/resources/[id]/route.ts` | `PATCH`, `DELETE` |
| `app/api/admin/resources/[id]/files/[fileId]/route.ts` | `GET`, `DELETE` |
| `app/api/admin/entities/[entity]/route.ts` | `POST` |
| `app/api/admin/entities/[entity]/[id]/route.ts` | `PATCH`, `DELETE` |
| `app/api/admin/contributions/[id]/route.ts` | `PATCH` |
| `app/api/admin/contributions/[id]/file/route.ts` | `GET` |
| `app/api/admin/requests/[id]/route.ts` | `PATCH` |
| `app/api/admin/tickets/[id]/route.ts` | `PATCH` |
| `app/api/admin/settings/route.ts` | `PATCH` |
| `app/api/admin/revision/generate/route.ts` | `GET`, `POST`, `DELETE` |

### 3.4 Admin (acquisition)

| File | Methods |
| --- | --- |
| `app/api/admin/acquisition/actions/route.ts` | `POST` switchboard |
| `app/api/admin/acquisition/tick/route.ts` | `POST`, `GET` |
| `app/api/admin/acquisition/autonomous/route.ts` | `GET`, `PATCH` |
| `app/api/admin/acquisition/health/route.ts` | `GET` |
| `app/api/admin/acquisition/research/route.ts` | `GET`, `POST` |
| `app/api/admin/acquisition/commands/route.ts` | `GET`, `POST` |
| `app/api/admin/acquisition/files/[versionId]/route.ts` | `GET` |
| `app/api/admin/acquisition/copilot/route.ts` | `GET`, `POST` |

---

## 4. `components/`

### 4.1 Layout/navigation

`site-chrome.tsx` (shell), `site-header.tsx`, `site-footer.tsx`, `desktop-nav.tsx`,
`mobile-nav.tsx`, `brand.tsx`, `account-menu.tsx`, `logout-button.tsx`, `theme-toggle.tsx`,
`page-header.tsx`, `section-heading.tsx`, `empty-state.tsx`, `pagination.tsx`.

### 4.2 Catalogue

`resource-card.tsx`, `catalogue-item-card.tsx`, `category-card.tsx`, `university-card.tsx`,
`resource-browser.tsx`, `resource-filters.tsx`, `sort-select.tsx`, `search-bar.tsx`,
`bookmark-button.tsx`, `self-made-shelf.tsx`.

### 4.3 Forms

`auth-form.tsx`, `auth-shell.tsx`, `google-signin.tsx`, `contribute-form.tsx`, `send-form.tsx`,
`request-form.tsx`, `support-form.tsx`, `learner-name-form.tsx`, `learner-settings.tsx`,
`learner-gate.tsx`.

### 4.4 Parrot/reader

`parrot-ai.tsx`, `parrot-panel.tsx`, `ask-parrot-button.tsx`, `pdf-reader.tsx`,
`markdown.tsx`.

### 4.5 Admin

`admin/admin-nav.tsx`, `admin/catalogue-repair.tsx`, `admin/confirm-form.tsx`,
`admin/contribution-review.tsx`, `admin/copilot.tsx`, `admin/delete-button.tsx`,
`admin/entity-form.tsx`, `admin/resource-form.tsx`, `admin/settings-form.tsx`,
`admin/status-form.tsx`.

---

## 5. `lib/` — domain logic

### 5.1 Data access

| File | Purpose |
| --- | --- |
| `lib/db.ts` | Async DB port; selects SQLite/D1; `one/all/run/batch/transaction`. |
| `lib/database/sqlite.ts` | better-sqlite3 driver; WAL; bootstrap schema + admin. |
| `lib/database/d1.ts` | D1 driver; binding resolution; normalisation; bootstrap admin. |
| `lib/database/shared.ts` | Default admin constants + `addColumnIfMissing` patches. |
| `lib/d1-remote.ts` | D1 REST client (legacy/Vercel path; references missing hydrate module). |
| `lib/cloudflare-context.ts` | Access OpenNext `env` bindings on Workers. |

### 5.2 Catalogue and resources

| File | Purpose |
| --- | --- |
| `lib/queries.ts` | Public catalogue read layer (~1,100 lines). |
| `lib/catalogue.ts` | Catalogue assembly: subject/unit views, sections, matching. |
| `lib/catalogue-publish.ts` | Publish a PDF into `resources`/`resource_files` (Send/scripts). |
| `lib/catalogue-health.ts` | Broken link/file/slug audits + safe repair. |
| `lib/resource-files.ts` | Published-file lookup, safe names, range parsing. |
| `lib/doc-classify.ts` | Detect subject/code/unit/type for Send/upload. |
| `lib/params.ts` | Search-param parsing for catalogue filters. |
| `lib/format.ts` | `slugify`, ordinals, public ids, formatting. |
| `lib/site.ts` | Site constants (name, URL, nav). |
| `lib/admin-nav.ts` | Client-safe admin navigation list. |

### 5.3 Admin

| File | Purpose |
| --- | --- |
| `lib/admin.ts` | Admin dashboard reads + `recordAudit`. |
| `lib/admin-write.ts` | Entity CRUD (`saveEntity`, `deleteEntity`). |
| `lib/admin-resources.ts` | Resource form save/delete. |
| `lib/admin-contributions.ts` | Contribution review/publish. |
| `lib/admin-types.ts` | Admin form field/type definitions. |

### 5.4 Auth, learners, AI quota

| File | Purpose |
| --- | --- |
| `lib/auth.ts` | Password hashing, sessions, `getCurrentUser`. |
| `lib/oauth.ts` | Google OAuth start/callback helpers. |
| `lib/learners.ts` | Profiles, bookmarks, events, history, names. |
| `lib/ai-quota.ts` | Per-learner AI quotas. |
| `lib/http.ts` | JSON helpers, origin guard, rate limit, admin guard. |
| `lib/storage.ts` | Public upload storage (local/R2), PDF upload validation. |
| `lib/chat-format.ts` | Normalise model Markdown output. |

### 5.5 Parrot and academic content

| File | Purpose |
| --- | --- |
| `lib/parrot-context.ts` | Resolve page URL → verified catalogue context. |
| `lib/parrot-pdf.ts` | Build Parrot answer PDFs. |
| `lib/academic/revision-content.ts` | Generate/persist revision sheets. |
| `lib/academic/revision-pdf.ts` | Render revision-sheet PDFs. |
| `lib/academic/aktu-sem3.ts` | Verified AKTU CSE sem-3 scheme data. |
| `lib/pdf/compress.ts` | Portable lossless compression. |
| `lib/pdf/document.ts` | Block-level PDF layout engine. |
| `lib/pdf/inline.ts` | Inline text/math/Greek rendering. |

### 5.6 Acquisition (`lib/acquisition/`)

| File | Purpose |
| --- | --- |
| `pipeline.ts` | 19-stage dispatcher; validation → publication; approve/reject/retry. |
| `discovery.ts` | Providers, crawlers, scoring, run execution, manual candidates. |
| `research.ts` | Source research agent, scoring, AI refinement, recommendations. |
| `queue.ts` | Lease/retry/state machine, runs, candidates, events. |
| `outcomes.ts` | Outcome vocabulary + `applyOutcome`. |
| `safety.ts` | SSRF, robots, redirects, size caps, probe. |
| `pdf.ts` | Inspect/repair/extract/compress/OCR availability. |
| `storage.ts` | Acquisition storage (local/R2), keys, signed URLs. |
| `drive.ts` | Google Drive URL parsing/download/errors. |
| `doctype.ts` | Evidence-only document classifier. |
| `ai.ts` | OpenAI-compatible chat client (streaming + JSON). |
| `naming.ts` | Deterministic filenames. |
| `commands.ts` | Free-text command parser. |
| `coverage.ts` | Coverage gaps/recommendations. |
| `copilot.ts` | Read tools + proposal/execute flow. |
| `providers.ts` | AI presets, search provider, health checks, redaction. |
| `env.ts` | `.env` loader for worker/scripts. |
| `store.ts` | Settings defaults/read/write, stats, audit. |
| `types.ts` | Stages/states/profiles/labels. |

---

## 6. `workers/`

| File | Purpose |
| --- | --- |
| `workers/acquisition/src/index.ts` | Queue consumers, workflow export, cron, fetch health. |
| `workers/acquisition/src/workflow.ts` | Durable `IngestionWorkflow` (R2, approval event). |
| `workers/acquisition/src/discovery.ts` | Worker-side discovery. |
| `workers/acquisition/src/container.ts` | PDF container service calls. |
| `workers/acquisition/src/types.ts` | Env/binding types. |
| `workers/acquisition/src/cloudflare-containers.d.ts` | Container type shims. |
| `workers/pdf-container/src/index.ts` | `PdfContainer` Durable Object. |
| `workers/web-entry.js` | OpenNext fetch + cron entry for the web Worker. |
| `workers/tsconfig.json` | Workers TS config. |

`containers/pdf/` — `Dockerfile`, `package.json`, `server.mjs` (Node PDF service used by the
container).

---

## 7. `db/`

| File | Purpose |
| --- | --- |
| `db/schema.sql` | 22 base tables. |
| `db/acquisition.sql` | 22 acquisition tables. |
| `db/d1/0001_baseline.sql` | D1 base schema. |
| `db/d1/0002_acquisition.sql` | D1 acquisition schema. |
| `db/d1/0003_remove_demo_academic_data.sql` | Remove demo rows. |
| `db/d1/0004_research_tables.sql` | Research/recommendation tables. |
| `db/d1/0005_revision_sheets.sql` | Revision sheets. |
| `db/d1/0006_catalogue_units.sql` | Unit/provenance columns + categories. |
| `db/d1/0007_learners.sql` | Learner tables. |
| `db/d1/0008_google_oauth.sql` | `google_sub`, ingestions. |
| `db/local-verification-seed.sql` | Local fixture. |
| `db/d1-data/` | **Generated, gitignored** (`d1:export` output: `data.sql`, `expected-counts.json`, `text/`). Never present in a fresh checkout. |
| `db/freeresources.db` | **Generated at runtime**, gitignored SQLite file. |

---

## 8. `scripts/`

| Script | Purpose |
| --- | --- |
| `worker.ts` | Long-lived queue worker + discovery scheduler. |
| `migrate.mjs` | Apply base schema (+ 2 columns). |
| `seed.mjs` | Reference metadata; `--with-fixtures` adds samples. |
| `seed-aktu-acquisition.mjs` | AKTU institution/curricula/source. |
| `seed-aktu-sem3.mjs` / `.ts` | AKTU CSE sem-3 scheme (D1). |
| `acquisition-e2e.mjs` | Full HTTP acquisition e2e. |
| `acquisition-acceptance.ts` | Offline outcome/state acceptance. |
| `admin-e2e.mjs` | Admin workflow e2e. |
| `acquisition-audit.ts` | Read-only PDF/data-quality audit. |
| `fix-aktu-data-quality.ts` | Evidence-backed corrections. |
| `reclassify-documents.ts` | Re-run classifier on staged docs. |
| `catalog-cleanup.mjs` | Shared audit/cleanup logic + tests. |
| `cleanup-sample-data.mjs` | CLI: audit/apply sample cleanup. |
| `reconcile-catalogue.mjs` | D1+R2 reconciliation via admin API. |
| `publish-pyq.mjs` | Publish verified PYQs to D1+R2. |
| `publish-generated.ts` | Publish self-made docs. |
| `r2-upload-library.mjs` | Backfill local PDFs → R2. |
| `build-d1-schema.mjs` | Generate D1 migrations from SQLite. |
| `d1-export.mjs` | Export SQLite → `db/d1-data/data.sql` (+ expected counts, extracted text). |
| `d1-verify.mjs` | Verify D1 vs SQLite export. |
| `data-aktu-export.mjs` | Build AKTU manifest. |
| `data-aktu-import.mjs` | Import manifest into D1. |
| `data-aktu-verify.mjs` | Validate manifest. |
| `build-worker.mjs` | OpenNext build wrapper (removes better-sqlite3). |
| `storage-check.ts` | Real storage put/get/dedupe/signed URL/delete. |
| `pdf-compress-check.ts` | Real compression measurements. |
| `pdf-sample.ts` | Generate sample PDFs. |
| `pdf.mjs` | Minimal sample PDF writer. |
| `pdf-pages.py` | Render PDF pages to images. |
| `ocr-pages.mjs` | OCR page images → text JSON. |
| `send-pipeline-check.ts` | Verify Send pipeline against a real PDF. |
| `rotate-ai-key.ts` | Rotate AI key safely. |
| `bulk-revision.sh` | Batch revision generation. |

---

## 9. `tests/`

| File | Covers |
| --- | --- |
| `tests/agent/commands.test.ts` | Command parser. |
| `tests/agent/providers.test.ts` | AI/search providers, redaction, health. |
| `tests/agent/research.test.ts` | Research scoring/merging. |
| `tests/agent/coverage.test.ts` | Coverage logic. |
| `tests/agent/doctype.test.ts` | Evidence classifier. |
| `tests/agent/acquisition-documents.test.ts` | Document/stage logic. |
| `tests/agent/catalog-cleanup.test.mjs` | Cleanup audit/apply. |
| `tests/agent/fixture-isolation.test.mjs` | Fixtures excluded from public data. |
| `tests/agent/helpers.ts` | Shared test helpers. |
| `tests/fixtures/sample-catalog.json` | Fixture catalogue. |
| `tests/fixtures/README.md` | Fixture notes. |

Run with `npm run test:agent`.

---

## 10. `data/`

| Path | Purpose |
| --- | --- |
| `data/aktu/manifest.json` | Real AKTU document metadata. |
| `data/pyq-manifest.json` | PYQ publication manifest. |
| `data/self-made/*.json` | Authored notes/sheets metadata. |
| `data/self-made/bcs303-unit1.md`, `unit2.md` | Authored content source. |

---

## 11. `docs/` (older, partly stale)

`ARCHITECTURE.md` (decision record, older phase), `CLOUDFLARE.md`, `DEPLOY-CLOUDFLARE.md`,
`CATALOG-CLEANUP.md`, `DEMO-DATA-REMOVAL.md`, `AKTU-AUDIT.md`, `aktu-audit.json`, evidence
images. Use for intent/history; verify against code.
