/**
 * University profile type and runtime validation (Crawler v2, Phase 2).
 *
 * A profile is the only place university-specific literals live: domains,
 * subject-code pattern, exam-paper markers, unit-heading pattern, filename hints
 * and URL reject patterns. Everything that scores or verifies a document takes
 * a profile as an argument.
 */
import { z } from "zod";

export const DOC_KIND_VALUES = [
  "syllabus",
  "notes",
  "pyq",
  "solved-papers",
  "question-bank",
  "lab-manual",
] as const;

export const DocKindSchema = z.enum(DOC_KIND_VALUES);

export const UniversityProfileSchema = z.object({
  slug: z.string().min(2).max(40).regex(/^[a-z0-9-]+$/, "slug must be lowercase letters, digits and dashes"),
  name: z.string().min(2).max(160),
  /** Short name used in search queries ("AKTU"). */
  shortName: z.string().min(2).max(40).optional(),
  /** Domains treated as official for this university, without www. */
  domains: z.array(z.string().min(3)).default([]),
  indexUrls: z.array(z.string().url()).default([]),
  subjectCodeRegex: z.string().max(400).optional(),
  schemeYearRegex: z.string().max(200).optional(),
  paperMarkers: z.array(z.string().min(2)).default([]),
  unitHeadingRegex: z.string().max(200).optional(),
  /** Extra search words per kind, for example pyq: ["previous year", "question paper"]. */
  kindAliases: z.record(z.array(z.string())).optional(),
  filenameHints: z.array(z.string().min(2)).default([]),
  rejectUrlPatterns: z.array(z.string().min(2)).default([]),
  /** Prefix used in search queries when shortName is absent. */
  queryPrefix: z.string().max(80).optional(),
});

export type UniversityProfile = z.infer<typeof UniversityProfileSchema>;

export type DocKind = (typeof DOC_KIND_VALUES)[number];

/** True when the host is the profile's domain or a subdomain of it. */
export function isOfficialHost(profile: UniversityProfile, host: string | null | undefined): boolean {
  if (!host) return false;
  const clean = host.toLowerCase().replace(/^www\./, "");
  return profile.domains.some((domain) => clean === domain.toLowerCase() || clean.endsWith(`.${domain.toLowerCase()}`));
}
