import type { UniversityProfile } from "../types";

/**
 * Fallback profile for any university without its own file.
 *
 * It has no fixed domains and no AKTU code pattern, so subject matching leans on
 * the syllabus topics and the subject name. Adding a university means adding a
 * file like this one and registering it in `registry.ts`.
 */
export const genericProfile: UniversityProfile = {
  slug: "generic",
  name: "Generic university",
  domains: [],
  indexUrls: [],
  subjectCodeRegex: "[A-Z]{2,4}-?[0-9]{3}",
  schemeYearRegex: "\\b20\\d{2}\\b",
  paperMarkers: ["Roll No", "Max Marks", "Time", "Total Marks", "Semester"],
  unitHeadingRegex: "unit\\s*[-:]?\\s*(?:[ivx]{1,4}|[0-9]{1,2})\\b",
  kindAliases: {
    pyq: ["previous year question paper", "past paper"],
    notes: ["notes", "study material"],
    syllabus: ["syllabus", "curriculum"],
  },
  filenameHints: ["syllabus", "notes", "question", "paper", "manual", "sem"],
  rejectUrlPatterns: ["ordinance", "notification", "circular"],
  queryPrefix: "",
};
