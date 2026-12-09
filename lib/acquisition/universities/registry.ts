/**
 * Profile registry.
 *
 * Profiles are validated once with zod. An invalid profile is reported, never
 * used: the caller gets the generic profile instead, so one bad profile file
 * cannot take discovery down.
 */
import { aktuProfile } from "./profiles/aktu";
import { genericProfile } from "./profiles/generic";
import { hbtuProfile } from "./profiles/hbtu";
import { isOfficialHost, UniversityProfileSchema, type UniversityProfile } from "./types";

const RAW_PROFILES: UniversityProfile[] = [aktuProfile, hbtuProfile, genericProfile];

const validated = new Map<string, UniversityProfile>();
const failures: { slug: string; errors: string[] }[] = [];

for (const raw of RAW_PROFILES) {
  const result = UniversityProfileSchema.safeParse(raw);
  if (result.success) {
    validated.set(result.data.slug, result.data);
  } else {
    failures.push({ slug: raw.slug ?? "unknown", errors: result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) });
  }
}

export const GENERIC_PROFILE: UniversityProfile = validated.get("generic") ?? genericProfile;

/** Registration problems, for a health check or an admin warning. */
export function profileValidationFailures(): { slug: string; errors: string[] }[] {
  return [...failures];
}

export function listProfiles(): UniversityProfile[] {
  return [...validated.values()];
}

export function hasProfile(slug: string): boolean {
  return validated.has(slug.toLowerCase());
}

/** Resolves by slug; unknown slugs get the generic profile. */
export function resolveProfile(slug?: string | null): UniversityProfile {
  const key = (slug ?? "").toLowerCase().trim();
  return validated.get(key) ?? GENERIC_PROFILE;
}

/** Resolves by hostname; no match gets the generic profile. */
export function profileForDomain(host: string | null | undefined): UniversityProfile {
  for (const profile of validated.values()) {
    if (profile.slug === "generic") continue;
    if (isOfficialHost(profile, host)) return profile;
  }
  return GENERIC_PROFILE;
}

/** Validates a candidate profile without registering it. */
export function validateProfile(input: unknown): { ok: true; profile: UniversityProfile } | { ok: false; errors: string[] } {
  const result = UniversityProfileSchema.safeParse(input);
  if (result.success) return { ok: true, profile: result.data };
  return { ok: false, errors: result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) };
}
