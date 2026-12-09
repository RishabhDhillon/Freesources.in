/**
 * OCR (Crawler v2, Phase 4).
 *
 * OCR runs on sampled pages only (at most six, about 150 DPI) and only when
 * `ocr_enabled=1` and the daily page budget allows it.
 *
 * Pages are painted by `raster.ts` (pdfjs-dist + @napi-rs/canvas, Node only).
 * If the rasteriser is missing, the time limit is hit, or Tesseract fails, the
 * result is `available: false` with the reason and the pipeline keeps its
 * existing `NEEDS_OCR` path. OCR never throws at the caller.
 */
import { one, run } from "../../db";
import { VERIFY_CONFIG } from "./config";
import { renderPages as renderDocumentPages } from "./raster";

export interface OcrProvider {
  name: string;
  available(): Promise<boolean>;
  ocrPage(png: Buffer, langs: string[]): Promise<{ text: string; confidence: number }>;
}

export type OcrResult = {
  available: boolean;
  reason: string;
  /** Recognised text of the sampled pages, joined. */
  text: string;
  pages: number;
  confidence: number;
};

export type PageImage = { pageNo: number; png: Buffer };

/** Renders sampled PDF pages to PNG through the Node rasteriser. */
export async function renderPages(bytes: Buffer, maxPages: number, dpi: number): Promise<PageImage[]> {
  const result = await renderDocumentPages(bytes, {
    maxPages,
    dpi,
    grayscale: false,
    timeoutMs: VERIFY_CONFIG.raster.timeoutMs,
  }).catch(() => null);
  if (!result?.pages.length) return [];
  return result.pages.map((page) => ({ pageNo: page.pageNo, png: page.png }));
}

/** Tesseract.js, eng + hin, one page at a time. */
export function tesseractProvider(): OcrProvider {
  return {
    name: "tesseract",
    async available() {
      try {
        const module = await import("tesseract.js");
        return typeof module.recognize === "function" || typeof (module as unknown as { default?: unknown }).default === "function";
      } catch {
        return false;
      }
    },
    async ocrPage(png, langs) {
      const { recognize } = await import("tesseract.js");
      const result = await recognize(png, langs.join("+"));
      return { text: result.data.text ?? "", confidence: (result.data.confidence ?? 0) / 100 };
    },
  };
}

/** Today's key for the usage counters. */
export function usageDay(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function budgetAllows(used: number, budget: number, pages: number): boolean {
  return budget > 0 && used + pages <= budget;
}

/** Units already spent today for one metered kind (`ocr`, `vision`). */
export async function pagesUsedToday(kind: string, now = new Date()): Promise<number> {
  try {
    const row = await one<{ units: number }>("SELECT units FROM verify_usage WHERE day = ? AND kind = ?", [usageDay(now), kind]);
    return Number(row?.units ?? 0);
  } catch {
    return 0;
  }
}

export async function addUsage(kind: string, units: number, now = new Date()): Promise<void> {
  if (units <= 0) return;
  await run(
    `INSERT INTO verify_usage (day, kind, units) VALUES (?, ?, ?)
     ON CONFLICT(day, kind) DO UPDATE SET units = units + ?`,
    [usageDay(now), kind, units, units],
  ).catch(() => undefined);
}

/**
 * Runs OCR over sampled pages. Degrades to `available: false` when the setting
 * is off, the budget is spent, Tesseract is missing, or no rasteriser exists.
 */
export async function runOcr(
  bytes: Buffer,
  options: {
    enabled: boolean;
    usedPages: number;
    budget: number;
    provider?: OcrProvider;
    now?: Date;
    /** Pages already painted by the caller; avoids rendering twice. */
    images?: PageImage[];
  } = {
    enabled: false,
    usedPages: 0,
    budget: 0,
  },
): Promise<OcrResult> {
  if (!options.enabled) return { available: false, reason: "ocr_disabled", text: "", pages: 0, confidence: 0 };
  const maxPages = VERIFY_CONFIG.ocr.maxPages;
  if (!budgetAllows(options.usedPages, options.budget, maxPages)) {
    return { available: false, reason: "budget_exhausted", text: "", pages: 0, confidence: 0 };
  }
  const provider = options.provider ?? tesseractProvider();
  if (!(await provider.available())) {
    return { available: false, reason: "tesseract_unavailable", text: "", pages: 0, confidence: 0 };
  }
  let images = options.images ?? [];
  if (!images.length) {
    try {
      images = await renderPages(bytes, maxPages, VERIFY_CONFIG.ocr.dpi);
    } catch {
      images = [];
    }
  }
  if (!images.length) {
    return { available: false, reason: "no_page_rasteriser", text: "", pages: 0, confidence: 0 };
  }
  const parts: string[] = [];
  let confidence = 0;
  for (const image of images.slice(0, maxPages)) {
    try {
      const result = await provider.ocrPage(image.png, [...VERIFY_CONFIG.ocr.languages]);
      parts.push(result.text);
      confidence += result.confidence;
    } catch {
      // One unreadable page must not fail the whole document.
    }
  }
  return {
    available: parts.length > 0,
    reason: parts.length ? "ok" : "ocr_failed",
    text: parts.join("\n").slice(0, 100_000),
    pages: parts.length,
    confidence: parts.length ? Math.round((confidence / parts.length) * 100) / 100 : 0,
  };
}
