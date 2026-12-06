"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bird,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Maximize2,
  Minimize2,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import ParrotPanel from "@/components/parrot-panel";

type PdfViewport = { width: number; height: number; transform: number[] };
type PdfTextItem = { str?: string; transform: number[]; width: number; height: number; fontName?: string };
type PdfPage = {
  getViewport(params: { scale: number }): PdfViewport;
  render(params: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport; transform?: number[] }): {
    promise: Promise<void>;
    cancel(): void;
  };
  getTextContent(): Promise<{ items: PdfTextItem[] }>;
  cleanup?(): void;
};
type PdfDocumentProxy = { numPages: number; getPage(n: number): Promise<PdfPage>; destroy(): Promise<void> };
type Pdfjs = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(options: { url: string }): { promise: Promise<PdfDocumentProxy>; destroy(): Promise<void> };
  Util: { transform(a: number[], b: number[]): number[] };
};

const MIN_SCALE = 0.5;
const MAX_SCALE = 4;

const BUTTON =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-2 text-[0.72rem] font-medium text-ink transition hover:border-primary/40 hover:text-primary disabled:opacity-40";

export default function PdfReader({
  fileId,
  resourceSlug,
  title,
  fileName,
  pageCount,
  subjectName,
  subjectCode,
  semester,
  unitNo,
  categoryName,
}: {
  fileId: string;
  resourceSlug: string;
  title: string;
  fileName: string;
  pageCount: number | null;
  subjectName: string;
  subjectCode: string | null;
  semester: number;
  unitNo: number | null;
  categoryName: string;
}) {
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState<number | null>(pageCount);
  const [scale, setScale] = useState(1.15);
  const [displayScale, setDisplayScale] = useState(1.15);
  const [fit, setFit] = useState<"width" | "none">("width");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pageText, setPageText] = useState("");
  const [selectedText, setSelectedText] = useState("");
  const [showParrot, setShowParrot] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  const docRef = useRef<PdfDocumentProxy | null>(null);
  const pdfjsRef = useRef<Pdfjs | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const renderTask = useRef<{ cancel(): void } | null>(null);

  // Load the document once. Rendering follows the page and zoom state.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");

    (async () => {
      try {
        const pdfjs = (await import("pdfjs-dist")) as unknown as Pdfjs;
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const task = pdfjs.getDocument({ url: `/api/preview/${fileId}` });
        const doc = await task.promise;
        if (cancelled) {
          await task.destroy().catch(() => undefined);
          return;
        }
        pdfjsRef.current = pdfjs;
        docRef.current = doc;
        setTotal(doc.numPages);
      } catch {
        if (!cancelled) setError("This PDF could not be opened in the reader. You can still download it below.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      renderTask.current?.cancel();
      docRef.current?.destroy().catch(() => undefined);
      docRef.current = null;
    };
  }, [fileId]);

  const renderPage = useCallback(async () => {
    const pdfjs = pdfjsRef.current;
    const doc = docRef.current;
    const canvas = canvasRef.current;
    const container = textRef.current;
    if (!pdfjs || !doc || !canvas || !container) return;

    try {
      const proxy = await doc.getPage(page);
      const base = proxy.getViewport({ scale: 1 });
      let nextScale = scale;
      if (fit === "width" && scrollerRef.current) {
        const available = scrollerRef.current.clientWidth - 32;
        if (available > 200) nextScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, available / base.width));
      }
      setDisplayScale(nextScale);
      const viewport = proxy.getViewport({ scale: nextScale });
      const ratio = typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      const context = canvas.getContext("2d");
      if (!context) return;
      renderTask.current?.cancel();
      const task = proxy.render({
        canvasContext: context,
        viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
      });
      renderTask.current = task;
      await task.promise;

      const content = await proxy.getTextContent();
      container.innerHTML = "";
      container.style.width = `${Math.floor(viewport.width)}px`;
      container.style.height = `${Math.floor(viewport.height)}px`;
      const parts: string[] = [];

      for (const item of content.items) {
        if (!item.str) continue;
        parts.push(item.str);
        const tx = pdfjs.Util.transform(viewport.transform, item.transform);
        const height = Math.hypot(tx[2], tx[3]);
        if (height < 1) continue;
        const span = document.createElement("span");
        span.textContent = item.str;
        span.style.position = "absolute";
        span.style.whiteSpace = "pre";
        span.style.color = "transparent";
        span.style.cursor = "text";
        span.style.left = `${tx[4]}px`;
        span.style.top = `${tx[5] - height}px`;
        span.style.fontSize = `${height}px`;
        span.style.fontFamily = "sans-serif";
        span.style.transformOrigin = "0 0";
        container.appendChild(span);
      }
      setPageText(parts.join(" ").replace(/\s+/g, " ").trim());
      setSelectedText("");
      proxy.cleanup?.();
    } catch {
      // A cancelled render is expected when the student flips pages quickly.
    }
  }, [page, scale, fit]);

  useEffect(() => {
    if (!docRef.current) return;
    void renderPage();
  }, [renderPage, loading]);

  // Refit when the window or the reading pane changes size.
  useEffect(() => {
    if (fit !== "width" || !scrollerRef.current) return;
    const observer = new ResizeObserver(() => void renderPage());
    observer.observe(scrollerRef.current);
    return () => observer.disconnect();
  }, [fit, renderPage]);

  useEffect(() => {
    function onFullscreenChange() {
      setFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  function goTo(next: number) {
    if (!total) return;
    setPage(Math.min(total, Math.max(1, next)));
  }

  function zoom(delta: number) {
    setFit("none");
    setScale(Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number((displayScale + delta).toFixed(2)))));
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void viewerRef.current?.requestFullscreen?.();
  }

  function captureSelection() {
    const selection = window.getSelection()?.toString().replace(/\s+/g, " ").trim() ?? "";
    if (selection && selection.length > 1) setSelectedText(selection.slice(0, 1500));
  }

  const context = useMemo(
    () => ({
      fileId,
      title,
      subjectName,
      subjectCode,
      semester,
      unitNo,
      categoryName,
      pageNumber: page,
      pageText,
      selectedText,
    }),
    [fileId, title, subjectName, subjectCode, semester, unitNo, categoryName, page, pageText, selectedText],
  );

  return (
    <div className="mx-auto max-w-[100rem] px-3 py-5 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Link
            href={`/resource/${resourceSlug}`}
            className="inline-flex items-center gap-1 text-[0.7rem] text-muted hover:text-primary"
          >
            <ArrowLeft size={12} /> Back to the resource page
          </Link>
          <h1 className="mt-1 truncate text-lg font-semibold sm:text-xl">{title}</h1>
          <p className="mt-0.5 truncate text-[0.72rem] text-muted">
            {subjectCode ? `${subjectCode} · ` : ""}
            {subjectName} · Semester {semester}
            {unitNo ? ` · Unit ${unitNo}` : ""} · {categoryName}
          </p>
        </div>
        <a href={`/api/download/${fileId}`} className="btn btn-secondary btn-sm">
          <Download size={14} /> Download
        </a>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_25rem]">
        <div ref={viewerRef} className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-paper px-2.5 py-2">
            <button type="button" className={BUTTON} onClick={() => goTo(page - 1)} disabled={page <= 1} aria-label="Previous page">
              <ChevronLeft size={14} />
            </button>
            <div className="flex items-center gap-1 text-[0.72rem]">
              <input
                aria-label="Page number"
                type="number"
                min={1}
                max={total ?? undefined}
                value={page}
                onChange={(event) => goTo(Number(event.target.value) || 1)}
                className="input h-8 w-14 px-2 py-0 text-center text-[0.72rem]"
              />
              <span className="text-muted">/ {total ?? "…"}</span>
            </div>
            <button
              type="button"
              className={BUTTON}
              onClick={() => goTo(page + 1)}
              disabled={!total || page >= total}
              aria-label="Next page"
            >
              <ChevronRight size={14} />
            </button>

            <span className="mx-1 hidden h-5 w-px bg-line sm:block" aria-hidden="true" />

            <button type="button" className={BUTTON} onClick={() => zoom(-0.15)} aria-label="Zoom out">
              <ZoomOut size={14} />
            </button>
            <button
              type="button"
              className={BUTTON}
              onClick={() => {
                setFit("none");
                setScale(1.15);
                setDisplayScale(1.15);
              }}
              title="Reset zoom"
            >
              <RotateCcw size={13} /> {Math.round(displayScale * 100)}%
            </button>
            <button type="button" className={BUTTON} onClick={() => zoom(0.15)} aria-label="Zoom in">
              <ZoomIn size={14} />
            </button>
            <button
              type="button"
              className={`${BUTTON} ${fit === "width" ? "border-primary/50 text-primary" : ""}`}
              onClick={() => setFit("width")}
            >
              Fit width
            </button>
            <button
              type="button"
              className={`${BUTTON} ${fit === "none" ? "border-primary/50 text-primary" : ""}`}
              onClick={() => setFit("none")}
            >
              Actual
            </button>
            <button type="button" className={BUTTON} onClick={toggleFullscreen} aria-label="Full-screen document">
              {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              <span className="hidden sm:inline">{fullscreen ? "Exit" : "Full screen"}</span>
            </button>
          </div>

          <div
            ref={scrollerRef}
            className="max-h-[calc(100vh-13rem)] min-h-[24rem] overflow-auto bg-surface-2 p-4"
          >
            {loading && (
              <p className="flex items-center justify-center gap-2 py-16 text-xs text-muted">
                <Loader2 size={14} className="animate-spin" /> Opening {fileName}…
              </p>
            )}
            {error && (
              <div className="mx-auto max-w-md rounded-xl border border-line bg-surface p-5 text-center">
                <p className="text-sm font-medium">The reader could not display this PDF.</p>
                <p className="mt-1 text-xs text-muted">{error}</p>
                <a href={`/api/download/${fileId}`} className="btn btn-primary btn-sm mt-3">
                  Download the PDF instead
                </a>
              </div>
            )}
            <div className="relative mx-auto w-fit" onMouseUp={captureSelection} onTouchEnd={captureSelection}>
              <canvas ref={canvasRef} className="block rounded-sm bg-white shadow" />
              <div
                id="pdf-text-layer"
                ref={textRef}
                className="absolute left-0 top-0 overflow-hidden leading-none"
                style={{ userSelect: "text" }}
              />
            </div>
            {!loading && !error && (
              <p className="mx-auto mt-3 max-w-xl text-center text-[0.68rem] text-muted">
                Select text with your cursor, then use “Explain selection” in Parrot. Text selection follows the
                document&apos;s own text layer; a scanned page without one can still be discussed using the page number.
              </p>
            )}
          </div>
        </div>

        <div
          className={
            showParrot
              ? "fixed inset-x-0 bottom-0 z-50 max-h-[85vh] overflow-y-auto bg-paper p-2 shadow-2xl lg:static lg:z-auto lg:max-h-none lg:overflow-visible lg:bg-transparent lg:p-0 lg:shadow-none"
              : "hidden lg:block"
          }
        >
          <ParrotPanel document={context} open onClose={() => setShowParrot(false)} />
        </div>
      </div>

      <button
        type="button"
        onClick={() => setShowParrot(true)}
        className="fixed bottom-5 right-4 z-40 inline-flex items-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-medium text-on-primary shadow-lg lg:hidden"
        aria-controls="parrot-panel"
      >
        <Bird size={17} /> Ask Parrot
      </button>
    </div>
  );
}
