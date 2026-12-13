"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bird,
  CheckCircle2,
  ChevronRight,
  FileText,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  Paperclip,
  RotateCcw,
  Send,
  X,
  XCircle,
} from "lucide-react";

import Markdown from "@/components/markdown";
import type { SelectionActionRequest } from "@/components/selection-popover";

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
  /** Academic profile facts the student already saved. Never personal data. */
  university: string | null;
  course: string | null;
  branch: string | null;
};

type Attachment = {
  id: string;
  name: string;
  kind: "image" | "pdf";
  dataUrl?: string;
  text?: string;
  sizeBytes: number;
};

type QuizQuestion = {
  id: string;
  type: "multiple_choice" | "short_answer";
  stem: string;
  options: string[];
};

type Video = {
  title: string;
  url: string;
  videoId: string | null;
  thumbnail: string | null;
  snippet: string | null;
  author?: string | null;
};

type Turn = {
  role: "student" | "parrot";
  text: string;
  attachmentNames?: string[];
  demo?: boolean;
  pdfKey?: string | null;
  publication?: { slug: string | null; url: string | null; verified: boolean } | null;
  question?: QuizQuestion;
  videos?: Video[];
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
  { label: "Quiz me", message: (doc) => `Create one practice question from page ${doc.pageNumber}.`, mode: "quiz" },
  { label: "Revision notes", message: (doc) => `Write revision notes for page ${doc.pageNumber}.`, mode: "revision" },
  { label: "Videos", message: (doc) => `Recommend videos about ${topicHint(doc)}`, mode: "explain" },
];

/** A short, real topic string from the page itself, for video search. */
function topicHint(doc: ReaderDocumentContext): string {
  const words = doc.pageText.replace(/\s+/g, " ").trim().split(" ").slice(0, 12).join(" ");
  return words || doc.subjectName;
}

function prettySize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function historyKey(fileId: string): string {
  return `fr-parrot-doc:${fileId}`;
}

/**
 * Restores this tab's conversation for one document.
 *
 * Only the chat turns are kept, in sessionStorage: no page text, no selection
 * and nothing shared between accounts or devices. Closing the tab clears it.
 */
function loadTurns(fileId: string): Turn[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(historyKey(fileId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((turn): turn is Turn => Boolean(turn) && typeof turn === "object" && (turn as Turn).role !== undefined)
      .slice(-20);
  } catch {
    return [];
  }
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

/** One question at a time, with instant feedback and a retry for wrong answers. */
function QuizCard({
  question,
  onGrade,
  onNext,
}: {
  question: QuizQuestion;
  onGrade: (question: QuizQuestion, answer: string) => Promise<{ correct: boolean; explanation: string }>;
  onNext: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [result, setResult] = useState<{ correct: boolean; explanation: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function choose(option: string) {
    if (busy || result) return;
    setBusy(true);
    setError("");
    setPicked(option);
    try {
      setResult(await onGrade(question, option));
    } catch (caught) {
      setPicked(null);
      setError(caught instanceof Error ? caught.message : "Could not check that answer.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 rounded-xl border border-line bg-paper p-3">
      <p className="text-xs font-medium leading-relaxed">{question.stem}</p>
      <div className="mt-2 space-y-1.5">
        {question.options.map((option) => {
          const isPicked = picked === option;
          const state = !result
            ? "border-line hover:border-primary/40 hover:text-primary"
            : isPicked
              ? result.correct
                ? "border-primary/50 bg-mint text-ink"
                : "border-danger/40 bg-danger/5 text-ink"
              : "border-line text-muted";
          return (
            <button
              key={option}
              type="button"
              disabled={busy || Boolean(result)}
              onClick={() => void choose(option)}
              className={`block w-full rounded-lg border bg-surface px-2.5 py-2 text-left text-xs transition disabled:cursor-default ${state}`}
            >
              {option}
            </button>
          );
        })}
      </div>

      {busy && (
        <p className="mt-2 inline-flex items-center gap-1.5 text-[0.68rem] text-muted">
          <Loader2 size={11} className="animate-spin" /> Checking…
        </p>
      )}
      {error && <p className="mt-2 text-[0.68rem] text-danger">{error}</p>}

      {result && (
        <div className="mt-2 border-t border-line pt-2">
          <p className={`inline-flex items-center gap-1.5 text-[0.7rem] font-semibold ${result.correct ? "text-primary" : "text-danger"}`}>
            {result.correct ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
            {result.correct ? "Correct" : "Not quite"}
          </p>
          {result.explanation && (
            <Markdown text={result.explanation} className="mt-1 space-y-1.5 text-[0.72rem]" />
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {!result.correct && (
              <button
                type="button"
                onClick={() => {
                  setResult(null);
                  setPicked(null);
                }}
                className="chip"
              >
                Try again
              </button>
            )}
            <button type="button" onClick={onNext} className="chip border-primary/40 text-primary">
              Next question
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ParrotPanel({
  document: doc,
  open,
  onClose,
  request,
  onClearSelection,
}: {
  document: ReaderDocumentContext;
  open: boolean;
  onClose: () => void;
  request?: SelectionActionRequest | null;
  onClearSelection?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [turns, setTurns] = useState<Turn[]>(() => loadTurns(doc.fileId));
  const [input, setInput] = useState("");
  const [draftSelection, setDraftSelection] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [usage, setUsage] = useState<Usage | null>(null);
  const [score, setScore] = useState({ asked: 0, correct: 0 });
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [reading, setReading] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  const fileId = doc.fileId;

  useEffect(() => {
    historyRef.current?.scrollTo({ top: historyRef.current.scrollHeight, behavior: "smooth" });
  }, [turns, busy]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Keep this tab's turns for this document, so a reload or a quick trip to the
  // subject page does not wipe the study session.
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      if (turns.length === 0) window.sessionStorage.removeItem(historyKey(fileId));
      else window.sessionStorage.setItem(historyKey(fileId), JSON.stringify(turns.slice(-20)));
    } catch {
      // A full or blocked session store must never break the chat.
    }
  }, [turns, fileId]);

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
    async (message: string, mode = "explain", selectedOverride?: string) => {
      if (!message.trim() || busy) return;
      setBusy(true);
      setError("");
      const current = docRef.current;
      const names = attachments.map((item) => item.name);
      const selection = (selectedOverride ?? current.selectedText).trim();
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
              university: current.university,
              course: current.course,
              branch: current.branch,
              semester: String(current.semester),
              page_number: current.pageNumber,
              selected_text: selection || null,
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
          question?: QuizQuestion | null;
          videos?: Video[];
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
            question: data.question ?? undefined,
            videos: data.videos ?? undefined,
          },
        ]);
        setAttachments([]);
        setDraftSelection(null);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Parrot AI is unavailable.");
      } finally {
        setBusy(false);
      }
    },
    [attachments, busy],
  );

  // A highlight action in the reader arrives as a request: either send it now
  // or quote it in the composer and let the student type the question.
  const askRef = useRef(ask);
  askRef.current = ask;
  useEffect(() => {
    if (!request) return;
    setInput("");
    if (request.send) {
      void askRef.current(request.message, request.mode, request.selection);
    } else {
      setDraftSelection(request.selection);
      inputRef.current?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.id]);

  const grade = useCallback(async (question: QuizQuestion, answer: string) => {
    const response = await fetch("/api/parrot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "answer",
        payload: { question_id: question.id, answer, question },
      }),
    });
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
      correct?: boolean;
      explanation?: string;
    };
    if (!response.ok) throw new Error(data.error || `Parrot responded ${response.status}`);
    const correct = data.correct === true;
    setScore((current) => ({ asked: current.asked + 1, correct: current.correct + (correct ? 1 : 0) }));
    return { correct, explanation: data.explanation ?? "" };
  }, []);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const value = input.trim();
    if (!value) return;
    setInput("");
    void ask(value, "explain", draftSelection ?? undefined);
  }

  function startNewChat() {
    setTurns([]);
    setScore({ asked: 0, correct: 0 });
    setDraftSelection(null);
    setAttachments([]);
    setError("");
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem(historyKey(fileId));
      } catch {
        // ignore
      }
    }
    inputRef.current?.focus();
  }

  if (!open) return null;

  const selected = (draftSelection ?? doc.selectedText).trim();

  return (
    <section
      id="parrot-panel"
      data-parrot-panel
      aria-label="Parrot AI for this document"
      className={
        expanded
          ? "fixed inset-0 z-[70] flex flex-col bg-paper"
          : "flex h-full min-h-0 flex-col overflow-hidden bg-surface max-lg:rounded-2xl max-lg:border max-lg:border-line max-lg:shadow-sm"}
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
            onClick={startNewChat}
            className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-ink"
            aria-label="Start a new conversation"
            title="New chat"
          >
            <RotateCcw size={15} />
          </button>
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
            className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-ink"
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
                onClick={() => void ask(`Explain this selected passage: "${selected.slice(0, 1200)}"`, "explain", selected)}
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
                  Parrot receives the page you are on, the text on it and anything you highlight. Ask about the
                  current page, make a quiz, or ask for videos on this topic.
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

                      {turn.question && (
                        <QuizCard
                          question={turn.question}
                          onGrade={grade}
                          onNext={() => void ask(`Create one more practice question from page ${docRef.current.pageNumber}.`, "quiz")}
                        />
                      )}

                      {turn.videos && turn.videos.length > 0 && (
                        <div className="mt-3 space-y-2">
                          {turn.videos.map((video) => (
                            <a
                              key={video.url}
                              href={video.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-2 rounded-lg border border-line bg-paper p-2 text-xs transition hover:border-primary/40"
                            >
                              {video.thumbnail && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={video.thumbnail} alt="" className="h-12 w-20 shrink-0 rounded object-cover" />
                              )}
                              <div className="min-w-0">
                                <p className="line-clamp-2 font-medium">{video.title}</p>
                                {video.author && (
                                  <p className="mt-0.5 truncate text-[0.62rem] text-muted">{video.author}</p>
                                )}
                              </div>
                              <ChevronRight size={13} className="ml-auto shrink-0 text-muted" />
                            </a>
                          ))}
                        </div>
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

          {selected && (
            <div className="flex items-start gap-2 border-t border-line bg-mint/40 px-3 py-2">
              <p className="min-w-0 flex-1 text-[0.65rem] leading-relaxed text-ink">
                <span className="font-semibold">Selected text:</span> “{selected.slice(0, 160)}
                {selected.length > 160 ? "…" : ""}”
              </p>
              <button
                type="button"
                onClick={() => {
                  setDraftSelection(null);
                  onClearSelection?.();
                }}
                aria-label="Stop using the selected text"
                className="shrink-0 text-muted hover:text-danger"
              >
                <X size={12} />
              </button>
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

          <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-1.5">
            <p className="text-[0.62rem] text-muted">
              {score.asked > 0 ? `Quiz score: ${score.correct} of ${score.asked}` : "The page text may be sent to the AI provider to answer you."}
            </p>
            {usage?.charged && (
              <p className="shrink-0 text-[0.62rem] text-muted">
                {usage.remaining} of {usage.limit} AI questions left today
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
