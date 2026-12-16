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
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import ParrotPanel from "@/components/parrot-panel";
import SelectionPopover, { type SelectionAction, type SelectionActionRequest } from "@/components/selection-popover";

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
// The Parrot panel takes this share of the workspace when it is open.
const MIN_PANEL = 26;
const MAX_PANEL = 48;

const BUTTON =
  "inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink shadow-sm transition hover:border-primary/40 hover:bg-surface-2 hover:text-primary active:translate-y-px disabled:opacity-40";

export default function PdfReader({
  fileId,
  resourceSlug,
  title,
  fileName,
  subjectName,
  subjectCode,
  semester,
  unitNo,
  categoryName,
  university,
  course,
  branch,
  pdfUrl,
  downloadUrl,
  backHref,
  backLabel = "Resource page",
}: {
  fileId: string;
  resourceSlug: string;
  title: string;
  fileName: string;
  subjectName: string;
  subjectCode: string | null;
  semester: number;
  unitNo: number | null;
  categoryName: string;
  university: string | null;
  course: string | null;
  branch: string | null;
  /** Overrides for documents that are not resource files (revision sheets). */
  pdfUrl?: string;
  downloadUrl?: string;
  backHref?: string;
  backLabel?: string;
}) {
  const documentUrl = pdfUrl ?? `/api/preview/${fileId}`;
  const fileUrl = downloadUrl ?? `/api/download/${fileId}`;
  const [page, setPage] = useState(1);
  // Filled from the PDF the reader already loads, so the server does not have
  // to open the file just to count its pages.
  const [total, setTotal] = useState<number | null>(null);
  const [scale, setScale] = useState(1.15);
  const [displayScale, setDisplayScale] = useState(1.15);
  const [fit, setFit] = useState<"width" | "none">("width");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pageText, setPageText] = useState("");
  const [selectedText, setSelectedText] = useState("");
  // The workspace is the reader plus Parrot, nothing else. Parrot is beside the
  // page on a large screen and is a bottom sheet on a phone.
  const [panelOpen, setPanelOpen] = useState(true);
  const [panelWidth, setPanelWidth] = useState(36);
  const [showParrot, setShowParrot] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [request, setRequest] = useState<SelectionActionRequest | null>(null);

  const docRef = useRef<PdfDocumentProxy | null>(null);
  const pdfjsRef = useRef<Pdfjs | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const scrollMemory = useRef(0);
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
        const task = pdfjs.getDocument({ url: documentUrl });
        const doc = await task.promise;
        if (cancelled) {
          await task.destroy().catch(() => undefined);
          return;
        }
        pdfjsRef.current = pdfjs;
        docRef.current = doc;
        setTotal(doc.numPages);
      } catch {
        if (!cancelled) setError("This PDF could not be opened in the reader. You can still download it.");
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
  }, [documentUrl]);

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

  // Opening or closing Parrot must not move the student in the document.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (scrollerRef.current) scrollerRef.current.scrollTop = scrollMemory.current;
    });
    return () => cancelAnimationFrame(frame);
  }, [panelOpen]);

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

  function toggleParrot() {
    scrollMemory.current = scrollerRef.current?.scrollTop ?? 0;
    if (window.matchMedia("(min-width: 1024px)").matches) setPanelOpen((current) => !current);
    else setShowParrot((current) => !current);
  }

  function startResize(event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const box = layoutRef.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;

    const move = (pointer: PointerEvent) => {
      const next = 100 - ((pointer.clientX - box.left) / box.width) * 100;
      setPanelWidth(Math.min(MAX_PANEL, Math.max(MIN_PANEL, next)));
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      document.body.style.userSelect = "";
    };
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }

  function nudgeSplit(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = event.key === "ArrowLeft" ? 3 : -3;
    setPanelWidth((current) => Math.min(MAX_PANEL, Math.max(MIN_PANEL, current + step)));
  }

  function handleSelectionAction(text: string, action: SelectionAction) {
    setSelectedText(text);
    setRequest({
      id: Date.now(),
      selection: text,
      send: action !== "ask",
      mode: "explain",
      message:
        action === "simplify"
          ? "Simplify this passage in simple language and add a short example."
          : "Explain this selected passage in simple language.",
    });
    scrollMemory.current = scrollerRef.current?.scrollTop ?? 0;
    if (window.matchMedia("(min-width: 1024px)").matches) setPanelOpen(true);
    else setShowParrot(true);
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
      university,
      course,
      branch,
    }),
    [fileId, title, subjectName, subjectCode, semester, unitNo, categoryName, page, pageText, selectedText, university, course, branch],
  );

  // One panel, always mounted, in one place. CSS decides whether it is the
  // desktop side panel, a phone bottom sheet, or closed. Keeping it mounted is
  // what preserves the conversation across layout changes.
  const panelWrap = [
    "min-w-0 shrink-0",
    panelOpen ? "lg:w-[var(--panel-w)]" : "lg:hidden",
    showParrot
      ? "max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-50 max-lg:h-[82vh] max-lg:bg-paper max-lg:p-2 max-lg:shadow-2xl"
      : "max-lg:hidden",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className="flex h-dvh w-full flex-col overflow-hidden bg-paper"
      style={{ "--panel-w": `${panelWidth}%` } as React.CSSProperties}
    >
      <header className="relative z-10 flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-2 border-b border-line bg-surface/95 px-3 py-2.5 backdrop-blur">
        <Link
          href={backHref ?? `/resource/${resourceSlug}`}
          className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted transition hover:bg-surface-2 hover:text-primary"
        >
          <ArrowLeft size={15} />
          <span className="hidden sm:inline">{backLabel}</span>
        </Link>

        <div className="min-w-0 flex-1 basis-40">
          <p className="truncate text-sm font-semibold leading-tight">{title}</p>
          <p className="truncate text-[0.68rem] text-muted">
            {subjectCode ? `${subjectCode} · ` : ""}
            {subjectName} · Semester {semester}
            {unitNo ? ` · Unit ${unitNo}` : ""} · {categoryName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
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
              className="input h-9 w-14 !min-h-0 px-2 py-0 text-center text-xs"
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
            className={`${BUTTON} max-sm:hidden ${fit === "width" ? "border-primary/50 text-primary" : ""}`}
            onClick={() => setFit("width")}
          >
            Fit width
          </button>
          <button
            type="button"
            className={`${BUTTON} max-sm:hidden ${fit === "none" ? "border-primary/50 text-primary" : ""}`}
            onClick={() => setFit("none")}
          >
            Actual
          </button>
          <button type="button" className={BUTTON} onClick={toggleFullscreen} aria-label="Full-screen document">
            {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            <span className="hidden sm:inline">{fullscreen ? "Exit" : "Full screen"}</span>
          </button>
          <a
            href={fileUrl}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-on-primary shadow-sm transition hover:bg-primary-hover active:translate-y-px"
          >
            <Download size={14} /> <span className="hidden sm:inline">Download PDF</span><span className="sm:hidden">PDF</span>
          </a>
        </div>
      </header>

      <div ref={layoutRef} className="relative flex min-h-0 flex-1">
        <div ref={viewerRef} className="min-w-0 flex-1 overflow-hidden bg-surface">
          <div ref={scrollerRef} className="h-full overflow-auto bg-surface-2 p-3 sm:p-5">
            {loading && (
              <p className="flex items-center justify-center gap-2 py-16 text-xs text-muted">
                <Loader2 size={14} className="animate-spin" /> Opening {fileName}…
              </p>
            )}
            {error && (
              <div className="mx-auto max-w-md rounded-xl border border-line bg-surface p-5 text-center">
                <p className="text-sm font-medium">The reader could not display this PDF.</p>
                <p className="mt-1 text-xs text-muted">{error}</p>
                <a href={fileUrl} className="btn btn-primary btn-sm mt-3">
                  Download the PDF instead
                </a>
              </div>
            )}
            <div className="relative mx-auto w-fit" onMouseUp={captureSelection} onTouchEnd={captureSelection}>
              <canvas ref={canvasRef} className="block rounded-md bg-white shadow-[0_14px_40px_-24px_rgba(0,0,0,0.4)] ring-1 ring-black/5" />
              <div
                id="pdf-text-layer"
                ref={textRef}
                className="absolute left-0 top-0 overflow-hidden leading-none"
                style={{ userSelect: "text" }}
              />
            </div>
            {!loading && !error && (
              <p className="mx-auto mt-3 max-w-xl text-center text-[0.68rem] text-muted">
                Select text to ask Parrot about it. A scanned page without a text layer can still be discussed by page
                number.
              </p>
            )}
          </div>
        </div>

        {panelOpen && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the notes and Parrot panels"
            aria-valuenow={Math.round(panelWidth)}
            aria-valuemin={MIN_PANEL}
            aria-valuemax={MAX_PANEL}
            tabIndex={0}
            onPointerDown={startResize}
            onKeyDown={nudgeSplit}
            className="group hidden w-2 shrink-0 cursor-col-resize touch-none items-center justify-center border-l border-line bg-surface lg:flex"
          >
            <span className="h-20 w-1 rounded-full bg-line transition group-hover:bg-primary/50 group-focus:bg-primary/50" />
          </div>
        )}

        <div className={panelWrap}>
          <ParrotPanel
            document={context}
            open
            request={request}
            onClearSelection={() => setSelectedText("")}
            onClose={() => {
              scrollMemory.current = scrollerRef.current?.scrollTop ?? 0;
              if (window.matchMedia("(min-width: 1024px)").matches) setPanelOpen(false);
              else setShowParrot(false);
            }}
          />
        </div>
      </div>

      <SelectionPopover root={scrollerRef} onAction={handleSelectionAction} />

      <button
        type="button"
        onClick={toggleParrot}
        aria-expanded={panelOpen || showParrot}
        aria-controls="parrot-panel"
        className={[
          "fixed bottom-5 right-4 z-40 hidden items-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-medium text-on-primary shadow-lg transition hover:bg-primary-hover lg:inline-flex",
          // Sit over the document, not over the Parrot composer.
          panelOpen ? "lg:right-[calc(var(--panel-w)+1.25rem)]" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        aria-label={panelOpen ? "Close Parrot AI" : "Open Parrot AI"}
      >
        {panelOpen ? <X size={17} /> : <Bird size={17} />}
        <span>Parrot AI</span>
      </button>

      {!showParrot && (
        <button
          type="button"
          onClick={() => {
            scrollMemory.current = scrollerRef.current?.scrollTop ?? 0;
            setShowParrot(true);
          }}
          aria-controls="parrot-panel"
          className="fixed bottom-5 right-4 z-40 hidden items-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-medium text-on-primary shadow-lg transition hover:bg-primary-hover max-lg:inline-flex"
        >
          <Bird size={17} />
          <span>Parrot AI</span>
        </button>
      )}
    </div>
  );
}
