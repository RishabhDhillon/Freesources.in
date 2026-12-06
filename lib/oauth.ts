import { createHash, randomBytes } from "node:crypto";

/**
 * Google OAuth 2.0 (authorization code + PKCE).
 *
 * Only the public profile is requested (openid email profile). The email is
 * stored on the existing `users` row for account matching but is never rendered
 * in a public page, an API response or the learner listing.
 *
 * Configuration is read from the Worker environment:
 *   GOOGLE_CLIENT_ID      public client id
 *   GOOGLE_CLIENT_SECRET  server-only secret (Worker secret, never in the client)
 *   APP_ORIGIN            optional fixed origin, e.g. https://oknotes.in
 */

export const OAUTH_COOKIE = "fr_oauth";
export const OAUTH_SCOPE = "openid email profile";

export type GoogleConfig = {
  clientId: string;
  clientSecret: string;
  configured: boolean;
};

export function googleConfig(): GoogleConfig {
  const clientId = (process.env.GOOGLE_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET ?? "").trim();
  return { clientId, clientSecret, configured: Boolean(clientId && clientSecret) };
}

/**
 * The origin Google will redirect back to. A wrong value here is the usual
 * cause of `redirect_uri_mismatch`, so it is derived from configuration rather
 * than from an untrusted header whenever configuration exists.
 */
export function appOrigin(request: Request): string {
  const configured = (process.env.APP_ORIGIN ?? process.env.NEXT_PUBLIC_SITE_URL ?? "").trim();
  if (configured) return configured.replace(/\/$/, "");
  const url = new URL(request.url);
  return url.origin;
}

export function redirectUri(request: Request): string {
  const explicit = (process.env.GOOGLE_REDIRECT_URI ?? "").trim();
  return explicit || `${appOrigin(request)}/api/auth/google/callback`;
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function codeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** Only an internal path may be used as a post-login destination. */
export function safeNext(value: string | null | undefined): string {
  if (!value) return "";
  if (!value.startsWith("/") || value.startsWith("//")) return "";
  if (value.length > 300) return "";
  return value;
}

export function authorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
}): string {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", OAUTH_SCOPE);
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("access_type", "online");
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

export type GoogleIdentity = {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
};

export class GoogleAuthError extends Error {}

export async function exchangeCode(input: {
  code: string;
  verifier: string;
  redirectUri: string;
}): Promise<string> {
  const config = googleConfig();
  if (!config.configured) throw new GoogleAuthError("Google sign-in is not configured on this server.");

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: input.code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: input.redirectUri,
      grant_type: "authorization_code",
      code_verifier: input.verifier,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await response.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string };
  if (!response.ok || !data.access_token) {
    throw new GoogleAuthError(data.error_description || data.error || "Google rejected the sign-in code.");
  }
  return data.access_token;
}

export async function fetchGoogleIdentity(accessToken: string): Promise<GoogleIdentity> {
  const response = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new GoogleAuthError("Google did not return the profile for this session.");
  const data = (await response.json()) as {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };
  if (!data.sub) throw new GoogleAuthError("Google did not return an account identifier.");

  const email = (data.email ?? "").trim().toLowerCase();
  return {
    sub: data.sub,
    email,
    emailVerified: data.email_verified === true,
    name: (data.name ?? "").trim() || null,
    picture: data.picture ?? null,
  };
}
