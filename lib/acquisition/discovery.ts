import { all, one, run } from "../db";
import { webSearch } from "./providers";
import { createUrlDeduper } from "./discovery/url";
import { templatesForContext } from "./discovery/query-templates";
import { harvestHub, isDriveLink } from "./hub-harvest";
import { planTargets } from "./planner";
import { archiveCandidates } from "./discovery/archive-cdx";
import { crawlFocused } from "./discovery/focused-crawler";
import { domainStats, yieldOf } from "./domain-stats";
import { triageUrl } from "./triage";
import { resolveProfile } from "./universities/registry";
import type { UniversityProfile } from "./universities/types";
import { ACQUISITION_USER_AGENT, assertFetchableUrl, robotsAllows } from "./safety";
import { addCandidate, candidateStatus, createJob, createRun, setRunStatus } from "./queue";
import { auditAcquisition, getSettings, listCoverageGaps } from "./store";
import { harvestHeadless, shouldUseHeadless } from "./discovery/headless";
import { addUsage, budgetAllows, pagesUsedToday } from "./verify/ocr";

/**
 * Coverage-driven discovery.
 *
 * Providers are pluggable: the official-domain sitemap crawler needs no API key,
 * Brave Web Search is used when BRAVE_SEARCH_API_KEY is present, and additional
 * providers can be added without touching callers.
 */

export type ResourceKind = "syllabus" | "notes" | "pyq" | "solved-papers" | "question-bank" | "lab-manual";

export const KIND_KEYWORDS: Record<ResourceKind, RegExp> = {
  syllabus: /syllab|curricul|course.?structure|evaluation.?scheme|regulation/,
  notes: /note|lecture|study.?material|handwritten|unit.?wise/,
  pyq: /pyq|previous|question.?paper|past.?paper|exam.?paper/,
  "solved-papers": /solved|solution/,
  "question-bank": /question.?bank|important.?question/,
  "lab-manual": /lab|practical|manual/,
};

export const KIND_CATEGORY: Record<ResourceKind, string> = {
  syllabus: "syllabus",
  notes: "digital-notes",
  pyq: "previous-year-papers",
  "solved-papers": "previous-year-papers",
  "question-bank": "question-bank",
  "lab-manual": "lab-manual",
};

export type SubjectContext = {
  universitySlug: string;
  programmeSlug: string;
  branchSlug: string | null;
  semester: number;
  subjectId: string;
  subjectName: string;
  subjectCode: string | null;
  curriculumId: string | null;
  kind: ResourceKind;
  academicYear?: number | null;
};

export type DiscoveredUrl = { url: string; title?: string | null; snippet?: string | null; provider: string };

export type DiscoverOptions = {
  /** Profile used for relevance and URL rules (Phase 2). */
  profile?: UniversityProfile | null;
  /** Return HTML results too, so hub harvest can use them (Phase 2). */
  includeHtml?: boolean;
  /** Best-first crawl limits; set by the caller when focused_crawler_enabled. */
  focused?: { maxPages?: number; maxDepth?: number; maxPdfs?: number };
  domainYield?: number;
  fetchImpl?: typeof fetch;
};

export interface SearchProvider {
  id: string;
  label: string;
  configured(): boolean;
  discover(query: string, context: SubjectContext, options?: DiscoverOptions): Promise<DiscoveredUrl[]>;
}

/* ------------------------------------------------------------------ sitemap */

const MAX_SITEMAP_URLS = 6000;
const MAX_SITEMAP_DOCS = 6;

async function readSitemap(url: string, depth: number, collected: string[]): Promise<void> {
  if (depth > 1 || collected.length >= MAX_SITEMAP_URLS) return;
  const target = new URL(url);
  if (!(await robotsAllows(target))) return;
  const response = await fetch(target, {
    headers: { "User-Agent": ACQUISITION_USER_AGENT },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) return;
  const text = (await response.text()).slice(0, 4_000_000);
  const entries = [...text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((match) => match[1]);
  const isIndex = /<sitemapindex/i.test(text);
  for (const entry of entries) {
    if (collected.length >= MAX_SITEMAP_URLS) return;
    const decoded = entry.replace(/&amp;/g, "&");
    if (isIndex) await readSitemap(decoded, depth + 1, collected);
    else collected.push(decoded);
  }
}

async function sitemapUrls(domain: string): Promise<string[]> {
  const collected: string[] = [];
  const origins = [`https://${domain}`, `https://www.${domain}`];
  for (const origin of origins) {
    for (const path of ["/sitemap.xml", "/sitemap_index.xml"]) {
      try {
        await readSitemap(`${origin}${path}`, 0, collected);
      } catch {
        // Try the next candidate.
      }
      if (collected.length > 0) return collected;
    }
    // Fall back to sitemaps declared in robots.txt.
    try {
      const robots = await fetch(`${origin}/robots.txt`, {
        headers: { "User-Agent": ACQUISITION_USER_AGENT },
        signal: AbortSignal.timeout(10_000),
      });
      if (robots.ok) {
        const text = await robots.text();
        const maps = [...text.matchAll(/^sitemap:\s*(\S+)$/gim)].map((match) => match[1]);
        for (const map of maps.slice(0, MAX_SITEMAP_DOCS)) {
          await readSitemap(map, 0, collected);
        }
      }
    } catch {
      // No robots-based sitemaps.
    }
    if (collected.length > 0) return collected;
  }
  return collected;
}

/**
 * Relevance of one link to one subject.
 *
 * The haystack is the URL *plus* the anchor text and the parent page title. A
 * link labelled "DBMS Unit 1" on a page titled "Notes" is academic even though
 * its URL (`unit1.pdf`) names neither the subject nor the kind (Phase 2).
 */
export function relevance(
  url: string,
  context: SubjectContext,
  profile?: UniversityProfile | null,
  hints?: { anchorText?: string | null; parentTitle?: string | null },
): number {
  const haystack = [decodeURIComponent(url), hints?.anchorText ?? "", hints?.parentTitle ?? ""]
    .join(" ")
    .toLowerCase()
    .replace(/[-_/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const nameWords = context.subjectName.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2);
  let hits = 0;
  for (const word of nameWords) if (haystack.includes(word)) hits += 1;
  // The requested resource type is a strong signal: a notes job should not be
  // satisfied by an ordinance PDF, and a PYQ job should prefer paper-like URLs.
  const baseKind = (KIND_KEYWORDS[context.kind] ?? KIND_KEYWORDS.syllabus).test(haystack);
  const aliases = profile?.kindAliases?.[context.kind as keyof UniversityProfile["kindAliases"]] ?? [];
  const kindMatches = baseKind || aliases.some((alias) => haystack.includes(String(alias).toLowerCase()));
  if (!kindMatches) return 0;
  const hasSyllabus = /syllab|curricul|course.?structure|scheme/.test(haystack);
  const hasSemester = new RegExp(`sem(ester)?\\s*${context.semester}\\b`).test(haystack);
  const hasBranch = context.branchSlug ? haystack.includes(context.branchSlug.replace(/-/g, " ")) : false;
  return (
    (nameWords.length ? hits / nameWords.length : 0) * 0.6 +
    (hasSyllabus ? 0.25 : 0) +
    (hasSemester ? 0.1 : 0) +
    (hasBranch ? 0.05 : 0)
  );
}

/* ------------------------------------------------- official index crawling */

const CRAWL_MAX_PAGES = 80;
const CRAWL_MAX_DEPTH = 2;
const CRAWL_DELAY_MS = 700;
const CRAWL_MAX_PDFS = 40;

/** Index pages worth visiting before generic site navigation. */
function isIndexPage(url: string): boolean {
  return /syllab|curricul|course.?structure|academic|programme|program/i.test(decodeURIComponent(url));
}

/**
 * Recency from the URL itself (AKTU encodes 2026-27 as both 2026-27 and 2627).
 * Official repositories keep a decade of superseded syllabi online, so without
 * this the crawler surfaces 2018 ordinances before the current scheme.
 */
function recencyBoost(url: string): number {
  const haystack = decodeURIComponent(url);
  const currentYear = new Date().getFullYear();
  const full = [...haystack.matchAll(/(20\d{2})/g)].map((match) => Number(match[1]));
  const pairs = [...haystack.matchAll(/(?:^|[^0-9])(2[0-9])(2[0-9])(?:[^0-9]|$)/g)].map(
    (match) => 2000 + Number(match[1]),
  );
  const years = [...full, ...pairs].filter((year) => year >= 2010 && year <= currentYear + 3);
  if (years.length === 0) return 0;
  const best = Math.max(...years);
  if (best >= currentYear) return 0.12;
  if (best === currentYear - 1) return 0.06;
  if (best <= currentYear - 5) return -0.12;
  return -0.05;
}

function extractHrefs(html: string, base: string): string[] {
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
      // Ignore malformed links.
    }
  }
  return found;
}

/** A document that is plausibly a syllabus/curriculum artefact, by URL alone. */
export function isAcademicDocument(
  url: string,
  kind: ResourceKind = "syllabus",
  profile?: UniversityProfile | null,
): boolean {
  const haystack = decodeURIComponent(url).toLowerCase();
  const rejects = profile?.rejectUrlPatterns ?? ["ordinance"];
  if (rejects.some((pattern) => haystack.includes(pattern.toLowerCase()))) return false;
  // Google Drive links carry no .pdf extension, and publishers increasingly
  // serve PDFs from extension-less download routes. Both are real documents.
  if (/drive\.google\.com\/file\/d\//.test(haystack)) return true;
  if (/drive\.google\.com\/(open|uc)\?/.test(haystack) && /[?&]id=/.test(haystack)) return true;
  if (!/\.pdf(\?|#|$)/.test(haystack)) {
    const keyword = KIND_KEYWORDS[kind] ?? KIND_KEYWORDS.syllabus;
    return /\/(download|getfile|viewdocument|file)\b/.test(haystack) && keyword.test(haystack);
  }
  const keyword = KIND_KEYWORDS[kind] ?? KIND_KEYWORDS.syllabus;
  // A document naming the subject is academic even if its filename omits the
  // kind keyword ("BCS301_2022.pdf" is still a paper for that subject).
  if (keyword.test(haystack)) return true;
  if (profile?.filenameHints?.length) {
    return profile.filenameHints.some((hint) => haystack.includes(hint.toLowerCase()));
  }
  return /bcs|bcs3|sem(ester)?\s*3|b\.?tech/.test(haystack);
}

/**
 * Crawls the monitored official domains' public HTML pages and collects PDF
 * links. AKTU publishes no sitemap (robots.txt and sitemap.xml both 404), so
 * without this provider the official source would never be discoverable.
 * Bounded to 60 pages per domain, same-origin only, sequential with a delay,
 * and robots.txt is checked for every request.
 */
class OfficialIndexProvider implements SearchProvider {
  id = "official_index";
  label = "Official website index";

  configured(): boolean {
    return true;
  }

  async discover(_query: string, context: SubjectContext, options?: DiscoverOptions): Promise<DiscoveredUrl[]> {
    const sources = await all<{
      domain: string;
      index_url: string | null;
      max_pages: number | null;
      max_depth: number | null;
      max_pdfs: number | null;
      delay_ms: number | null;
    }>(
      `SELECT domain, index_url, max_pages, max_depth, max_pdfs, delay_ms FROM discovery_sources
        WHERE enabled=1 AND kind IN ('official','college')
        ORDER BY credibility DESC LIMIT 3`,
    );
    const found: DiscoveredUrl[] = [];

    if (options?.focused) {
      // Step 4: the headless fallback is off unless `headless_enabled=1`, and it
      // spends at most `headless_daily_page_budget` navigations per day.
      const settings = await getSettings();
      const headlessEnabled = (settings.headless_enabled ?? "0") === "1";
      const headlessBudget = Math.max(0, Number(settings.headless_daily_page_budget) || 0);
      const headless = headlessEnabled
        ? async (input: { url: string; html: string; anchorCount: number }) => {
            if (!shouldUseHeadless(input.html, input.anchorCount)) return [];
            const used = await pagesUsedToday("headless");
            if (!budgetAllows(used, headlessBudget, 1)) return [];
            const result = await harvestHeadless(input.url, {
              accept: (candidate) => isAcademicDocument(candidate, context.kind, options.profile),
              budgetLeft: headlessBudget - used,
            });
            if (result.pages > 0) await addUsage("headless", result.pages);
            return result.urls;
          }
        : undefined;

      // Phase 3: best-first crawl with pruning, trap guards and a token bucket.
      for (const source of sources) {
        const started = source.index_url || `https://${source.domain.replace(/^www\./, "")}/`;
        const result = await crawlFocused({
          domain: source.domain,
          startUrl: started,
          accept: (url) =>
            isAcademicDocument(url, context.kind, options.profile) || relevance(url, context, options.profile) >= 0.35,
          anchorRelevance: (anchor, title) =>
            Math.max(0, Math.min(1, relevance("https://x/", context, options.profile, { anchorText: anchor, parentTitle: title }))),
          urlRelevance: (url) => Math.max(0, Math.min(1, relevance(url, context, options.profile))),
          limits: {
            maxPages: source.max_pages ?? options.focused.maxPages ?? 80,
            maxDepth: source.max_depth ?? options.focused.maxDepth ?? 2,
            maxPdfs: source.max_pdfs ?? options.focused.maxPdfs ?? 40,
            // A per-source override may only slow the crawler down, never speed
            // it up beyond the polite default.
            ...(source.delay_ms && source.delay_ms > 0 ? { baseDelayMs: source.delay_ms } : {}),
          },
          domainYield: options.domainYield,
          fetchImpl: options.fetchImpl,
          headless,
        });
        for (const pdf of result.pdfs) {
          found.push({
            url: pdf.url,
            title: pdf.anchorText || pdf.url.split("/").pop() || pdf.url,
            snippet: pdf.parentTitle || null,
            provider: this.id,
          });
        }
      }
      return found;
    }

    for (const source of sources) {
      const pdfs = await this.crawlDomain(source.domain, context, source.index_url, options?.profile ?? null);
      for (const url of pdfs) found.push({ url, title: decodeURIComponent(url.split("/").pop() ?? url), provider: this.id });
    }
    return found;
  }

  private async crawlDomain(
    domain: string,
    context: SubjectContext,
    indexUrl: string | null,
    profile: UniversityProfile | null = null,
  ): Promise<string[]> {
    const bare = domain.replace(/^www\./, "");
    const visited = new Set<string>();
    const preferred: { url: string; depth: number }[] = [];
    // A declared index page (for example AKTU's syllabus.html) is the entry
    // point. Without it a blind homepage crawl spends its budget on galleries
    // and press releases and never reaches the academic documents.
    const queue: { url: string; depth: number }[] = [
      { url: indexUrl || `https://${bare}/`, depth: 0 },
    ];
    const pdfs: string[] = [];
    let pages = 0;
    const debug = process.env.ACQUISITION_CRAWL_DEBUG === "1";

    while ((preferred.length > 0 || queue.length > 0) && pages < CRAWL_MAX_PAGES && pdfs.length < CRAWL_MAX_PDFS) {
      const next = preferred.shift() ?? queue.shift()!;
      if (visited.has(next.url)) continue;
      visited.add(next.url);

      let target: URL;
      try {
        target = new URL(next.url);
      } catch {
        continue;
      }
      if (!target.hostname.endsWith(bare)) continue;
      if (!(await robotsAllows(target))) continue;

      pages += 1;
      let html = "";
      try {
        const response = await fetch(target, {
          headers: { "User-Agent": ACQUISITION_USER_AGENT },
          signal: AbortSignal.timeout(20_000),
        });
        if (!response.ok) continue;
        if (!(response.headers.get("content-type") ?? "").includes("html")) continue;
        html = (await response.text()).slice(0, 1_500_000);
      } catch {
        continue;
      }

      const links = extractHrefs(html, next.url);
      if (debug) console.log(`[crawl:${bare}] page ${pages} ${next.url} links=${links.length} pdfs=${pdfs.length}`);
      for (const link of links) {
        if (/\.pdf(\?|#|$)/i.test(link)) {
          if (isAcademicDocument(link, context.kind, profile) || relevance(link, context, profile) >= 0.35) pdfs.push(link);
        } else if (next.depth < CRAWL_MAX_DEPTH && link.includes(bare)) {
          const entry = { url: link, depth: next.depth + 1 };
          // Syllabus/curriculum index pages are visited first: AKTU's homepage
          // links enough unrelated pages to exhaust the page budget otherwise.
          (isIndexPage(link) ? preferred : queue).push(entry);
        }
      }

      await new Promise((resolve) => setTimeout(resolve, CRAWL_DELAY_MS));
    }

    return [...new Set(pdfs)];
  }
}

class SitemapProvider implements SearchProvider {
  id = "official_sitemap";
  label = "Official domain sitemaps";

  configured(): boolean {
    return true;
  }

  async discover(_query: string, context: SubjectContext, options?: DiscoverOptions): Promise<DiscoveredUrl[]> {
    const sources = await all<{ domain: string; credibility: number }>(
      `SELECT domain, credibility FROM discovery_sources
        WHERE enabled=1 AND kind IN ('official','college','repository')
        ORDER BY credibility DESC LIMIT 5`,
    );
    const found: DiscoveredUrl[] = [];
    for (const source of sources) {
      const urls = await sitemapUrls(source.domain);
      const pdfs = urls
        .filter((url) => /\.pdf(\?|#|$)/i.test(url))
        .map((url) => ({ url, score: relevance(url, context, options?.profile) }))
        .filter((entry) => entry.score >= 0.3)
        .sort((a, b) => b.score - a.score)
        .slice(0, 12);
      for (const entry of pdfs) {
        found.push({ url: entry.url, title: entry.url.split("/").pop() ?? entry.url, provider: this.id });
      }
    }
    return found;
  }
}

/* ------------------------------------------------------------------- brave */

class BraveProvider implements SearchProvider {
  id = "brave";
  label = "Brave Web Search";

  configured(): boolean {
    return Boolean(process.env.BRAVE_SEARCH_API_KEY);
  }

  async discover(query: string, _context: SubjectContext, options?: DiscoverOptions): Promise<DiscoveredUrl[]> {
    const key = process.env.BRAVE_SEARCH_API_KEY;
    if (!key) return [];
    const url = new URL("https://api.search.brave.com/res/v1/web/search");
    url.searchParams.set("q", query);
    url.searchParams.set("count", "20");
    const response = await fetch(url, {
      headers: { Accept: "application/json", "X-Subscription-Token": key },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`Brave search failed with HTTP ${response.status}.`);
    const data = (await response.json()) as {
      web?: { results?: { url?: string; title?: string; description?: string }[] };
    };
    return (data.web?.results ?? [])
      .filter((result) => result.url && (options?.includeHtml || /\.pdf(\?|#|$)/i.test(result.url)))
      .map((result) => ({
        url: result.url!,
        title: result.title ?? null,
        snippet: result.description ?? null,
        provider: this.id,
      }));
  }
}

/**
 * Tavily is the search provider the research agent already uses, so an approved
 * Tavily-discovered domain must also be collectable. Without this provider the
 * approval step would register a source that discovery could never read.
 * Only direct PDF results are returned: the pipeline ingests documents.
 */
class TavilyProvider implements SearchProvider {
  id = "tavily";
  label = "Tavily Web Search";

  configured(): boolean {
    return Boolean(process.env.TAVILY_API_KEY);
  }

  async discover(query: string, _context: SubjectContext, options?: DiscoverOptions): Promise<DiscoveredUrl[]> {
    const [first] = query.split(" | ");
    // Always Tavily: v1 called webSearch() here, which preferred Brave when
    // both keys were set, so the "tavily" provider silently duplicated Brave.
    const results = await webSearch(first, { count: 20, provider: "tavily" });
    return results
      .filter((result) => options?.includeHtml || /\.pdf(\?|#|$)/i.test(result.url))
      .map((result) => ({ url: result.url, title: result.title, snippet: result.snippet, provider: this.id }));
  }
}

export function searchProviders(): SearchProvider[] {
  return [new SitemapProvider(), new OfficialIndexProvider(), new TavilyProvider(), new BraveProvider()];
}

/** Reports which providers are usable, for the admin UI and health checks. */
export function providerStatus(): { id: string; label: string; configured: boolean }[] {
  return searchProviders().map((provider) => ({
    id: provider.id,
    label: provider.label,
    configured: provider.configured(),
  }));
}

/* ------------------------------------------------------------- query build */

const KIND_QUERY_LABEL: Record<ResourceKind, string> = {
  syllabus: "syllabus",
  notes: "notes pdf",
  pyq: "previous year question paper pdf",
  "solved-papers": "solved question paper pdf",
  "question-bank": "question bank pdf",
  "lab-manual": "lab manual practical file pdf",
};

export function queriesForSubject(context: SubjectContext, profile?: UniversityProfile | null): string {
  const branch = context.branchSlug ? context.branchSlug.replace(/-/g, " ").toUpperCase() : "";
  const kind = KIND_QUERY_LABEL[context.kind] ?? "pdf";
  const year = context.academicYear ? ` ${context.academicYear}` : "";
  // With a profile the university name and domain come from the profile, not
  // from an AKTU literal. Without one, the v1 string is unchanged.
  const prefix = profile ? (profile.shortName ?? profile.queryPrefix ?? profile.name) : "AKTU";
  const domain = profile?.domains?.[0] ?? "aktu.ac.in";
  return [
    `${prefix} ${context.programmeSlug.replace(/-/g, " ")} ${branch} semester ${context.semester} ${context.subjectName} ${kind}${year}`.replace(/\s+/g, " ").trim(),
    `site:${domain} ${context.subjectName} ${kind} ${context.subjectCode ?? ""}`.trim(),
  ].join(" | ");
}

/* --------------------------------------------------------------- run scope */

export type DiscoveryScope = {
  universitySlug?: string;
  programmeSlug?: string;
  branchSlug?: string;
  semester?: number;
  subjectId?: string;
  url?: string;
  limit?: number;
  /** Resource types to collect. Defaults to syllabus (the original behaviour). */
  kinds?: string[];
  /** Restrict crawling to administrator-approved domains. */
  sourceDomains?: string[];
  yearFrom?: number | null;
  yearTo?: number | null;
};

export function candidateContext(reason: string | null): SubjectContext | null {
  if (!reason) return null;
  try {
    const parsed = JSON.parse(reason) as { context?: SubjectContext };
    return parsed.context ?? null;
  } catch {
    return null;
  }
}

export function candidateNote(reason: string | null): string {
  if (!reason) return "";
  try {
    const parsed = JSON.parse(reason) as { note?: string };
    return parsed.note ?? "";
  } catch {
    return reason;
  }
}

function scoreCandidate(url: string, provider: SearchProvider, domainCredibility: number, context: SubjectContext): number {
  let score = 0.15;
  if (/\.pdf(\?|#|$)/i.test(url)) score += 0.25;
  score += Math.min(domainCredibility, 1) * 0.35;
  score += relevance(url, context) * 0.4;
  if (provider.id === "brave") score += 0.05;
  if (isAcademicDocument(url)) score += 0.03;
  score += recencyBoost(url);
  if (/ordinance/i.test(decodeURIComponent(url))) score -= 0.25;
  return Math.round(Math.min(score, 1) * 100) / 100;
}

/**
 * Finds a subject code in a URL or filename and looks it up in `subjects`.
 *
 * Archive index rows carry no discovery context, so the only honest evidence of
 * the subject is the printed code (`BCS301`). A miss returns null: the candidate
 * stays a manual attach rather than inheriting the run's subject.
 */
export async function inferSubjectFromUrl(
  url: string,
  profile: UniversityProfile | null | undefined,
): Promise<{ id: string; name: string } | null> {
  const source = profile?.subjectCodeRegex;
  if (!source) return null;
  let regex: RegExp;
  try {
    regex = new RegExp(source, "i");
  } catch {
    return null;
  }
  let haystack = url;
  try {
    haystack = decodeURIComponent(url);
  } catch {
    // Keep the raw URL; a malformed escape must not hide a code.
  }
  const match = haystack.match(regex);
  if (!match) return null;
  const code = match[0].toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length < 5) return null;
  const row = await one<{ id: string; name: string }>(
    "SELECT id, name FROM subjects WHERE upper(replace(code,'-','')) = ? LIMIT 1",
    [code],
  ).catch(() => undefined);
  return row ?? null;
}

function domainOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Academic year from a filename/URL ("BCS301_2022-23.pdf" -> 2022). */
function detectYear(url: string): number | null {
  const years = [...decodeURIComponent(url).matchAll(/(20\d{2})/g)]
    .map((match) => Number(match[1]))
    .filter((year) => year >= 2010 && year <= new Date().getFullYear() + 3);
  return years.length ? Math.max(...years) : null;
}

/**
 * Planner targets in the shape the context builder expects. Returns null on any
 * error so the caller can fall back to `listCoverageGaps()` (spec Phase 2).
 */
async function plannedGaps(universitySlug: string, limit: number) {
  try {
    const targets = await planTargets(universitySlug, limit, "syllabus");
    return targets.map((target) => ({
      subject_id: target.subjectId,
      name: target.subjectName,
      code: target.subjectCode,
      semester: target.semester,
      programme_short: target.programmeShort,
      branch_name: target.branchName,
      university_slug: target.universitySlug,
      curriculum_id: target.curriculumId,
      hasSyllabus: 0,
    }));
  } catch {
    return null;
  }
}

/* ----------------------------------------------------------------- the run */

export async function executeDiscoveryRun(runId: string, userId: string | null): Promise<void> {
  const settings = await getSettings();
  const runRow = await one<{ id: string; mode: string; scope: string | null; status: string }>(
    "SELECT id, mode, scope, status FROM discovery_runs WHERE id = ?",
    [runId],
  );
  if (!runRow) throw new Error("Discovery run not found.");
  if (runRow.status === "cancelled" || runRow.status === "paused") return;

  await setRunStatus(runId, "running");
  const scope = (runRow.scope ? JSON.parse(runRow.scope) : {}) as DiscoveryScope;
  const threshold = Number(settings.auto_select_threshold);
  const flag = (key: string) => (settings[key] ?? "0").trim().toLowerCase() === "1";
  const profilesEnabled = flag("profiles_enabled");
  const hubEnabled = flag("hub_harvest_enabled");
  const plannerEnabled = flag("planner_enabled");
  const focusedEnabled = flag("focused_crawler_enabled");
  const archiveEnabled = flag("archive_cdx_enabled");

  const contexts: SubjectContext[] = [];
  if (scope.subjectId) {
    const subject = await one<{
      id: string;
      name: string;
      code: string | null;
      semester: number;
      programme_slug: string;
      branch_slug: string | null;
      university_slug: string;
      curriculum_id: string | null;
    }>(
      `SELECT s.id, s.name, s.code, s.semester, p.slug AS programme_slug, b.slug AS branch_slug,
              u.slug AS university_slug,
              (SELECT cu.id FROM curricula cu WHERE cu.university_id=s.university_id
                AND cu.programme_id=s.programme_id AND IFNULL(cu.branch_id,'')=IFNULL(s.branch_id,'')
                LIMIT 1) AS curriculum_id
         FROM subjects s JOIN universities u ON u.id=s.university_id
         JOIN programmes p ON p.id=s.programme_id LEFT JOIN branches b ON b.id=s.branch_id
        WHERE s.id = ?`,
      [scope.subjectId],
    );
    if (subject) {
      contexts.push({
        universitySlug: subject.university_slug,
        programmeSlug: subject.programme_slug,
        branchSlug: subject.branch_slug,
        semester: subject.semester,
        subjectId: subject.id,
        subjectName: subject.name,
        subjectCode: subject.code,
        curriculumId: subject.curriculum_id,
        kind: "syllabus",
      });
    }
  }

  // The default university is a setting, not a hard-coded literal, so a second
  // university can be crawled without a code change. Seed value is "aktu".
  const defaultUniversity = settings.default_university || "aktu";

  // Phase 2: the planner ranks targets by demand, gap, freshness and backoff.
  // It is used only when enabled, and a failure falls back to the v1 query.
  const universitySlug = scope.universitySlug ?? defaultUniversity;
  const profile = profilesEnabled ? resolveProfile(universitySlug) : undefined;

  if (contexts.length === 0) {
    const gaps =
      (plannerEnabled ? await plannedGaps(universitySlug, Math.min(Number(scope.limit ?? 5), 25)) : null) ??
      (await listCoverageGaps(universitySlug, Math.min(Number(scope.limit ?? 5), 25)));
    for (const gap of gaps) {
      if (scope.programmeSlug && gap.programme_short.toLowerCase() !== scope.programmeSlug.toLowerCase()) continue;
      if (scope.semester && gap.semester !== Number(scope.semester)) continue;
      contexts.push({
        universitySlug: gap.university_slug,
        programmeSlug: gap.programme_short.toLowerCase().replace(/\s+/g, "-"),
        branchSlug: gap.branch_name ? gap.branch_name.toLowerCase().replace(/\s+/g, "-") : null,
        semester: gap.semester,
        subjectId: gap.subject_id,
        subjectName: gap.name,
        subjectCode: gap.code,
        curriculumId: gap.curriculum_id,
        kind: "syllabus",
      });
    }
  }

  // One run can target several resource types (notes + PYQs + solved papers).
  // Each kind becomes its own subject context so queries, scoring and the
  // resulting category stay honest about what was actually requested.
  const requestedKinds = Array.isArray(scope.kinds)
    ? (scope.kinds as unknown[]).filter((kind): kind is ResourceKind => typeof kind === "string" && kind in KIND_KEYWORDS)
    : [];
  const kinds: ResourceKind[] = requestedKinds.length ? requestedKinds : ["syllabus"];
  const expandedContexts: SubjectContext[] = contexts.flatMap((context) =>
    kinds.map((kind) => ({ ...context, kind })),
  );
  contexts.length = 0;
  contexts.push(...expandedContexts);

  // Approved-source scoping: a collection job started from a recommendation
  // reads only the domains the administrator approved.
  const approvedDomains = Array.isArray(scope.sourceDomains)
    ? (scope.sourceDomains as unknown[]).filter((domain): domain is string => typeof domain === "string").map((d) => d.toLowerCase())
    : [];
  const domainAllowed = (domain: string) =>
    approvedDomains.length === 0 || approvedDomains.some((allowed) => domain === allowed || domain.endsWith(`.${allowed}`));

  const providers = searchProviders().filter((provider) => provider.configured());
  const sourceRows = await all<{ domain: string; credibility: number; id: string }>(
    approvedDomains.length
      ? `SELECT id, domain, credibility FROM discovery_sources WHERE enabled=1 AND domain IN (${approvedDomains.map(() => "?").join(",")})`
      : "SELECT id, domain, credibility FROM discovery_sources WHERE enabled=1",
    approvedDomains.length ? approvedDomains : [],
  );
  const credibilityFor = (domain: string) =>
    sourceRows.find((row) => domain === row.domain || domain.endsWith(`.${row.domain}`))?.credibility ?? 0.3;

  // Phase 3: domain yield from domain_stats feeds the crawl budget and triage.
  const statRows = focusedEnabled ? await domainStats().catch(() => []) : [];
  const yieldFor = (domain: string) => yieldOf(statRows.find((row) => row.domain === domain));

  let discovered = 0;
  let selected = 0;
  const errors: string[] = [];
  // One crawl can surface dozens of plausible PDFs. Queueing them all would
  // start a large download burst, so only the best few auto-select per run;
  // everything else stays as a reviewer-selectable candidate. The run scope's
  // limit raises or lowers that cap (hard maximum 30 documents per run).
  const AUTO_QUEUE_PER_RUN = Math.min(Math.max(Number(scope.limit ?? 5), 1), 30);
  let autoQueued = 0;
  // One run, one document set: providers overlap heavily, and a Brave hit with
  // utm parameters is the same file as the sitemap entry without them.
  const dedupe = createUrlDeduper();

  // Hub pages: HTML search results, never jobs (Phase 2).
  const MAX_HUBS_PER_CONTEXT = 10;
  const hubQueue: { hub: DiscoveredUrl; context: SubjectContext; templateId: string | null }[] = [];
  const hubsPerContext = new Map<string, number>();
  let hubs = 0;

  for (const context of contexts) {
    const template = profilesEnabled
      ? (() => {
          const list = templatesForContext(
            {
              subjectName: context.subjectName,
              subjectCode: context.subjectCode,
              branchSlug: context.branchSlug,
              programmeSlug: context.programmeSlug,
              semester: context.semester,
              kind: context.kind,
              academicYear: context.academicYear,
            },
            profile,
          );
          const preferred =
            context.kind === "pyq" || context.kind === "solved-papers"
              ? "code_pyq_year"
              : context.kind === "notes"
                ? "subject_branch_notes"
                : "subject_kind";
          return list.find((entry) => entry.id === preferred) ?? list[0];
        })()
      : null;
    const query = template ? template.query : queriesForSubject(context);
    if (template) {
      await run(
        `INSERT INTO query_template_stats (id, template_id, university, kind, runs)
         VALUES (?, ?, ?, ?, 1)
         ON CONFLICT(template_id, university, kind) DO UPDATE SET runs = runs + 1, updated_at = datetime('now')`,
        [`qt-${template.id}-${context.universitySlug}-${context.kind}`, template.id, context.universitySlug, context.kind],
      ).catch(() => undefined);
    }

    for (const provider of providers) {
      let results: DiscoveredUrl[] = [];
      try {
        results = await provider.discover(query, context, {
          profile,
          includeHtml: hubEnabled,
          focused: focusedEnabled ? {} : undefined,
          domainYield: yieldFor(query.match(/site:([a-z0-9.-]+)/i)?.[1] ?? ""),
        });
      } catch (error) {
        errors.push(`${provider.id}: ${error instanceof Error ? error.message : "provider failed"}`);
        continue;
      }

      for (const result of results.slice(0, 40)) {
        const domain = domainOf(result.url);
        if (!domain) continue;
        if (!domainAllowed(domain)) continue;
        const documentLike =
          /\.pdf(\?|#|$)/i.test(result.url) || /\/(download|getfile|viewdocument|file)\b/i.test(result.url);
        if (!documentLike) {
          // An HTML hit is a hub candidate: fetched once, links extracted, never
          // turned into a job by itself.
          const used = hubsPerContext.get(context.subjectId) ?? 0;
          if (hubEnabled && used < MAX_HUBS_PER_CONTEXT && dedupe.add(`hub:${result.url}`)) {
            hubsPerContext.set(context.subjectId, used + 1);
            hubQueue.push({ hub: result, context, templateId: template?.id ?? null });
          }
          continue;
        }
        if (!dedupe.add(result.url)) continue;
        try {
          await assertFetchableUrl(result.url);
        } catch {
          continue;
        }

        // Phase 3: a HEAD triage can save a whole download.
        let triage: Awaited<ReturnType<typeof triageUrl>> | null = null;
        if (focusedEnabled) {
          triage = await triageUrl(result.url, {
            anchorText: result.title,
            domainYield: yieldFor(domain),
            profile,
          });
          if (triage.action === "skip") continue;
        }

        const score = scoreCandidate(result.url, provider, credibilityFor(domain), context);
        const id = await addCandidate({
          runId,
          url: result.url,
          domain,
          title: result.title,
          snippet: result.snippet,
          sourceId: sourceRows.find((row) => row.domain === domain)?.id ?? null,
          score,
          templateId: template?.id ?? null,
          provenance: "live",
          reason: JSON.stringify({
            note: `${provider.label} · query: ${query.split(" | ")[0]}`,
            context,
            ...(triage ? { triage: triage.features, triage_score: triage.score } : {}),
          }),
        });
        if (!id) continue;
        discovered += 1;

        // Authored sources are still reviewed; high-confidence hits are queued
        // for processing but never published without an administrator.
        if (score >= threshold && autoQueued < AUTO_QUEUE_PER_RUN) {
          autoQueued += 1;
          const jobId = await createJob({
            candidateId: id,
            payload: {
              ...context,
              categorySlug: KIND_CATEGORY[context.kind] ?? "syllabus",
              academicYear: detectYear(result.url),
              confidence: score,
              sourceProvider: provider.id,
            },
            stage: "selected",
            state: "queued",
          });
          await candidateStatus(id, "selected");
          await run("UPDATE discovered_candidates SET job_id = ? WHERE id = ?", [jobId, id]);
          selected += 1;
        }
      }
    }
  }

  // Archive channels (Phase 3): candidates only, never jobs.
  if (archiveEnabled) {
    const domains = sourceRows.slice(0, 3).map((row) => row.domain);
    for (const domain of domains) {
      try {
        const found = await archiveCandidates(domain);
        for (const candidate of found.slice(0, 40)) {
          if (!dedupe.add(candidate.url)) continue;
          // An archive row has no subject context of its own. The subject code
          // in the URL or filename is real evidence; without it the candidate
          // stays a manual attach instead of guessing from the run.
          const inferred = await inferSubjectFromUrl(candidate.url, profile);
          const id = await addCandidate({
            runId,
            url: candidate.url,
            domain: domainOf(candidate.url) ?? domain,
            title: candidate.url.split("/").pop() ?? null,
            score: candidate.provenance === "archive" ? 0.5 : 0.45,
            provenance: candidate.provenance,
            reason: JSON.stringify({
              note: "Archive index (Common Crawl / Wayback)",
              provenance: candidate.provenance,
              capturedAt: candidate.capturedAt,
              requires_manual_download: candidate.provenance === "archive",
              ...(inferred
                ? { subjectId: inferred.id, subjectName: inferred.name, subjectFrom: "code_in_url" }
                : { manual_attach: true }),
            }),
          });
          if (id) discovered += 1;
        }
      } catch (error) {
        errors.push(`archive ${domain}: ${error instanceof Error ? error.message : "CDX failed"}`);
      }
    }
  }

  // Hub harvest: one hop, through fetchHtml() and therefore through the same
  // SSRF, robots and size gates as a document download.
            for (const { hub, context, templateId } of hubQueue) {
    try {
      const harvested = await harvestHub(hub.url, {
        accept: (url) =>
          isAcademicDocument(url, context.kind, profile) ||
          relevance(url, context, profile, { parentTitle: hub.title }) >= 0.35,
      });
      hubs += 1;
      for (const url of [...harvested.pdfs, ...harvested.drive]) {
        if (!dedupe.add(url)) continue;
        const domain = domainOf(url);
        if (!domain) continue;
        if (!domainAllowed(domain)) continue;
        try {
          await assertFetchableUrl(url);
        } catch {
          continue;
        }
        const anchored = relevance(url, context, profile, { anchorText: harvested.title, parentTitle: hub.title });
        const score = Math.round(Math.min(0.95, 0.45 + anchored * 0.4) * 100) / 100;
        const id = await addCandidate({
          runId,
          url,
          domain,
          title: harvested.title ?? hub.title ?? url.split("/").pop() ?? null,
          snippet: hub.snippet ?? null,
          sourceId: sourceRows.find((row) => row.domain === domain)?.id ?? null,
          score,
          templateId,
          provenance: "hub",
          reason: JSON.stringify({
            note: `Hub page · ${hub.url}`,
            context,
            via_hub: hub.url,
            requires_manual_download: isDriveLink(url),
          }),
        });
        if (id) discovered += 1;
      }
    } catch (error) {
      errors.push(`hub ${hub.url}: ${error instanceof Error ? error.message : "harvest failed"}`);
    }
  }

  const stats = { contexts: contexts.length, providers: providers.map((p) => p.id), hubs, discovered, selected, errors: errors.slice(0, 5) };
  await setRunStatus(runId, "completed", { stats });
  await auditAcquisition(userId, "acquisition.discovery.completed", "discovery_run", runId, stats);
}

/** Adds a single administrator-supplied URL to a run and queues it for review. */
export async function addManualCandidate(input: {
  runId: string;
  url: string;
  context: SubjectContext;
  userId: string | null;
}): Promise<string> {
  const domain = domainOf(input.url);
  if (!domain) throw new Error("Enter a full http(s) URL.");
  const id = await addCandidate({
    runId: input.runId,
    url: input.url,
    domain,
    title: input.url.split("/").pop() ?? input.url,
    score: 1,
    reason: JSON.stringify({ note: "Added manually by an administrator", context: input.context }),
  });
  if (!id) throw new Error("That URL is already in this run.");
  const jobId = await createJob({
    candidateId: id,
    payload: {
      ...input.context,
      categorySlug: KIND_CATEGORY[input.context.kind] ?? "syllabus",
      confidence: 1,
      sourceProvider: "manual",
      // Administrator-supplied URLs are not crawled: robots.txt is recorded but
      // does not block the administrator's own explicit request.
      importMode: "manual_url",
    },
    stage: "selected",
    state: "queued",
  });
  await candidateStatus(id, "selected");
  await run("UPDATE discovered_candidates SET job_id = ? WHERE id = ?", [jobId, id]);
  await auditAcquisition(input.userId, "acquisition.candidate.added", "discovered_candidate", id, { url: input.url });
  return jobId;
}

/** Creates a run for one manually supplied URL. */
export async function createManualRun(url: string, context: SubjectContext, userId: string | null): Promise<{ runId: string; jobId: string }> {
  const runId = await createRun({ mode: "manual", scope: { url, subjectId: context.subjectId }, userId });
  const jobId = await addManualCandidate({ runId, url, context, userId });
  await setRunStatus(runId, "completed", { stats: { discovered: 1, selected: 1, mode: "manual" } });
  return { runId, jobId };
}
