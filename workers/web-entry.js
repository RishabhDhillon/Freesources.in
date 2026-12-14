/**
 * Entry point for the site Worker.
 *
 * `wrangler.web.jsonc` points `main` here instead of at `.open-next/worker.js`
 * so the same deployed Worker can add two things around the OpenNext handler:
 *
 * 1. A short edge cache for public, cookie-less page views. It uses the Worker
 *    Cache API (`caches.default`), which is part of the existing Workers
 *    runtime: no KV, no R2, no extra service, no extra charge.
 *
 *    Safety: a request that carries any cookie or an Authorization header is
 *    never read from or written to the cache, so a signed-in student's page (and
 *    its name in the header) can never be stored and served to someone else.
 *    Only 200 responses with an HTML or XML body are stored, and only for the
 *    explicit public route list below. The TTL is five minutes, so a newly
 *    published file appears without an explicit purge.
 *
 *    The cache stores an openNext response for a URL, not a Next.js render. A
 *    cache hit still runs this Worker and the cache lookup; it only skips the
 *    Next.js render and its database reads.
 *
 *    Cache keys are canonical. Only the query parameters a public route really
 *    reads are kept, each one once, in a fixed order, and only when its value
 *    is well formed and in range. A request that carries any other parameter
 *    (`/resources?random=123`) is served straight from Next.js and is never
 *    stored, so a crawler cannot fill the cache with unlimited variants. A
 *    free-text search (`q`) is never cached: it varies without limit, and the
 *    search page records analytics while it renders.
 *
 *    `/learners` is deliberately NOT in the list. It lists real student display
 *    names that a student can hide at any time, so it must never be served from
 *    a copy that is up to five minutes old.
 *
 * 2. A refusal for the AI crawlers that repeatedly re-rendered the same pages
 *    with no student traffic in return. This happens before any rendering, so
 *    those requests cost no database reads. Search engines are not affected.
 *
 * The optional Cron Trigger handler is kept but `wrangler.web.jsonc` no longer
 * schedules it. Re-add `"crons": ["* /15 * * * *"]` (without the space) to the
 * triggers block if automatic revision-sheet generation is enabled again.
 *
 * The cron handler does not re-implement the pipeline. It calls the app's own
 * `/api/admin/acquisition/tick` route in-process through the OpenNext fetch
 * handler, so the scheduled work uses exactly the same code path (and the same
 * D1/R2/AI bindings) as the admin UI. In-process means no network subrequest,
 * so there is no same-zone loop.
 *
 * If `ACQUISITION_TICK_TOKEN` is not set the tick is skipped with a log line
 * rather than failing the cron.
 */

import openNext from "../.open-next/worker.js";

export * from "../.open-next/worker.js";

/** Five minutes: enough to collapse bot and repeat traffic, short enough to be fresh. */
const CACHE_TTL_SECONDS = 300;

/** AI crawlers seen in the analytics. Each one fetched pages without a reader. */
const AI_CRAWLERS = [
  /reflectionbot/i,
  /claudebot/i,
  /claude-web/i,
  /gptbot/i,
  /chatgpt-user/i,
  /oai-searchbot/i,
  /ccbot/i,
  /bytespider/i,
  /perplexitybot/i,
  /amazonbot/i,
  /applebot-extended/i,
  /meta-externalagent/i,
  /google-extended/i,
  /cohere-ai/i,
  /diffbot/i,
];

/** Public pages that are identical for every visitor. */
const PUBLIC_EXACT = new Set([
  "/",
  "/about",
  "/advertise",
  "/aktu-semester-3",
  "/blog",
  "/community",
  "/contact",
  "/courses",
  "/disclaimer",
  "/dmca",
  "/faq",
  "/notes",
  "/privacy",
  "/pyqs",
  "/resources",
  "/revision",
  "/robots.txt",
  "/sitemap.xml",
  "/syllabus",
  "/terms",
  "/universities",
]);

const PUBLIC_PREFIXES = [
  "/universities/",
  "/courses/",
  "/subjects/",
  "/notes/",
  "/pyqs/",
  "/syllabus/",
];

function isPublicPath(pathname) {
  if (PUBLIC_EXACT.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * The query parameters each public route actually reads, taken from the page
 * code (`lib/params.ts`, `app/search`, `app/universities`). A parameter that is
 * missing from these lists never creates a cache entry.
 *
 * `q` is intentionally absent everywhere: free text has no bounded set of
 * values, and `/search` writes analytics while it renders.
 */
const RESOURCE_FILTER_PARAMS = [
  "university",
  "college",
  "programme",
  "branch",
  "semester",
  "subject",
  "category",
  "group",
  "session",
  "format",
  "sort",
  "page",
];

const ROUTE_PARAMS = new Map([
  ["/resources", RESOURCE_FILTER_PARAMS],
  ["/notes", RESOURCE_FILTER_PARAMS],
  ["/pyqs", RESOURCE_FILTER_PARAMS],
  ["/syllabus", RESOURCE_FILTER_PARAMS],
  // /search reads only `page`; its `q` is handled above.
  ["/search", ["page"]],
  // /universities filters its list by state and type.
  ["/universities", ["state", "type"]],
]);

/** Prefix routes whose detail pages read a few parameters. */
const PREFIX_PARAMS = [
  ["/universities/", ["programme", "branch", "year"]],
  ["/courses/", []],
  ["/subjects/", []],
  ["/notes/", []],
  ["/pyqs/", []],
  ["/syllabus/", []],
];

/** A filter value as the site writes it: a slug, or a state name such as "Uttar Pradesh". */
const VALUE_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} ._&'(),-]{0,63}$/u;

/** Bounded numeric parameters, matching the limits the pages clamp to. */
const NUMBER_RANGES = new Map([
  ["page", [1, 100]],
  ["semester", [1, 8]],
  ["year", [1, 4]],
]);

/** `orderBy()` in lib/queries.ts handles these and falls back to recent. */
const SORT_VALUES = new Set(["recent", "downloads", "title", "views"]);

function allowedParams(pathname) {
  const exact = ROUTE_PARAMS.get(pathname);
  if (exact) return exact;
  const prefix = PREFIX_PARAMS.find(([start]) => pathname.startsWith(start));
  return prefix ? prefix[1] : [];
}

/**
 * Build one stable query string for a public path, or return null when the
 * request must not be cached at all.
 */
function canonicalQuery(pathname, searchParams) {
  const allowed = allowedParams(pathname);
  const seen = new Map();
  for (const [name, value] of searchParams.entries()) {
    if (!allowed.includes(name)) return null;
    if (seen.has(name)) return null; // repeated parameter: ambiguous, so skip
    if (!VALUE_PATTERN.test(value)) return null;
    const range = NUMBER_RANGES.get(name);
    if (range) {
      const number = Number(value);
      if (!Number.isInteger(number) || number < range[0] || number > range[1]) return null;
    }
    if (name === "sort" && !SORT_VALUES.has(value)) return null;
    seen.set(name, value);
  }
  const names = [...seen.keys()].sort();
  const query = names.map((name) => `${name}=${encodeURIComponent(seen.get(name))}`).join("&");
  return query ? `?${query}` : "";
}

function isAiCrawler(userAgent) {
  if (!userAgent) return false;
  return AI_CRAWLERS.some((pattern) => pattern.test(userAgent));
}

function isCacheableRequest(request) {
  if (request.method !== "GET") return false;
  // Any cookie means a personalised render (session, learner, previews).
  if (request.headers.get("cookie")) return false;
  // A caller that authenticates with a header must never share an entry either.
  if (request.headers.get("authorization")) return false;
  // React Server Component / prefetch payloads are not full page renders.
  if (
    request.headers.get("rsc") ||
    request.headers.get("next-router-prefetch") ||
    request.headers.get("next-router-segment-prefetch")
  ) {
    return false;
  }
  const url = new URL(request.url);
  if (url.searchParams.has("_rsc")) return false;
  if (!isPublicPath(url.pathname)) return false;
  return canonicalQuery(url.pathname, url.searchParams) !== null;
}

/** One stable cache entry per path and filter set, or null to bypass. */
function cacheKey(request) {
  const url = new URL(request.url);
  const query = canonicalQuery(url.pathname, url.searchParams);
  if (query === null) return null;
  return new Request(`${url.origin}${url.pathname}${query}`, { method: "GET" });
}

function isStorable(response) {
  if (response.status !== 200 || !response.body) return false;
  if (response.headers.has("set-cookie")) return false;
  const type = response.headers.get("content-type") || "";
  // HTML and XML pages, plus the plain-text robots file. Only allowlisted
  // public routes reach this function, so no other text body can be stored.
  return (
    type.includes("text/html") ||
    type.includes("application/xml") ||
    type.includes("text/plain")
  );
}

async function servePublicPage(request, key, env, ctx) {
  const cache = caches.default;

  const cached = await cache.match(key);
  if (cached) {
    const headers = new Headers(cached.headers);
    // The stored entry keeps its five-minute TTL; the visitor is asked to
    // revalidate, so a browser never keeps a copy of its own.
    headers.set("cache-control", "public, max-age=0, must-revalidate");
    headers.set("x-oknotes-edge", "hit");
    return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers });
  }

  const response = await openNext.fetch(request, env, ctx);
  if (!isStorable(response)) return response;

  const headers = new Headers(response.headers);
  headers.delete("set-cookie");
  headers.delete("vary");
  // The visitor's copy is never cached by the browser or by an outer CDN, so
  // every request still reaches this Worker and its cookie check.
  headers.set("cache-control", "public, max-age=0, must-revalidate");
  headers.set("x-oknotes-edge", "miss");

  // The stored copy carries the five-minute TTL. It is a separate header set,
  // so the `max-age` above is what leaves this Worker, and the TTL only decides
  // how long the Cache API keeps the entry.
  const storedHeaders = new Headers(headers);
  storedHeaders.set("cache-control", `public, max-age=${CACHE_TTL_SECONDS}`);
  storedHeaders.delete("x-oknotes-edge");

  const copy = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
  ctx.waitUntil(
    cache
      .put(key, new Response(copy.clone().body, { status: response.status, statusText: response.statusText, headers: storedHeaders }))
      .catch((error) => {
        console.error("[cache] could not store the page:", error && error.message);
      }),
  );
  return copy;
}

export default {
  fetch(request, env, ctx) {
    if (request.method === "GET" || request.method === "HEAD") {
      if (isAiCrawler(request.headers.get("user-agent"))) {
        return new Response("Automated AI crawling is not permitted on OKNotes.\n", {
          status: 403,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "cache-control": "no-store",
          },
        });
      }
    }

    if (typeof caches === "undefined" || !caches.default || !isCacheableRequest(request)) {
      return openNext.fetch(request, env, ctx);
    }

    // An unexpected or malformed parameter means the response is not a
    // documented public page: serve it, but keep it out of the cache.
    const key = cacheKey(request);
    if (!key) return openNext.fetch(request, env, ctx);

    return servePublicPage(request, key, env, ctx);
  },

  async scheduled(controller, env, ctx) {
    const token = env.ACQUISITION_TICK_TOKEN || "";
    if (!token) {
      console.warn("[cron] ACQUISITION_TICK_TOKEN is not set; autonomous tick skipped.");
      return;
    }

    const origin = env.NEXT_PUBLIC_SITE_URL || "https://oknotes.in";
    let request;
    try {
      request = new Request(`${origin}/api/admin/acquisition/tick`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-acquisition-tick": token },
        body: JSON.stringify({ cron: controller.cron, scheduledTime: controller.scheduledTime }),
      });
    } catch (error) {
      console.error("[cron] could not build tick request:", error && error.message);
      return;
    }

    try {
      const response = await openNext.fetch(request, env, ctx);
      const body = await response.text();
      console.log(`[cron] tick ${response.status} cron=${controller.cron} ${body.slice(0, 600)}`);
    } catch (error) {
      console.error("[cron] tick failed:", error && error.message);
    }
  },
};
