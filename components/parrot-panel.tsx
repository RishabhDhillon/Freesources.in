"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bird,
  FileText,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  Paperclip,
  Send,
  X,
} from "lucide-react";

import Markdown from "@/components/markdown";

export type ReaderDocumentContext = {
  fileId: string;
  title: string;
  subjectName: string;
  subjectCode: string | null;
  semester: number;
  unitNo: number | null;
  categoryName: string;
  pageNumber: number;
  pageText: string;
  selectedText: string;
};

type Attachment = {
  id: string;
  name: string;
  kind: "image" | "pdf";
  dataUrl?: string;
  text?: string;
  sizeBytes: number;
};

type Turn = {
  role: "student" | "parrot";
  text: string;
  attachmentNames?: string[];
  demo?: boolean;
  pdfKey?: string | null;
  publication?: { slug: string | null; url: string | null; verified: boolean } | null;
};

type Usage = { remaining: number; limit: number; requests: number; charged: boolean };

const MAX_ATTACHMENTS = 3;
const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;

const QUICK: { label: string; message: (doc: ReaderDocumentContext) => string; mode: string }[] = [
  { label: "Summarise page", message: (doc) => `Summarise page ${doc.pageNumber} of this document.`, mode: "notes" },
  { label: "Explain simply", message: (doc) => `Explain page ${doc.pageNumber} in simple language.`, mode: "explain" },
  { label: "Examples", message: (doc) => `Give worked examples for the concept on page ${doc.pageNumber}.`, mode: "explain" },
  { label: "Step by step", message: (doc) => `Solve the question on page ${doc.pageNumber} step by step.`, mode: "explain" },
  { label: "Formulas", message: (doc) => `Explain every formula on page ${doc.pageNumber}.`, mode: "formula" },
  { label: "Practice", message: (doc) => `Create practice questions from page ${doc.pageNumber}.`, mode: "quiz" },
  { label: "Revision notes", message: (doc) => `Write revision notes for page ${doc.pageNumber}.`, mode: "revision" },
];

function prettySize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type PdfTextDocument = {
  numPages: number;
  getPage(n: number): Promise<{ getTextContent(): Promise<{ items: { str?: string }[] }> }>;
  destroy(): Promise<void>;
};

async function readPdfText(file: File): Promise<string> {
  const mod = (await import("pdfjs-dist")) as unknown as {
    GlobalWorkerOptions: { workerSrc: string };
    getDocument(options: unknown): { promise: Promise<PdfTextDocument>; destroy(): Promise<void> };
  };
  mod.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const data = new Uint8Array(await file.arrayBuffer());
  const task = mod.getDocument({ data, isEvalSupported: false, disableFontFace: true });
  const doc = await task.promise;
  try {
    const pages = Math.min(doc.numPages, 6);
    const parts: string[] = [];
    for (let index = 1; index <= pages; index += 1) {
      const page = await doc.getPage(index);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => item.str ?? "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (text) parts.push(`[page ${index}] ${text}`);
    }
    return parts.join("\n");
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Could not read that image."));
    reader.readAsDataURL(file);
  });
}

export default function ParrotPanel({
  document: doc,
  open,
  onClose,
}: {
  document: ReaderDocumentContext;
  open: boolean;
  onClose: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [usage, setUsage] = useState<Usage | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [reading, setReading] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const docRef = useRef(doc);
  docRef.current = doc;

  useEffect(() => {
    historyRef.current?.scrollTo({ top: historyRef.current.scrollHeight, behavior: "smooth" });
  }, [turns, busy]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const addFiles = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files).slice(0, MAX_ATTACHMENTS);
    for (const file of list) {
      const isImage = file.type.startsWith("image/");
      const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
      if (!isImage && !isPdf) {
        setError("Attach an image (screenshot or photo) or a PDF.");
        continue;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setError(`${file.name} is ${prettySize(file.size)}. The limit is 4 MB per attachment.`);
        continue;
      }
      setError("");
      setReading(`Reading ${file.name}…`);
      try {
        if (isImage) {
          const dataUrl = await readDataUrl(file);
          setAttachments((current) =>
            [...current, { id: `${file.name}-${file.size}-${Date.now()}`, name: file.name, kind: "image" as const, dataUrl, sizeBytes: file.size }].slice(
              0,
              MAX_ATTACHMENTS,
            ),
          );
        } else {
          const text = await readPdfText(file);
          setAttachments((current) =>
            [
              ...current,
              {
                id: `${file.name}-${file.size}-${Date.now()}`,
                name: file.name,
                kind: "pdf" as const,
                text: text || "",
                sizeBytes: file.size,
              },
            ].slice(0, MAX_ATTACHMENTS),
          );
          if (!text) setError("That PDF has no readable text layer. A scanned PDF needs OCR — ask about the pages you can read.");
        }
      } catch {
        setError(`Could not read ${file.name}.`);
      } finally {
        setReading("");
      }
    }
  }, []);

  const ask = useCallback(
    async (message: string, mode = "explain") => {
      if (!message.trim() || busy) return;
      setBusy(true);
      setError("");
      const current = docRef.current;
      const names = attachments.map((item) => item.name);
      setTurns((previous) => [...previous, { role: "student", text: message, attachmentNames: names }]);

      try {
        const response = await fetch("/api/parrot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "message",
            payload: {
              message,
              mode,
              page: `/read/${current.fileId}`,
              page_title: current.title,
              focus_topic: [current.subjectCode, current.subjectName].filter(Boolean).join(" "),
              university: "AKTU",
              course: "B.Tech",
              semester: String(current.semester),
              page_number: current.pageNumber,
              selected_text: current.selectedText || null,
              document: {
                id: current.fileId,
                title: current.title,
                subject: current.subjectName,
                code: current.subjectCode,
                semester: current.semester,
                unit: current.unitNo,
                category: current.categoryName,
              },
              document_page_text: current.pageText.slice(0, 8000),
              attachments: attachments.map((item) =>
                item.kind === "image"
                  ? { name: item.name, mime_type: "image/*", data_url: item.dataUrl }
                  : { name: item.name, mime_type: "application/pdf", text: (item.text ?? "").slice(0, 12_000) },
              ),
            },
          }),
        });
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
          text?: string;
          demo_mode?: boolean;
          pdfKey?: string | null;
          usage?: Usage;
          publication?: Turn["publication"];
        };
        if (data.usage) setUsage(data.usage);
        if (!response.ok) throw new Error(data.error || `Parrot responded ${response.status}`);

        setTurns((previous) => [
          ...previous,
          {
            role: "parrot",
            text: data.text || "I could not answer that.",
            demo: data.demo_mode === true,
            pdfKey: data.pdfKey ?? null,
            publication: data.publication ?? null,
          },
        ]);
        setAttachments([]);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Parrot AI is unavailable.");
      } finally {
        setBusy(false);
      }
    },
    [attachments, busy],
  );

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const value = input.trim();
    if (!value) return;
    setInput("");
    void ask(value);
  }

  if (!open) return null;

  const selected = doc.selectedText.trim();

  return (
    <section
      id="parrot-panel"
      aria-label="Parrot AI for this document"
      className={
        expanded
          ? "fixed inset-0 z-[70] flex flex-col bg-paper"
          : "flex h-[70vh] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-sm lg:h-[calc(100vh-9rem)]"
      }
    >
      <header className="flex items-start justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-mint text-primary">
            <Bird size={16} />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold">Parrot AI</p>
            <p className="max-w-[16rem] truncate text-[0.68rem] text-muted">
              {doc.title} · page {doc.pageNumber}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-ink"
            aria-label={expanded ? "Return to the reader" : "Expand Parrot to the full workspace"}
            title={expanded ? "Back to reader" : "Expand"}
          >
            {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-ink lg:hidden"
            aria-label="Close Parrot panel"
          >
            <X size={16} />
          </button>
        </div>
      </header>

      <div className={`flex min-h-0 flex-1 ${expanded ? "mx-auto w-full max-w-4xl" : ""}`}>
        <div className="flex min-h-0 w-full flex-col">
          <div className="flex gap-1.5 overflow-x-auto border-b border-line px-3 py-2">
            {selected && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void ask(`Explain this selected passage: "${selected.slice(0, 1200)}"`)}
                className="chip shrink-0 border-primary/40 bg-mint text-primary disabled:opacity-50"
              >
                Explain selection
              </button>
            )}
            {QUICK.map((action) => (
              <button
                key={action.label}
                type="button"
                disabled={busy}
                onClick={() => void ask(action.message(docRef.current), action.mode)}
                className="chip shrink-0 hover:border-primary/40 hover:text-primary disabled:opacity-50"
              >
                {action.label}
              </button>
            ))}
          </div>

          <div ref={historyRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
            {turns.length === 0 && (
              <div className="py-8 text-center">
                <p className="text-sm font-medium">Ask about this document</p>
                <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">
                  Parrot receives the page you are on, the text on it and anything you select. Attach a screenshot, a
                  photo of a question or a PDF to work through it together.
                </p>
              </div>
            )}

            {turns.map((turn, index) => (
              <div key={index} className={turn.role === "student" ? "flex flex-col items-end" : ""}>
                <div
                  className={
                    turn.role === "student"
                      ? "max-w-[85%] rounded-xl rounded-br-sm bg-primary px-3 py-2 text-xs text-on-primary"
                      : "w-full text-xs text-ink"
                  }
                >
                  {turn.role === "student" ? (
                    <>
                      <p className="whitespace-pre-line">{turn.text}</p>
                      {turn.attachmentNames && turn.attachmentNames.length > 0 && (
                        <p className="mt-1 text-[0.62rem] opacity-80">
                          {turn.attachmentNames.length} attachment{turn.attachmentNames.length === 1 ? "" : "s"}:{" "}
                          {turn.attachmentNames.join(", ")}
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      <Markdown text={turn.text} className="space-y-2" />
                      {turn.demo && (
                        <p className="mt-1.5 text-[0.6rem] uppercase tracking-wide text-muted">Demo mode</p>
                      )}
                      {turn.pdfKey && (
                        <a
                          href={`/api/parrot/download?key=${encodeURIComponent(turn.pdfKey)}`}
                          className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-[0.68rem] text-on-primary"
                        >
                          <FileText size={12} /> Download the full answer as PDF
                        </a>
                      )}
                      {turn.publication?.verified && (
                        <p className="mt-2 text-[0.65rem] text-muted">
                          Also saved to the library
                          {turn.publication.url ? (
                            <>
                              {" — "}
                              <a href={turn.publication.url} className="text-primary hover:underline">
                                open the subject page
                              </a>
                            </>
                          ) : null}
                          .
                        </p>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))}

            {busy && (
              <p className="inline-flex items-center gap-1.5 text-xs text-muted">
                <Loader2 size={12} className="animate-spin" /> Parrot is reading page {docRef.current.pageNumber}…
              </p>
            )}
            {error && <p className="rounded-lg bg-danger/10 px-2.5 py-2 text-[0.7rem] text-danger">{error}</p>}
          </div>

          {(attachments.length > 0 || reading) && (
            <div className="flex flex-wrap gap-1.5 border-t border-line px-3 py-2">
              {reading && <span className="text-[0.65rem] text-muted">{reading}</span>}
              {attachments.map((item) => (
                <span
                  key={item.id}
                  className="inline-flex max-w-[15rem] items-center gap-1.5 rounded-full border border-line bg-paper px-2 py-1 text-[0.65rem]"
                >
                  {item.kind === "image" ? <ImageIcon size={11} /> : <FileText size={11} />}
                  <span className="truncate">{item.name}</span>
                  <span className="text-muted">{prettySize(item.sizeBytes)}</span>
                  <button
                    type="button"
                    onClick={() => setAttachments((current) => current.filter((entry) => entry.id !== item.id))}
                    aria-label={`Remove ${item.name}`}
                    className="text-muted hover:text-danger"
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <form
            onSubmit={submit}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData?.files ?? []);
              if (files.length) {
                event.preventDefault();
                void addFiles(files);
              }
            }}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              if (event.dataTransfer?.files?.length) void addFiles(event.dataTransfer.files);
            }}
            className="flex items-center gap-2 border-t border-line p-3"
          >
            <input
              ref={fileRef}
              type="file"
              accept="image/*,application/pdf"
              multiple
              className="hidden"
              onChange={(event) => {
                if (event.target.files?.length) void addFiles(event.target.files);
                event.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={busy || attachments.length >= MAX_ATTACHMENTS}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line text-muted transition hover:border-primary/40 hover:text-primary disabled:opacity-40"
              aria-label="Attach a screenshot or PDF"
              title="Attach a screenshot, photo or PDF (max 3, 4 MB each)"
            >
              <Paperclip size={15} />
            </button>
            <input
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={`Ask about page ${doc.pageNumber}…`}
              aria-label="Message Parrot AI about this document"
              maxLength={2000}
              className="input h-9 flex-1 py-1.5 text-xs"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary disabled:opacity-40"
              aria-label="Send message"
            >
              <Send size={14} />
            </button>
          </form>

          {usage?.charged && (
            <p className="border-t border-line px-3 py-1.5 text-[0.62rem] text-muted">
              {usage.remaining} of {usage.limit} AI questions left today on this profile.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
