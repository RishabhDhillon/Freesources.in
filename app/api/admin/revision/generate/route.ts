import { fail, guardOrigin, ok, requireAdminApi } from "@/lib/http";
import { generateSheet, listPendingSheets, revisionCoverage } from "@/lib/academic/revision-content";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Bulk generation endpoint for OKNotes self-made revision sheets.
 *
 * Deliberately bounded: one request generates a few sheets and reports what
 * remains, so a rate limit or a slow provider never turns into a timeout that
 * loses work. The caller repeats until `remaining` reaches zero.
 *
 * R2 is only bound inside the Worker, so this must run here rather than in a
 * local script.
 */

export async function GET() {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;
  const pending = await listPendingSheets(200);
  return Response.json(
    { ok: true, remaining: pending.length, coverage: await revisionCoverage() },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const blocked = guardOrigin(request);
  if (blocked) return blocked;
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const limit = Math.min(Math.max(Number(body.limit) || 2, 1), 4);
  const force = body.force === true;

  const pending = await listPendingSheets(limit);
  if (!pending.length) {
    return Response.json(
      { ok: true, generated: [], remaining: 0, message: "Every seeded unit already has its sheets." },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const generated = [];
  for (const item of pending) {
    generated.push(await generateSheet(item.unit, item.kind, force));
  }

  const remaining = (await listPendingSheets(200)).length;
  const failures = generated.filter((entry) => !entry.ok);
  return Response.json(
    {
      ok: failures.length === 0,
      generated,
      remaining,
      message:
        failures.length === 0
          ? `Generated ${generated.length} sheet(s); ${remaining} remaining.`
          : `${generated.length - failures.length} generated, ${failures.length} failed; ${remaining} remaining.`,
    },
    { status: failures.length === generated.length ? 502 : 200, headers: { "Cache-Control": "no-store" } },
  );
}

export async function DELETE() {
  return fail("Revision sheets are removed from the admin library, not through this endpoint.", 405);
}
