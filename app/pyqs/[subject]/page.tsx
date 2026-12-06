import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, FileText, Timer } from "lucide-react";

import { AKTU_CSE_SEM3_SUBJECTS } from "@/lib/academic/aktu-sem3";
import { categoryHref, getSubjectCatalogue } from "@/lib/catalogue";
import { SITE } from "@/lib/site";

export const dynamic = "force-dynamic";

/**
 * Per-subject previous-year-paper landing page.
 *
 * It lists the sessions the catalogue really holds, states the paper format
 * without inventing per-unit weightage, and links to the papers. A subject with
 * no paper yet says so instead of showing an empty table.
 */

function schemeFor(code: string | null) {
  if (!code) return null;
  return AKTU_CSE_SEM3_SUBJECTS.find((entry) => entry.code.toUpperCase() === code.toUpperCase()) ?? null;
}

export async function generateMetadata({ params }: { params: Promise<{ subject: string }> }): Promise<Metadata> {
  const { subject: slug } = await params;
  const data = await getSubjectCatalogue(slug);
  if (!data) return { title: "Question papers not found" };
  const { subject, items } = data;
  const papers = items.filter((item) =>
    ["previous-year-questions", "solved-papers", "important-questions"].includes(item.section),
  );
  const sessions = [...new Set(papers.map((paper) => paper.session).filter(Boolean))] as string[];
  return {
    title: `${subject.name}${subject.code ? ` (${subject.code})` : ""} previous year question papers${sessions.length ? ` — ${sessions.join(", ")}` : ""}`,
    description: `AKTU ${subject.name}${subject.code ? ` (${subject.code})` : ""} previous year question papers and solved papers${sessions.length ? ` for ${sessions.join(", ")}` : ""}, ${subject.universityShort} ${subject.programmeShort} semester ${subject.semester}. Preview each paper before downloading.`,
    alternates: { canonical: `/pyqs/${slug}` },
  };
}

export default async function SubjectPyqPage({ params }: { params: Promise<{ subject: string }> }) {
  const { subject: slug } = await params;
  const data = await getSubjectCatalogue(slug);
  if (!data) notFound();

  const { subject, items } = data;
  const papers = items.filter((item) =>
    ["previous-year-questions", "solved-papers", "important-questions"].includes(item.section),
  );
  const sessions = [...new Set(papers.map((paper) => paper.session).filter(Boolean))] as string[];
  const scheme = schemeFor(subject.code);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: `Where can I get ${subject.code ?? subject.name} previous year question papers?`,
        acceptedAnswer: {
          "@type": "Answer",
          text: papers.length
            ? `The OKNotes library holds ${papers.length} question paper${papers.length === 1 ? "" : "s"} for ${subject.name}${sessions.length ? ` (${sessions.join(", ")})` : ""}. Each one previews in the browser before download.`
            : `The library does not hold a ${subject.name} question paper yet. Contributed papers are published through Send to OKNotes after their printed paper code is verified.`,
        },
      },
      {
        "@type": "Question",
        name: `What is the exam pattern for ${subject.code ?? subject.name}?`,
        acceptedAnswer: {
          "@type": "Answer",
          text: `The AKTU end-semester theory examination is a 100-mark paper of 3 hours covering the ${scheme?.units.length ?? 5} units of the official syllabus. The exact section structure is printed on the paper's first page — it is not assumed here.`,
        },
      },
    ],
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <div className="border-b border-line bg-surface/60">
        <div className="mx-auto max-w-5xl px-4 py-9 sm:px-6">
          <nav className="flex flex-wrap items-center gap-1.5 text-xs text-muted" aria-label="Breadcrumb">
            <Link href="/" className="hover:text-primary">
              Home
            </Link>
            <span>/</span>
            <Link href="/pyqs" className="hover:text-primary">
              Previous year papers
            </Link>
            <span>/</span>
            <Link href={`/subjects/${subject.slug}`} className="hover:text-primary">
              {subject.name}
            </Link>
          </nav>
          <p className="eyebrow mt-5">Previous year papers</p>
          <h1 className="mt-2 text-[2rem] leading-tight sm:text-[2.5rem]">
            {subject.name}
            {subject.code ? ` (${subject.code})` : ""} question papers
          </h1>
          <p className="mt-2 max-w-3xl text-sm text-muted">
            {subject.universityShort} · {subject.programmeShort} · Semester {subject.semester} ·{" "}
            {papers.length} paper{papers.length === 1 ? "" : "s"} in the library
            {sessions.length ? ` · ${sessions.join(", ")}` : ""}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href={categoryHref(subject.slug, "previous-year-questions")} className="btn btn-primary btn-sm">
              <FileText size={14} /> Open all papers
            </Link>
            <Link href={`/notes/${subject.slug}`} className="btn btn-secondary btn-sm">
              Unit-wise notes <ArrowRight size={13} />
            </Link>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-5xl space-y-9 px-4 py-9 sm:px-6">
        <section>
          <h2 className="text-xl">Papers in the library</h2>
          {papers.length > 0 ? (
            <ul className="mt-3 divide-y divide-line overflow-hidden rounded-2xl border border-line">
              {papers.slice(0, 20).map((paper) => (
                <li key={paper.id} className="flex flex-wrap items-center justify-between gap-2 bg-surface px-4 py-3">
                  <div className="min-w-0">
                    <Link href={paper.openHref ?? paper.previewHref ?? "#"} className="text-sm font-medium hover:text-primary">
                      {paper.title}
                    </Link>
                    <p className="mt-0.5 text-[0.7rem] text-muted">
                      {paper.typeLabel}
                      {paper.session ? ` · Session ${paper.session}` : ""} · {paper.originLabel}
                      {paper.sizeBytes ? ` · ${Math.max(1, Math.round(paper.sizeBytes / 1024))} KB` : ""}
                    </p>
                  </div>
                  {paper.previewHref && (
                    <a href={paper.previewHref} className="btn btn-ghost btn-sm">
                      Preview
                    </a>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 rounded-xl border border-line bg-paper px-4 py-4 text-sm text-muted">
              No question paper for {subject.name} has been published yet. When a paper is sent through Send to OKNotes,
              its printed paper code is checked before publication, so a paper for another subject is never filed here.
            </p>
          )}
        </section>

        <section className="rounded-2xl border border-line bg-surface px-5 py-5">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Timer size={16} className="text-primary" /> Exam format
          </h2>
          <ul className="mt-2 space-y-1 text-[0.82rem] text-muted">
            <li>· 100 marks, 3 hours, end-semester theory examination.</li>
            <li>
              · {scheme?.units.length ?? 5} units of the official syllabus
              {scheme ? ` (${scheme.units.map((unit) => `Unit ${unit.unitNo}`).join(", ")})` : ""}.
            </li>
            <li>· The section structure and marks per question are printed on the paper itself; read the first page.</li>
            <li>· Attempt papers under timed conditions, then mark the topics you could not recall and revise them.</li>
          </ul>
        </section>

        <section className="rounded-2xl border border-line bg-paper px-5 py-5 text-[0.82rem] text-muted">
          <h2 className="text-base font-semibold text-ink">How to use the papers</h2>
          <p className="mt-2">
            Solve one paper per unit end, without notes, in three hours. Group repeated questions across sessions and
            treat those topics as the unit&apos;s core. Every paper here is a real past paper or a clearly labelled
            question bank — generated practice is never presented as a previous year paper.
          </p>
          <p className="mt-2">
            Canonical page: <span className="font-mono text-[0.72rem]">{SITE.url}/pyqs/{subject.slug}</span>
          </p>
        </section>
      </div>
    </>
  );
}
