import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import {
  authorizeUrl,
  codeChallenge,
  googleConfig,
  OAUTH_COOKIE,
  randomToken,
  redirectUri,
  safeNext,
} from "@/lib/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Starts the Google authorization-code flow with state + PKCE. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const config = googleConfig();
  if (!config.configured) {
    return NextResponse.redirect(new URL("/login?error=google-not-configured", url.origin));
  }

  const state = randomToken(24);
  const verifier = randomToken(48);
  const next = safeNext(url.searchParams.get("next"));
  const uri = redirectUri(request);

  const store = await cookies();
  store.set(OAUTH_COOKIE, JSON.stringify({ state, verifier, next }), {
    httpOnly: true,
    sameSite: "lax",
    secure: uri.startsWith("https://"),
    path: "/",
    maxAge: 600,
  });

  return NextResponse.redirect(
    authorizeUrl({
      clientId: config.clientId,
      redirectUri: uri,
      state,
      challenge: codeChallenge(verifier),
    }),
  );
}
