/**
 * Entry point for the site Worker.
 *
 * `wrangler.web.jsonc` points `main` here instead of at `.open-next/worker.js`
 * so the same deployed Worker can also receive Cloudflare Cron Triggers. The
 * OpenNext fetch handler, Durable Object classes and assets binding are reused
 * unchanged; only `scheduled` is added.
 *
 * The cron handler does not re-implement the pipeline. It calls the app's own
 * `/api/admin/acquisition/tick` route in-process through the OpenNext fetch
 * handler, so the scheduled work uses exactly the same code path (and the same
 * D1/R2/AI bindings) as the admin UI. In-process means no network subrequest,
 * so there is no same-zone loop.
 *
 * If `ACQUISITION_TICK_TOKEN` is not set the tick is skipped with a log line
 * rather than failing the cron.
 */

import openNext from "../.open-next/worker.js";

export * from "../.open-next/worker.js";

export default {
  fetch(request, env, ctx) {
    return openNext.fetch(request, env, ctx);
  },

  async scheduled(controller, env, ctx) {
    const token = env.ACQUISITION_TICK_TOKEN || "";
    if (!token) {
      console.warn("[cron] ACQUISITION_TICK_TOKEN is not set; autonomous tick skipped.");
      return;
    }

    const origin = env.NEXT_PUBLIC_SITE_URL || "https://oknotes.in";
    let request;
    try {
      request = new Request(`${origin}/api/admin/acquisition/tick`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-acquisition-tick": token },
        body: JSON.stringify({ cron: controller.cron, scheduledTime: controller.scheduledTime }),
      });
    } catch (error) {
      console.error("[cron] could not build tick request:", error && error.message);
      return;
    }

    try {
      const response = await openNext.fetch(request, env, ctx);
      const body = await response.text();
      console.log(`[cron] tick ${response.status} cron=${controller.cron} ${body.slice(0, 600)}`);
    } catch (error) {
      console.error("[cron] tick failed:", error && error.message);
    }
  },
};
