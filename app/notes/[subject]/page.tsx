import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, BookOpen, CheckCircle2, Layers } from "lucide-react";

import { AKTU_CSE_SEM3_SUBJECTS } from "@/lib/academic/aktu-sem3";
import { categoryHref, getSubjectCatalogue, type CatalogueItem } from "@/lib/catalogue";
import { SITE } from "@/lib/site";

export const dynamic = "force-dynamic";

/**
 * Per-subject notes landing page.
 *
 * The library's browse pages answer "show me the files"; this page answers the
 * query a student actually types — "BCS301 notes", "Data Structure unit 3
 * notes". It carries the verified unit list from the official AKTU syllabus
 * (real topic wording, not a generated summary), what the catalogue really
 * holds for each unit, and links to the unit pages that exist.
 *
 * Nothing here is invented: a unit with no files says so, and a subject outside
 * the verified scheme omits the syllabus block instead of guessing at it.
 */

function schemeFor(code: string | null) {
  if (!code) return null;
  return AKTU_CSE_SEM3_SUBJECTS.find((entry) => entry.code.toUpperCase() === code.toUpperCase()) ?? null;
}

function notesItems(items: CatalogueItem[]): CatalogueItem[] {
  return items.filter((item) =>
    ["short-notes", "detailed-notes", "one-page-notes", "formula-sheets", "important-questions"].includes(item.section),
  );
}

export async function generateMetadata({ params }: { params: Promise<{ subject: string }> }): Promise<Metadata> {
  const { subject: slug } = await params;
  const data = await getSubjectCatalogue(slug);
  if (!data) return { title: "Notes not found" };
  const { subject } = data;
  const notes = notesItems(data.items);
  return {
    title: `${subject.name}${subject.code ? ` (${subject.code})` : ""} notes — unit-wise, ${subject.universityShort} semester ${subject.semester}`,
    description: `${notes.length} note PDF${notes.length === 1 ? "" : "s"} for ${subject.name}${subject.code ? ` (${subject.code})` : ""}, ${subject.universityShort} ${subject.programmeShort} semester ${subject.semester}: unit-wise notes, one-page revision notes, formula sheets and important questions, organised by the official syllabus units.`,
    alternates: { canonical: `/notes/${slug}` },
  };
}

export default async function SubjectNotesPage({ params }: { params: Promise<{ subject: string }> }) {
  const { subject: slug } = await params;
  const data = await getSubjectCatalogue(slug);
  if (!data) notFound();

  const { subject, units, items } = data;
  const notes = notesItems(items);
  const scheme = schemeFor(subject.code);
  const byUnit = new Map<number, number>();
  for (const item of notes) {
    if (!item.unitNo) continue;
    byUnit.set(item.unitNo, (byUnit.get(item.unitNo) ?? 0) + 1);
  }
  const unitTitles = new Map<number, string>();
  for (const unit of units) if (unit.title) unitTitles.set(unit.unitNo, unit.title);
  const totalUnits = scheme?.units.length ?? units.length;
  const coveredUnits = (scheme?.units ?? units.map((unit) => ({ unitNo: unit.unitNo, title: unit.title ?? "" }))).filter(
    (unit) => (byUnit.get(unit.unitNo) ?? 0) > 0,
  ).length;

  const faqs = [
    {
      q: `Where do I find ${subject.name}${subject.code ? ` (${subject.code})` : ""} notes?`,
      a: `The unit-wise notes for ${subject.name} are collected above, and each unit opens a page listing the PDFs filed against that unit. ${notes.length > 0 ? `The library currently holds ${notes.length} note PDF${notes.length === 1 ? "" : "s"} for this subject.` : "The library does not hold a note PDF for this subject yet; contributing one adds it to this page immediately."}`,
    },
    {
      q: `How many units does ${subject.code ?? subject.name} have?`,
      a: scheme
        ? `${subject.code} has ${scheme.units.length} units in the official AKTU ${scheme.unitBasis === "official-syllabus" ? "syllabus" : "practical outline"}: ${scheme.units.map((unit) => `Unit ${unit.unitNo} — ${unit.title}`).join("; ")}.`
        : `The AKTU unit list for this subject has not been verified in the catalogue, so no unit count is claimed here. The catalogue lists the units any stored file carries.`,
    },
    {
      q: `Are these notes official university material?`,
      a: "No. Each file states its own origin: OKNotes self-made notes are written from the public syllabus, external files are collected material, and previous year papers are scans of past exams. The origin is printed on every resource page.",
    },
  ];

  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faqs.map((faq) => ({
        "@type": "Question",
        name: faq.q,
        acceptedAnswer: { "@type": "Answer", text: faq.a },
      })),
    },
    {
      "@context": "https://schema.org",
      "@type": "Course",
      name: `${subject.name}${subject.code ? ` (${subject.code})` : ""} notes`,
      description: `Unit-wise notes for ${subject.name}, ${subject.universityShort} ${subject.programmeShort} semester ${subject.semester}.`,
      provider: { "@type": "Organization", name: SITE.name, sameAs: SITE.url },
    },
  ];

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
            <Link href="/notes" className="hover:text-primary">
              Notes
            </Link>
            <span>/</span>
            <Link href={`/subjects/${subject.slug}`} className="hover:text-primary">
              {subject.name}
            </Link>
          </nav>
          <p className="eyebrow mt-5">Notes by unit</p>
          <h1 className="mt-2 text-[2rem] leading-tight sm:text-[2.5rem]">
            {subject.name}
            {subject.code ? ` (${subject.code})` : ""} notes
          </h1>
          <p className="mt-2 max-w-3xl text-sm text-muted">
            {subject.universityName} · {subject.programmeName}
            {subject.branchName ? ` · ${subject.branchName}` : ""} · Semester {subject.semester}. {notes.length} note
            PDF{notes.length === 1 ? "" : "s"} in the library, {coveredUnits} of {totalUnits} units with material.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href={categoryHref(subject.slug, "short-notes")} className="btn btn-primary btn-sm">
              <BookOpen size={14} /> Open short notes
            </Link>
            <Link href={`/subjects/${subject.slug}`} className="btn btn-secondary btn-sm">
              Every category for this subject <ArrowRight size={13} />
            </Link>
            <Link href={`/pyqs/${subject.slug}`} className="btn btn-ghost btn-sm">
              Previous year papers
            </Link>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-5xl space-y-10 px-4 py-9 sm:px-6">
        <section>
          <h2 className="flex items-center gap-2 text-xl">
            <Layers size={17} className="text-primary" /> Unit-wise notes and topics
          </h2>
          <div className="mt-3 divide-y divide-line overflow-hidden rounded-2xl border border-line">
            {(scheme?.units ?? units.map((unit) => ({ unitNo: unit.unitNo, title: unit.title ?? `Unit ${unit.unitNo}`, topics: "" }))).map(
              (unit) => {
                const count = byUnit.get(unit.unitNo) ?? 0;
                const title = unit.title || unitTitles.get(unit.unitNo) || `Unit ${unit.unitNo}`;
                return (
                  <div key={`${unit.unitNo}-${title}`} className="bg-surface px-4 py-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-sm font-semibold">
                        Unit {unit.unitNo} — {title}
                      </h3>
                      {count > 0 ? (
                        <Link
                          href={`${categoryHref(subject.slug, "short-notes")}/${unit.unitNo}`}
                          className="text-[0.72rem] font-medium text-primary hover:underline"
                        >
                          {count} PDF{count === 1 ? "" : "s"} for this unit
                        </Link>
                      ) : (
                        <span className="text-[0.72rem] text-muted">No note PDF filed for this unit yet</span>
                      )}
                    </div>
                    {"topics" in unit && unit.topics ? <p className="mt-1 text-[0.78rem] leading-relaxed text-muted">{unit.topics}</p> : null}
                  </div>
                );
              },
            )}
          </div>
          {scheme && (
            <p className="mt-2 text-[0.68rem] text-muted">
              Unit titles follow the official AKTU {scheme.unitBasis === "official-syllabus" ? "syllabus" : "practical outline"} for{" "}
              {scheme.code} ({scheme.credits} credits).{" "}
              <a href={scheme.source} rel="nofollow noopener" target="_blank" className="text-primary hover:underline">
                Source document
              </a>
            </p>
          )}
        </section>

        {notes.length > 0 && (
          <section>
            <h2 className="text-xl">Note PDFs in the library</h2>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {notes.slice(0, 12).map((item) => (
                <li key={item.id} className="rounded-xl border border-line bg-surface px-3 py-3">
                  <Link href={item.openHref ?? item.previewHref ?? "#"} className="text-sm font-medium hover:text-primary">
                    {item.title}
                  </Link>
                  <p className="mt-0.5 text-[0.7rem] text-muted">
                    {item.typeLabel}
                    {item.unitNo ? ` · Unit ${item.unitNo}` : ""} · {item.originLabel}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <h2 className="text-xl">Common questions</h2>
          <dl className="mt-3 space-y-4">
            {faqs.map((faq) => (
              <div key={faq.q} className="rounded-xl border border-line bg-paper px-4 py-3">
                <dt className="text-sm font-medium">{faq.q}</dt>
                <dd className="mt-1 text-[0.8rem] leading-relaxed text-muted">{faq.a}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="rounded-2xl border border-line bg-surface px-5 py-5">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <CheckCircle2 size={16} className="text-primary" /> How to use these notes
          </h2>
          <ol className="mt-2 space-y-1 text-[0.8rem] text-muted">
            <li>1. Read the unit in the order the syllabus lists it, then open the unit page for its PDFs.</li>
            <li>2. Use the reader to search inside the document and ask Parrot about the page you are on.</li>
            <li>3. Finish each unit with its one-page revision sheet, then attempt the previous year papers.</li>
          </ol>
        </section>
      </div>
    </>
  );
}
