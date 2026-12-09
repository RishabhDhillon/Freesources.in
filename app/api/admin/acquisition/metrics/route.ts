import { fail, requireAdminApi } from "@/lib/http";
import { acquisitionMetrics } from "@/lib/acquisition/metrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/acquisition/metrics
 *
 * Crawler v2 Phase 4: review-queue precision, accepted cost and yield per domain
 * and per query template. Read-only; no network calls. The query work lives in
 * `lib/acquisition/metrics.ts` so it can be tested without a session.
 */
export async function GET() {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;

  try {
    return Response.json(await acquisitionMetrics());
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Metrics could not be read.", 500);
  }
}
