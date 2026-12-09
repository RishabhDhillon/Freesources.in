/**
 * Hub-page harvest (Crawler v2, Phase 2).
 *
 * A search result is often a page that *lists* documents ("Semester 3 notes")
 * rather than a PDF. When `hub_harvest_enabled=1`, such pages become hubs: the
 * page is fetched through `fetchHtml()` (same SSRF, robots, size and timeout
 * gates as `fetchPdf`), its links are extracted, and accepted links become normal
 * candidates with `reason.via_hub` set.
 *
 * A hub is never a job. Drive links stay `requires_manual_download`; no Drive
 * scraping is built here.
 */
import { fetchHtml } from "./safety";

const MAX_HUB_LINKS = 40;

export type HubHarvestResult = {
  pdfs: string[];
  drive: string[];
  skipped: { url: string; reason: string }[];
  title: string | null;
};

export type HubOptions = {
  /** Accepts a document URL (profile-aware filter owned by the caller). */
  accept: (url: string) => boolean;
  maxLinks?: number;
  /** Test injection; production uses global fetch inside fetchHtml. */
  fetchImpl?: typeof fetch;
};

export function extractHrefsFromHtml(html: string, base: string): string[] {
  const found: string[] = [];
  for (const match of html.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"'#]+)["']/gi)) {
    const raw = match[1].trim();
    if (!raw || /^(mailto:|javascript:|tel:|data:)/i.test(raw)) continue;
    try {
      const resolved = new URL(raw.replace(/&amp;/g, "&"), base);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
      resolved.hash = "";
      found.push(resolved.toString());
    } catch {
      // Malformed link: ignore it.
    }
  }
  return [...new Set(found)];
}

export function pageTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([^<]{1,300})<\/title>/i);
  return match ? match[1].replace(/\s+/g, " ").trim() : null;
}

export function isDriveLink(url: string): boolean {
  return /drive\.google\.com\/(file\/d\/|open\?|uc\?)/i.test(url);
}

/** Fetches one hub page and classifies its links. */
export async function harvestHub(
  hubUrl: string,
  options: HubOptions & { robotsPolicy?: "crawler" | "admin" } = { accept: () => false },
): Promise<HubHarvestResult> {
  const maxLinks = options.maxLinks ?? MAX_HUB_LINKS;
  const skipped: { url: string; reason: string }[] = [];
  let page;
  try {
    page = await fetchHtml(hubUrl, {
      robotsPolicy: options.robotsPolicy ?? "crawler",
      maxBytes: 1_500_000,
      timeoutMs: 20_000,
      fetchImpl: options.fetchImpl,
    });
  } catch (error) {
    return { pdfs: [], drive: [], skipped: [{ url: hubUrl, reason: error instanceof Error ? error.message : "fetch failed" }], title: null };
  }

  const links = extractHrefsFromHtml(page.html, page.finalUrl);
  const pdfs: string[] = [];
  const drive: string[] = [];
  for (const link of links) {
    if (pdfs.length + drive.length >= maxLinks) break;
    if (isDriveLink(link)) {
      drive.push(link);
      continue;
    }
    if (/\.pdf(\?|#|$)/i.test(link) || /\/(download|getfile|viewdocument|file)\b/i.test(link)) {
      if (options.accept(link)) pdfs.push(link);
      else skipped.push({ url: link, reason: "filtered by the profile" });
    }
  }
  return { pdfs: [...new Set(pdfs)], drive: [...new Set(drive)], skipped, title: pageTitle(page.html) };
}
