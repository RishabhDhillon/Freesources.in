"use client";

import { useMemo, useRef, useState } from "react";
import { CheckCircle2, FileUp, Loader2, UploadCloud, X } from "lucide-react";

type Subject = { id: string; name: string; code: string | null; semester: number };
type Category = { slug: string; name: string };

type Result = {
  duplicate?: boolean;
  url?: string | null;
  previewHref?: string | null;
  pageCount?: number;
  message?: string;
  error?: string;
};

function guessCategory(fileName: string, categories: Category[]): string {
  const name = fileName.toLowerCase();
  const pick = (slug: string) => categories.find((entry) => entry.slug === slug)?.slug;
  if (/pyq|previous|question paper|past paper|\bpaper\b/.test(name)) return pick("previous-year-papers") ?? "";
  if (/lab|practical|experiment/.test(name)) return pick("lab-manual") ?? "";
  if (/formula/.test(name)) return pick("formula-sheet") ?? "";
  if (/important question|question bank|imp question/.test(name)) return pick("important-questions") ?? "";
  if (/one page|revision|cheat sheet/.test(name)) return pick("one-page-notes") ?? "";
  if (/note/.test(name)) return pick("unit-wise-notes") ?? pick("digital-notes") ?? "";
  return "";
}

function guessSubject(fileName: string, subjects: Subject[]): string {
  const normalised = fileName.toUpperCase().replace(/[\s_-]/g, "");
  const match = subjects.find((subject) => subject.code && normalised.includes(subject.code.replace(/[\s-]/g, "").toUpperCase()));
  return match?.id ?? "";
}

function guessUnit(fileName: string): string {
  const match = fileName.match(/\bunit\s*[-_ ]?(\d{1,2})\b/i);
  if (!match) return "";
  const value = Number(match[1]);
  return value >= 1 && value <= 12 ? String(value) : "";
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
    const guessedSubject = guessSubject(next.name, subjects);
    if (guessedSubject) setSubjectId(guessedSubject);
    const guessedCategory = guessCategory(next.name, categories);
    if (guessedCategory) setCategorySlug(guessedCategory);
    setUnitNo(guessUnit(next.name));
    setTitle(next.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim());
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
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The upload failed.");
    } finally {
      setBusy(false);
    }
  }

  const subject = subjects.find((entry) => entry.id === subjectId);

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
        <p className="mt-2 text-sm font-medium">
          {file ? file.name : "Drop a PDF here, or choose a file"}
        </p>
        <p className="mt-1 text-[0.72rem] text-muted">
          {file ? `${(file.size / (1024 * 1024)).toFixed(1)} MB` : "PDF only · up to 20 MB · readable text preferred"}
        </p>
        <div className="mt-3 flex justify-center gap-2">
          <button type="button" onClick={() => inputRef.current?.click()} className="btn btn-secondary btn-sm">
            <FileUp size={13} /> Choose PDF
          </button>
          {file && (
            <button type="button" onClick={() => setFile(null)} className="btn btn-ghost btn-sm">
              <X size={13} /> Remove
            </button>
          )}
        </div>
      </div>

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
        <p className="font-medium">Destination detected</p>
        <p className="mt-1 text-muted">
          AKTU → B.Tech →{" "}
          {subject ? `${subject.code ?? "Subject"} ${subject.name} · Semester ${subject.semester}` : "choose a subject"}{" "}
          → {categorySlug ? categories.find((entry) => entry.slug === categorySlug)?.name : "choose a category"}
          {unitNo ? ` → Unit ${unitNo}` : " → whole subject"}
        </p>
        <p className="mt-1 text-[0.68rem] text-muted">
          Detected from the filename; correct it above if it is wrong. A filename that names a different paper code is
          refused rather than filed under the wrong subject.
        </p>
      </div>

      {progress > 0 && busy && (
        <div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
            <div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} />
          </div>
          <p className="mt-1 text-[0.68rem] text-muted">
            Uploading and validating… {progress}%
          </p>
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
