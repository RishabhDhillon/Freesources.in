import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Layers, Zap } from "lucide-react";

import CategoryCard from "@/components/category-card";
import { getSubjectCatalogue, summarizeCategories } from "@/lib/catalogue";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const data = await getSubjectCatalogue(slug);
  if (!data) return { title: "Subject not found" };
  const s = data.subject;
  const total = data.items.length;
  return {
    title: `${s.name}${s.code ? ` (${s.code})` : ""} — ${s.universityShort} notes, papers and revision sheets`,
    description:
      total > 0
        ? `${total} PDF${total === 1 ? "" : "s"} for ${s.name} (${s.code ?? "—"}), ${s.universityShort} ${s.programmeShort} semester ${s.semester}: short notes, detailed notes, previous year questions, solved papers, formula sheets and revision sheets by unit.`
        : `${s.name} resources for ${s.universityShort} ${s.programmeShort}, semester ${s.semester}.`,
    alternates: { canonical: `/subjects/${slug}` },
  };
}

export default async function SubjectPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await getSubjectCatalogue(slug);
  if (!data) notFound();

  const { subject, units, items } = data;
  // The ten student-facing categories are always offered; "Other" is only a
  // catch-all and appears only when something is actually filed there.
  const categories = summarizeCategories(data).filter(
    (category) => category.section !== "other" || category.itemCount > 0,
  );
  const filled = categories.filter((category) => category.itemCount > 0);
  const contributeHref = `/contribute?university=${subject.universitySlug}&programme=${subject.programmeSlug}${
    subject.branchSlug ? `&branch=${subject.branchSlug}` : ""
  }&subject=${subject.slug}`;

  return (
    <>
      <div className="border-b border-line bg-surface/60">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
          <nav className="flex flex-wrap items-center gap-1.5 text-xs text-muted" aria-label="Breadcrumb">
            <Link href="/" className="hover:text-primary">Home</Link>
            <span>/</span>
            <Link href={`/universities/${subject.universitySlug}`} className="hover:text-primary">
              {subject.universityShort}
            </Link>
            <span>/</span>
            <span>{subject.programmeShort}</span>
            {subject.branchName && (
              <>
                <span>/</span>
                <span>{subject.branchName}</span>
              </>
            )}
            <span>/</span>
            <span>Semester {subject.semester}</span>
            <span>/</span>
            <span className="text-ink">{subject.name}</span>
          </nav>

          <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="eyebrow">Subject</span>
                {subject.code && (
                  <span className="rounded-md border border-line bg-paper px-1.5 py-0.5 font-mono text-[0.68rem] text-muted">
                    {subject.code}
                  </span>
                )}
                <span className="chip">
                  {items.length} PDF{items.length === 1 ? "" : "s"}
                </span>
                <span className="chip">
                  {filled.length} of {categories.length} categories filled
                </span>
              </div>
              <h1 className="mt-2 text-[2rem] leading-tight sm:text-[2.5rem]">{subject.name}</h1>
              <p className="mt-1 text-sm text-muted">
                {subject.universityName} · {subject.programmeName}
                {subject.branchName ? ` · ${subject.branchName}` : ""} · Semester {subject.semester}
              </p>
            </div>
            <Link href={contributeHref} className="btn btn-secondary btn-sm shrink-0">
              Contribute
            </Link>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-6xl space-y-9 px-4 py-9 sm:px-6 lg:px-8">
        <section>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="eyebrow">Step 1</p>
              <h2 className="mt-1 text-xl">Choose what you need</h2>
            </div>
            <p className="text-[0.68rem] text-muted">Then pick a unit and open the PDF</p>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {categories.map((category) => (
              <CategoryCard key={category.section} category={category} subjectSlug={subject.slug} />
            ))}
          </div>
        </section>

        {units.length > 0 && (
          <section>
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="eyebrow">Or start from a unit</p>
                <h2 className="mt-1 flex items-center gap-2 text-xl">
                  <Layers size={17} className="text-primary" /> All units
                </h2>
              </div>
              <p className="text-[0.68rem] text-muted">Every file for a unit, across all categories</p>
            </div>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {units.map((unit) => (
                <Link
                  key={unit.unitNo}
                  href={`/subjects/${subject.slug}/unit/${unit.unitNo}`}
                  className="card card-hover flex items-center justify-between gap-3 px-3.5 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-[0.62rem] font-semibold uppercase tracking-wide text-muted">Unit {unit.unitNo}</p>
                    <p className="mt-0.5 truncate text-[0.82rem] font-medium">{unit.title ?? `Unit ${unit.unitNo}`}</p>
                    <p className="mt-0.5 text-[0.64rem] text-muted">
                      {unit.itemCount > 0 ? `${unit.itemCount} file(s)` : "No files yet"}
                    </p>
                  </div>
                  <ArrowRight size={14} className="shrink-0 text-muted" />
                </Link>
              ))}
            </div>
          </section>
        )}

        {items.length === 0 && (
          <div className="card p-6 text-sm text-muted">
            <p className="font-medium text-ink">No PDFs for this subject yet</p>
            <p className="mt-1">
              Nothing has been published for this subject. Request the material and it will be added to these pages — or
              ask Parrot AI to generate unit-wise notes now, which are saved into the same categories.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link
                href={`/request?subject=${encodeURIComponent(subject.name)}&code=${encodeURIComponent(subject.code ?? "")}`}
                className="btn btn-primary btn-sm"
              >
                Request material
              </Link>
              <Link href="/parrot" className="btn btn-secondary btn-sm">
                Ask Parrot AI
              </Link>
            </div>
          </div>
        )}

        <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex items-start gap-2">
            <Zap size={16} className="mt-0.5 shrink-0 text-primary" />
            <p className="text-xs text-muted">
              Missing a topic? Parrot AI can answer now, and any PDF it generates is saved to this subject&apos;s library
              in the right category and unit.
            </p>
          </div>
          <Link href="/parrot" className="btn btn-secondary btn-sm">
            Ask Parrot AI
          </Link>
        </div>
      </div>
    </>
  );
}
