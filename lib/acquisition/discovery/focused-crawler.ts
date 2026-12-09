/**
 * Best-first focused crawler (Crawler v2, Phase 3).
 *
 * Replaces the breadth-first walk inside `OfficialIndexProvider` when
 * `focused_crawler_enabled=1`. It keeps the same hard limits (80 pages, depth 2,
 * 40 PDFs) unless the source row overrides them, and adds:
 *
 * - `link_score` ordering instead of FIFO;
 * - harvest-rate pruning: 15 pages without a relevant PDF prune that path;
 * - trap guards: calendar paths, `page` parameters above 50, more than three
 *   URLs of the same shape, repeated path segments;
 * - a per-host token bucket and the site's `Crawl-delay`, whichever is longer;
 * - exponential backoff with jitter on 429/503;
 * - conditional GET with `If-None-Match` and `If-Modified-Since`.
 *
 * Every request goes through `fetchHtml()`, which applies the SSRF check on
 * every redirect hop, robots.txt, the size cap and the timeout.
 */
import { FetchBlocked, fetchHtml, robotsCrawlDelayMs } from "../safety";

export type FocusedLimits = { maxPages: number; maxDepth: number; maxPdfs: number; baseDelayMs: number };

export const DEFAULT_FOCUSED_LIMITS: FocusedLimits = {
  maxPages: 80,
  maxDepth: 2,
  maxPdfs: 40,
  baseDelayMs: 700,
};

export type FoundPdf = { url: string; anchorText: string; parentTitle: string; parentUrl: string };

export type FocusedResult = {
  pdfs: FoundPdf[];
  pages: number;
  pruned: string[];
  errors: string[];
};

export function linkScore(input: {
  anchorMatch: number;
  urlTokens: number;
  parentPageScore: number;
  domainYield: number;
  depth: number;
}): number {
  const depthDecay = Math.max(0, 1 - input.depth * 0.25);
  const score =
    0.35 * clamp(input.anchorMatch) +
    0.25 * clamp(input.urlTokens) +
    0.15 * clamp(input.parentPageScore) +
    0.15 * clamp(input.domainYield) +
    0.1 * depthDecay;
  return Math.round(score * 1000) / 1000;
}

function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function extractAnchors(html: string, base: string): { url: string; text: string }[] {
  const found: { url: string; text: string }[] = [];
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const hrefMatch = match[1].match(/href\s*=\s*["']([^"'#]+)["']/i);
    if (!hrefMatch) continue;
    const raw = hrefMatch[1].trim();
    if (!raw || /^(mailto:|javascript:|tel:|data:)/i.test(raw)) continue;
    try {
      const resolved = new URL(raw.replace(/&amp;/g, "&"), base);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
      resolved.hash = "";
      const text = match[2]
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 200);
      found.push({ url: resolved.toString(), text });
    } catch {
      // Malformed link.
    }
  }
  return found;
}

/** Calendar-style paths and pagination traps. */
export function looksLikeTrap(url: string): boolean {
  const parsed = (() => {
    try {
      return new URL(url);
    } catch {
      return null;
    }
  })();
  if (!parsed) return true;
  const path = parsed.pathname.toLowerCase();
  if (/\/(19|20)\d{2}\/\d{1,2}\/\d{1,2}\//.test(path)) return true;
  if (/\/(calendar|events|gallery|news|press|tender)/.test(path)) return true;
  if (/\/(19|20)\d{2}\/(0[1-9]|1[0-2])\/?$/.test(path)) return true;
  for (const [key, value] of parsed.searchParams.entries()) {
    if (/^(page|p|start|offset)$/i.test(key) && Number(value) > 50) return true;
    if (/^(month|year|date)$/i.test(key)) return true;
  }
  const segments = path.split("/").filter(Boolean);
  for (let index = 1; index < segments.length; index += 1) {
    if (segments[index] === segments[index - 1]) return true;
  }
  return false;
}

/** Per-shape cap and pruning memory for one crawl. */
export class TrapGuard {
  private readonly shapes = new Map<string, number>();
  private readonly pruned: string[] = [];

  constructor(private readonly perShape = 3) {}

  shapeOf(url: string): string {
    try {
      const parsed = new URL(url);
      return parsed.pathname.replace(/\d+/g, "#");
    } catch {
      return url;
    }
  }

  allows(url: string): boolean {
    if (this.pruned.some((prefix) => url.startsWith(prefix))) return false;
    if (looksLikeTrap(url)) return false;
    const shape = this.shapeOf(url);
    const used = this.shapes.get(shape) ?? 0;
    if (used >= this.perShape) return false;
    this.shapes.set(shape, used + 1);
    return true;
  }

  prunePrefix(prefix: string): void {
    if (!prefix || this.pruned.includes(prefix)) return;
    this.pruned.push(prefix);
  }

  get prunedPrefixes(): string[] {
    return [...this.pruned];
  }
}

/** Minimum interval per host; `take()` sleeps until the host may be hit. */
export class TokenBucket {
  private readonly nextAt = new Map<string, number>();

  async take(host: string, delayMs: number): Promise<void> {
    const now = Date.now();
    const earliest = this.nextAt.get(host) ?? now;
    const wait = Math.max(0, earliest - now);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    this.nextAt.set(host, Date.now() + delayMs);
  }
}

function jitter(ms: number): number {
  return Math.round(ms * (0.5 + Math.random() * 0.5));
}

export type CrawlOptions = {
  domain: string;
  startUrl: string;
  /** Accepts a document URL (profile-aware filter owned by the caller). */
  accept: (url: string) => boolean;
  anchorRelevance: (anchor: string, parentTitle: string) => number;
  urlRelevance: (url: string) => number;
  limits?: Partial<FocusedLimits>;
  domainYield?: number;
  fetchImpl?: typeof fetch;
  /**
   * Optional SPA fallback. Called for a page with fewer than three anchors; it
   * returns extra document URLs (the caller owns the browser, the budget and
   * the safety gates). A failure returns an empty list, never throws.
   */
  headless?: (input: { url: string; html: string; anchorCount: number; pageTitle: string }) => Promise<string[]>;
};

type QueueEntry = {
  url: string;
  depth: number;
  score: number;
  anchor: string;
  parentTitle: string;
  parentUrl: string;
};

export async function crawlFocused(options: CrawlOptions): Promise<FocusedResult> {
  const limits: FocusedLimits = { ...DEFAULT_FOCUSED_LIMITS, ...(options.limits ?? {}) };
  const bare = options.domain.replace(/^www\./, "").toLowerCase();
  const guard = new TrapGuard();
  const bucket = new TokenBucket();
  const visited = new Set<string>();
  const cache = new Map<string, { etag?: string; lastModified?: string }>();
  const pdfs = new Map<string, FoundPdf>();
  const errors: string[] = [];
  let pages = 0;
  let zeroStreak = 0;

  const queue: QueueEntry[] = [
    { url: options.startUrl, depth: 0, score: 1, anchor: "", parentTitle: "", parentUrl: "" },
  ];

  while (queue.length && pages < limits.maxPages && pdfs.size < limits.maxPdfs) {
    queue.sort((a, b) => b.score - a.score);
    const entry = queue.shift()!;
    if (visited.has(entry.url)) continue;
    visited.add(entry.url);

    let target: URL;
    try {
      target = new URL(entry.url);
    } catch {
      continue;
    }
    if (!target.hostname.toLowerCase().endsWith(bare)) continue;
    if (entry.depth > 0 && !guard.allows(entry.url)) continue;

    const delay = Math.max(limits.baseDelayMs, await robotsCrawlDelayMs(target));
    await bucket.take(target.hostname, delay);

    let html = "";
    let finalUrl = entry.url;
    try {
      const cached = cache.get(entry.url);
      const validators: Record<string, string> = {
        ...(cached?.etag ? { "If-None-Match": cached.etag } : {}),
        ...(cached?.lastModified ? { "If-Modified-Since": cached.lastModified } : {}),
      };
      const page = await fetchHtml(entry.url, {
        maxBytes: 1_500_000,
        timeoutMs: 20_000,
        fetchImpl: options.fetchImpl,
        headers: Object.keys(validators).length ? validators : undefined,
      });
      html = page.html;
      finalUrl = page.finalUrl;
      // Remember both validators so the next crawl can be a cheap 304.
      if (page.etag || page.lastModified) {
        cache.set(entry.url, { etag: page.etag, lastModified: page.lastModified });
      }
      pages += 1;
    } catch (error) {
      const reason = error instanceof FetchBlocked ? error.reason : "fetch_failed";
      if (reason === "http_304") continue; // unchanged since the last crawl
      if (reason === "http_429" || reason === "http_503") {
        let retried = false;
        for (let attempt = 1; attempt <= 2 && !retried; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, jitter(1000 * 2 ** attempt)));
          try {
            html = (await fetchHtml(entry.url, { maxBytes: 1_500_000, timeoutMs: 20_000, fetchImpl: options.fetchImpl })).html;
            pages += 1;
            retried = true;
          } catch {
            // Next attempt, or give up below.
          }
        }
        if (!retried) {
          errors.push(`${entry.url}: ${reason}`);
          continue;
        }
      } else {
        errors.push(`${entry.url}: ${error instanceof Error ? error.message : "fetch failed"}`);
        continue;
      }
    }

    const titleMatch = html.match(/<title[^>]*>([^<]{1,300})<\/title>/i);
    const pageTitle = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : entry.parentTitle;
    let newPdfs = 0;

    const anchors = extractAnchors(html, finalUrl);
    // Headless fallback (step 4): only a page that renders its list with
    // JavaScript is opened in a browser, and only when the caller allows it.
    if (options.headless && anchors.length < 3) {
      try {
        const extra = await options.headless({ url: finalUrl, html, anchorCount: anchors.length, pageTitle });
        for (const url of extra) anchors.push({ url, text: "" });
      } catch {
        // The fallback is an improvement, never a dependency.
      }
    }

    for (const link of anchors) {
      if (pdfs.size >= limits.maxPdfs) break;
      if (/\.pdf(\?|#|$)/i.test(link.url) || /\/(download|getfile|viewdocument|file)\b/i.test(link.url)) {
        if (!options.accept(link.url)) continue;
        if (pdfs.has(link.url)) continue;
        pdfs.set(link.url, {
          url: link.url,
          anchorText: link.text,
          parentTitle: pageTitle,
          parentUrl: finalUrl,
        });
        newPdfs += 1;
        continue;
      }
      if (entry.depth >= limits.maxDepth) continue;
      let sameSite = false;
      try {
        sameSite = new URL(link.url).hostname.toLowerCase().endsWith(bare);
      } catch {
        sameSite = false;
      }
      if (!sameSite) continue;
      if (visited.has(link.url)) continue;
      const anchorMatch = options.anchorRelevance(link.text, pageTitle);
      const urlTokens = options.urlRelevance(link.url);
      queue.push({
        url: link.url,
        depth: entry.depth + 1,
        score: linkScore({
          anchorMatch,
          urlTokens,
          parentPageScore: options.urlRelevance(finalUrl),
          domainYield: options.domainYield ?? 0.3,
          depth: entry.depth + 1,
        }),
        anchor: link.text,
        parentTitle: pageTitle,
        parentUrl: finalUrl,
      });
    }

    if (newPdfs === 0) {
      zeroStreak += 1;
      if (zeroStreak >= 15) {
        const segments = target.pathname.split("/").filter(Boolean).slice(0, 1);
        const prefix = `${target.origin}/${segments.join("/")}`;
        guard.prunePrefix(prefix);
        zeroStreak = 0;
      }
    } else {
      zeroStreak = 0;
    }
  }

  return { pdfs: [...pdfs.values()], pages, pruned: guard.prunedPrefixes, errors };
}
