import { one } from "@/lib/db";
import { fail, guardOrigin, requireAdminApi } from "@/lib/http";
import { parseCommand } from "@/lib/acquisition/commands";
import { aiProviderInfo, searchProviderInfo } from "@/lib/acquisition/providers";
import { listRecommendations, researchSources } from "@/lib/acquisition/research";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function num(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function GET() {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;
  return Response.json(
    {
      ai: aiProviderInfo(),
      search: searchProviderInfo(),
      pending: await listRecommendations("pending"),
      approved: await listRecommendations("approved"),
      rejected: (await listRecommendations("rejected")).slice(0, 20),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const blocked = guardOrigin(request);
  if (blocked) return blocked;
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return fail("Expected a JSON request body.", 400);
  }

  const command = text(body.command);
  if (command.length < 3) return fail("Describe what to research in a sentence.", 422);
  if (command.length > 2000) return fail("Keep research instructions under 2,000 characters.", 413);

  const parsed = await parseCommand(command);
  const subjectId = text(body.subjectId) || parsed.subjectId;
  const subject = subjectId
    ? await one<{ id: string; name: string; semester: number }>("SELECT id, name, semester FROM subjects WHERE id = ?", [subjectId])
    : undefined;

  const kinds = Array.isArray(body.kinds)
    ? (body.kinds as unknown[]).filter((kind): kind is string => typeof kind === "string").slice(0, 6)
    : parsed.kinds;

  try {
    const outcome = await researchSources({
      command,
      subjectId: subject?.id ?? null,
      subjectName: subject?.name ?? parsed.subjectName,
      semester: subject?.semester ?? parsed.semester,
      kinds,
      yearFrom: num(body.yearFrom) ?? parsed.yearFrom,
      yearTo: num(body.yearTo) ?? parsed.yearTo,
      limit: num(body.limit) ?? 6,
      userId: auth.user.id,
    });

    return Response.json(
      {
        ok: outcome.status === "completed",
        status: outcome.status,
        message: outcome.message,
        runId: outcome.runId,
        aiUsed: outcome.aiUsed,
        searchProvider: outcome.searchProvider,
        queries: outcome.queries,
        recommendations: outcome.recommendations,
      },
      { status: outcome.status === "not_configured" ? 501 : outcome.status === "failed" ? 502 : 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Research failed.", 500);
  }
}
