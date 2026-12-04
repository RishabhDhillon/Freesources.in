import { NextResponse } from "next/server";

import { getSubjectCatalogue, getUnitCatalogue } from "@/lib/catalogue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public unified resource API.
 *
 * Returns exactly what the subject and unit pages render, so a PDF that is
 * reachable here is reachable to a student, and vice versa. Used by Parrot AI
 * and by the end-to-end publication verification step.
 *
 *   GET /api/catalogue?subject=bcs301-aktu-btech-cse-sem3
 *   GET /api/catalogue?subject=bcs301-aktu-btech-cse-sem3&unit=2
 *   GET /api/catalogue?code=BCS301
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const slug = url.searchParams.get("subject")?.trim() ?? "";
  const code = url.searchParams.get("code")?.trim() ?? "";
  const unitParam = url.searchParams.get("unit");

  let resolvedSlug = slug;
  if (!resolvedSlug && code) {
    const { findSubjectMatches } = await import("@/lib/catalogue");
    const match = await findSubjectMatches({ code });
    resolvedSlug = match?.subject.slug ?? "";
  }

  if (!resolvedSlug) {
    return NextResponse.json({ error: "Provide ?subject=<slug> or ?code=<course code>." }, { status: 400 });
  }

  const unit = unitParam ? Number(unitParam) : null;
  const data = unit ? await getUnitCatalogue(resolvedSlug, unit) : await getSubjectCatalogue(resolvedSlug);
  if (!data) return NextResponse.json({ error: "Subject or unit not found." }, { status: 404 });

  return NextResponse.json(
    {
      subject: data.subject,
      units: data.units,
      total: data.items.length,
      items: data.items,
      sections: data.sections,
    },
    { headers: { "Cache-Control": "public, max-age=60", "X-Catalogue": "oknotes" } },
  );
}
