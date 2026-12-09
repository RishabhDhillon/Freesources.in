/**
 * Authenticity signals for documents that have a text layer.
 *
 * Metadata can be stripped, so producer evidence is a weak signal and only
 * moves the score a little. The strong signals are thin/repetitive text and
 * boilerplate phrases that academic notes do not contain.
 *
 * Not implemented in Phase 1 (documented deviation): diagram/equation presence
 * and repeated-header watermark detection need page rendering or per-page text,
 * and are scheduled with the scan-quality work in Phase 4.
 */
import { type DocKind, type PdfClass, VERIFY_CONFIG } from "./config";

export type SignalScore = { score: number; flags: string[]; notes: string[] };

const NEUTRAL = 0.7;

export function assessAuthenticity(input: {
  text: string;
  producer?: string;
  creator?: string;
  pdfClass: PdfClass;
  pages: number;
  kind: DocKind;
}): SignalScore {
  const cfg = VERIFY_CONFIG.authenticity;
  const flags: string[] = [];
  const notes: string[] = [];
  let score = NEUTRAL;

  const tokens = input.text.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [];
  const unique = new Set(tokens);
  const uniqueRatio = tokens.length ? unique.size / tokens.length : 0;

  if (tokens.length >= 200 && uniqueRatio < cfg.thinUniqueRatio) {
    score -= 0.35;
    flags.push("THIN_CONTENT");
    notes.push(`Unique-token ratio ${uniqueRatio.toFixed(2)} is below ${cfg.thinUniqueRatio}; the text repeats itself.`);
  }

  const lower = input.text.toLowerCase();
  const boilerplateHits = cfg.boilerplate.filter((phrase) => lower.includes(phrase));
  if (boilerplateHits.length >= 2) {
    score -= 0.3;
    flags.push("BOILERPLATE_TEXT");
    notes.push(`Web-article phrases found: ${boilerplateHits.slice(0, 3).join(", ")}.`);
  }

  const producerText = `${input.producer ?? ""} ${input.creator ?? ""}`.toLowerCase();
  if (producerText.trim()) {
    if (cfg.badProducers.some((name) => producerText.includes(name))) {
      score -= 0.15;
      flags.push("GENERATED_PRODUCER");
      notes.push(`Produced by "${(input.producer ?? input.creator ?? "").trim()}", typical of generated documents.`);
    } else if (cfg.goodProducers.some((name) => producerText.includes(name))) {
      score += 0.1;
      flags.push("SCANNER_PRODUCER");
    }
  }

  // A scan with no text layer cannot be judged on its text.
  if (input.pdfClass === "scanned" || tokens.length === 0) {
    flags.push("NO_TEXT_LAYER");
  }

  return { score: Math.max(0, Math.min(1, Math.round(score * 100) / 100)), flags, notes };
}
