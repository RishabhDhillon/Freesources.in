import { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { fail, guardOrigin } from "@/lib/http";
import { recordLearnerEvent } from "@/lib/learners";
import { one, run } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Adds or removes the signed-in learner's bookmark for one published resource. */
export async function POST(request: Request) {
  const blocked = guardOrigin(request);
  if (blocked) return blocked;

  const user = await getCurrentUser();
  if (!user) return fail("Create a profile first.", 401);

  let body: { resourceId?: unknown; action?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return fail("Expected a JSON body.", 400);
  }
  const resourceId = typeof body.resourceId === "string" ? body.resourceId : "";
  if (!resourceId) return fail("A resource id is required.", 400);

  const resource = await one<{ id: string }>(
    "SELECT id FROM resources WHERE id = ? AND status = 'published'",
    [resourceId],
  );
  if (!resource) return fail("That resource is not available.", 404);

  if (body.action === "remove") {
    await run("DELETE FROM learner_bookmarks WHERE user_id = ? AND resource_id = ?", [user.id, resourceId]);
    return NextResponse.json({ bookmarked: false }, { headers: { "Cache-Control": "no-store" } });
  }

  await run(
    "INSERT INTO learner_bookmarks (user_id, resource_id) VALUES (?, ?) ON CONFLICT(user_id, resource_id) DO NOTHING",
    [user.id, resourceId],
  );
  await recordLearnerEvent(user.id, "bookmark", { resourceId });
  return NextResponse.json({ bookmarked: true }, { headers: { "Cache-Control": "no-store" } });
}
