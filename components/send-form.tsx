"use client";

import { useMemo, useRef, useState } from "react";
import { CheckCircle2, FileSearch, FileUp, Loader2, ScanLine, UploadCloud, X } from "lucide-react";

type Subject = { id: string; name: string; code: string | null; semester: number };
type Category = { slug: string; name: string };

type Detection = {
  source: "content" | "ocr" | "filename" | "none";
  code: string | null;
  subjectId: string | null;
  subjectSlug: string | null;
  subjectName: string | null;
  semester: number | null;
  unitNo: number | null;
  categorySlug: string | null;
  categoryGroup: string | null;
  session: string | null;
  suggestedTitle: string | null;
  pageCount: number | null;
  pagesWithText: number;
  scanned: boolean;
  confidence: number;
  evidence: string[];
  categoryCandidates: string[];
};

type Analysis = {
  detection: Detection;
  ocr: { scanned: boolean; attempted: boolean; succeeded: boolean; error: string | null };
  textLength: number;
};

type Result = {
  duplicate?: boolean;
  url?: string | null;
  previewHref?: string | null;
  pageCount?: number;
  message?: string;
  error?: string;
  compression?: { status: string; originalBytes: number; sizeBytes: number; savingPercent: number; reason: string };
};

type Extracted = {
  text: string;
  pageLines: string[];
  pageCount: number;
  pagesWithText: number;
  images: string[];
};

type PdfPage = {
  getViewport(params: { scale: number }): { width: number; height: number };
  getTextContent(): Promise<{ items: { str?: string }[] }>;
  render(params: { canvasContext: CanvasRenderingContext2D; viewport: unknown }): { promise: Promise<void> };
};
type PdfDocument = { numPages: number; getPage(n: number): Promise<PdfPage>; destroy(): Promise<void> };

/**
 * Reads the document in the browser before it is uploaded.
 *
 * The printable text layer is extracted with pdf.js (the same engine the reader
 * uses), and a page image is rendered only when the pages turn out to be a scan
 * with no text — that image is what the server-side OCR reads.
 */
async function extractForSend(file: File): Promise<Extracted> {
  const pdfjs = (await import("pdfjs-dist")) as unknown as {
    GlobalWorkerOptions: { workerSrc: string };
    getDocument(options: unknown): { promise: Promise<PdfDocument>; destroy(): Promise<void> };
  };
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data, isEvalSupported: false, disableFontFace: true });
  const doc = await task.promise;
  const textParts: string[] = [];
  const pageLines: string[] = [];
  let pagesWithText = 0;
  const images: string[] = [];

  try {
    const pages = Math.min(doc.numPages, 6);
    for (let index = 1; index <= pages; index += 1) {
      const page = await doc.getPage(index);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => item.str ?? "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (text.length >= 20) pagesWithText += 1;
      if (text) textParts.push(`[page ${index}] ${text}`);
      if (index <= 2 && text.length > 25) {
        for (const line of text.split(/(?<=[.:])\s/).slice(0, 30)) {
          if (line.trim().length >= 8 && pageLines.length < 12) pageLines.push(line.trim());
        }
      }
    }

    // No text layer: render the first two pages so the server can OCR them.
    if (textParts.join(" ").length < 200) {
      for (let index = 1; index <= Math.min(doc.numPages, 2); index += 1) {
        const page = await doc.getPage(index);
        const viewport = page.getViewport({ scale: 1.6 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const context = canvas.getContext("2d");
        if (!context) continue;
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: context, viewport }).promise;
        images.push(canvas.toDataURL("image/jpeg", 0.82));
      }
    }

    return {
      text: textParts.join("\n").slice(0, 38_000),
      pageLines,
      pageCount: doc.numPages,
      pagesWithText,
      images,
    };
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

function guessFromFileName(fileName: string, categories: Category[]): string {
  const name = fileName.toLowerCase();
  if (/pyq|previous|question paper|past paper/.test(name)) {
    return categories.find((entry) => entry.slug === "previous-year-papers")?.slug ?? "";
  }
  if (/lab|practical|experiment/.test(name)) return categories.find((entry) => entry.slug === "lab-manual")?.slug ?? "";
  if (/formula/.test(name)) return categories.find((entry) => entry.slug === "formula-sheet")?.slug ?? "";
  if (/important question|question bank|imp question/.test(name)) {
    return categories.find((entry) => entry.slug === "important-questions")?.slug ?? "";
  }
  if (/note/.test(name)) return categories.find((entry) => entry.slug === "unit-wise-notes")?.slug ?? "";
  return "";
}

function sizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function SendForm({ subjects, categories }: { subjects: Subject[]; categories: Category[] }) {
  const [file, setFile] = useState<File | null>(null);
  const [subjectId, setSubjectId] = useState("");
  const [categorySlug, setCategorySlug] = useState("");
  const [unitNo, setUnitNo] = useState("");
  const [title, setTitle] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analysing, setAnalysing] = useState(false);
  const [analysisError, setAnalysisError] = useState("");
  const [documentText, setDocumentText] = useState("");
  const [pagesWithText, setPagesWithText] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const bySemester = useMemo(() => {
    const groups = new Map<number, Subject[]>();
    for (const subject of subjects) {
      const list = groups.get(subject.semester) ?? [];
      list.push(subject);
      groups.set(subject.semester, list);
    }
    return [...groups.entries()].sort((a, b) => a[0] - b[0]);
  }, [subjects]);

  function applyDetection(detection: Detection) {
    if (detection.subjectId) setSubjectId(detection.subjectId);
    if (detection.categorySlug && categories.some((entry) => entry.slug === detection.categorySlug)) {
      setCategorySlug(detection.categorySlug);
    }
    if (detection.unitNo && detection.unitNo >= 1 && detection.unitNo <= 6) setUnitNo(String(detection.unitNo));
    if (detection.suggestedTitle) setTitle(detection.suggestedTitle.slice(0, 180));
    else if (detection.subjectName) setTitle(`${detection.subjectName}${detection.unitNo ? ` — Unit ${detection.unitNo}` : ""}`);
  }

  async function analyse(next: File) {
    setAnalysing(true);
    setAnalysis(null);
    setAnalysisError("");
    setDocumentText("");
    try {
      const extracted = await extractForSend(next);
      setDocumentText(extracted.text);
      setPagesWithText(extracted.pagesWithText);
      const response = await fetch("/api/send/analyse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: next.name,
          text: extracted.text,
          pageLines: extracted.pageLines,
          pageCount: extracted.pageCount,
          pagesWithText: extracted.pagesWithText,
          images: extracted.images,
        }),
      });
      const data = (await response.json()) as Analysis & { error?: string };
      if (!response.ok) throw new Error(data.error || "The document could not be read.");
      setAnalysis(data);
      applyDetection(data.detection);
    } catch (caught) {
      setAnalysisError(caught instanceof Error ? caught.message : "The document could not be read.");
    } finally {
      setAnalysing(false);
    }
  }

  function choose(next: File | null) {
    if (!next) return;
    if (!/\.pdf$/i.test(next.name) && next.type !== "application/pdf") {
      setError("Send to OKNotes accepts PDF files. Export the document as PDF first.");
      return;
    }
    if (next.size > 20 * 1024 * 1024) {
      setError("That file is larger than 20 MB.");
      return;
    }
    setError("");
    setResult(null);
    setFile(next);
    setTitle(next.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim());
    const fallbackCategory = guessFromFileName(next.name, categories);
    if (fallbackCategory) setCategorySlug(fallbackCategory);
    void analyse(next);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!file || busy) return;
    if (!subjectId || !categorySlug) {
      setError("Choose the subject and the document category so the file is filed correctly.");
      return;
    }
    setBusy(true);
    setError("");
    setProgress(2);

    const form = new FormData();
    form.set("file", file);
    form.set("subjectId", subjectId);
    form.set("categorySlug", categorySlug);
    form.set("unitNo", unitNo);
    form.set("title", title);
    form.set("sourceUrl", sourceUrl);
    form.set("documentText", documentText);
    form.set("pagesWithText", String(pagesWithText));

    try {
      const data = await new Promise<Result>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", "/api/send");
        xhr.upload.onprogress = (progressEvent) => {
          if (progressEvent.lengthComputable) {
            setProgress(Math.max(2, Math.round((progressEvent.loaded / progressEvent.total) * 92)));
          }
        };
        xhr.onload = () => {
          setProgress(100);
          let body: Result = {};
          try {
            body = JSON.parse(xhr.responseText) as Result;
          } catch {
            body = { error: "The server returned an unexpected response." };
          }
          if (xhr.status >= 200 && xhr.status < 300) resolve(body);
          else reject(new Error(body.error || `Upload failed (${xhr.status}).`));
        };
        xhr.onerror = () => reject(new Error("The upload could not reach the server."));
        xhr.send(form);
      });
      setResult(data);
      setFile(null);
      setTitle("");
      setSourceUrl("");
      setAnalysis(null);
      setDocumentText("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The upload failed.");
    } finally {
      setBusy(false);
    }
  }

  const subject = subjects.find((entry) => entry.id === subjectId);
  const detection = analysis?.detection;

  return (
    <form onSubmit={submit} className="mt-6 space-y-5">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          choose(event.dataTransfer.files?.[0] ?? null);
        }}
        className={`rounded-2xl border-2 border-dashed px-5 py-9 text-center transition ${
          dragging ? "border-primary bg-mint/60" : "border-line bg-surface"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(event) => choose(event.target.files?.[0] ?? null)}
        />
        <UploadCloud size={26} className="mx-auto text-primary" />
        <p className="mt-2 text-sm font-medium">{file ? file.name : "Drop a PDF here, or choose a file"}</p>
        <p className="mt-1 text-[0.72rem] text-muted">
          {file ? `${(file.size / (1024 * 1024)).toFixed(1)} MB` : "PDF only · up to 20 MB · text and scans both accepted"}
        </p>
        <div className="mt-3 flex justify-center gap-2">
          <button type="button" onClick={() => inputRef.current?.click()} className="btn btn-secondary btn-sm">
            <FileUp size={13} /> Choose PDF
          </button>
          {file && (
            <button
              type="button"
              onClick={() => {
                setFile(null);
                setAnalysis(null);
                setDocumentText("");
              }}
              className="btn btn-ghost btn-sm"
            >
              <X size={13} /> Remove
            </button>
          )}
        </div>
      </div>

      {analysing && (
        <p className="flex items-center gap-2 rounded-xl border border-line bg-paper px-4 py-3 text-xs text-muted">
          <Loader2 size={14} className="animate-spin" /> Reading the document — text layer first, page OCR for scans…
        </p>
      )}

      {analysisError && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-xs text-danger">
          The document could not be read automatically ({analysisError}). Choose the destination yourself; the file is
          still validated before publication.
        </p>
      )}

      {detection && (
        <div className="rounded-2xl border border-primary/25 bg-mint/40 px-4 py-4 text-sm">
          <p className="flex items-center gap-2 font-medium">
            <ScanLine size={15} className="text-primary" /> Detected destination
            <span className="ml-auto text-[0.68rem] font-normal text-muted">
              {Math.round(detection.confidence * 100)}% confidence · read from{" "}
              {detection.source === "content" ? "the document text" : detection.source === "ocr" ? "page OCR" : detection.source === "filename" ? "the filename" : "nothing usable"}
            </span>
          </p>
          <p className="mt-1 text-[0.8rem]">
            AKTU → B.Tech →{" "}
            <strong>
              {detection.code ?? "unknown code"}
              {detection.subjectName ? ` ${detection.subjectName}` : ""}
            </strong>
            {detection.semester ? ` · Semester ${detection.semester}` : ""}
            {detection.unitNo ? ` · Unit ${detection.unitNo}` : ""}
            {detection.session ? ` · Session ${detection.session}` : ""} →{" "}
            <strong>
              {categories.find((entry) => entry.slug === detection.categorySlug)?.name ??
                (detection.categorySlug ? detection.categorySlug.replace(/-/g, " ") : "unknown type")}
            </strong>
          </p>
          <ul className="mt-2 space-y-0.5 text-[0.72rem] text-muted">
            {detection.evidence.map((line) => (
              <li key={line}>· {line}</li>
            ))}
            <li>
              · {detection.pageCount ?? "?"} pages, {detection.pagesWithText} with a text layer
              {analysis?.ocr.attempted
                ? analysis.ocr.succeeded
                  ? ", OCR read the scanned pages"
                  : ", OCR could not read the scan"
                : ""}
            </li>
          </ul>
          {analysis?.ocr.error && <p className="mt-1 text-[0.7rem] text-danger">{analysis.ocr.error}</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => applyDetection(detection)}>
              <FileSearch size={13} /> Use detected destination
            </button>
            <span className="self-center text-[0.68rem] text-muted">
              Check it before publishing; you can correct any field below.
            </span>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="send-subject">
            Subject
          </label>
          <select
            id="send-subject"
            value={subjectId}
            onChange={(event) => setSubjectId(event.target.value)}
            className="input h-10 w-full text-sm"
            required
          >
            <option value="">Choose the subject…</option>
            {bySemester.map(([semester, list]) => (
              <optgroup key={semester} label={`Semester ${semester}`}>
                {list.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.code ? `${entry.code} — ` : ""}
                    {entry.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div>
          <label className="label" htmlFor="send-category">
            Document category
          </label>
          <select
            id="send-category"
            value={categorySlug}
            onChange={(event) => setCategorySlug(event.target.value)}
            className="input h-10 w-full text-sm"
            required
          >
            <option value="">Choose a category…</option>
            {categories.map((entry) => (
              <option key={entry.slug} value={entry.slug}>
                {entry.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="label" htmlFor="send-unit">
            Unit (optional)
          </label>
          <select
            id="send-unit"
            value={unitNo}
            onChange={(event) => setUnitNo(event.target.value)}
            className="input h-10 w-full text-sm"
          >
            <option value="">Whole subject</option>
            {[1, 2, 3, 4, 5, 6].map((unit) => (
              <option key={unit} value={unit}>
                Unit {unit}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="label" htmlFor="send-source">
            Source URL (optional)
          </label>
          <input
            id="send-source"
            value={sourceUrl}
            onChange={(event) => setSourceUrl(event.target.value)}
            placeholder="https://…"
            className="input h-10 w-full text-sm"
            inputMode="url"
          />
        </div>
      </div>

      <div>
        <label className="label" htmlFor="send-title">
          Title shown in the library
        </label>
        <input
          id="send-title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={180}
          className="input h-10 w-full text-sm"
          placeholder="e.g. Data Structures — Previous Year Paper 2024-25"
        />
      </div>

      <div className="rounded-xl border border-line bg-paper px-4 py-3 text-[0.75rem] leading-relaxed">
        <p className="font-medium">Destination on publication</p>
        <p className="mt-1 text-muted">
          AKTU → B.Tech →{" "}
          {subject ? `${subject.code ?? "Subject"} ${subject.name} · Semester ${subject.semester}` : "choose a subject"}{" "}
          → {categorySlug ? categories.find((entry) => entry.slug === categorySlug)?.name : "choose a category"}
          {unitNo ? ` → Unit ${unitNo}` : " → whole subject"}
        </p>
        <p className="mt-1 text-[0.68rem] text-muted">
          Read from the document itself, not just the filename. A document whose printed code contradicts the chosen
          subject is refused rather than filed in the wrong place.
        </p>
      </div>

      {progress > 0 && busy && (
        <div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
            <div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} />
          </div>
          <p className="mt-1 text-[0.68rem] text-muted">Uploading, compressing and validating… {progress}%</p>
        </div>
      )}

      {error && <p className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}

      {result && (
        <div className="rounded-xl border border-primary/30 bg-mint/60 px-4 py-4 text-sm">
          <p className="flex items-center gap-2 font-medium text-ink">
            <CheckCircle2 size={16} className="text-primary" />
            {result.duplicate ? "Already in the library" : "Published"}
          </p>
          <p className="mt-1 text-xs text-muted">{result.message}</p>
          {result.compression && (
            <p className="mt-1 text-[0.7rem] text-muted">
              {result.compression.status === "compressed"
                ? `Stored at ${sizeLabel(result.compression.sizeBytes)} instead of ${sizeLabel(result.compression.originalBytes)} (${result.compression.savingPercent}% smaller, lossless — text and diagrams unchanged).`
                : result.compression.reason}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {result.url && (
              <a href={result.url} className="btn btn-primary btn-sm">
                Open the resource page
              </a>
            )}
            {result.previewHref && (
              <a href={result.previewHref} className="btn btn-secondary btn-sm">
                See it under the subject
              </a>
            )}
          </div>
        </div>
      )}

      <button type="submit" disabled={busy || !file} className="btn btn-primary w-full sm:w-auto">
        {busy ? <Loader2 size={15} className="animate-spin" /> : <UploadCloud size={15} />}
        Validate and publish
      </button>
    </form>
  );
}
