/**
 * Classifies a document's production: typed (born digital), a scan, an OCR'd
 * scan, or slides. Works on the sampled pages only.
 */
import type { PdfClass } from "./config";
import { VERIFY_CONFIG } from "./config";
import type { PageSample } from "./pdf-inspect";

function share<T>(items: T[], predicate: (item: T) => boolean): number {
  if (!items.length) return 0;
  return items.filter(predicate).length / items.length;
}

export function classifyPdf(samples: PageSample[], pages: number): PdfClass {
  if (!samples.length || pages <= 0) return "unknown";

  const cfg = VERIFY_CONFIG.classify;
  const imageOnly = samples.filter(
    (sample) => sample.imageRatio >= VERIFY_CONFIG.imagePageMinRatio && sample.textChars < VERIFY_CONFIG.textPageMinChars,
  );
  if (share(samples, (sample) => imageOnly.includes(sample)) >= cfg.scannedShare) return "scanned";

  const imageShare = share(samples, (sample) => sample.imageRatio >= VERIFY_CONFIG.imagePageMinRatio);
  const hasText = samples.some((sample) => sample.textChars >= VERIFY_CONFIG.textPageMinChars);
  if (imageShare >= cfg.hybridShare && hasText) return "hybrid";

  const landscape = share(samples, (sample) => sample.aspect >= cfg.slidesAspectAbove);
  const avgChars = samples.reduce((sum, sample) => sum + sample.textChars, 0) / samples.length;
  if (pages >= 10 && landscape >= cfg.slidesShare && avgChars <= cfg.slidesMaxAvgChars) return "slides";

  if (!hasText && imageShare === 0) return "unknown";
  return "born_digital";
}
