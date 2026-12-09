import { PDFDocument } from "pdf-lib";

/**
 * Lossless PDF compression that runs inside the Cloudflare Worker.
 *
 * The acquisition worker compresses with Ghostscript, which needs a native
 * binary and therefore cannot run in workerd. This module performs the part of
 * optimisation that is genuinely portable: it reparses the document and writes
 * it back with cross-reference streams and compressed object streams, which
 * removes the structural slack in most exported PDFs.
 *
 * It is deliberately lossless. Page content — the text operators that keep the
 * document selectable, the vector drawing of equations and diagrams, and every
 * embedded image at its original resolution — is copied unchanged. Nothing is
 * rasterised and no image is resampled, so a compressed document cannot lose a
 * diagram or turn selectable text into a picture.
 *
 * A derivative is accepted only when it reopens, keeps the page count, and is
 * meaningfully smaller. Otherwise the original is used unchanged.
 */

export type PdfCompressionResult = {
  status: "compressed" | "skipped" | "failed";
  bytes: Buffer;
  originalBytes: number;
  sizeBytes: number;
  savingPercent: number;
  pageCount: number;
  reason: string;
};

const MIN_SAVING_PERCENT = 5;
const MIN_SAVING_BYTES = 8 * 1024;

export async function compressPdfLossless(input: Buffer, pageCount?: number | null): Promise<PdfCompressionResult> {
  const originalBytes = input.byteLength;
  try {
    const doc = await PDFDocument.load(input, { ignoreEncryption: true, updateMetadata: false });
    if (doc.isEncrypted) {
      return {
        status: "skipped",
        bytes: input,
        originalBytes,
        sizeBytes: originalBytes,
        savingPercent: 0,
        pageCount: pageCount ?? doc.getPageCount(),
        reason: "The PDF is encrypted, so it was stored unchanged.",
      };
    }

    const optimised = await doc.save({
      useObjectStreams: true,
      addDefaultPage: false,
      updateFieldAppearances: false,
    });
    const bytes = Buffer.from(optimised);

    // Verify the derivative rather than trusting the writer: it must reopen and
    // keep every page before it can replace the original.
    const check = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    const before = pageCount ?? doc.getPageCount();
    if (check.getPageCount() !== before) {
      return {
        status: "failed",
        bytes: input,
        originalBytes,
        sizeBytes: originalBytes,
        savingPercent: 0,
        pageCount: before,
        reason: "The optimised copy changed the page count; the original was kept.",
      };
    }

    const savingPercent = Math.round((1 - bytes.byteLength / originalBytes) * 1000) / 10;
    if (savingPercent < MIN_SAVING_PERCENT || originalBytes - bytes.byteLength < MIN_SAVING_BYTES) {
      return {
        status: "skipped",
        bytes: input,
        originalBytes,
        sizeBytes: originalBytes,
        savingPercent: 0,
        pageCount: before,
        reason: "Structural optimisation did not reduce the file meaningfully, so the original was kept.",
      };
    }

    return {
      status: "compressed",
      bytes,
      originalBytes,
      sizeBytes: bytes.byteLength,
      savingPercent,
      pageCount: before,
      reason: `Lossless structural optimisation: ${(originalBytes / 1024).toFixed(0)} KB → ${(bytes.byteLength / 1024).toFixed(0)} KB (${savingPercent}% smaller), ${before} pages unchanged.`,
    };
  } catch (error) {
    return {
      status: "failed",
      bytes: input,
      originalBytes,
      sizeBytes: originalBytes,
      savingPercent: 0,
      pageCount: pageCount ?? 0,
      reason: `Compression failed: ${error instanceof Error ? error.message : "unknown error"}. The original was kept.`,
    };
  }
}
