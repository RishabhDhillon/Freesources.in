import type { UniversityProfile } from "../types";

/**
 * Dr. A.P.J. Abdul Kalam Technical University.
 *
 * Every AKTU-specific literal that used to live in `discovery.ts` and
 * `verify/config.ts` is here.
 */
export const aktuProfile: UniversityProfile = {
  slug: "aktu",
  name: "Dr. A.P.J. Abdul Kalam Technical University",
  shortName: "AKTU",
  domains: ["aktu.ac.in"],
  indexUrls: ["https://aktu.ac.in/syllabus.html"],
  subjectCodeRegex: "(?:BCS|BAS|BEC|BME|BCE|BIT|BEE|KCS|KEC|KEE|KME|KCE|KIT|KAS|RAS|RCS|REC|KCA|BCA|MCA)-?[0-9]{3}",
  schemeYearRegex: "\\b20\\d{2}\\b|\\b\\d{2}-\\d{2}\\b",
  paperMarkers: ["Roll No", "Printed Pages", "Sub Code", "Subject Code", "Max Marks", "Time"],
  unitHeadingRegex: "unit\\s*[-:]?\\s*(?:[ivx]{1,4}|[0-9]{1,2})\\b",
  kindAliases: {
    pyq: ["previous year question paper", "old paper", "back paper"],
    notes: ["handwritten notes", "unit wise notes", "lecture notes"],
    syllabus: ["syllabus", "course structure", "evaluation scheme"],
  },
  filenameHints: ["aktu", "bcs", "btech", "b.tech", "sem", "odd semester", "even semester"],
  rejectUrlPatterns: ["ordinance", "notification", "circular"],
  queryPrefix: "AKTU",
};
