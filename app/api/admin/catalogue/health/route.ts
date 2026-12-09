import { fail, guardOrigin, requireAdminApi } from "@/lib/http";
import { catalogueHealth, repairCatalogue } from "@/lib/catalogue-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Visibility health check for the public academic library. */
export async function GET() {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;

  const health = await catalogueHealth();
  return Response.json({ ok: true, health }, { headers: { "Cache-Control": "no-store" } });
}

/** Repairs only the records whose intended association is unambiguous. */
export async function POST(request: Request) {
  const blocked = guardOrigin(request);
  if (blocked) return blocked;
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;

  const result = await repairCatalogue();
  const health = await catalogueHealth();
  return Response.json({ ok: true, repair: result, health }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE() {
  return fail("The catalogue is repaired, never bulk-deleted.", 405);
}
