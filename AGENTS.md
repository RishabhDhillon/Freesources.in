# Repository agent guide

The complete, code-derived documentation for this repository lives in **`agent-docs/`**.

Start here:

1. [`agent-docs/AGENTS.md`](agent-docs/AGENTS.md) — rules, invariants, definition of done.
2. [`agent-docs/00-INDEX.md`](agent-docs/00-INDEX.md) — map, quick facts, known issues.
3. [`agent-docs/01-ARCHITECTURE.md`](agent-docs/01-ARCHITECTURE.md) — system architecture.
4. [`agent-docs/02-WORKING.md`](agent-docs/02-WORKING.md) — how every flow actually works.
5. [`agent-docs/03-ACQUISITION.md`](agent-docs/03-ACQUISITION.md) — scraping, crawlers, automation.
6. [`agent-docs/04-DATA-MODEL.md`](agent-docs/04-DATA-MODEL.md) — every table and migration.
7. [`agent-docs/05-API-REFERENCE.md`](agent-docs/05-API-REFERENCE.md) — every endpoint.
8. [`agent-docs/06-FILE-MAP.md`](agent-docs/06-FILE-MAP.md) — file-by-file.
9. [`agent-docs/07-DEV-GUIDE.md`](agent-docs/07-DEV-GUIDE.md) — setup, tests, recipes, pitfalls.
10. [`agent-docs/08-DEPLOYMENT.md`](agent-docs/08-DEPLOYMENT.md) — Docker/Render/Cloudflare.

Older `docs/ARCHITECTURE.md`, `docs/CLOUDFLARE.md`, `docs/DEPLOY-CLOUDFLARE.md` and
`ACQUISITION.md` are historical and partly stale. When they disagree with the code, the code
and `agent-docs/` win.

Key invariants (full list in `agent-docs/AGENTS.md`):

- Scraped documents are **never** published without human approval.
- The pipeline never bypasses logins, paywalls, robots.txt, or quotas.
- `awaiting_selection` and `awaiting_approval` are never leased by the worker.
- All outcome decisions go through `applyOutcome()`.
- All DB access goes through `lib/db.ts`; never import `better-sqlite3` in Worker code.
- Schema changes need `db/schema.sql`/`db/acquisition.sql` **and** a new `db/d1/000N_*.sql`.
