import dns from "node:dns/promises";
import net from "node:net";

/**
 * Network safety for autonomous fetching.
 *
 * Every URL is validated before it is used: scheme, embedded credentials, port,
 * literal addresses and DNS answers are all checked so a discovered link cannot
 * be turned into an SSRF probe of the local network or a cloud metadata service.
 * robots.txt is consulted for every host before a document is retrieved.
 */

export class FetchBlocked extends Error {
  constructor(message: string, readonly reason: string) {
    super(message);
  }
}

const MAX_REDIRECTS = 3;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BYTES = 40 * 1024 * 1024;

function allowLocal(): boolean {
  return process.env.ACQUISITION_ALLOW_LOCAL_FETCH === "1";
}

export function isPrivateAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const [a, b] = address.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(address)) {
    const lower = address.toLowerCase();
    if (lower === "::1" || lower === "::") return true;
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (lower.startsWith("fe80")) return true;
    const mapped = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
  }
  return false;
}

export async function assertFetchableUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchBlocked("That is not a valid URL.", "invalid_url");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new FetchBlocked("Only http and https sources are allowed.", "bad_scheme");
  }
  if (url.username || url.password) {
    throw new FetchBlocked("URLs with embedded credentials are not fetched.", "credentials_in_url");
  }
  const local = allowLocal();
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  if (!local && port !== 80 && port !== 443) {
    throw new FetchBlocked("Non-standard ports are not fetched.", "bad_port");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) {
    if (isPrivateAddress(host) && !local) {
      throw new FetchBlocked("Private network addresses are not fetched.", "private_address");
    }
    return url;
  }
  if (host === "localhost" && !local) {
    throw new FetchBlocked("Local hostnames are not fetched.", "private_address");
  }
  try {
    const answers = await dns.lookup(host, { all: true, verbatim: true });
    if (!local && answers.some((answer) => isPrivateAddress(answer.address))) {
      throw new FetchBlocked("That host resolves to a private address.", "private_address");
    }
  } catch (error) {
    if (error instanceof FetchBlocked) throw error;
    throw new FetchBlocked("That source host could not be resolved.", "dns_failure");
  }
  return url;
}

/* ------------------------------------------------------------------ robots */

type RobotsRules = { disallow: string[]; allow: string[]; crawlDelayMs: number; fetchedAt: number };
const robotsCache = new Map<string, RobotsRules>();
const ROBOTS_TTL_MS = 6 * 60 * 60 * 1000;

function rulesFrom(text: string, agent: string): RobotsRules {
  const groups: { agents: string[]; disallow: string[]; allow: string[]; crawlDelayMs: number }[] = [];
  let current: { agents: string[]; disallow: string[]; allow: string[]; crawlDelayMs: number } | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split("#")[0].trim();
    if (!line) continue;
    const [rawKey, ...rest] = line.split(":");
    const key = rawKey.trim().toLowerCase();
    const value = rest.join(":").trim();
    if (key === "user-agent") {
      if (!current || current.disallow.length || current.allow.length || current.crawlDelayMs) {
        current = { agents: [], disallow: [], allow: [], crawlDelayMs: 0 };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
    } else if (key === "disallow" && current) {
      if (value) current.disallow.push(value);
    } else if (key === "allow" && current) {
      if (value) current.allow.push(value);
    } else if (key === "crawl-delay" && current) {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds > 0) current.crawlDelayMs = Math.min(60_000, seconds * 1000);
    }
  }
  const wanted = agent.toLowerCase();
  // Most-specific matching group wins: an explicit User-agent beats `*`.
  const matching = groups.filter((group) => group.agents.includes(wanted));
  const fallback = groups.filter((group) => group.agents.includes("*"));
  const chosen = matching.length ? matching : fallback;
  return {
    disallow: chosen.flatMap((group) => group.disallow),
    allow: chosen.flatMap((group) => group.allow),
    crawlDelayMs: chosen.reduce((max, group) => Math.max(max, group.crawlDelayMs ?? 0), 0),
    fetchedAt: Date.now(),
  };
}

/** The site's declared Crawl-delay for our user agent, in milliseconds. */
export async function robotsCrawlDelayMs(target: URL): Promise<number> {
  try {
    const rules = await rulesFor(target);
    return rules.crawlDelayMs ?? 0;
  } catch {
    return 0;
  }
}

export const ACQUISITION_USER_AGENT = "FreeResourcesBot/1.0 (+https://freeresources.in/about)";

async function rulesFor(target: URL, fetchImpl: typeof fetch = fetch): Promise<RobotsRules & { source: "fetched" | "absent" | "unreachable" }> {
  const origin = target.origin;
  const cached = robotsCache.get(origin);
  if (cached && Date.now() - cached.fetchedAt < ROBOTS_TTL_MS) {
    return { ...cached, source: cached.disallow.length || cached.allow.length ? "fetched" : "absent" };
  }
  let rules: RobotsRules;
  let source: "fetched" | "absent" | "unreachable" = "absent";
  try {
    const robotsUrl = new URL("/robots.txt", origin);
    const response = await fetchImpl(robotsUrl, {
      headers: { "User-Agent": ACQUISITION_USER_AGENT },
      signal: AbortSignal.timeout(10_000),
      redirect: "follow",
    });
    if (response.ok) {
      const text = (await response.text()).slice(0, 200_000);
      rules = rulesFrom(text, "FreeResourcesBot");
      source = text.trim() ? "fetched" : "absent";
    } else if (response.status === 404 || response.status === 410) {
      rules = { disallow: [], allow: [], crawlDelayMs: 0, fetchedAt: Date.now() };
      source = "absent";
    } else {
      rules = { disallow: [], allow: [], crawlDelayMs: 0, fetchedAt: Date.now() };
      source = "unreachable";
    }
  } catch {
    rules = { disallow: [], allow: [], crawlDelayMs: 0, fetchedAt: Date.now() };
    source = "unreachable";
  }
  robotsCache.set(origin, rules);
  return { ...rules, source };
}

function pathAllowed(rules: Pick<RobotsRules, "allow" | "disallow">, target: URL): boolean {
  const targetPath = `${target.pathname}${target.search}`;
  const matches = (rule: string) => {
    const clean = rule.replace(/\*$/, "");
    return clean === "/" ? true : targetPath.startsWith(clean);
  };
  if (rules.allow.some(matches)) return true;
  return !rules.disallow.some(matches);
}

export async function robotsAllows(target: URL, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const rules = await rulesFor(target, fetchImpl);
  return pathAllowed(rules, target);
}

export type RobotsDecision = {
  allowed: boolean;
  status: "allowed" | "disallowed" | "not_fetched" | "unreachable";
  note: string;
  rule: string | null;
};

/** Detailed robots decision, used for source-policy transparency. */
export async function robotsDecision(target: URL): Promise<RobotsDecision> {
  const rules = await rulesFor(target);
  const allowed = pathAllowed(rules, target);
  if (allowed) {
    return {
      allowed: true,
      status: rules.source === "unreachable" ? "unreachable" : "allowed",
      note:
        rules.source === "unreachable"
          ? "robots.txt could not be read; the URL is treated as allowed for a single administrator-requested fetch."
          : "Nothing in robots.txt disallows this path.",
      rule: null,
    };
  }
  const targetPath = `${target.pathname}${target.search}`;
  const rule = rules.disallow.find((entry) => {
    const clean = entry.replace(/\*$/, "");
    return clean === "/" ? true : targetPath.startsWith(clean);
  });
  return {
    allowed: false,
    status: "disallowed",
    note: `robots.txt (User-agent: FreeResourcesBot) disallows ${rule ?? target.pathname}. Automated crawling stops here. A manual upload is still permitted: robots.txt constrains crawlers, not an administrator acting on their own request.`,
    rule: rule ?? null,
  };
}

/* ------------------------------------------------------------------- fetch */

export type FetchedDocument = {
  bytes: Buffer;
  finalUrl: string;
  contentType: string;
  pageUrl: string | null;
  /** Present when robots.txt disallowed the path but an administrator asked for it. */
  robotsWarning?: string;
};

/**
 * Which robots policy applies to a fetch.
 *
 * - `crawler`: autonomous discovery. A disallow is a hard stop.
 * - `admin`: a URL an administrator explicitly supplied. The disallow is still
 *   recorded and surfaced, but the administrator's own request is honoured;
 *   robots.txt is not a copyright or access-control mechanism.
 */
export type RobotsPolicy = "crawler" | "admin";

async function readCapped(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared && declared > maxBytes) {
    throw new FetchBlocked(`Document is larger than the ${Math.round(maxBytes / 1024 / 1024)} MB limit.`, "too_large");
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new FetchBlocked(`Document is larger than the ${Math.round(maxBytes / 1024 / 1024)} MB limit.`, "too_large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

/** Fetches a PDF with SSRF checks, robots respect, redirect limits and size caps. */
export async function fetchPdf(
  url: string,
  options: { maxBytes?: number; timeoutMs?: number; robotsPolicy?: RobotsPolicy } = {},
): Promise<FetchedDocument> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const robotsPolicy = options.robotsPolicy ?? "crawler";
  let current = await assertFetchableUrl(url);
  let robotsWarning: string | undefined;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!(await robotsAllows(current))) {
      if (robotsPolicy === "crawler") {
        throw new FetchBlocked(`robots.txt disallows ${current.pathname} on ${current.host}.`, "robots_disallowed");
      }
      robotsWarning = `robots.txt disallows ${current.host}${current.pathname}; fetched because an administrator supplied this URL. Use a manual upload if the publisher objects.`;
    }
    const response = await fetch(current, {
      redirect: "manual",
      headers: { "User-Agent": ACQUISITION_USER_AGENT, Accept: "application/pdf,*/*;q=0.5" },
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new FetchBlocked("The source redirected without a location.", "bad_redirect");
      current = await assertFetchableUrl(new URL(location, current).toString());
      continue;
    }
    if (!response.ok) {
      throw new FetchBlocked(`The source answered with HTTP ${response.status}.`, `http_${response.status}`);
    }

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    const bytes = await readCapped(response, maxBytes);
    const looksPdf = bytes.subarray(0, 5).toString("latin1") === "%PDF-";
    if (contentType.includes("text/html") || (!looksPdf && contentType.includes("text/"))) {
      throw new FetchBlocked("The source returned a web page, not a PDF.", "not_pdf");
    }
    if (!looksPdf) {
      throw new FetchBlocked("The downloaded file is not a PDF.", "not_pdf");
    }
    return { bytes, finalUrl: current.toString(), contentType: "application/pdf", pageUrl: null, robotsWarning };
  }

  throw new FetchBlocked("Too many redirects.", "too_many_redirects");
}

/**
 * Fetches an HTML page with the same gates as `fetchPdf`.
 *
 * Used by hub harvest and (Phase 3) the focused crawler. Every redirect hop is
 * re-validated with `assertFetchableUrl`, robots.txt is consulted per hop, the
 * body is size-capped while streaming, and a non-HTML answer is rejected.
 */
export type FetchedHtml = {
  html: string;
  finalUrl: string;
  contentType: string;
  robotsWarning?: string;
  /** Validators, so the next crawl can ask for an unchanged 304. */
  etag?: string;
  lastModified?: string;
};

export async function fetchHtml(
  url: string,
  options: {
    maxBytes?: number;
    timeoutMs?: number;
    robotsPolicy?: RobotsPolicy;
    /** Injection point for tests; production always uses global fetch. */
    fetchImpl?: typeof fetch;
    headers?: Record<string, string>;
  } = {},
): Promise<FetchedHtml> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxBytes = options.maxBytes ?? 1_500_000;
  const robotsPolicy = options.robotsPolicy ?? "crawler";
  let current = await assertFetchableUrl(url);
  let robotsWarning: string | undefined;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!(await robotsAllows(current))) {
      if (robotsPolicy === "crawler") {
        throw new FetchBlocked(`robots.txt disallows ${current.pathname} on ${current.host}.`, "robots_disallowed");
      }
      robotsWarning = `robots.txt disallows ${current.host}${current.pathname}; fetched because an administrator supplied this URL.`;
    }
    const response = await fetchImpl(current, {
      redirect: "manual",
      headers: {
        "User-Agent": ACQUISITION_USER_AGENT,
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
        ...(options.headers ?? {}),
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new FetchBlocked("The source redirected without a location.", "bad_redirect");
      current = await assertFetchableUrl(new URL(location, current).toString());
      continue;
    }
    if (!response.ok) {
      throw new FetchBlocked(`The source answered with HTTP ${response.status}.`, `http_${response.status}`);
    }

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    const bytes = await readCapped(response, maxBytes);
    if (contentType && !contentType.includes("html") && !contentType.startsWith("text/")) {
      throw new FetchBlocked("The source returned a document, not a web page.", "not_html");
    }
    const etag = response.headers.get("etag") ?? undefined;
    const lastModified = response.headers.get("last-modified") ?? undefined;
    return {
      html: bytes.toString("utf8"),
      finalUrl: current.toString(),
      contentType: contentType || "text/html",
      robotsWarning,
      ...(etag ? { etag } : {}),
      ...(lastModified ? { lastModified } : {}),
    };
  }

  throw new FetchBlocked("Too many redirects.", "too_many_redirects");
}

/* ------------------------------------------------------------------- probe */

export type UrlProbe = {
  url: string;
  finalUrl: string | null;
  reachable: boolean;
  httpStatus: number | null;
  contentType: string | null;
  fileType: "pdf" | "html" | "other" | "unknown";
  sizeBytes: number | null;
  authRequired: boolean;
  robots: RobotsDecision | null;
  canDownload: boolean;
  reason: string | null;
  error: string | null;
  recoveryActions: string[];
};

function classifyContentType(contentType: string | null, head: Buffer | null): UrlProbe["fileType"] {
  const type = (contentType ?? "").toLowerCase();
  const looksPdf = head ? head.subarray(0, 1024).toString("latin1").includes("%PDF-") : false;
  if (looksPdf || type.includes("application/pdf")) return "pdf";
  if (type.includes("text/html") || type.includes("application/xhtml")) return "html";
  if (!type && !head) return "unknown";
  return "other";
}

function probeRecovery(probe: Omit<UrlProbe, "recoveryActions">): string[] {
  const actions: string[] = [];
  if (!probe.robots?.allowed) {
    actions.push("robots.txt disallows automated collection; upload the file manually to keep attribution to the publisher.");
  }
  if (probe.authRequired) {
    actions.push("The source requires a session. Sign in, use the publisher's own download button, then upload the file manually. Credentials are never bypassed.");
  }
  if (probe.fileType === "html") {
    actions.push("The URL is a web page. Open it, find the PDF link, and use that direct link instead.");
  }
  if (probe.httpStatus === 404 || probe.httpStatus === 410) {
    actions.push("The file no longer exists at this URL. Search the publisher's site for its current location or upload a copy manually.");
  }
  if (probe.httpStatus === 429) {
    actions.push("The source is rate-limiting requests. Wait before retrying; do not increase the request rate.");
  }
  if (probe.reachable && probe.fileType === "pdf" && probe.canDownload) {
    actions.push("The URL is fetchable; queue it for automated download.");
  }
  if (!actions.length) actions.push("Retry later, or import the file manually if the source stays unreachable.");
  return actions;
}

/**
 * Reports whether a URL can be acquired and *why*, without downloading the whole
 * document. Used by the admin "check URL" action and recorded as source policy.
 *
 * A HEAD request is tried first; servers that reject HEAD are probed with a
 * one-kilobyte ranged GET. Neither path bypasses authentication.
 */
export async function probeUrl(url: string, options: { robotsPolicy?: RobotsPolicy } = {}): Promise<UrlProbe> {
  let target: URL;
  try {
    target = await assertFetchableUrl(url);
  } catch (error) {
    const fetched = error instanceof FetchBlocked ? error : null;
    const base = {
      url,
      finalUrl: null,
      reachable: false,
      httpStatus: null,
      contentType: null,
      fileType: "unknown" as const,
      sizeBytes: null,
      authRequired: false,
      robots: null,
      canDownload: false,
      reason: fetched?.reason ?? "invalid_url",
      error: fetched?.message ?? "That URL cannot be fetched.",
    };
    return { ...base, recoveryActions: probeRecovery(base) };
  }

  const robots = await robotsDecision(target);
  const policy = options.robotsPolicy ?? "admin";
  const robotsBlocks = !robots.allowed && policy === "crawler";

  const attempt = async (method: "HEAD" | "GET"): Promise<Response | null> => {
    try {
      return await fetch(target, {
        method,
        redirect: "follow",
        headers: {
          "User-Agent": ACQUISITION_USER_AGENT,
          Accept: "application/pdf,text/html;q=0.8,*/*;q=0.5",
          ...(method === "GET" ? { Range: "bytes=0-1023" } : {}),
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      return null;
    }
  };

  let response = await attempt("HEAD");
  let usedGet = false;
  if (!response || response.status === 405 || response.status === 501 || response.status === 403) {
    response = await attempt("GET");
    usedGet = true;
  }

  if (!response) {
    const base = {
      url,
      finalUrl: null,
      reachable: false,
      httpStatus: null,
      contentType: null,
      fileType: "unknown" as const,
      sizeBytes: null,
      authRequired: false,
      robots,
      canDownload: false,
      reason: "network_error",
      error: "The source could not be reached (DNS, TLS or timeout).",
    };
    return { ...base, recoveryActions: probeRecovery(base) };
  }

  const contentType = response.headers.get("content-type");
  const declared = Number(response.headers.get("content-length") ?? 0);
  const contentRange = response.headers.get("content-range");
  const rangedTotal = contentRange?.match(/\/(\d+)$/)?.[1];
  let head: Buffer | null = null;
  if (usedGet && response.ok) {
    head = Buffer.from(await response.arrayBuffer().catch(() => new ArrayBuffer(0)));
  } else {
    await response.body?.cancel().catch(() => undefined);
  }

  const httpStatus = response.status;
  const authRequired = httpStatus === 401 || httpStatus === 403;
  const fileType = classifyContentType(contentType, head);
  const canDownload = response.ok && !authRequired && fileType === "pdf" && !robotsBlocks;
  const sizeBytes = rangedTotal ? Number(rangedTotal) : declared || head?.byteLength || null;

  let reason: string | null = null;
  if (robotsBlocks) reason = "robots_disallowed";
  else if (authRequired) reason = "auth_required";
  else if (httpStatus === 404 || httpStatus === 410) reason = "not_found";
  else if (httpStatus === 429) reason = "rate_limited";
  else if (!response.ok) reason = `http_${httpStatus}`;
  else if (fileType === "html") reason = "html_page";
  else if (fileType !== "pdf") reason = "not_pdf";

  const base = {
    url,
    finalUrl: response.url || target.toString(),
    reachable: response.ok || authRequired,
    httpStatus,
    contentType,
    fileType,
    sizeBytes,
    authRequired,
    robots,
    canDownload,
    reason,
    error: canDownload
      ? null
      : robotsBlocks
        ? robots.note
        : authRequired
          ? `The source answered with HTTP ${httpStatus}; it requires an authorized session.`
          : !response.ok
            ? `The source answered with HTTP ${httpStatus}.`
            : fileType === "html"
              ? "The URL serves a web page, not a PDF."
              : "The URL does not serve a PDF.",
  };
  return { ...base, recoveryActions: probeRecovery(base) };
}
