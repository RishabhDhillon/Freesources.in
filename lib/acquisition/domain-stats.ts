/**
 * Domain yield statistics and page-budget allocation (Crawler v2, Phase 3).
 *
 * `domain_stats` records what each domain produced. Page budget is split with
 * Thompson sampling from Beta(accepted + 1, rejected + 1): a domain that keeps
 * producing accepted documents gets more pages, and an unseen domain is not
 * starved because it starts from its credibility.
 */
import { all, run } from "../db";

export type DomainStat = {
  domain: string;
  accepted: number;
  rejected: number;
  discovered: number;
  last_crawled_at: string | null;
};

export async function domainStats(domains?: string[]): Promise<DomainStat[]> {
  if (domains && domains.length === 0) return [];
  const rows = await all<DomainStat>(
    domains
      ? `SELECT domain, accepted, rejected, discovered, last_crawled_at FROM domain_stats
          WHERE domain IN (${domains.map(() => "?").join(",")})`
      : "SELECT domain, accepted, rejected, discovered, last_crawled_at FROM domain_stats",
    domains ?? [],
  );
  return rows;
}

export function yieldOf(stat: Pick<DomainStat, "accepted" | "rejected"> | undefined, credibility = 0.3): number {
  if (!stat) return Math.max(0, Math.min(1, credibility));
  const total = stat.accepted + stat.rejected;
  if (total === 0) return Math.max(0, Math.min(1, credibility));
  return stat.accepted / total;
}

/** One Beta(α, β) draw without external libraries (two gamma draws). */
function betaDraw(alpha: number, beta: number, random: () => number = Math.random): number {
  const gamma = (shape: number): number => {
    // Marsaglia–Tsang for shape >= 1; boost smaller shapes by the standard trick.
    if (shape < 1) {
      const u = Math.max(Number.EPSILON, random());
      return gamma(shape + 1) * Math.pow(u, 1 / shape);
    }
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let x: number;
      let v: number;
      do {
        const u1 = Math.max(Number.EPSILON, random());
        const u2 = random();
        x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        v = 1 + c * x;
      } while (v <= 0);
      v = v * v * v;
      const u = random();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v;
      if (Math.log(Math.max(Number.EPSILON, u)) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
    return d;
  };
  const left = gamma(alpha);
  const right = gamma(beta);
  const sum = left + right;
  return sum > 0 ? left / sum : alpha / (alpha + beta);
}

/**
 * Splits `totalPages` across domains by Thompson sampling, with at least one
 * page each so no source is skipped entirely.
 */
export function allocateBudget(
  entries: { domain: string; credibility?: number; stat?: Pick<DomainStat, "accepted" | "rejected"> }[],
  totalPages: number,
  random: () => number = Math.random,
): Record<string, number> {
  if (!entries.length) return {};
  const budget: Record<string, number> = {};
  for (const entry of entries) budget[entry.domain] = 1;
  let remaining = Math.max(0, totalPages - entries.length);
  const draws = entries.map((entry) => ({
    domain: entry.domain,
    value: betaDraw((entry.stat?.accepted ?? 0) + 1, (entry.stat?.rejected ?? 0) + 1, random),
  }));
  const total = draws.reduce((sum, draw) => sum + draw.value, 0) || 1;
  for (const draw of draws) {
    const share = Math.floor((draw.value / total) * remaining);
    budget[draw.domain] += share;
  }
  remaining -= Object.values(budget).reduce((sum, value) => sum + value, 0) - entries.length;
  // Hand out the rounding remainder to the strongest draw first.
  draws.sort((a, b) => b.value - a.value);
  let index = 0;
  while (remaining > 0 && draws.length) {
    budget[draws[index % draws.length].domain] += 1;
    remaining -= 1;
    index += 1;
  }
  return budget;
}

export async function recordDiscovered(domain: string, count = 1): Promise<void> {
  await run(
    `INSERT INTO domain_stats (domain, accepted, rejected, discovered, last_crawled_at)
     VALUES (?, 0, 0, ?, datetime('now'))
     ON CONFLICT(domain) DO UPDATE SET discovered = discovered + ?, last_crawled_at = datetime('now')`,
    [domain, count, count],
  ).catch(() => undefined);
}

export async function recordReviewOutcome(domain: string, accepted: boolean): Promise<void> {
  await run(
    `INSERT INTO domain_stats (domain, accepted, rejected, discovered, last_crawled_at)
     VALUES (?, ?, ?, 0, datetime('now'))
     ON CONFLICT(domain) DO UPDATE SET accepted = accepted + ?, rejected = rejected + ?`,
    [domain, accepted ? 1 : 0, accepted ? 0 : 1, accepted ? 1 : 0, accepted ? 0 : 1],
  ).catch(() => undefined);
}
