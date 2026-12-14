import { timingSafeEqual } from "node:crypto";

import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { createSession, getCurrentUser } from "@/lib/auth";
import { signInWithGoogle } from "@/lib/learners";
import {
  appOrigin,
  exchangeCode,
  fetchGoogleIdentity,
  googleConfig,
  OAUTH_COOKIE,
  redirectUri,
  safeNext,
} from "@/lib/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type StoredState = { state: string; verifier: string; next: string };

function sameState(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function readState(raw: string | undefined): StoredState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredState>;
    if (typeof parsed.state !== "string" || typeof parsed.verifier !== "string") return null;
    return { state: parsed.state, verifier: parsed.verifier, next: safeNext(parsed.next) };
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = appOrigin(request);
  const store = await cookies();
  const saved = readState(store.get(OAUTH_COOKIE)?.value);
  // Single use: the state cookie is cleared whatever the outcome.
  store.delete(OAUTH_COOKIE);

  const check = { headers: { "Cache-Control": "no-store" } };
  const back = (params: string) => NextResponse.redirect(new URL(`/login?${params}`, origin), check);

  if (url.searchParams.get("error")) return back("error=google-cancelled");

  const code = url.searchParams.get("code") ?? "";
  const state = url.searchParams.get("state") ?? "";
  if (!code) return back("error=google-missing-code");
  if (!saved || !state || !sameState(state, saved.state)) {
    console.warn("[auth] google callback rejected: state mismatch");
    return back("error=google-state");
  }
  if (!googleConfig().configured) return back("error=google-not-configured");

  try {
    const accessToken = await exchangeCode({
      code,
      verifier: saved.verifier,
      redirectUri: redirectUri(request),
    });
    const identity = await fetchGoogleIdentity(accessToken);
    if (!identity.emailVerified || !identity.email) {
      return back("error=google-email");
    }

    const current = await getCurrentUser();
    const result = await signInWithGoogle(identity, current?.id ?? null);
    await createSession(result.userId);

    const destination = result.needsName
      ? `/learner?welcome=1${saved.next ? `&next=${encodeURIComponent(saved.next)}` : ""}`
      : saved.next || "/my-learning?welcome=1";
    // A profile without a university gets the one-time picker first; the picker
    // carries the original destination, and skipping still lands there.
    const afterLogin =
      !result.needsName && !result.profile.universitySlug
        ? `/welcome/university?next=${encodeURIComponent(destination)}`
        : destination;
    return NextResponse.redirect(new URL(afterLogin, origin), check);
  } catch (error) {
    console.warn("[auth] google sign-in failed:", error instanceof Error ? error.message : error);
    return back("error=google-failed");
  }
}
