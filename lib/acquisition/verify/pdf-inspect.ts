/**
 * PDF inspection for verification: page count, producer/creator, encryption and
 * per-page text/layout samples.
 *
 * Same libraries as the rest of the repo: `pdfjs-dist` for content (the repo
 * already uses its legacy build) and `pdf-lib` for metadata. No new dependency.
 */
import { PDFDocument } from "pdf-lib";

import { VERIFY_CONFIG } from "./config";

type PdfjsTextItem = { str?: string };
type PdfjsPage = {
  getTextContent(): Promise<{ items: PdfjsTextItem[] }>;
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[] }>;
  getViewport(options: { scale: number }): { width: number; height: number };
};
type PdfjsDocument = { numPages: number; getPage(n: number): Promise<PdfjsPage>; destroy(): Promise<void> };
type PdfjsModule = {
  getDocument(options: Record<string, unknown>): { promise: Promise<PdfjsDocument>; destroy(): Promise<void> };
  OPS?: Record<string, number>;
};

export type PageSample = {
  page: number;
  textChars: number;
  /**
   * Painted image area divided by page area, clamped to 1. Measured from the
   * operator list: an image is painted into the unit square, so the current
   * transform's determinant is its area in page points.
   */
  imageRatio: number;
  aspect: number;
};

export type DocumentInspection = {
  pages: number;
  sizeBytes: number;
  producer?: string;
  creator?: string;
  encrypted: boolean;
  sampledPages: number[];
  samples: PageSample[];
  /** Text of the sampled pages, joined. Never the whole document. */
  text: string;
  /** True when the run stopped at the time budget rather than the page list. */
  timedOut: boolean;
  error?: string;
};

const IMAGE_OPS = ["paintImageXObject", "paintInlineImageXObject", "paintImageMaskXObject", "paintJpegXObject"];

/**
 * Image *area* ratio, measured without rendering.
 *
 * pdf.js paints an image into the unit square, so the area it covers on the page
 * is the determinant of the current transform. Each `transform` multiplies the
 * current scale; `save`/`restore` bracket it. This distinguishes a full-page
 * scan from a logo on a text page, which the Phase 1 boolean could not.
 *
 * Returns null when the build does not expose `OPS`, so the caller can fall back.
 */
export function imageAreaRatio(
  ops: { fnArray: number[]; argsArray: unknown[] },
  OPS: Record<string, number> | undefined,
  pageArea: number,
): number | null {
  const codes = IMAGE_OPS.map((name) => OPS?.[name]).filter((code): code is number => typeof code === "number");
  const save = OPS?.save;
  const restore = OPS?.restore;
  const transform = OPS?.transform;
  if (!codes.length || typeof save !== "number" || typeof restore !== "number" || typeof transform !== "number") {
    return null;
  }
  let scale = 1;
  let total = 0;
  const stack: number[] = [];
  for (let index = 0; index < ops.fnArray.length; index += 1) {
    const code = ops.fnArray[index];
    if (code === save) {
      stack.push(scale);
    } else if (code === restore) {
      scale = stack.pop() ?? 1;
    } else if (code === transform) {
      const args = ops.argsArray[index];
      if (Array.isArray(args) && args.length >= 4) {
        const determinant = Math.abs(Number(args[0]) * Number(args[3]) - Number(args[1]) * Number(args[2]));
        if (Number.isFinite(determinant) && determinant > 0) scale *= determinant;
      }
    } else if (codes.includes(code)) {
      total += scale;
    }
  }
  if (pageArea <= 0) return total > 0 ? 1 : 0;
  return Math.round(Math.min(1, total / pageArea) * 1000) / 1000;
}

/** Deterministic page sample: first 2, middle 3, last 2, plus one interior page. */
export function samplePageNumbers(pages: number, limit: number = VERIFY_CONFIG.samplePages): number[] {
  if (pages <= 0) return [];
  const wanted = new Set<number>();
  const take = Math.min(limit, pages);
  if (pages <= take) {
    for (let page = 1; page <= pages; page += 1) wanted.add(page);
    return [...wanted];
  }
  wanted.add(1);
  wanted.add(2);
  const middle = Math.floor(pages / 2);
  for (let offset = -1; offset <= 1; offset += 1) wanted.add(Math.min(pages, Math.max(1, middle + offset)));
  wanted.add(pages - 1);
  wanted.add(pages);
  // "One random page": picked deterministically from the gaps so tests are
  // stable, and it is still a page the other rules did not cover.
  const gaps: number[] = [];
  for (let page = 1; page <= pages; page += 1) if (!wanted.has(page)) gaps.push(page);
  if (gaps.length) wanted.add(gaps[Math.floor(gaps.length / 2)]);
  return [...wanted].filter((page) => page >= 1 && page <= pages).sort((a, b) => a - b);
}

/** Metadata via pdf-lib; a failure is never fatal for verification. */
async function readMetadata(bytes: Buffer): Promise<{ producer?: string; creator?: string; encrypted: boolean }> {
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return {
      producer: doc.getProducer() ?? undefined,
      creator: doc.getCreator() ?? undefined,
      encrypted: doc.isEncrypted,
    };
  } catch {
    return { encrypted: false };
  }
}

export async function inspectDocument(bytes: Buffer): Promise<DocumentInspection> {
  const started = Date.now();
  const sizeBytes = bytes.byteLength;
  const latin = bytes.subarray(0, Math.min(sizeBytes, VERIFY_CONFIG.security.maxScanBytes)).toString("latin1");
  const declaresEncryption = /\/Encrypt\s/.test(latin);
  const meta = await readMetadata(bytes);

  const base: DocumentInspection = {
    pages: 0,
    sizeBytes,
    producer: meta.producer,
    creator: meta.creator,
    encrypted: meta.encrypted || declaresEncryption,
    sampledPages: [],
    samples: [],
    text: "",
    timedOut: false,
  };
  if (base.encrypted) return { ...base, error: "Encrypted PDF." };

  const modulePath = "pdfjs-dist/legacy/build/pdf.mjs";
  let pdfjs: PdfjsModule;
  try {
    pdfjs = (await import(/* webpackIgnore: true */ modulePath)) as unknown as PdfjsModule;
  } catch (error) {
    return { ...base, error: error instanceof Error ? error.message : "pdf.js unavailable." };
  }

  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
  });
  let doc: PdfjsDocument;
  try {
    doc = await task.promise;
  } catch (error) {
    await task.destroy().catch(() => undefined);
    const message = error instanceof Error ? error.message : String(error);
    const password = /password/i.test(message);
    return {
      ...base,
      encrypted: password || base.encrypted,
      error: password ? "The PDF is password-protected." : message,
    };
  }

  try {
    const pages = doc.numPages;
    const wanted = samplePageNumbers(pages);
    const samples: PageSample[] = [];
    const texts: string[] = [];
    let timedOut = false;

    for (const pageNo of wanted) {
      if (Date.now() - started > VERIFY_CONFIG.timeBudgetMs) {
        timedOut = true;
        break;
      }
      try {
        const page = await doc.getPage(pageNo);
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const text = content.items
          .map((item) => item.str ?? "")
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        let imageRatio = 0;
        try {
          const ops = (await page.getOperatorList()) as unknown as { fnArray: number[]; argsArray: unknown[] };
          const measured = imageAreaRatio(ops, pdfjs.OPS, viewport.width * viewport.height);
          if (measured === null) {
            // No OPS table: keep the Phase 1 boolean rather than guess an area.
            const anyImage = IMAGE_OPS.some((name) => {
              const code = pdfjs.OPS?.[name];
              return typeof code === "number" && ops.fnArray.includes(code);
            });
            imageRatio = anyImage || ops.fnArray.some((code) => code >= 80 && code <= 92) ? 1 : 0;
          } else {
            imageRatio = measured;
          }
        } catch {
          imageRatio = 0;
        }
        samples.push({
          page: pageNo,
          textChars: text.length,
          imageRatio,
          aspect: viewport.height > 0 ? viewport.width / viewport.height : 0,
        });
        if (text) texts.push(text);
      } catch {
        // A page that cannot be read is not evidence of anything.
      }
    }

    return {
      ...base,
      pages,
      sampledPages: samples.map((sample) => sample.page),
      samples,
      text: texts.join("\n").slice(0, 120_000),
      timedOut,
    };
  } finally {
    await task.destroy().catch(() => undefined);
  }
}
