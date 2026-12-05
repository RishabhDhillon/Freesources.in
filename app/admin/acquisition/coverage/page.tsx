import Link from "next/link";
import { ArrowRight, ClipboardList } from "lucide-react";

import ConfirmForm from "@/components/admin/confirm-form";
import { KIND_LABELS } from "@/lib/acquisition/commands";
import { categoryCoverage, coverageSummary, recommendNextJob, subjectCoverageAll } from "@/lib/acquisition/coverage";

export const dynamic = "force-dynamic";

export default async function CoveragePage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string; semester?: string }>;
}) {
  const { ok, error, semester } = await searchParams;
  const semesterFilter = semester ? Number(semester) : null;
  const rows = await subjectCoverageAll(Number.isFinite(semesterFilter) ? semesterFilter : null);
  const summary = await coverageSummary(Number.isFinite(semesterFilter) ? semesterFilter : null);
  const next = await recommendNextJob(Number.isFinite(semesterFilter) ? semesterFilter : null);
  const categories = await categoryCoverage(Number.isFinite(semesterFilter) ? semesterFilter : null);

  const cards: [string, number][] = [
    ["Subjects tracked", summary.subjects],
    ["Verified resources", summary.verified],
    ["Awaiting review", summary.pending],
    ["With notes", summary.withNotes],
    ["With PYQs", summary.withPyq],
    ["With solved papers", summary.withSolved],
    ["With lab material", summary.withLab],
    ["Subjects with a gap", summary.missingAnything],
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Coverage intelligence</p>
          <h1 className="mt-1 text-2xl">What the catalogue actually holds</h1>
          <p className="mt-1 text-sm text-muted">
            Counts come from published, non-sample resources only. Awaiting-review documents are listed separately and
            never counted as coverage.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/admin/acquisition/pipeline" className="btn btn-secondary btn-sm">
            Pipeline <ArrowRight size={12} />
          </Link>
          <Link href="/admin/acquisition/research" className="btn btn-primary btn-sm">
            Research sources
          </Link>
        </div>
      </div>

      {(ok || error) && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs ${
            error ? "border-red-300/60 bg-red-50 text-red-800" : "border-primary/30 bg-mint text-primary"
          }`}
        >
          {error ?? ok}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cards.map(([label, value]) => (
          <div key={label} className="card px-4 py-3">
            <p className="text-[0.62rem] uppercase tracking-wide text-muted">{label}</p>
            <p className="mt-0.5 font-display text-xl">{value}</p>
          </div>
        ))}
      </div>

      {categories.length > 0 && (
        <section className="card p-5">
          <h2 className="text-sm font-semibold">Catalogue coverage by category</h2>
          <p className="mt-1 text-xs text-muted">
            Published, non-sample files per resource category. A category that is absent here has no files at all.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {categories.map((row) => (
              <div key={row.category} className="rounded-lg border border-line bg-paper px-3 py-2">
                <p className="text-[0.62rem] uppercase tracking-wide text-muted">{row.label}</p>
                <p className="font-display text-lg leading-tight">{row.items}</p>
                <p className="text-[0.62rem] text-muted">in {row.subjects} subject(s)</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="card p-5">
        <div className="flex items-start gap-2">
          <ClipboardList size={16} className="mt-0.5 text-primary" />
          <div>
            <h2 className="text-sm font-semibold">Recommended next job</h2>
            <p className="mt-1 text-xs text-muted">{next.reason}</p>
            <p className="mt-1 text-xs">{next.action}</p>
            {next.subject && (
              <ConfirmForm className="mt-3 flex flex-wrap items-end gap-2">
                <input type="hidden" name="action" value="start_collection" />
                <input type="hidden" name="subjectId" value={next.subject.id} />
                <input type="hidden" name="kinds" value={next.kind === "pyq" ? "pyq,solved-papers" : next.kind} />
                <button type="submit" className="btn btn-primary btn-sm">
                  Accept and start collection
                </button>
              </ConfirmForm>
            )}
          </div>
        </div>
      </section>

      <section className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[62rem] text-left text-xs">
            <thead className="bg-paper/70 text-[0.62rem] uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2 font-semibold">Subject</th>
                <th className="px-4 py-2 font-semibold">Sem</th>
                <th className="px-4 py-2 font-semibold">Verified</th>
                <th className="px-4 py-2 font-semibold">Notes</th>
                <th className="px-4 py-2 font-semibold">PYQs</th>
                <th className="px-4 py-2 font-semibold">Years</th>
                <th className="px-4 py-2 font-semibold">Solved</th>
                <th className="px-4 py-2 font-semibold">Lab</th>
                <th className="px-4 py-2 font-semibold">Syllabus</th>
                <th className="px-4 py-2 font-semibold">Pending review</th>
                <th className="px-4 py-2 font-semibold">Missing</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-4 py-10 text-center text-muted">
                    No AKTU subjects found. Seed the academic structure first.
                  </td>
                </tr>
              )}
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="px-4 py-2">
                    <p className="font-medium">{row.name}</p>
                    <p className="text-[0.62rem] text-muted">
                      {row.code ?? "—"} · {row.programme}
                    </p>
                  </td>
                  <td className="px-4 py-2">{row.semester}</td>
                  <td className="px-4 py-2 font-mono">{row.verified}</td>
                  <td className="px-4 py-2">{row.notes}</td>
                  <td className="px-4 py-2">{row.pyq}</td>
                  <td className="px-4 py-2 text-muted">{row.pyqYears.join(", ") || "—"}</td>
                  <td className="px-4 py-2">{row.solved}</td>
                  <td className="px-4 py-2">{row.lab}</td>
                  <td className="px-4 py-2">{row.syllabus}</td>
                  <td className="px-4 py-2">{row.pending}</td>
                  <td className="px-4 py-2 text-[0.68rem] text-accent">{row.missing.join(", ") || "complete"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card p-5">
        <h2 className="text-sm font-semibold">Start a job for any subject</h2>
        <ConfirmForm className="mt-3 grid gap-3 sm:grid-cols-4 sm:items-end">
          <input type="hidden" name="action" value="start_collection" />
          <div className="sm:col-span-2">
            <label htmlFor="subjectId" className="label">
              Subject
            </label>
            <select id="subjectId" name="subjectId" required className="input">
              {rows.map((row) => (
                <option key={row.id} value={row.id}>
                  S{row.semester} · {row.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="kinds" className="label">
              Type
            </label>
            <select id="kinds" name="kinds" className="input" defaultValue="notes">
              {Object.entries(KIND_LABELS).map(([kind, label]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn btn-primary btn-sm">
            Queue collection
          </button>
        </ConfirmForm>
      </section>
    </div>
  );
}
