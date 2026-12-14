/**
 * User-Agent classification for analytics writes.
 *
 * Only the small set of automated clients that really visit the public pages is
 * matched. An unfamiliar User-Agent is treated as a person: the site must never
 * punish a real student for a browser it has not seen before.
 */
const AUTOMATED = /bot\b|crawler|spider|slurp|headlesschrome|puppeteer|playwright|python-requests|python-urllib|curl\/|wget\/|facebookexternalhit|embedly|preview|monitor|uptime|scrapy/i;

export function isAutomatedClient(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return AUTOMATED.test(userAgent);
}
