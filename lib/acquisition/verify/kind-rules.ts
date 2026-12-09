/**
 * Per-kind rules: the hard minimums and markers a document must show before a
 * human is asked to review it (spec Phase 1, item 3).
 *
 * A file with no text layer (a scan) skips the text-based rules: it is never
 * rejected merely for being a scan.
 */
import { REASON_CODES, VERIFY_CONFIG, type DocKind, type PdfClass, type VerifyProfile } from "./config";

export type KindEvaluation = {
  vetoes: string[];
  flags: string[];
  /** 0..1: how complete the document is for its kind. */
  completeness: number;
  notes: string[];
};

export type KindInput = {
  kind: DocKind;
  pages: number;
  text: string;
  pdfClass: PdfClass;
  isOfficialDomain: boolean;
  profile: VerifyProfile;
  subjectCodeFound?: string | null;
};

function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z]{2,}/g) ?? [];
}

function countMatches(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

function markerCount(text: string, markers: string[]): number {
  const lower = text.toLowerCase();
  return markers.filter((marker) => lower.includes(marker.toLowerCase())).length;
}

export function evaluateKind(input: KindInput): KindEvaluation {
  const cfg = VERIFY_CONFIG.kinds[input.kind] ?? VERIFY_CONFIG.kinds.syllabus;
  const vetoes: string[] = [];
  const flags: string[] = [];
  const notes: string[] = [];
  const hasText = input.text.trim().length >= 200;
  const wordCount = words(input.text).length;

  if (input.pages < cfg.minPages) {
    vetoes.push(REASON_CODES.belowMinPages);
    notes.push(`${input.pages} page(s) is below the ${cfg.minPages}-page minimum for ${input.kind}.`);
  }

  let targetPages = 6;
  switch (input.kind) {
    case "syllabus": {
      targetPages = 6;
      if (cfg.maxPages && input.pages > cfg.maxPages) {
        flags.push("OVER_MAX_PAGES");
        notes.push(`${input.pages} pages is long for a syllabus (limit ${cfg.maxPages}).`);
      }
      if (cfg.requireOfficialDomain && !input.isOfficialDomain) {
        vetoes.push(REASON_CODES.notAcademic);
        flags.push(REASON_CODES.officialDomainRequired);
        notes.push("A syllabus is only accepted from an official university domain.");
      }
      if (hasText) {
        const unitHeadings = countMatches(input.text, new RegExp(input.profile.unitHeadingRegex ?? "unit\\s*[0-9]+", "gi"));
        if (!input.subjectCodeFound && unitHeadings < 2) {
          flags.push("NO_UNIT_HEADINGS");
          notes.push("No subject code or unit headings were found in the syllabus text.");
        }
      }
      break;
    }
    case "pyq": {
      targetPages = 3;
      if (hasText) {
        const markers = markerCount(input.text, input.profile.paperMarkers);
        if (markers < (cfg.minMarkers ?? 2)) {
          vetoes.push(REASON_CODES.missingMarkers);
          notes.push(`Only ${markers} printed paper marker(s) found; at least ${cfg.minMarkers ?? 2} are required.`);
        }
        if (!/\b(20\d{2})\b/.test(input.text)) flags.push("NO_YEAR");
      }
      break;
    }
    case "solved-papers": {
      targetPages = 6;
      if (hasText) {
        const markers = markerCount(input.text, input.profile.paperMarkers);
        if (markers < (cfg.minMarkers ?? 2)) vetoes.push(REASON_CODES.missingMarkers);
        if (cfg.requireAnswerText && !/\b(answer|ans\.|solution)\b/i.test(input.text)) {
          vetoes.push(REASON_CODES.thinContent);
          notes.push("No answers or solutions were found in a solved-paper file.");
        }
      }
      break;
    }
    case "question-bank": {
      targetPages = 10;
      if (hasText) {
        const questions = countMatches(input.text, /\bq(?:uestion)?\s*\.?\s*\d+|\b\d{1,2}[.)]\s+[A-Z]/gi);
        if (questions < (cfg.minQuestionMarks ?? 10)) {
          vetoes.push(REASON_CODES.thinContent);
          notes.push(`Only ${questions} question-like lines found; a question bank needs ${cfg.minQuestionMarks ?? 10}.`);
        }
      }
      break;
    }
    case "lab-manual": {
      targetPages = 20;
      if (hasText && !(/\bexperiment\b/i.test(input.text) && /\baim\b/i.test(input.text))) {
        vetoes.push(REASON_CODES.thinContent);
        notes.push("No 'Experiment' and 'Aim' headings were found in a lab manual.");
      }
      break;
    }
    case "notes": {
      targetPages = 30;
      if (input.pages < (cfg.minPages ?? 15) && wordCount < (cfg.minWords ?? 3000)) {
        vetoes.push(REASON_CODES.belowMinPages);
        notes.push(
          `${input.pages} page(s) and ${wordCount} word(s) is below the minimum for notes (${cfg.minPages} pages or ${cfg.minWords} words).`,
        );
      }
      if (hasText) {
        const units = new Set(
          (input.text.match(new RegExp(input.profile.unitHeadingRegex ?? "unit\\s*[0-9]+", "gi")) ?? []).map((match) =>
            match.toLowerCase().replace(/\s+/g, ""),
          ),
        );
        if (units.size < (cfg.minUnits ?? 2)) {
          vetoes.push(REASON_CODES.thinContent);
          notes.push(`Only ${units.size} unit heading(s) were found; notes need ${cfg.minUnits ?? 2}.`);
        }
      }
      break;
    }
  }

  let completeness = Math.min(1, input.pages / targetPages);
  if (input.kind === "notes" && wordCount >= (VERIFY_CONFIG.kinds.notes.minWords ?? 3000)) completeness = Math.min(1, completeness + 0.1);
  if (input.kind === "pyq" && hasText && markerCount(input.text, input.profile.paperMarkers) >= 3) {
    completeness = Math.min(1, completeness + 0.2);
  }
  if (input.kind === "syllabus" && input.subjectCodeFound) completeness = Math.min(1, completeness + 0.1);
  if (!hasText) completeness = Math.max(completeness, 0.5);

  return { vetoes: [...new Set(vetoes)], flags: [...new Set(flags)], completeness: Math.round(completeness * 100) / 100, notes };
}
