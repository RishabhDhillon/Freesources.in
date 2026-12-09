/**
 * PDF rasteriser (Crawler v2, container step).
 *
 * Turns selected PDF pages into PNG pixels so OCR, scan-quality measurement and
 * the vision judge see real images instead of a text-only approximation.
 *
 * Choice of library, and why:
 * - `pdfjs-dist` (Apache-2.0, already a dependency) parses and paints the page.
 * - `@napi-rs/canvas` (MIT, prebuilt Skia binaries) supplies the canvas that
 *   pdf.js paints into. It is a native module with prebuilt binaries for Linux,
 *   macOS and Windows on x64 and arm64, so no compiler is needed at install.
 * - No AGPL library is used (muPDF is AGPL and is deliberately not an option
 *   for a commercial site). Nothing here is poppler or a CLI subprocess.
 *
 * Runtime: Node (or Bun) only. It is never imported into a browser bundle and
 * the Cloudflare Worker path does not use it. Both libraries are loaded lazily,
 * so a runtime without them degrades to an empty result instead of a crash.
 *
 * Bounded by design: at most 6 pages, one document per call, a hard per-file
 * time limit, and a page size cap. A failure is never fatal: the caller keeps
 * its existing `NEEDS_OCR` path.
 */
import { samplePageNumbers } from "./pdf-inspect";
import { VERIFY_CONFIG } from "./config";

export type RenderedPage = {
  pageNo: number;
  /** PNG at the requested DPI. */
  png: Buffer;
  /** PNG no wider than `maxWidth`, for the vision judge. */
  thumbnail: Buffer;
  width: number;
  height: number;
  /** Page width in PDF points (1/72 inch). */
  pageWidthPoints: number;
  /** 8-bit greyscale pixels, row-major, for blur and skew measurement. */
  gray: Uint8Array;
  /** Intrinsic pixel width of a full-page image, when one can be read. */
  imagePixelWidth: number | null;
};

export type RenderResult = {
  pages: RenderedPage[];
  /** `ok`, or why nothing was rendered. */
  reason: string;
  timedOut: boolean;
};

export type RenderOptions = {
  /** Explicit page numbers; defaults to the deterministic sample. */
  pageNumbers?: number[];
  /** Sampled page cap. Never more than 6, whatever is asked for. */
  maxPages?: number;
  dpi?: number;
  /** Thumbnail width cap. */
  maxWidth?: number;
  /** Per-file wall-clock limit. */
  timeoutMs?: number;
  /** Skip the greyscale buffer when only PNGs are needed. */
  grayscale?: boolean;
};

type PdfjsPage = {
  getViewport(options: { scale: number }): { width: number; height: number };
  render(params: Record<string, unknown>): { promise: Promise<void> };
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[] }>;
  objs?: { get(id: unknown): unknown };
};
type PdfjsDocument = { numPages: number; getPage(n: number): Promise<PdfjsPage>; destroy(): Promise<void> };
type PdfjsModule = {
  getDocument(options: Record<string, unknown>): { promise: Promise<PdfjsDocument>; destroy(): Promise<void> };
  OPS?: Record<string, number>;
};

/** True when a canvas module could be loaded (Node/Bun with prebuilt binaries). */
let canvasModule: { createCanvas: (w: number, h: number) => unknown } | null | undefined;

async function loadCanvas(): Promise<{ createCanvas: (w: number, h: number) => unknown } | null> {
  if (canvasModule !== undefined) return canvasModule;
  if (typeof process === "undefined") {
    canvasModule = null;
    return null;
  }
  try {
    const module = (await import(/* webpackIgnore: true */ "@napi-rs/canvas")) as unknown as {
      createCanvas: (w: number, h: number) => unknown;
    };
    canvasModule = typeof module.createCanvas === "function" ? module : null;
  } catch {
    canvasModule = null;
  }
  return canvasModule;
}

export async function rasterAvailable(): Promise<boolean> {
  return (await loadCanvas()) !== null;
}

type CanvasLike = {
  width: number;
  height: number;
  getContext(type: "2d"): {
    getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray | Uint8Array };
  };
  toBuffer(type: "image/png"): Buffer;
};

const HARD_PAGE_CAP = 6;

/** Luma from 8-bit RGBA. */
export function grayscaleFromRgba(data: Uint8ClampedArray | Uint8Array, width: number, height: number): Uint8Array {
  const gray = new Uint8Array(width * height);
  for (let index = 0, pixel = 0; pixel < gray.length; pixel += 1, index += 4) {
    gray[pixel] = Math.round(0.299 * data[index] + 0.587 * data[index + 1] + 0.114 * data[index + 2]);
  }
  return gray;
}

/**
 * Intrinsic pixel width of the largest image painted on the page, used to
 * estimate the scan's real resolution. pdf.js stores image objects by id.
 */
function intrinsicImageWidth(page: PdfjsPage, ops: { fnArray: number[]; argsArray: unknown[] }, OPS?: Record<string, number>): number | null {
  if (!page.objs) return null;
  const names = ["paintImageXObject", "paintInlineImageXObject", "paintImageMaskXObject", "paintJpegXObject"];
  const codes = names.map((name) => OPS?.[name]).filter((code): code is number => typeof code === "number");
  let best: number | null = null;
  for (let index = 0; index < ops.fnArray.length; index += 1) {
    const code = ops.fnArray[index];
    if (codes.length ? !codes.includes(code) : !(code >= 80 && code <= 92)) continue;
    const args = ops.argsArray[index];
    const id = Array.isArray(args) ? args[0] : args;
    try {
      const object = page.objs.get(id) as { width?: number } | undefined;
      if (object && typeof object.width === "number" && object.width > 0) {
        best = Math.max(best ?? 0, object.width);
      }
    } catch {
      // The object may not be resolved yet; it is only an estimate.
    }
  }
  return best;
}

/**
 * Renders sampled pages to PNG. Returns `pages: []` with a reason when the
 * runtime has no canvas, the document cannot be parsed, or the time limit is
 * spent before the first page.
 */
export async function renderPages(bytes: Buffer, options: RenderOptions = {}): Promise<RenderResult> {
  const dpi = Math.max(36, Math.min(300, options.dpi ?? VERIFY_CONFIG.ocr.dpi));
  const maxWidth = Math.max(64, Math.min(2048, options.maxWidth ?? VERIFY_CONFIG.vision.maxThumbnailPx));
  const maxPages = Math.max(1, Math.min(HARD_PAGE_CAP, options.maxPages ?? VERIFY_CONFIG.ocr.maxPages));
  const timeoutMs = Math.max(1_000, Math.min(60_000, options.timeoutMs ?? VERIFY_CONFIG.raster.timeoutMs));
  const started = Date.now();

  const canvas = await loadCanvas();
  if (!canvas) return { pages: [], reason: "no_canvas_module", timedOut: false };

  let pdfjs: PdfjsModule;
  try {
    pdfjs = (await import(/* webpackIgnore: true */ "pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfjsModule;
  } catch {
    return { pages: [], reason: "pdfjs_unavailable", timedOut: false };
  }

  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true });
  let doc: PdfjsDocument;
  try {
    doc = await task.promise;
  } catch {
    await task.destroy().catch(() => undefined);
    return { pages: [], reason: "unreadable_pdf", timedOut: false };
  }

  const pages: RenderedPage[] = [];
  let timedOut = false;
  try {
    const wanted = options.pageNumbers?.length
      ? options.pageNumbers.filter((page) => page >= 1 && page <= doc.numPages).slice(0, maxPages)
      : samplePageNumbers(doc.numPages, maxPages).slice(0, maxPages);

    for (const pageNo of wanted) {
      if (Date.now() - started > timeoutMs) {
        timedOut = true;
        break;
      }
      try {
        const page = await doc.getPage(pageNo);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: dpi / 72 });
        const width = Math.max(1, Math.round(viewport.width));
        const height = Math.max(1, Math.round(viewport.height));
        const target = canvas.createCanvas(width, height) as CanvasLike;
        await page.render({ canvasContext: target.getContext("2d"), viewport, canvas: target }).promise;

        // A page can be wider than the thumbnail cap; paint it again at the
        // smaller scale rather than shipping a full-page image to the model.
        let thumbnail = target.toBuffer("image/png");
        if (width > maxWidth) {
          try {
            const small = page.getViewport({ scale: (dpi / 72) * (maxWidth / width) });
            const smallTarget = canvas.createCanvas(Math.max(1, Math.round(small.width)), Math.max(1, Math.round(small.height))) as CanvasLike;
            await page.render({ canvasContext: smallTarget.getContext("2d"), viewport: small, canvas: smallTarget }).promise;
            thumbnail = smallTarget.toBuffer("image/png");
          } catch {
            // Keep the larger PNG; the caller still sends one page at a time.
          }
        }

        let gray: Uint8Array = new Uint8Array(0);
        if (options.grayscale !== false) {
          const pixels = target.getContext("2d").getImageData(0, 0, width, height).data;
          gray = grayscaleFromRgba(pixels, width, height);
        }

        let imagePixelWidth: number | null = null;
        try {
          const ops = await page.getOperatorList();
          imagePixelWidth = intrinsicImageWidth(page, ops, pdfjs.OPS);
        } catch {
          imagePixelWidth = null;
        }

        pages.push({
          pageNo,
          png: target.toBuffer("image/png"),
          thumbnail,
          width,
          height,
          pageWidthPoints: base.width,
          gray,
          imagePixelWidth,
        });
      } catch {
        // One page that cannot be painted does not fail the document.
      }
    }
  } finally {
    await task.destroy().catch(() => undefined);
  }

  if (!pages.length) return { pages: [], reason: timedOut ? "timeout" : "render_failed", timedOut };
  return { pages, reason: "ok", timedOut };
}

/** `data:image/png;base64,...` for the vision judge, at most `maxPages` pages. */
export function thumbnailDataUrls(pages: RenderedPage[], max = VERIFY_CONFIG.vision.maxThumbnails): string[] {
  return pages
    .slice(0, Math.max(1, max))
    .map((page) => `data:image/png;base64,${page.thumbnail.toString("base64")}`);
}
