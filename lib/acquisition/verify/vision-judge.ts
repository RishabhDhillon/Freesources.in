/**
 * Vision judge (Crawler v2, Phase 4).
 *
 * Only borderline documents (trust 50-85, no veto) are sent, and only up to six
 * page thumbnails at no more than 1024 px. The full PDF is never sent.
 *
 * Failure policy: any error, timeout, missing key or unparseable answer leaves
 * trust unchanged and never blocks the job.
 */
import { VERIFY_CONFIG } from "./config";

export type VisionVerdict = {
  documentType:
    | "handwritten_notes"
    | "typed_notes"
    | "slides"
    | "question_paper"
    | "textbook_scan"
    | "spam_or_ad"
    | "other";
  subjectMatch: "yes" | "no" | "unsure";
  looksLikeOriginalStudentWork: boolean;
  legible: boolean;
  confidence: number;
  reasons: string[];
};

export type VisionOutcome = {
  applied: boolean;
  verdict: VisionVerdict | null;
  trustDelta: number;
  veto?: "WRONG_SUBJECT" | "NOT_ACADEMIC";
  reason: string;
};

export function isBorderline(trust: number): boolean {
  return trust >= VERIFY_CONFIG.vision.trustMin && trust <= VERIFY_CONFIG.vision.trustMax;
}

/** Strict parser: an answer that does not match is rejected, not guessed. */
export function parseVerdict(raw: string): VisionVerdict | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const value = parsed as Record<string, unknown>;
  const documentTypes = new Set([
    "handwritten_notes",
    "typed_notes",
    "slides",
    "question_paper",
    "textbook_scan",
    "spam_or_ad",
    "other",
  ]);
  if (typeof value.documentType !== "string" || !documentTypes.has(value.documentType)) return null;
  if (!["yes", "no", "unsure"].includes(String(value.subjectMatch))) return null;
  if (typeof value.looksLikeOriginalStudentWork !== "boolean") return null;
  if (typeof value.legible !== "boolean") return null;
  if (typeof value.confidence !== "number" || value.confidence < 0 || value.confidence > 1) return null;
  return {
    documentType: value.documentType as VisionVerdict["documentType"],
    subjectMatch: value.subjectMatch as VisionVerdict["subjectMatch"],
    looksLikeOriginalStudentWork: value.looksLikeOriginalStudentWork,
    legible: value.legible,
    confidence: value.confidence,
    reasons: Array.isArray(value.reasons) ? value.reasons.filter((item): item is string => typeof item === "string").slice(0, 10) : [],
  };
}

/** Maps a verdict onto a trust change and (rarely) a veto. */
export function applyVerdict(verdict: VisionVerdict): VisionOutcome {
  if (verdict.subjectMatch === "no" && verdict.confidence > 0.7) {
    return { applied: true, verdict, trustDelta: 0, veto: "WRONG_SUBJECT", reason: "The vision model says the pages are for another subject." };
  }
  if (verdict.documentType === "spam_or_ad" && verdict.confidence > 0.7) {
    return { applied: true, verdict, trustDelta: 0, veto: "NOT_ACADEMIC", reason: "The vision model says the pages are an advertisement." };
  }
  const handwritingWork = verdict.documentType === "handwritten_notes" && verdict.legible && verdict.looksLikeOriginalStudentWork;
  return {
    applied: true,
    verdict,
    trustDelta: handwritingWork ? 10 : 0,
    reason: handwritingWork ? "Handwritten, legible student work: trust raised." : "Vision review did not change trust.",
  };
}

/**
 * Calls an OpenAI-compatible vision endpoint. Without `VISION_MODEL` or a key,
 * or without thumbnails, it does nothing.
 */
export async function judgeDocument(input: {
  thumbnails: string[];
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<VisionOutcome> {
  const model = input.model ?? process.env.VISION_MODEL ?? "";
  const apiKey = input.apiKey ?? process.env.AI_API_KEY ?? "";
  if (!model) return { applied: false, verdict: null, trustDelta: 0, reason: "vision_model_not_configured" };
  if (!apiKey) return { applied: false, verdict: null, trustDelta: 0, reason: "vision_key_not_configured" };
  if (!input.thumbnails.length) return { applied: false, verdict: null, trustDelta: 0, reason: "no_thumbnails" };

  const fetchImpl = input.fetchImpl ?? fetch;
  const baseUrl = (input.baseUrl ?? process.env.AI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const prompt = [
    "You are checking one page image of an academic document for a university resource library.",
    "Answer with strict JSON only, no prose:",
    '{"documentType":"handwritten_notes|typed_notes|slides|question_paper|textbook_scan|spam_or_ad|other",',
    '"subjectMatch":"yes|no|unsure","looksLikeOriginalStudentWork":true|false,"legible":true|false,',
    '"confidence":0.0,"reasons":["..."]}',
  ].join("\n");

  try {
    const response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 300,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              ...input.thumbnails.slice(0, VERIFY_CONFIG.vision.maxThumbnails).map((url) => ({ type: "image_url", image_url: { url } })),
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(input.timeoutMs ?? 30_000),
    });
    if (!response.ok) return { applied: false, verdict: null, trustDelta: 0, reason: `vision_http_${response.status}` };
    const data = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    const content = data.choices?.[0]?.message?.content ?? "";
    const verdict = parseVerdict(content);
    if (!verdict) return { applied: false, verdict: null, trustDelta: 0, reason: "vision_unparseable" };
    return applyVerdict(verdict);
  } catch (error) {
    return { applied: false, verdict: null, trustDelta: 0, reason: `vision_failed: ${error instanceof Error ? error.message : "unknown"}` };
  }
}
