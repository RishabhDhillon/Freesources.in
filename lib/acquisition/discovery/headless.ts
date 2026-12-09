/**
 * Headless fallback (Crawler v2, step 4).
 *
 * Some official pages render their document list with JavaScript: the HTML has
 * almost no anchors and the useful links arrive later, in an XHR/JSON response.
 * A plain fetch cannot see them. This module opens such a page in a real browser
 * (Playwright) and collects PDF URLs from the DOM and from JSON/XHR responses.
 *
 * Safety, unchanged from the rest of the crawler:
 * - every request of the page is intercepted and re-checked with
 *   `assertFetchableUrl()` (SSRF, scheme, port, private address) and
 *   `robotsAllows()`; a request that fails either gate is aborted;
 * - no logins, no form filling, no clicking through an auth wall;
 * - one page per call, behind `headless_enabled` (default `0`), counted against
 *   `headless_daily_page_budget`;
 * - Playwright is an *optional* dependency. When it is not installed the module
 *   is a no-op and returns `playwright_not_installed`.
 */
import { ACQUISITION_USER_AGENT, assertFetchableUrl, robotsAllows } from "../safety";

export type HeadlessResult = {
  urls: string[];
  pages: number;
  reason: string;
};

export type HeadlessOptions = {
  /** Accept a URL (the caller applies the profile filter). */
  accept?: (url: string) => boolean;
  /** Navigation timeout. */
  timeoutMs?: number;
  /** Pages left in today's budget. Zero means "do not start". */
  budgetLeft?: number;
  /** Budget units already used today, for the caller to persist. */
  onPage?: (url: string) => Promise<void> | void;
};

const MAX_URLS = 40;
const SPA_MARKERS = /__NEXT_DATA__|__NUXT__|data-reactroot|ng-version|id=["']root["']|id=["']app["']/i;

/**
 * True when the page looks like a JavaScript app with no useful anchors.
 * A page with three or more anchors is crawled normally; the browser is never
 * started for it.
 */
export function shouldUseHeadless(html: string, anchorCount: number): boolean {
  if (anchorCount >= 3) return false;
  return SPA_MARKERS.test(html);
}

/** Absolute PDF-looking URLs inside a JSON/text body. */
export function pdfUrlsInBody(body: string, baseUrl: string): string[] {
  const found = new Set<string>();
  // JSON bodies often escape the slashes as `\/`, so a backslash before each
  // slash is optional in the match.
  const pattern = /(?:https?:\\?\/\\?\/[^"'\s<>]+?\.pdf|[\w./-]+\.pdf)(?:\?[^"'\s<>]*)?/gi;
  for (const match of body.matchAll(pattern)) {
    const raw = match[0].replace(/\\\//g, "/");
    try {
      const resolved = new URL(raw, baseUrl);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
      resolved.hash = "";
      found.add(resolved.toString());
    } catch {
      // Not a usable URL.
    }
  }
  return [...found];
}

/** True when Playwright can be loaded in this runtime. */
export async function headlessAvailable(): Promise<boolean> {
  try {
    // A non-literal specifier keeps TypeScript and the bundler out of it: the
    // package is optional and must not break a build when it is absent.
    const specifier = "playwright";
    const module = (await import(specifier)) as { chromium?: unknown };
    return Boolean(module?.chromium);
  } catch {
    return false;
  }
}

type BrowserLike = {
  newPage(): Promise<PageLike>;
  close(): Promise<void>;
};
type PageLike = {
  route(pattern: string, handler: (route: RouteLike) => Promise<void>): Promise<void>;
  // Playwright's event payload types are not imported (the package is optional).
  on(event: string, handler: (arg: unknown) => void): void;
  goto(url: string, options: Record<string, unknown>): Promise<unknown>;
  waitForLoadState(state: string, options?: Record<string, unknown>): Promise<void>;
  $$eval(selector: string, fn: (nodes: HTMLAnchorElement[]) => string[]): Promise<string[]>;
  close(): Promise<void>;
};
type RouteLike = {
  request(): { url(): string };
  continue(): Promise<void>;
  abort(): Promise<void>;
};

/**
 * Opens one page and collects PDF URLs.
 *
 * Every request the page makes passes through the SSRF and robots gates. A
 * failure returns a reason instead of throwing, so one SPA page cannot stop a
 * discovery run.
 */
export async function harvestHeadless(url: string, options: HeadlessOptions = {}): Promise<HeadlessResult> {
  if ((options.budgetLeft ?? 1) <= 0) return { urls: [], pages: 0, reason: "budget_exhausted" };
  if (!(await headlessAvailable())) {
    console.warn("[headless] Playwright is not installed; skipping the SPA fallback.");
    return { urls: [], pages: 0, reason: "playwright_not_installed" };
  }

  // The entry URL itself passes the same gates as every other crawl request.
  try {
    await assertFetchableUrl(url);
    if (!(await robotsAllows(new URL(url)))) return { urls: [], pages: 0, reason: "robots_disallowed" };
  } catch (error) {
    return { urls: [], pages: 0, reason: error instanceof Error ? `entry_blocked: ${error.message}` : "entry_blocked" };
  }

  const urls = new Set<string>();
  const add = (candidate: string | null) => {
    if (!candidate) return;
    if (!/\.pdf(\?|#|$)/i.test(candidate)) return;
    if (options.accept && !options.accept(candidate)) return;
    if (urls.size < MAX_URLS) urls.add(candidate);
  };

  let browser: BrowserLike | null = null;
  let page: PageLike | null = null;
  try {
    const specifier = "playwright";
    const playwright = (await import(specifier)) as {
      chromium: { launch(options?: Record<string, unknown>): Promise<BrowserLike> };
    };
    browser = await playwright.chromium.launch({ headless: true });
    page = await browser.newPage();

    // Every request, including XHR and subresources, is re-validated.
    await page.route("**/*", async (route) => {
      const requestUrl = route.request().url();
      try {
        const target = await assertFetchableUrl(requestUrl);
        if (!(await robotsAllows(target))) {
          await route.abort();
          return;
        }
        await route.continue();
      } catch {
        await route.abort();
      }
    });

    page.on("response", (response) => {
      const typed = response as unknown as { url(): string; headers(): Record<string, string>; text(): Promise<string> };
      try {
        add(typed.url());
      } catch {
        // A response without a URL is ignored.
      }
      const contentType = (typed.headers?.()["content-type"] ?? "").toLowerCase();
      if (!contentType.includes("json") && !contentType.includes("text/")) return;
      void typed
        .text()
        .then((body) => {
          for (const found of pdfUrlsInBody(body.slice(0, 2_000_000), url)) add(found);
        })
        .catch(() => undefined);
    });

    const timeout = Math.max(5_000, Math.min(60_000, options.timeoutMs ?? 20_000));
    await page.goto(url, { waitUntil: "domcontentloaded", timeout });
    // A short, bounded wait for the client-side data to arrive.
    await page.waitForLoadState("networkidle", { timeout: Math.min(8_000, timeout) }).catch(() => undefined);

    const domLinks = await page
      .$$eval("a[href]", (nodes: HTMLAnchorElement[]) => nodes.map((node) => node.href))
      .catch(() => [] as string[]);
    for (const link of domLinks) add(link);

    await options.onPage?.(url);
    return { urls: [...urls], pages: 1, reason: "ok" };
  } catch (error) {
    return {
      urls: [...urls],
      pages: 0,
      reason: `headless_failed: ${error instanceof Error ? error.message : "unknown"}`,
    };
  } finally {
    await page?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}
