# Deploying the site to Cloudflare Workers

The Next.js site now runs on Cloudflare: the pages are served by a Worker built
with `@opennextjs/cloudflare`, reading **D1** and storing PDFs in **R2**. The
Node runtime (local development, scripts, the acquisition worker) still uses
SQLite on disk through the same async port in `lib/db.ts`.

Everything below was verified locally with `wrangler dev --local` (real D1
migrations, real data import, real R2 objects). The only steps that need your
Cloudflare account are the resource creation and the deploy.

---

## 1. What changed in the code

| Before | After |
|---|---|
| `lib/db.ts` synchronous `better-sqlite3` | async port: `one`/`all`/`run`/`batch` return promises; driver chosen per runtime |
| `lib/queries.ts`, `lib/admin*.ts`, `lib/auth.ts` | `async`/`await` throughout (mechanical; SQL unchanged) |
| `lib/storage.ts` wrote to `storage/uploads` | R2 binding `FILES` on Workers, filesystem on Node |
| `lib/d1-hydrate.ts` copied D1 into `/tmp` | deleted — D1 is the database on Workers |
| `instrumentation.ts` hydrated rows | bootstraps the administrator for whichever driver is active |

Two files are Worker-specific:
`open-next.config.ts` (OpenNext config) and `wrangler.web.jsonc` (the site
Worker, with `DB` and `FILES` bindings). They are separate from
`wrangler.jsonc` (acquisition worker) and `wrangler.pdf.jsonc` (PDF container).

---

## 2. Build

```bash
npm run cf:build:web     # next build, then OpenNext packaging
```

`scripts/build-worker.mjs` runs both stages and removes the native
`better-sqlite3` addon if Next ever traces it (it must not reach workerd).

---

## 3. Create the resources (once, in your account)

```bash
npx wrangler login

npx wrangler d1 create freeresources-production
#   → copy the database_id into wrangler.web.jsonc (d1_databases[0].database_id)

npx wrangler r2 bucket create freeresources-files
```

Your `wrangler.web.jsonc` must contain the real id before deploying; it ships
with `REPLACE_WITH_WEB_D1_ID`.

---

## 4. Load the schema and the catalogue

```bash
# schema (0001 baseline, 0002 acquisition, 0003 demo-data removal)
npx wrangler d1 migrations apply freeresources-production --remote --config wrangler.web.jsonc

# rows exported from the local SQLite database
npx wrangler d1 execute freeresources-production --remote \
  --file=db/d1-data/data.sql --config wrangler.web.jsonc

# the PDFs themselves (resource_files.storage_key is the R2 object key)
node scripts/r2-upload-library.mjs --remote
```

Uploads made through the admin portal after deployment go straight to R2.

---

## 5. Administrator credentials

The D1 import already carries the existing administrators. To rotate or add one
deliberately, set secrets before the first request:

```bash
npx wrangler secret put ADMIN_EMAIL --config wrangler.web.jsonc
npx wrangler secret put ADMIN_PASSWORD --config wrangler.web.jsonc   # 12+ chars
```

Bootstrap only runs when no admin exists, and production refuses the documented
development password.

---

## 6. Deploy

```bash
npm run cf:build:web
npx wrangler deploy --config wrangler.web.jsonc
```

The Worker name is `freeresources-web`; it is reachable at
`https://freeresources-web.<subdomain>.workers.dev`.
The production hostname is `https://oknotes.in`; `www.oknotes.in` redirects to
the apex hostname. Keep these hostnames and `NEXT_PUBLIC_SITE_URL` in
`wrangler.web.jsonc` aligned when deploying. The `www` redirect is handled by
the Next.js app; Cloudflare DNS and zone settings remain managed separately.
The app also serves `robots.txt` and a D1-backed `sitemap.xml` from the
canonical hostname.

Verify, in this order:

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://<worker-url>/          # 200
curl -s -o /dev/null -w "%{http_code}\n" https://<worker-url>/login     # 200
curl -s -X POST https://<worker-url>/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@freeresources.in","password":"…"}'                 # 200 + cookie
```

A 200 on `/` is not enough on its own: check that a university name appears in
the HTML (that proves D1 answered) and that a PDF downloads from
`/api/download/<fileId>` (that proves R2 is bound).

---

## 7. Costs

Free plan covers this deployment: Workers request limits, D1 (5 GB, well under
the metadata size here) and R2 (10 GB; egress to the internet is free). Queues,
Workflows and Containers — used only by the acquisition worker in
`wrangler.jsonc` — need the paid plan and are not required for the site.

---

## 8. Local verification (what was actually tested)

Run against a local D1 + R2 (`.wrangler/state`), no account needed:

```bash
npx wrangler d1 migrations apply freeresources-production --local --config wrangler.web.jsonc
npx wrangler d1 execute freeresources-production --local --file=db/d1-data/data.sql --config wrangler.web.jsonc
node scripts/r2-upload-library.mjs --local
npm run cf:build:web
npm run cf:dev:web      # http://127.0.0.1:8788
```

Results: `/`, `/universities`, `/resources`, `/pyqs`, `/login` → 200 with real
catalogue rows; `/dashboard` → 307 to `/login`; admin login → 200 + session
cookie; `/admin` and `/admin/resources` → 200; admin resource upload → 201 with
the object stored in R2; `/api/download/<id>` → 200 `application/pdf`;
`/api/preview/<id>` with `Range` → 206. Deleting the resource removed the row.

Not tested: the deployment itself, custom domains, and traffic beyond one
concurrent client.
