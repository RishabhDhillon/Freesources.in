import { fail, requireAdminApi } from "@/lib/http";
import { aiProviderInfo, checkAiHealth, checkSearchHealth, searchProviderInfo } from "@/lib/acquisition/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/acquisition/health        -> configuration only (no network)
 * GET /api/admin/acquisition/health?probe=1 -> live provider checks
 *
 * Messages are passed through redactSecrets(), so an echoed key can never reach
 * the browser or a log.
 */
export async function GET(request: Request) {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;

  const probe = new URL(request.url).searchParams.get("probe");
  if (probe !== "1") {
    const ai = aiProviderInfo();
    const search = searchProviderInfo();
    return Response.json(
      {
        probed: false,
        ai: {
          configured: ai.configured,
          provider: ai.provider,
          providerLabel: ai.providerLabel,
          model: ai.model,
          endpointHost: ai.endpointHost,
          status: ai.configured ? "unknown" : "not_configured",
          ok: null,
          message: ai.configured ? "Configured; add ?probe=1 for a live check." : `Set ${ai.keyVariable}.`,
        },
        search: {
          configured: search.configured,
          provider: search.provider,
          status: search.configured ? "unknown" : "not_configured",
          ok: null,
          message: search.configured ? "Configured; add ?probe=1 for a live check." : `Set ${search.keyVariable}.`,
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const [ai, search] = await Promise.all([await checkAiHealth(), await checkSearchHealth()]);
    return Response.json({ probed: true, ai, search }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Health check failed.", 500);
  }
}
