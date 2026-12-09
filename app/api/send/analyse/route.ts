import { NextResponse } from "next/server";

import { aiConfig, completeChat, type ContentPart } from "@/lib/acquisition/ai";
import { getCurrentUser } from "@/lib/auth";
import { detectDocument, type SendDetection } from "@/lib/doc-classify";
import { clientIp, fail, guardOrigin, rateLimit } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Reads a document before it is published.
 *
 * The browser extracts the printable text layer with pdf.js, because that is
 * where a PDF parser already runs. A scanned document has no text layer, so the
 * browser also sends one or two page images and the configured vision model
 * transcribes the printed header (course code, subject, session) — OCR without a
 * native binary, which is what makes it deployable in the Worker.
 *
 * Nothing is stored and nothing is published here. The returned detection is
 * shown to the student, who confirms or corrects the destination before the
 * file is sent to `/api/send`.
 */

const MAX_TEXT = 40_000;
const IMAGE_DATA_URL = /^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/=]+)$/;

const OCR_PROMPT =
  "Transcribe the printed text visible in this page image. Preserve the course code, subject name, unit number and academic session exactly as printed. Return only the transcribed text, with no commentary.";

async function ocrPageImages(images: string[]): Promise<{ text: string; used: boolean; error: string | null }> {
  if (images.length === 0) return { text: "", used: false, error: null };
  if (!aiConfig().configured) {
    return { text: "", used: false, error: "This looks like a scanned PDF and OCR is not configured on this server." };
  }
  const parts: ContentPart[] = [{ type: "text", text: OCR_PROMPT }];
  for (const image of images.slice(0, 2)) {
    const match = image.match(IMAGE_DATA_URL);
    if (!match) return { text: "", used: false, error: "A page image was not a supported PNG or JPEG." };
    const bytes = Math.floor((match[1].length * 3) / 4);
    if (bytes > 3 * 1024 * 1024) return { text: "", used: false, error: "A page image was larger than 3 MB." };
    parts.push({ type: "image_url", image_url: { url: image } });
  }
  try {
    const result = await completeChat({
      temperature: 0,
      messages: [
        { role: "system", content: "You are an OCR engine for scanned university documents. You transcribe, you never summarise or invent." },
        { role: "user", content: parts },
      ],
    });
    const text = result.content.replace(/\s+/g, " ").trim();
    if (text.length < 20) return { text: "", used: true, error: null };
    return { text, used: true, error: null };
  } catch (error) {
    return {
      text: "",
      used: true,
      error: error instanceof Error ? `OCR failed: ${error.message}` : "OCR failed.",
    };
  }
}

export async function POST(request: Request) {
  const blocked = guardOrigin(request);
  if (blocked) return blocked;

  const limited = rateLimit(`send-analyse:${clientIp(request)}`, 40, 60 * 60_000);
  if (limited) return limited;

  const user = await getCurrentUser();
  if (!user) return fail("Sign in before sending a document.", 401);

  let body: {
    fileName?: unknown;
    text?: unknown;
    pageLines?: unknown;
    pageCount?: unknown;
    pagesWithText?: unknown;
    images?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return fail("Expected a JSON body.", 400);
  }

  const fileName = String(body.fileName ?? "").slice(0, 200);
  if (!fileName) return fail("A file name is required.", 400);
  const text = String(body.text ?? "").slice(0, MAX_TEXT);
  const pageLines = Array.isArray(body.pageLines)
    ? body.pageLines.slice(0, 12).map((line) => String(line).slice(0, 200))
    : [];
  const pageCount = Number(body.pageCount);
  const pagesWithText = Number(body.pagesWithText);
  const images = Array.isArray(body.images) ? body.images.map((image) => String(image)).slice(0, 2) : [];

  const scanned = Number.isFinite(pageCount) && pageCount > 0 && text.trim().length < 200;

  let usedOcr = false;
  let ocrError: string | null = null;
  let readText = text;
  if (scanned && images.length > 0) {
    const ocr = await ocrPageImages(images);
    usedOcr = ocr.used;
    ocrError = ocr.error;
    if (ocr.text) readText = `${ocr.text} ${text}`.trim();
  }

  const detection: SendDetection = await detectDocument({
    fileName,
    text: readText,
    pageLines,
    pageCount: Number.isFinite(pageCount) ? pageCount : null,
    pagesWithText: Number.isFinite(pagesWithText) ? pagesWithText : 0,
    usedOcr,
  });

  return NextResponse.json(
    {
      detection,
      ocr: {
        scanned,
        attempted: scanned && images.length > 0,
        succeeded: usedOcr && readText.length > text.length,
        error: ocrError,
      },
      textLength: readText.length,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
