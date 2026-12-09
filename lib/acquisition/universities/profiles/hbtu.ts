import type { UniversityProfile } from "../types";

/**
 * Stub second profile (Crawler v2 Phase 2 acceptance).
 *
 * It proves that a new university is one file plus a registry entry: domains,
 * code pattern, markers and query prefix are data, not code. Extend it with the
 * real index URLs and subject codes before enabling it in production.
 */
export const hbtuProfile: UniversityProfile = {
  slug: "hbtu",
  name: "Harcourt Butler Technical University",
  shortName: "HBTU",
  domains: ["hbtu.ac.in"],
  indexUrls: ["https://hbtu.ac.in/"],
  subjectCodeRegex: "(?:CS|EC|ME|CE|EE|CH|BT)-?[0-9]{3,4}",
  paperMarkers: ["Roll No", "Max Marks", "Time", "Total Marks"],
  unitHeadingRegex: "unit\\s*[-:]?\\s*(?:[ivx]{1,4}|[0-9]{1,2})\\b",
  filenameHints: ["hbtu", "syllabus", "notes", "sem"],
  rejectUrlPatterns: ["ordinance", "notification", "circular", "tender"],
  queryPrefix: "HBTU",
};
