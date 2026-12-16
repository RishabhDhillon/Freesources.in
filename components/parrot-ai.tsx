"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bird, Loader2, Mic, MicOff, RotateCcw, Send, Volume2, VolumeX, X } from "lucide-react";

import Markdown from "@/components/markdown";
import { speakableText } from "@/lib/chat-format";

type Mode = "explain" | "quiz" | "plan";

type Question = {
  id: string;
  type: "multiple_choice" | "short_answer";
  stem: string;
  options: string[];
};

type PlanItem = { title: string; detail: string };

type LibraryItem = {
  id: string;
  title: string;
  typeLabel: string;
  unitNo: number | null;
  originLabel: string;
  previewHref: string | null;
  downloadHref: string | null;
};

type Publication = {
  resourceId: string | null;
  slug: string | null;
  url: string | null;
  verified: boolean;
  duplicate: boolean;
  reason: string;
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
  role: "parrot" | "student";
  text: string;
  demo?: boolean;
  question?: Question;
  plan?: PlanItem[];
  pdfKey?: string | null;
  library?: LibraryItem[];
  publication?: Publication | null;
  videos?: Video[];
};

type Usage = { remaining: number; limit: number; requests: number; charged: boolean };

type ApiReply = {
  usage?: Usage;
  text?: string;
  demo_mode?: boolean;
  question?: Question | null;
  plan?: { items?: PlanItem[] } | null;
  explanation?: string;
  correct?: boolean;
  pdfKey?: string | null;
  library?: LibraryItem[];
  publication?: Publication | null;
  videos?: Video[];
};

const QUICK_ACTIONS: { label: string; message: (subject: string) => string; mode: Mode }[] = [
  { label: "Explain", message: (subject) => `Explain ${subject}`, mode: "explain" },
  { label: "Notes", message: (subject) => `Provide quick notes for ${subject}`, mode: "explain" },
  { label: "Quiz me", message: (subject) => `Quiz me on ${subject}`, mode: "quiz" },
  { label: "Videos", message: (subject) => `Recommend videos for ${subject}`, mode: "explain" },
  { label: "Revision plan", message: (subject) => `Create a revision plan for ${subject}`, mode: "plan" },
];

/** Minimal shapes for the Web Speech API, which is not in TypeScript's DOM lib. */
type SpeechResult = { isFinal: boolean; 0: { transcript: string } };
type SpeechEvent = { resultIndex: number; results: { length: number } & Record<number, SpeechResult> };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};

function recognitionFactory(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const api = window as unknown as {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  return api.SpeechRecognition ?? api.webkitSpeechRecognition ?? null;
}

function sessionId(): string {
  if (typeof window === "undefined") return "free-resources";
  const key = "fr-parrot-session";
  let id = window.sessionStorage.getItem(key);
  if (!id) {
    id = `fr-${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(key, id);
  }
  return id;
}

export default function ParrotAI() {
  // The real route, re-read on every navigation, so a turn asked from a unit
  // page carries that page's subject, category and unit to the server.
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [topic, setTopic] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pendingQuestion, setPendingQuestion] = useState<Question | null>(null);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(true);
  const [usage, setUsage] = useState<Usage | null>(null);
  const askedIds = useRef<string[]>([]);
  const historyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<Recognition | null>(null);
  const dictationRef = useRef("");
  const spokenRef = useRef<number>(-1);

  useEffect(() => {
    function handleOpen(event: Event) {
      const detail = (event as CustomEvent<{ topic?: string }>).detail;
      if (detail?.topic) setTopic(detail.topic);
      setOpen(true);
    }
    window.addEventListener("parrot:open", handleOpen);
    return () => window.removeEventListener("parrot:open", handleOpen);
  }, []);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    historyRef.current?.scrollTo({ top: historyRef.current.scrollHeight, behavior: "smooth" });
  }, [turns, busy]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    };
  }, []);

  // Read the newest Parrot reply aloud when voice output is on.
  useEffect(() => {
    if (!speaking || typeof window === "undefined" || !window.speechSynthesis) return;
    const last = turns.length - 1;
    if (last < 0 || spokenRef.current === last) return;
    const turn = turns[last];
    spokenRef.current = last;
    if (turn.role !== "parrot") return;
    const text = speakableText(turn.text).slice(0, 1200);
    if (!text) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-IN";
    utterance.rate = 1;
    window.speechSynthesis.speak(utterance);
  }, [turns, speaking]);

  const ask = useCallback(
    async (message: string, mode: Mode) => {
      if (!message.trim() || busy) return;
      setBusy(true);
      setError("");
      setPendingQuestion(null);
      setTurns((current) => [...current, { role: "student", text: message }]);

      try {
        const response = await fetch("/api/parrot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "message",
            payload: {
              session_id: sessionId(),
              message,
              mode,
              focus_topic: topic || null,
              resource_id: null,
              asked_question_ids: askedIds.current,
              page: pathname,
              page_title: typeof document === "undefined" ? null : document.title,
              // Text the student highlighted on the page, so "explain this"
              // refers to what they are actually pointing at.
              selected_text:
                typeof window === "undefined" ? null : (window.getSelection()?.toString() ?? "").slice(0, 1500) || null,
            },
          }),
        });
        const data = (await response.json().catch(() => ({}))) as ApiReply & { error?: string };
        if (data.usage) setUsage(data.usage);
        if (!response.ok) throw new Error(data.error || `Tutor responded ${response.status}`);

        setTurns((current) => [
          ...current,
          {
            role: "parrot",
            text: data.text || "I could not find an answer for that.",
            demo: data.demo_mode === true,
            question: data.question ?? undefined,
            plan: data.plan?.items ?? undefined,
            pdfKey: data.pdfKey ?? null,
            library: data.library ?? [],
            publication: data.publication ?? null,
            videos: data.videos ?? undefined,
          },
        ]);
        setPendingQuestion(data.question ?? null);
        if (data.question) askedIds.current = [...askedIds.current, data.question.id];
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Parrot AI is unavailable.");
      } finally {
        setBusy(false);
      }
    },
    [busy, topic, pathname],
  );

  const answer = useCallback(
    async (question: Question, value: string, display = value) => {
      if (!value.trim() || busy) return;
      setBusy(true);
      setError("");
      setTurns((current) => [...current, { role: "student", text: display }]);
      setPendingQuestion(null);
      askedIds.current = [...askedIds.current, question.id];

      try {
        const response = await fetch("/api/parrot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "answer",
            payload: { question_id: question.id, answer: value, question },
          }),
        });
        const data = (await response.json().catch(() => ({}))) as ApiReply & { error?: string };
        if (!response.ok) throw new Error(data.error || `Tutor responded ${response.status}`);
        setTurns((current) => [
          ...current,
          {
            role: "parrot",
            text: `${data.correct ? "Correct. " : "Not quite. "}${data.explanation ?? ""}`.trim(),
            demo: data.demo_mode === true,
          },
        ]);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Parrot AI is unavailable.");
      } finally {
        setBusy(false);
      }
    },
    [busy],
  );

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const value = input.trim();
    if (!value) return;
    setInput("");
    if (pendingQuestion) void answer(pendingQuestion, value);
    else void ask(value, "explain");
  }

  function toggleDictation() {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const Ctor = recognitionFactory();
    if (!Ctor) {
      setError("This browser does not support voice input. Chrome, Edge and Safari do.");
      return;
    }
    const recognition = new Ctor();
    recognition.lang = "en-IN";
    recognition.continuous = false;
    recognition.interimResults = true;
    dictationRef.current = input;
    recognition.onresult = (event) => {
      let text = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        text += event.results[i][0].transcript;
      }
      const merged = `${dictationRef.current} ${text}`.replace(/\s{2,}/g, " ");
      setInput(merged.trimStart().slice(0, 2000));
    };
    recognition.onerror = () => {
      setListening(false);
      setError("Voice input stopped. Check the microphone permission and try again.");
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setError("");
    setListening(true);
    recognition.start();
  }

  function toggleSpeech() {
    if (typeof window !== "undefined" && window.speechSynthesis) window.speechSynthesis.cancel();
    setSpeaking((current) => !current);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-controls="parrot-panel"
        aria-label={open ? "Close Parrot AI" : "Open Parrot AI study helper"}
        className="fixed bottom-[calc(5.4rem+env(safe-area-inset-bottom))] right-4 z-40 inline-flex min-h-12 items-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-semibold text-on-primary shadow-[var(--shadow-lg)] transition hover:bg-primary-hover active:translate-y-px lg:bottom-6 lg:z-50"
      >
        {open ? <X size={17} /> : <Bird size={17} />}
        <span>Parrot AI</span>
      </button>

      {open && (
        <section
          id="parrot-panel"
          role="dialog"
          aria-label="Parrot AI study helper"
          className="sheet-in fixed bottom-[calc(9.5rem+env(safe-area-inset-bottom))] right-4 z-40 flex max-h-[min(40rem,calc(100dvh-13rem))] w-[calc(100vw-2rem)] max-w-md flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-lg)] lg:bottom-20 lg:z-50 lg:max-h-[min(40rem,calc(100dvh-7rem))]"
        >
          <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-mint text-primary">
                <Bird size={16} />
              </span>
              <div>
                <p className="text-sm font-semibold">Parrot AI</p>
                <p className="max-w-[14rem] truncate text-[0.68rem] text-muted">
                  {topic ? `Studying: ${topic}` : "General study help"}
                </p>
                {usage?.charged && (
                  <p className="mt-0.5 text-[0.62rem] text-muted" title="Answers left in today's AI allowance for this profile">
                    AI usage remaining: {usage.remaining} of {usage.limit}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setTurns([]);
                  setPendingQuestion(null);
                  setError("");
                  askedIds.current = [];
                }}
                aria-label="Start a new conversation"
                title="New chat"
                className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-ink"
              >
                <RotateCcw size={15} />
              </button>
              <button
                type="button"
                onClick={toggleSpeech}
                aria-label={speaking ? "Turn spoken answers off" : "Turn spoken answers on"}
                aria-pressed={speaking}
                className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-ink"
              >
                {speaking ? <Volume2 size={16} /> : <VolumeX size={16} />}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close Parrot AI"
                className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>
          </header>

          <div className="flex gap-1.5 overflow-x-auto border-b border-line px-3 py-2">
            {QUICK_ACTIONS.map((action) => {
              const subject = topic || "data structures";
              return (
                <button
                  key={action.label}
                  type="button"
                  disabled={busy}
                  onClick={() => void ask(action.message(subject), action.mode)}
                  className="chip shrink-0 hover:border-primary/40 hover:text-primary disabled:opacity-50"
                >
                  {action.label}
                </button>
              );
            })}
          </div>

          <div ref={historyRef} className="min-h-32 flex-1 space-y-4 overflow-y-auto px-4 py-3">
            {turns.length === 0 && (
              <div className="py-6 text-center">
                <p className="text-sm font-medium">Ready to study?</p>
                <p className="mx-auto mt-1 max-w-[19rem] text-xs leading-relaxed text-muted">
                  Ask for an explanation, notes, a quiz, videos or a revision plan. You can also tap
                  the microphone and speak.
                </p>
              </div>
            )}

            {turns.map((turn, index) => (
              <div key={index} className={turn.role === "student" ? "flex justify-end" : ""}>
                <div
                  className={
                    turn.role === "student"
                      ? "max-w-[85%] rounded-xl rounded-br-sm bg-primary px-3 py-2 text-xs text-on-primary"
                      : "max-w-full text-xs text-ink"
                  }
                >
                  {turn.role === "student" ? (
                    <p className="whitespace-pre-line">{turn.text}</p>
                  ) : (
                    <Markdown text={turn.text} className="space-y-2" />
                  )}

                  {turn.demo && (
                    <p className="mt-1.5 text-[0.6rem] uppercase tracking-wide text-muted">Demo mode</p>
                  )}

                  {turn.plan && turn.plan.length > 0 && (
                    <ol className="mt-2 space-y-1.5 border-l border-line pl-3">
                      {turn.plan.map((item) => (
                        <li key={item.title}>
                          <span className="font-medium">{item.title}</span>
                          <span className="text-muted"> — {item.detail}</span>
                        </li>
                      ))}
                    </ol>
                  )}

                  {turn.videos && turn.videos.length > 0 && (
                    <div className="mt-3 space-y-2">
                      {turn.videos.map((video) => (
                        <a
                          key={video.url}
                          href={video.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-2 rounded-lg border border-line bg-paper p-2 text-xs hover:border-primary/40"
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
                        </a>
                      ))}
                    </div>
                  )}

                  {turn.library && turn.library.length > 0 && (
                    <div className="mt-3 space-y-1.5">
                      <p className="text-[0.6rem] font-semibold uppercase tracking-wide text-muted">
                        Already in the OKNotes library
                      </p>
                      {turn.library.map((item) => (
                        <div key={item.id} className="rounded-lg border border-line bg-paper px-2.5 py-2">
                          <p className="text-xs font-medium leading-snug">{item.title}</p>
                          <p className="mt-0.5 text-[0.62rem] text-muted">
                            {item.typeLabel}
                            {item.unitNo ? ` · Unit ${item.unitNo}` : " · Whole subject"} · {item.originLabel}
                          </p>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {item.previewHref && (
                              <a
                                href={item.previewHref}
                                target="_blank"
                                rel="noopener"
                                className="rounded-md border border-line px-2 py-1 text-[0.65rem] text-primary hover:border-primary/40"
                              >
                                Preview
                              </a>
                            )}
                            {item.downloadHref && (
                              <a
                                href={item.downloadHref}
                                className="rounded-md bg-primary px-2 py-1 text-[0.65rem] text-on-primary"
                              >
                                Download
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {turn.publication?.verified && (
                    <p className="mt-2 text-[0.65rem] text-muted">
                      Saved to the library
                      {turn.publication.url ? (
                        <>
                          {" — "}
                          <a href={turn.publication.url} className="text-primary hover:underline">
                            view it on the subject page
                          </a>
                        </>
                      ) : null}
                      {turn.publication.duplicate ? " (already existed, no duplicate created)" : ""}.
                    </p>
                  )}

                  {turn.question && turn.question === pendingQuestion && (
                    <div className="mt-2 space-y-1.5">
                      {turn.question.options.map((option) => (
                        <button
                          key={option}
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void answer(turn.question!, String(turn.question!.options.indexOf(option)), option)
                          }
                          className="block w-full rounded-lg border border-line bg-paper px-2.5 py-2 text-left text-xs transition hover:border-primary/40 hover:text-primary disabled:opacity-50"
                        >
                          {option}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {busy && (
              <p className="inline-flex items-center gap-1.5 text-xs text-muted">
                <Loader2 size={12} className="animate-spin" /> Parrot is thinking…
              </p>
            )}
            {error && <p className="rounded-lg bg-danger/10 px-2.5 py-2 text-[0.7rem] text-danger">{error}</p>}
          </div>

          <form onSubmit={submit} className="flex items-center gap-2 border-t border-line p-3">
            <button
              type="button"
              onClick={toggleDictation}
              aria-label={listening ? "Stop voice input" : "Ask by voice"}
              aria-pressed={listening}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition ${
                listening
                  ? "border-danger bg-danger/10 text-danger"
                  : "border-line text-muted hover:border-primary/40 hover:text-primary"
              }`}
            >
              {listening ? <MicOff size={15} /> : <Mic size={15} />}
            </button>
            <input
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={pendingQuestion ? "Type your answer…" : listening ? "Listening…" : "Ask a study question…"}
              aria-label="Message Parrot AI"
              maxLength={2000}
              className="input h-9 flex-1 py-1.5 text-xs"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              aria-label="Send message"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary disabled:opacity-40"
            >
              <Send size={14} />
            </button>
          </form>
        </section>
      )}
    </>
  );
}
