/**
 * Archive channels (Crawler v2, Phase 3).
 *
 * Common Crawl and the Wayback Machine both publish a CDX index of archived
 * URLs. Querying them finds PDFs that a live crawl no longer links to. Results
 * are *candidates only*: the document is fetched from its live origin through
 * the normal safety gates unless the candidate itself is an archive URL, in
 * which case it is marked `provenance: "archive"` and always needs a human.
 *
 * Endpoints (verified against the public documentation):
 *   Wayback   https://web.archive.org/cdx/search/cdx?url=<domain>&matchType=domain
 *             &filter=mimetype:application/pdf&collapse=urlkey&output=json&limit=N
 *   CommonCrawl https://index.commoncrawl.org/collinfo.json  (list of crawl ids)
 *             https://index.commoncrawl.org/<crawl>-index?url=*.<domain>
 *             &filter=mime:application/pdf&output=json
 */
import { ACQUISITION_USER_AGENT, assertFetchableUrl } from "../safety";

export type ArchiveCandidate = {
  url: string;
  /** "archive" when the candidate itself is an archive copy. */
  provenance: "live" | "archive";
  capturedAt: string | null;
};

const CDX_TIMEOUT_MS = 25_000;
const MAX_RESULTS = 200;

export function waybackCdxUrl(domain: string, limit = MAX_RESULTS): string {
  const params = new URLSearchParams({
    url: domain,
    matchType: "domain",
    filter: "mimetype:application/pdf",
    collapse: "urlkey",
    output: "json",
    limit: String(limit),
  });
  return `https://web.archive.org/cdx/search/cdx?${params.toString()}`;
}

export function commonCrawlIndexUrl(crawlId: string, domain: string): string {
  const params = new URLSearchParams({
    url: `*.${domain}`,
    filter: "mime:application/pdf",
    output: "json",
  });
  return `https://index.commoncrawl.org/${encodeURIComponent(crawlId)}-index?${params.toString()}`;
}

/**
 * Parses a CDX JSONL answer. Wayback returns `[header, row, row]`; Common Crawl
 * returns one JSON object per line. Both give the original URL in a `url` field.
 */
export function parseCdx(text: string): ArchiveCandidate[] {
  const candidates: ArchiveCandidate[] = [];
  const seen = new Set<string>();
  // Wayback answers with one JSON array of rows (pretty-printed), so try the
  // whole body before falling back to line-delimited JSON (Common Crawl).
  const whole = text.trim();
  if (whole.startsWith("[")) {
    try {
      const rows = JSON.parse(whole) as unknown[];
      for (const row of rows) {
        if (Array.isArray(row)) {
          if (row.includes("original")) continue;
          const [url, timestamp] = [row[2], row[1]];
          if (typeof url === "string" && /^https?:/i.test(url) && /\.pdf(\?|#|$)/i.test(url) && !seen.has(url)) {
            seen.add(url);
            candidates.push({
              url,
              provenance: /web\.archive\.org\/web\//i.test(url) ? "archive" : "live",
              capturedAt: typeof timestamp === "string" ? timestamp : null,
            });
          }
        }
      }
      if (candidates.length) return candidates.slice(0, MAX_RESULTS);
    } catch {
      // Not a single JSON document: use the line parser below.
    }
  }
  const push = (url: unknown, timestamp: unknown) => {
    if (typeof url !== "string" || !/^https?:/i.test(url)) return;
    if (!/\.pdf(\?|#|$)/i.test(url)) return;
    if (seen.has(url)) return;
    seen.add(url);
    candidates.push({
      url,
      provenance: /web\.archive\.org\/web\//i.test(url) ? "archive" : "live",
      capturedAt: typeof timestamp === "string" && timestamp.length >= 8 ? timestamp : null,
    });
  };

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed === "[]") continue;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        for (const row of parsed) {
          if (Array.isArray(row)) {
            // Wayback: [urlkey, timestamp, original, mimetype, statuscode, digest, length]
            const looksLikeHeader = row.includes("original");
            if (looksLikeHeader) continue;
            push(row[2], row[1]);
          } else if (row && typeof row === "object") {
            const record = row as Record<string, unknown>;
            push(record.url, record.timestamp);
          }
        }
      } else if (parsed && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        push(record.url, record.timestamp);
      }
    } catch {
      // Not a JSON line: ignore.
    }
  }
  return candidates.slice(0, MAX_RESULTS);
}

async function fetchCdxText(url: string): Promise<string> {
  const target = await assertFetchableUrl(url);
  const response = await fetch(target, {
    headers: { "User-Agent": ACQUISITION_USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(CDX_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`CDX answered with HTTP ${response.status}.`);
  return (await response.text()).slice(0, 4_000_000);
}

/** Wayback candidates for one domain. */
export async function waybackCandidates(domain: string, limit = MAX_RESULTS): Promise<ArchiveCandidate[]> {
  return parseCdx(await fetchCdxText(waybackCdxUrl(domain, limit)));
}

/** The newest Common Crawl index id, from `collinfo.json`. */
export async function latestCommonCrawlId(): Promise<string | null> {
  try {
    const target = await assertFetchableUrl("https://index.commoncrawl.org/collinfo.json");
    const response = await fetch(target, {
      headers: { "User-Agent": ACQUISITION_USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(CDX_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { id?: string }[];
    return Array.isArray(data) && data[0]?.id ? data[0].id : null;
  } catch {
    return null;
  }
}

/** Common Crawl candidates for one domain, using the newest index. */
export async function commonCrawlCandidates(domain: string): Promise<ArchiveCandidate[]> {
  const crawlId = await latestCommonCrawlId();
  if (!crawlId) return [];
  return parseCdx(await fetchCdxText(commonCrawlIndexUrl(crawlId, domain)));
}

/** Both channels, de-duplicated by URL. */
export async function archiveCandidates(domain: string): Promise<ArchiveCandidate[]> {
  const results: ArchiveCandidate[] = [];
  for (const collector of [waybackCandidates, commonCrawlCandidates]) {
    try {
      results.push(...(await collector(domain)));
    } catch {
      // One channel failing must not stop the other.
    }
  }
  const seen = new Set<string>();
  return results.filter((candidate) => {
    if (seen.has(candidate.url)) return false;
    seen.add(candidate.url);
    return true;
  });
}
