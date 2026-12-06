import { NextResponse } from "next/server";

import { createSession, getCurrentUser } from "@/lib/auth";
import { clientIp, fail, guardOrigin, rateLimit } from "@/lib/http";
import {
  cleanName,
  createLearner,
  clearLearningHistory,
  getLearner,
  nameLooksUsable,
  updateLearner,
  type LearnerProfile,
} from "@/lib/learners";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function payload(profile: LearnerProfile | null) {
  return {
    name: profile?.displayName ?? null,
    publicListing: profile?.publicListing ?? false,
    course: profile?.course ?? null,
    branch: profile?.branch ?? null,
    semester: profile?.semester ?? null,
    joined: profile?.createdAt ?? null,
  };
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json(payload(null), { headers: { "Cache-Control": "no-store" } });
  const profile = (await getLearner(user.id)) ?? {
    userId: user.id,
    displayName: user.name,
    publicListing: false,
    course: null,
    branch: null,
    semester: null,
    language: "en",
    createdAt: "",
  };
  return NextResponse.json(payload(profile), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const blocked = guardOrigin(request);
  if (blocked) return blocked;

  // A name is cheap to type, so profile creation is rate limited per address.
  const limited = rateLimit(`learner:create:${clientIp(request)}`, 6, 10 * 60_000);
  if (limited) return limited;

  let body: { name?: unknown };
  try {
    body = (await request.json()) as { name?: unknown };
  } catch {
    return fail("Expected a JSON body.", 400);
  }

  const name = cleanName(body.name);
  if (!nameLooksUsable(name)) return fail("Please enter a name of at least two letters.", 400);

  const existing = await getCurrentUser();
  if (existing) {
    const current = await getLearner(existing.id);
    if (current) {
      return NextResponse.json(payload(current), { headers: { "Cache-Control": "no-store" } });
    }
  }

  try {
    const profile = await createLearner(name);
    await createSession(profile.userId);
    return NextResponse.json(payload(profile), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Could not create the profile.", 500);
  }
}

export async function PATCH(request: Request) {
  const blocked = guardOrigin(request);
  if (blocked) return blocked;

  const user = await getCurrentUser();
  if (!user) return fail("Create a profile first.", 401);

  let body: {
    publicListing?: unknown;
    course?: unknown;
    branch?: unknown;
    semester?: unknown;
    clearHistory?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return fail("Expected a JSON body.", 400);
  }

  if (body.clearHistory === true) await clearLearningHistory(user.id);

  const semester = body.semester === undefined ? undefined : body.semester === null ? null : Number(body.semester);
  const profile = await updateLearner(user.id, {
    publicListing: body.publicListing === undefined ? undefined : body.publicListing === true,
    course: body.course === undefined ? undefined : body.course === null ? null : cleanName(body.course),
    branch: body.branch === undefined ? undefined : body.branch === null ? null : cleanName(body.branch),
    semester: semester === undefined || semester === null ? semester : Number.isFinite(semester) ? clampSemester(semester) : null,
  });

  if (!profile) return fail("No profile found for this session.", 404);
  return NextResponse.json(payload(profile), { headers: { "Cache-Control": "no-store" } });
}

function clampSemester(value: number): number {
  return Math.min(12, Math.max(1, Math.trunc(value)));
}
