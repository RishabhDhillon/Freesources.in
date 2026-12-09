/**
 * robots.txt for the Cloudflare acquisition Worker.
 *
 * This is a self-contained parser, not the Node `lib/acquisition/safety.ts`
 * implementation: the Worker bundle cannot import Node modules. It honours
 * `Allow`/`Disallow` rules **for our user agent's group** (falling back to
 * `*`), using longest-match precedence, instead of the old blanket
 * "Disallow: /" check.
 *
 * It is deliberately the same policy as the Node crawler: no rule means allow,
 * the most specific matching rule wins, and an `Allow` wins a tie.
 */

export type RobotsRules = {
  /** Rule paths for the selected group, most specific first when matching. */
  disallow: string[];
  allow: string[];
  crawlDelayMs: number;
  /** True when robots.txt was read successfully (or was absent). */
  fetched: boolean;
};

export const EMPTY_RULES: RobotsRules = { disallow: [], allow: [], crawlDelayMs: 0, fetched: false };

type Group = { agents: string[]; disallow: string[]; allow: string[]; crawlDelayMs: number };

/** Our group name, lower case, as it appears in robots.txt. */
const BOT_AGENT = "freeresourcesbot";

export function parseRobots(text: string, agent = BOT_AGENT): RobotsRules {
  const groups: Group[] = [];
  let current: Group | null = null;
  let expectingAgent = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split("#")[0].trim();
    if (!line) continue;
    const index = line.indexOf(":");
    if (index < 0) continue;
    const key = line.slice(0, index).trim().toLowerCase();
    const value = line.slice(index + 1).trim();

    if (key === "user-agent") {
      if (!current || !expectingAgent) {
        current = { agents: [], disallow: [], allow: [], crawlDelayMs: 0 };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      expectingAgent = true;
      continue;
    }
    expectingAgent = false;
    if (!current) continue;
    if (key === "disallow" && value) current.disallow.push(value);
    else if (key === "allow" && value) current.allow.push(value);
    else if (key === "crawl-delay") {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds > 0) current.crawlDelayMs = Math.min(60_000, seconds * 1000);
    }
  }

  const wanted = agent.toLowerCase();
  const exact = groups.filter((group) => group.agents.includes(wanted));
  const wildcard = groups.filter((group) => group.agents.includes("*"));
  const chosen = exact.length ? exact : wildcard;
  return {
    disallow: chosen.flatMap((group) => group.disallow),
    allow: chosen.flatMap((group) => group.allow),
    crawlDelayMs: chosen.reduce((max, group) => Math.max(max, group.crawlDelayMs), 0),
    fetched: true,
  };
}

/** `*` is any run of characters, a trailing `$` anchors the end. */
function ruleMatches(rule: string, targetPath: string): boolean {
  const anchored = rule.endsWith("$");
  const body = anchored ? rule.slice(0, -1) : rule;
  const pattern = body
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  const regex = new RegExp(`^${pattern}${anchored ? "$" : ""}`);
  return regex.test(targetPath);
}

/**
 * Longest matching rule wins; `Allow` wins a tie; no match means allowed.
 * `Disallow: /` therefore blocks everything, and `Disallow: /admin` blocks only
 * that path.
 */
export function pathAllowed(rules: RobotsRules, url: string | URL): boolean {
  const target = typeof url === "string" ? new URL(url) : url;
  const targetPath = `${target.pathname}${target.search}`;
  let best: { length: number; allowed: boolean } | null = null;

  const consider = (rule: string, allowed: boolean) => {
    if (!ruleMatches(rule, targetPath)) return;
    const length = rule.replace(/[*$]/g, "").length;
    if (!best || length > best.length || (length === best.length && allowed)) {
      best = { length, allowed };
    }
  };
  for (const rule of rules.disallow) consider(rule, false);
  for (const rule of rules.allow) consider(rule, true);
  return best ? (best as { allowed: boolean }).allowed : true;
}

const cache = new Map<string, { rules: RobotsRules; at: number }>();
const TTL_MS = 6 * 60 * 60 * 1000;

export function clearRobotsCache(): void {
  cache.clear();
}

/**
 * Fetches and caches robots.txt per origin. A missing file or a network failure
 * allows the request, matching the Node crawler.
 */
export async function robotsAllows(url: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  const origin = target.origin;
  const hit = cache.get(origin);
  let rules: RobotsRules;
  if (hit && Date.now() - hit.at < TTL_MS) {
    rules = hit.rules;
  } else {
    try {
      const response = await fetchImpl(`${origin}/robots.txt`, {
        redirect: "follow",
        headers: { "User-Agent": "FreeResourcesBot/1.0 (+https://freeresources.in/about)" },
      });
      rules = response.ok ? parseRobots((await response.text()).slice(0, 200_000)) : EMPTY_RULES;
    } catch {
      rules = EMPTY_RULES;
    }
    cache.set(origin, { rules, at: Date.now() });
  }
  return pathAllowed(rules, target);
}
