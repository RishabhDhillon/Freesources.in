import { one } from "@/lib/db";
import { fail, guardOrigin, ok, requireAdminApi } from "@/lib/http";
import { KIND_LABELS, listSubjects, parseCommand } from "@/lib/acquisition/commands";
import { coverageSummary, recommendNextJob, subjectCoverage } from "@/lib/acquisition/coverage";
import { createRun } from "@/lib/acquisition/queue";
import { listRecommendations, researchSources } from "@/lib/acquisition/research";
import { auditAcquisition } from "@/lib/acquisition/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET: the subjects and templates the console offers. */
export async function GET() {
  const auth = await requireAdminApi();
  if (auth.error) return auth.error;
  return Response.json(
    {
      subjects: await listSubjects(),
      kinds: Object.entries(KIND_LABELS).map(([key, label]) => ({ key, label })),
      templates: [
        "Collect AKTU CSE semester 3 Data Structures PYQs from 2020 to 2025.",
        "Find official sources for COA notes and recommend which sources to collect from.",
        "Collect Digital Electronics notes, PYQs and solved papers. Prioritize freely accessible PDFs from reliable sources.",
        "Search for missing DSTL resources and propose a collection plan.",
      ],
      coverage: await coverageSummary(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * POST: parse a free-text command into a structured task.
 *
 * Without `execute` this is a dry plan the administrator can inspect. With
 * `execute` a collection run is queued (or research is performed) and nothing is
 * published: collected files always stop in the review queue.
 */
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

  const command = typeof body.command === "string" ? body.command.trim() : "";
  if (command.length < 3) return fail("Type a command first.", 422);
  if (command.length > 2000) return fail("Keep commands under 2,000 characters.", 413);

  const execute = body.execute === true;
  const parsed = await parseCommand(command);
  const subject = parsed.subjectId
    ? await one<{ id: string; name: string; semester: number }>("SELECT id, name, semester FROM subjects WHERE id = ?", [parsed.subjectId])
    : undefined;

  const requiresApproval =
    parsed.intent === "research" || (!parsed.subjectId && parsed.intent !== "coverage");

  if (parsed.intent === "unknown") {
    return fail(
      "Command not understood. Try: “Collect AKTU CSE semester 3 Data Structures PYQs from 2020 to 2025.”",
      422,
    );
  }

  if (!execute) {
    return ok({
      plan: {
        command,
        intent: parsed.intent,
        subject: subject ? { id: subject.id, name: subject.name, semester: subject.semester } : null,
        subjectName: parsed.subjectName,
        semester: parsed.semester,
        kinds: parsed.kinds.map((kind) => ({ key: kind, label: KIND_LABELS[kind] })),
        years: [parsed.yearFrom, parsed.yearTo],
        limit: parsed.limit,
        requiresApproval,
        explanation: parsed.explanation,
      },
      coverage: parsed.subjectId ? await subjectCoverage(parsed.subjectId) : null,
      recommendation: parsed.intent === "coverage" ? await recommendNextJob(parsed.semester) : null,
    });
  }

  if (parsed.intent === "coverage") {
    return ok({
      executed: false,
      intent: "coverage",
      summary: await coverageSummary(parsed.semester),
      recommendation: await recommendNextJob(parsed.semester),
      coverage: parsed.subjectId ? await subjectCoverage(parsed.subjectId) : null,
    });
  }

  if (parsed.intent === "research") {
    if (!parsed.subjectId) {
      return fail(
        "That command needs a subject I can match in the catalogue. Name it exactly (for example “Data Structures”) or pick a subject in the console.",
        422,
      );
    }
    const outcome = await researchSources({
      command,
      subjectId: parsed.subjectId,
      subjectName: parsed.subjectName,
      semester: parsed.semester,
      kinds: parsed.kinds,
      yearFrom: parsed.yearFrom,
      yearTo: parsed.yearTo,
      limit: parsed.limit,
      userId: auth.user.id,
    });
    await auditAcquisition(auth.user.id, "acquisition.research.command", "research_run", outcome.runId, {
      command,
      status: outcome.status,
    });
    return Response.json(
      {
        executed: outcome.status === "completed",
        intent: "research",
        status: outcome.status,
        message: outcome.message,
        runId: outcome.runId,
        recommendations: outcome.recommendations,
      },
      { status: outcome.status === "not_configured" ? 501 : 200, headers: { "Cache-Control": "no-store" } },
    );
  }

  // Collection from approved sources. New domains still need approval, which is
  // why `requiresApproval` is reported back to the caller.
  if (!parsed.subjectId) {
    return fail(
      "I could not match that subject to an AKTU subject. Name it exactly or approve a research plan first.",
      422,
    );
  }
  // Collect only from domains the administrator approved for this subject, so a
  // typed command can never widen collection to an unreviewed source.
  const approvedDomains = (await listRecommendations("approved"))
    .filter((source) => !source.subject_id || source.subject_id === parsed.subjectId)
    .map((source) => source.domain);
  const runId = await createRun({
    mode: "source",
    scope: {
      universitySlug: "aktu",
      subjectId: parsed.subjectId,
      semester: parsed.semester,
      kinds: parsed.kinds,
      yearFrom: parsed.yearFrom,
      yearTo: parsed.yearTo,
      sourceDomains: approvedDomains,
      limit: parsed.limit,
    },
    userId: auth.user.id,
  });
  await auditAcquisition(auth.user.id, "acquisition.collection.command", "discovery_run", runId, {
    command,
    subjectId: parsed.subjectId,
    kinds: parsed.kinds,
    years: [parsed.yearFrom, parsed.yearTo],
  });

  return ok({
    executed: true,
    intent: "collect",
    runId,
    status: "queued",
    subject: { id: subject?.id ?? parsed.subjectId, name: subject?.name ?? parsed.subjectName },
    kinds: parsed.kinds,
    years: [parsed.yearFrom, parsed.yearTo],
    note: "Queued. The worker downloads and validates the documents; every file stops in the review queue before publication.",
  });
}
