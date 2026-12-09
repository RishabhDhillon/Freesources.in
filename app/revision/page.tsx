import Link from "next/link";
import { BookOpen, Download, Eye, FileText, Sigma, Zap } from "lucide-react";

import { all, one } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Last-Minute Revision — AKTU B.Tech CSE Semester 3 | OKNotes",
  description:
    "Unit-wise one-page revision notes and formula or key-concept sheets for AKTU B.Tech CSE Semester 3, generated from the official 2023-24 syllabus.",
};

type SubjectRow = {
  id: string;
  code: string | null;
  name: string;
  credits: string | null;
  unit_count: number;
  sheet_count: number;
};

type UnitRow = { unit_no: number; title: string | null; sheet_count: number };

type SheetRow = {
  id: string;
  kind: string;
  title: string;
  size_bytes: number;
  content_origin: string;
  verification_status: string;
  syllabus_version: string | null;
  generated_at: string;
  source_refs: string | null;
};

const KIND_LABEL: Record<string, string> = {
  "one-page-notes": "One-page notes",
  "formula-sheet": "Formula sheet",
  "key-concept-sheet": "Key-concept sheet",
};

const CODES = ["BCS301", "BCS302", "BCS303", "BOE310", "BCC301", "BCC302", "BCS351", "BCS352", "BCS353", "BCC351"];

function kb(bytes: number): string {
  if (!bytes) return "—";
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default async function RevisionCentrePage({
  searchParams,
}: {
  searchParams: Promise<{ subject?: string; unit?: string }>;
}) {
  const { subject: subjectCode, unit: unitParam } = await searchParams;

  const subjects = await all<SubjectRow>(
    `SELECT s.id, s.code, s.name, s.credits,
            (SELECT COUNT(*) FROM syllabus_units su
               JOIN syllabus_versions sv ON sv.id = su.syllabus_version_id
               JOIN curricula c ON c.id = sv.curriculum_id
              WHERE su.subject_id = s.id AND c.scheme_label = 'B.Tech CSE 2023-24') AS unit_count,
            (SELECT COUNT(*) FROM revision_sheets r WHERE r.subject_id = s.id) AS sheet_count
       FROM subjects s
      WHERE s.semester = 3 AND s.code IN (${CODES.map(() => "?").join(",")})
      ORDER BY s.code`,
    CODES,
  );

  const selected =
    subjects.find((entry) => entry.code?.toUpperCase() === (subjectCode ?? "").toUpperCase()) ?? subjects[0] ?? null;

  const units = selected
    ? await all<UnitRow>(
        `SELECT su.unit_no, su.title,
                (SELECT COUNT(*) FROM revision_sheets r
                  WHERE r.subject_id = su.subject_id AND r.unit_no = su.unit_no) AS sheet_count
           FROM syllabus_units su
           JOIN syllabus_versions sv ON sv.id = su.syllabus_version_id
           JOIN curricula c ON c.id = sv.curriculum_id
          WHERE su.subject_id = ? AND c.scheme_label = 'B.Tech CSE 2023-24'
          ORDER BY su.unit_no`,
        [selected.id],
      )
    : [];

  const wantedUnit = Number(unitParam) || units[0]?.unit_no || null;
  const activeUnit = units.find((entry) => entry.unit_no === wantedUnit) ?? units[0] ?? null;

  const sheets =
    selected && activeUnit
      ? await all<SheetRow>(
          `SELECT id, kind, title, size_bytes, content_origin, verification_status, syllabus_version, generated_at, source_refs
             FROM revision_sheets
            WHERE subject_id = ? AND unit_no = ?
            ORDER BY CASE kind WHEN 'one-page-notes' THEN 0 ELSE 1 END, kind`,
          [selected.id, activeUnit.unit_no],
        )
      : [];

  const totals = await one<{ sheets: number; units: number }>(
    `SELECT (SELECT COUNT(*) FROM revision_sheets) AS sheets,
            (SELECT COUNT(*) FROM syllabus_units su
               JOIN syllabus_versions sv ON sv.id = su.syllabus_version_id
               JOIN curricula c ON c.id = sv.curriculum_id
              WHERE c.scheme_label = 'B.Tech CSE 2023-24') AS units`,
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <nav className="flex flex-wrap items-center gap-1 text-[0.7rem] text-muted" aria-label="Breadcrumb">
        <Link href="/" className="hover:text-primary">OKNotes</Link>
        <span>/</span>
        <span>AKTU</span>
        <span>/</span>
        <span>B.Tech</span>
        <span>/</span>
        <span>CSE</span>
        <span>/</span>
        <span>Semester 3</span>
        {selected && (
          <>
            <span>/</span>
            <span className="text-ink">{selected.name}</span>
          </>
        )}
        {activeUnit && (
          <>
            <span>/</span>
            <span className="text-ink">Unit {activeUnit.unit_no}</span>
          </>
        )}
      </nav>

      <div className="mt-4 flex items-start gap-2">
        <Zap size={22} className="mt-0.5 shrink-0 text-primary" />
        <div>
          <h1 className="text-2xl font-semibold sm:text-3xl">Last-Minute Revision Centre</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Unit-wise one-page notes and formula or key-concept sheets for AKTU B.Tech CSE Semester 3, written by OKNotes
            from the official 2023-24 syllabus topics. {totals?.sheets ?? 0} sheet(s) published across{" "}
            {totals?.units ?? 0} verified unit(s).
          </p>
        </div>
      </div>

      {/* -------------------------------------------------------- subject picker */}
      <section className="mt-6">
        <h2 className="text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-muted">Subject</h2>
        <div className="mt-2 flex snap-x gap-2 overflow-x-auto pb-2">
          {subjects.map((entry) => {
            const active = entry.id === selected?.id;
            return (
              <Link
                key={entry.id}
                href={`/revision?subject=${entry.code}`}
                className={`min-w-[13rem] snap-start rounded-xl border px-3 py-2.5 transition ${
                  active ? "border-primary bg-mint" : "border-line bg-surface hover:border-primary/40"
                }`}
              >
                <p className="text-[0.7rem] font-mono text-muted">{entry.code}</p>
                <p className="mt-0.5 text-sm font-medium leading-tight">{entry.name}</p>
                <p className="mt-1 text-[0.65rem] text-muted">
                  {entry.unit_count} units · {entry.sheet_count} sheet(s)
                </p>
              </Link>
            );
          })}
        </div>
      </section>

      {!selected ? (
        <div className="mt-6 card p-5 text-sm text-muted">
          No AKTU Semester 3 subjects are published yet.
        </div>
      ) : (
        <>
          {/* ---------------------------------------------------------- unit picker */}
          <section className="mt-4">
            <h2 className="text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-muted">Unit</h2>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {units.map((unit) => {
                const active = unit.unit_no === activeUnit?.unit_no;
                return (
                  <Link
                    key={unit.unit_no}
                    href={`/revision?subject=${selected.code}&unit=${unit.unit_no}`}
                    className={`rounded-xl border px-3 py-2.5 transition ${
                      active ? "border-primary bg-mint" : "border-line bg-surface hover:border-primary/40"
                    }`}
                  >
                    <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted">Unit {unit.unit_no}</p>
                    <p className="mt-0.5 text-[0.8rem] font-medium leading-snug">{unit.title ?? "Untitled unit"}</p>
                    <p className="mt-1 text-[0.63rem] text-muted">
                      {unit.sheet_count > 0 ? `${unit.sheet_count} sheet(s) available` : "Sheets pending"}
                    </p>
                  </Link>
                );
              })}
              {units.length === 0 && (
                <p className="text-sm text-muted">This subject has no verified unit list yet.</p>
              )}
            </div>
          </section>

          {/* ------------------------------------------------------------- sheets */}
          <section className="mt-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold">
                {activeUnit ? `Unit ${activeUnit.unit_no} — ${activeUnit.title ?? ""}` : "Revision material"}
              </h2>
              <span className="text-[0.65rem] text-muted">
                OKNotes self-made content · based on {selected.code} · AKTU 2023-24
              </span>
            </div>

            {sheets.length === 0 ? (
              <div className="mt-3 card p-5">
                <p className="text-sm text-muted">
                  No revision sheet has been generated for this unit yet.
                </p>
                <p className="mt-1 text-xs text-muted">
                  Sheets are produced in bulk from the verified syllabus topics and stored as PDFs; nothing is generated
                  on page load. Use Parrot AI for an immediate one-off sheet in the meantime.
                </p>
                <Link href="/parrot" className="btn btn-secondary btn-sm mt-3">
                  Open Parrot AI
                </Link>
              </div>
            ) : (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {sheets.map((sheet) => (
                  <article key={sheet.id} className="card flex flex-col p-4">
                    <div className="flex items-start gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-mint text-primary">
                        {sheet.kind === "one-page-notes" ? <FileText size={15} /> : <Sigma size={15} />}
                      </span>
                      <div className="min-w-0">
                        <p className="text-[0.68rem] font-semibold uppercase tracking-wide text-primary">
                          {KIND_LABEL[sheet.kind] ?? sheet.kind}
                        </p>
                        <h3 className="mt-0.5 text-sm font-medium leading-snug">{sheet.title}</h3>
                      </div>
                    </div>

                    <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[0.65rem] text-muted">
                      <div>
                        <dt className="inline font-semibold text-ink">Origin: </dt>
                        <dd className="inline">
                          {sheet.content_origin === "oknotes-self-made" ? "OKNotes self-made" : sheet.content_origin}
                        </dd>
                      </div>
                      <div>
                        <dt className="inline font-semibold text-ink">Updated: </dt>
                        <dd className="inline">{String(sheet.generated_at).slice(0, 10)}</dd>
                      </div>
                      <div>
                        <dt className="inline font-semibold text-ink">Syllabus: </dt>
                        <dd className="inline">{sheet.syllabus_version ?? "AKTU 2023-24"}</dd>
                      </div>
                      <div>
                        <dt className="inline font-semibold text-ink">Size: </dt>
                        <dd className="inline">{kb(sheet.size_bytes)}</dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="inline font-semibold text-ink">Verification: </dt>
                        <dd className="inline">{sheet.verification_status.replace(/-/g, " ")}</dd>
                      </div>
                    </dl>

                    <div className="mt-3 flex flex-wrap gap-2">
                      <a
                        href={`/api/revision/${sheet.id}?preview=1`}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-secondary btn-sm"
                      >
                        <Eye size={13} /> Preview
                      </a>
                      <a href={`/api/revision/${sheet.id}`} className="btn btn-primary btn-sm">
                        <Download size={13} /> Download PDF
                      </a>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <p className="mt-8 flex items-start gap-2 text-[0.68rem] leading-relaxed text-muted">
            <BookOpen size={13} className="mt-0.5 shrink-0" />
            <span>
              Every sheet is original OKNotes material written from the official AKTU unit topics, not an official
              university document and not a previous-year paper. Where a sheet cites a textbook, the reference is for
              further reading — the wording is ours.
            </span>
          </p>
        </>
      )}
    </div>
  );
}
