import { defineCloudflareConfig } from "@opennextjs/cloudflare";

/**
 * OpenNext build configuration for the Next.js site.
 *
 * No incremental cache is configured on purpose: Next.js ISR needs a shared
 * cache (R2, KV or D1), and that would add storage, writes and a new dependency.
 * Public pages are cached instead by the Worker's own edge cache in
 * `workers/web-entry.js`, which uses the free Cache API and never stores a
 * response that carried a cookie. `wrangler.web.jsonc` supplies the D1 (`DB`)
 * and R2 (`FILES`) bindings.
 */
export default defineCloudflareConfig({});
