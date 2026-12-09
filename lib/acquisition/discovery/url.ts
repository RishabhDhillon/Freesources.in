/**
 * URL identity helpers for discovery.
 *
 * Two providers can return the same document through differently decorated
 * links (a Brave result with `utm_source`, the sitemap entry without it, one
 * with a fragment and one with parameters in a different order). Without a
 * canonical form the same PDF is downloaded and verified twice.
 *
 * These helpers are pure and never throw: a URL that cannot be parsed is
 * returned trimmed, so callers keep a usable value.
 */

/** Query parameters that only track the referrer, never the document. */
const TRACKING_PARAM = /^utm_|^(fbclid|gclid|dclid|msclkid|mc_cid|mc_eid)$/i;

/**
 * Canonical form: lowercase scheme and host, no default port, no fragment, no
 * tracking parameters, sorted query parameters, no trailing slash.
 */
export function canonicalizeUrl(raw: string): string {
  const input = raw.trim();
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return input;
  }

  url.protocol = url.protocol.toLowerCase();
  url.hostname = url.hostname.toLowerCase();
  // The URL API already drops :80 for http and :443 for https, and keeps a
  // non-default port. Remove an explicit default port if one survived.
  if ((url.protocol === "http:" && url.port === "80") || (url.protocol === "https:" && url.port === "443")) {
    url.port = "";
  }
  url.hash = "";

  const keep: [string, string][] = [];
  for (const [key, value] of url.searchParams.entries()) {
    if (TRACKING_PARAM.test(key)) continue;
    keep.push([key, value]);
  }
  keep.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1));
  url.search = "";
  for (const [key, value] of keep) url.searchParams.append(key, value);

  if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
    url.pathname = url.pathname.replace(/\/+$/, "");
  }

  return url.toString();
}

/** Host without `www.`, or null when the URL cannot be parsed. */
export function canonicalHost(raw: string): string | null {
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * Run-scoped URL memory. `add()` returns true only the first time a URL (in
 * canonical form) is offered, so one run never queues the same document twice
 * even when several providers return it.
 */
export class UrlDeduper {
  private readonly seen = new Set<string>();

  add(raw: string): boolean {
    const key = canonicalizeUrl(raw);
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }

  has(raw: string): boolean {
    return this.seen.has(canonicalizeUrl(raw));
  }

  get size(): number {
    return this.seen.size;
  }
}

export function createUrlDeduper(): UrlDeduper {
  return new UrlDeduper();
}
