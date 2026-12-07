import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, Layers } from "lucide-react";

import CatalogueItemCard from "@/components/catalogue-item-card";
import EmptyState from "@/components/empty-state";
import { getCategoryCatalogue, isCatalogueSection, SECTION_LABELS, type CatalogueSection } from "@/lib/catalogue";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; category: string }>;
}): Promise<Metadata> {
  const { slug, category } = await params;
  if (!isCatalogueSection(category)) return { title: "Category not found" };
  const data = await getCategoryCatalogue(slug, category);
  if (!data) return { title: "Category not found" };
  return {
    title: `${data.subject.name} ${data.label} — unit-wise PDFs`,
    description: `${data.items.length} ${data.label.toLowerCase()} file(s) for ${data.subject.name} (${
      data.subject.code ?? ""
    }), ${data.subject.universityShort} semester ${data.subject.semester}. Choose a unit to preview or download.`,
    alternates: { canonical: `/subjects/${slug}/${category}` },
  };
}

function unitLabel(unitNo: number, title: string | null): string {
  return title ? `Unit ${unitNo} — ${title}` : `Unit ${unitNo}`;
}

export default async function SubjectCategoryPage({
  params,
}: {
  params: Promise<{ slug: string; category: string }>;
}) {
  const { slug, category } = await params;
  if (!isCatalogueSection(category)) notFound();

  const data = await getCategoryCatalogue(slug, category);
  if (!data) notFound();

  const { subject, label, blurb, units, items, unitItems, subjectLevel, categories } = data;
  const visibleCategories = categories.filter((entry) => entry.itemCount > 0 || entry.primary);

  // Whole-subject files (question papers) have no unit, so they are grouped by
  // the examination session printed on them instead of by unit.
  const sessions = [...new Set(subjectLevel.map((item) => item.session).filter((s): s is string => Boolean(s)))].sort().reverse();
  const bySession = sessions.map((session) => ({ session, items: subjectLevel.filter((item) => item.session === session) }));
  const unsessioned = subjectLevel.filter((item) => !item.session);

  return (
    <>
      <div className="border-b border-line bg-surface/60">
        <div className="mx-auto max-w-5xl px-4 py-7 sm:px-6 lg:px-8">
          <nav className="flex flex-wrap items-center gap-1.5 text-xs text-muted" aria-label="Breadcrumb">
            <Link href="/" className="hover:text-primary">Home</Link>
            <span>/</span>
            <Link href={`/universities/${subject.universitySlug}`} className="hover:text-primary">
              {subject.universityShort}
            </Link>
            <span>/</span>
            <span>{subject.programmeShort}</span>
            <span>/</span>
            <span>Semester {subject.semester}</span>
            <span>/</span>
            <Link href={`/subjects/${subject.slug}`} className="hover:text-primary">
              {subject.name}
            </Link>
            <span>/</span>
            <span className="text-ink">{label}</span>
          </nav>

          <h1 className="mt-3 text-[1.8rem] leading-tight sm:text-[2.2rem]">{label}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">{blurb}</p>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-[0.72rem] text-muted">
            <span className="chip">
              {subject.name}
              {subject.code ? ` · ${subject.code}` : ""}
            </span>
            <span className="chip">
              {items.length} PDF{items.length === 1 ? "" : "s"}
            </span>
            <span className="chip">{units.filter((unit) => unit.itemCount > 0).length} units with files</span>
          </p>
        </div>
      </div>

      <div className="mx-auto max-w-5xl space-y-7 px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex gap-1.5 overflow-x-auto pb-1 hide-scrollbar">
          <Link href={`/subjects/${subject.slug}`} className="chip shrink-0 !px-3 !py-1.5">
            <ArrowLeft size={12} /> All categories
          </Link>
          {visibleCategories.map((entry) => (
            <Link
              key={entry.section}
              href={`/subjects/${subject.slug}/${entry.section}`}
              className={`chip shrink-0 !px-3 !py-1.5 ${
                entry.section === (category as CatalogueSection)
                  ? "border-transparent bg-primary text-on-primary"
                  : ""
              }`}
            >
              {SECTION_LABELS[entry.section]}
              <span className="opacity-70">{entry.itemCount}</span>
            </Link>
          ))}
        </div>

        {items.length === 0 ? (
          <EmptyState
            title={`No ${label.toLowerCase()} for this subject yet`}
            description="Nothing has been published in this category. Request it and it will appear here, or check another category that already has files."
            actionHref={`/request?subject=${encodeURIComponent(subject.name)}&code=${encodeURIComponent(subject.code ?? "")}`}
            actionLabel="Request this material"
          >
            <Link href={`/subjects/${subject.slug}`} className="btn btn-secondary btn-sm">
              Back to categories
            </Link>
          </EmptyState>
        ) : null}

        {subjectLevel.length > 0 && (
          <section>
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="eyebrow">By examination year</p>
                <h2 className="mt-1 text-xl">
                  {subjectLevel.length} {label.toLowerCase()} file{subjectLevel.length === 1 ? "" : "s"}
                </h2>
              </div>
              <p className="text-[0.68rem] text-muted">Preview or download each paper</p>
            </div>

            <div className="mt-3 space-y-4">
              {bySession.map((group) => (
                <div key={group.session}>
                  <h3 className="text-[0.78rem] font-semibold uppercase tracking-wide text-muted">
                    Session {group.session}
                  </h3>
                  <ul className="mt-1.5 divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                    {group.items.map((item) => (
                      <CatalogueItemCard key={`${item.source}-${item.id}`} item={item} variant="row" />
                    ))}
                  </ul>
                </div>
              ))}

              {unsessioned.length > 0 && (
                <div>
                  <h3 className="text-[0.78rem] font-semibold uppercase tracking-wide text-muted">Undated</h3>
                  <ul className="mt-1.5 divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                    {unsessioned.map((item) => (
                      <CatalogueItemCard key={`${item.source}-${item.id}`} item={item} variant="row" />
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>
        )}

        {unitItems.length > 0 && (
          <section>
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="eyebrow">By unit</p>
                <h2 className="mt-1 text-xl">Choose a unit</h2>
              </div>
              <p className="text-[0.68rem] text-muted">Or open all units at once</p>
            </div>

            <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              <Link
                href={`/subjects/${subject.slug}/${category}/all`}
                className="card card-hover flex items-center justify-between gap-3 px-3.5 py-3"
              >
                <div className="min-w-0">
                  <p className="text-[0.62rem] font-semibold uppercase tracking-wide text-primary">All units</p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-[0.85rem] font-medium">
                    <Layers size={13} /> Everything in {label}
                  </p>
                  <p className="mt-0.5 text-[0.64rem] text-muted">{items.length} file(s)</p>
                </div>
                <ArrowRight size={14} className="shrink-0 text-muted" />
              </Link>

              {units.map((unit) => (
                <Link
                  key={unit.unitNo}
                  href={`/subjects/${subject.slug}/${category}/${unit.unitNo}`}
                  className="card card-hover flex items-center justify-between gap-3 px-3.5 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-[0.62rem] font-semibold uppercase tracking-wide text-muted">
                      Unit {unit.unitNo}
                    </p>
                    <p className="mt-0.5 truncate text-[0.82rem] font-medium">{unitLabel(unit.unitNo, unit.title)}</p>
                    <p className="mt-0.5 text-[0.64rem] text-muted">
                      {unit.itemCount > 0 ? `${unit.itemCount} file(s)` : "Nothing in this category"}
                    </p>
                  </div>
                  <ArrowRight size={14} className="shrink-0 text-muted" />
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
