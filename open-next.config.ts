import { defineCloudflareConfig } from "@opennextjs/cloudflare";

/**
 * OpenNext build configuration for the Next.js site.
 *
 * No incremental cache is configured: every route that reads the catalogue is
 * dynamic (it queries D1 per request), so a shared cache would only add stale
 * data. `wrangler.web.jsonc` supplies the D1 (`DB`) and R2 (`FILES`) bindings.
 */
export default defineCloudflareConfig({});
