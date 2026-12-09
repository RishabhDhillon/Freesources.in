import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import CatalogueItemCard from "@/components/catalogue-item-card";
import EmptyState from "@/components/empty-state";
import { getCategoryCatalogue, getCategoryUnitCatalogue, isCatalogueSection, type CatalogueSection } from "@/lib/catalogue";

export const dynamic = "force-dynamic";

function parseUnitParam(value: string): number | "all" | null {
  if (value === "all") return "all";
  const unitNo = Number(value);
  return Number.isInteger(unitNo) && unitNo > 0 ? unitNo : null;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; category: string; unit: string }>;
}): Promise<Metadata> {
  const { slug, category, unit } = await params;
  if (!isCatalogueSection(category)) return { title: "Not found" };
  const parsed = parseUnitParam(unit);
  if (parsed === null) return { title: "Not found" };
  if (parsed === "all") {
    const data = await getCategoryUnitCatalogue(slug, category, 1);
    if (!data) return { title: "Not found" };
    return { title: `${data.subject.name} — all ${data.label.toLowerCase()}` };
  }
  const data = await getCategoryUnitCatalogue(slug, category, parsed);
  if (!data) return { title: "Not found" };
  return {
    title: `${data.subject.name} ${data.label} Unit ${parsed}${data.unit.title ? ` — ${data.unit.title}` : ""}`,
    description: `${data.unitItems.length} ${data.label.toLowerCase()} file(s) for ${data.subject.name} (${
      data.subject.code ?? ""
    }) unit ${parsed}. Preview or download the PDF.`,
    alternates: { canonical: `/subjects/${slug}/${category}/${unit}` },
  };
}

export default async function CategoryUnitPage({
  params,
}: {
  params: Promise<{ slug: string; category: string; unit: string }>;
}) {
  const { slug, category, unit } = await params;
  if (!isCatalogueSection(category)) notFound();

  const parsed = parseUnitParam(unit);
  if (parsed === null) notFound();

  const data =
    parsed === "all"
      ? await getCategoryUnitCatalogueForAll(slug, category)
      : await getCategoryUnitCatalogue(slug, category, parsed);

  if (!data) notFound();

  const { subject, label, units } = data;
  const items = data.unitItems;
  const showingAll = parsed === "all";
  const heading = showingAll
    ? `All ${label.toLowerCase()}`
    : `Unit ${parsed}${data.unit.title ? ` — ${data.unit.title}` : ""}`;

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
            <span>Semester {subject.semester}</span>
            <span>/</span>
            <Link href={`/subjects/${subject.slug}`} className="hover:text-primary">
              {subject.name}
            </Link>
            <span>/</span>
            <Link href={`/subjects/${subject.slug}/${category}`} className="hover:text-primary">
              {label}
            </Link>
            <span>/</span>
            <span className="text-ink">{showingAll ? "All units" : `Unit ${parsed}`}</span>
          </nav>

          <h1 className="mt-3 text-[1.7rem] leading-tight sm:text-[2.05rem]">{heading}</h1>
          <p className="mt-1 text-sm text-muted">
            {subject.name}
            {subject.code ? ` (${subject.code})` : ""} · Semester {subject.semester} · {label} · {items.length} file
            {items.length === 1 ? "" : "s"}
          </p>
        </div>
      </div>

      <div className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center gap-1.5">
          <Link href={`/subjects/${subject.slug}/${category}`} className="btn btn-ghost btn-sm">
            <ArrowLeft size={12} /> Units
          </Link>
          <Link
            href={`/subjects/${subject.slug}/${category}/all`}
            className={`rounded-lg border px-2.5 py-1 text-[0.7rem] transition ${
              showingAll ? "border-primary bg-mint text-primary" : "border-line bg-surface text-muted hover:border-primary/40"
            }`}
          >
            All units
          </Link>
          {units
            .filter((entry) => entry.itemCount > 0 || entry.unitNo === parsed)
            .map((entry) => (
              <Link
                key={entry.unitNo}
                href={`/subjects/${subject.slug}/${category}/${entry.unitNo}`}
                className={`rounded-lg border px-2.5 py-1 text-[0.7rem] transition ${
                  entry.unitNo === parsed
                    ? "border-primary bg-mint text-primary"
                    : "border-line bg-surface text-muted hover:border-primary/40"
                }`}
              >
                Unit {entry.unitNo}
              </Link>
            ))}
        </div>

        {items.length === 0 ? (
          <EmptyState
            title={`No ${label.toLowerCase()} filed under ${showingAll ? "this subject" : `unit ${parsed}`} yet`}
            description={
              data.subjectLevel.length > 0
                ? `Nothing is filed against this unit in ${label.toLowerCase()}. The whole-subject files below are the closest match, or try another category.`
                : "Nothing has been published here yet. Try another unit or category, or request this exact material."
            }
            actionHref={`/request?subject=${encodeURIComponent(subject.name)}&code=${encodeURIComponent(
              subject.code ?? "",
            )}${showingAll ? "" : `&unit=${parsed}`}`}
            actionLabel="Request this material"
          >
            <Link href={`/subjects/${subject.slug}/${category}`} className="btn btn-secondary btn-sm">
              Back to units
            </Link>
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
            {items.map((item) => (
              <CatalogueItemCard key={`${item.source}-${item.id}`} item={item} variant="row" />
            ))}
          </ul>
        )}

        {data.subjectLevel.length > 0 && !showingAll && (
          <section>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-lg">Applies to the whole subject</h2>
                <p className="mt-0.5 text-[0.72rem] text-muted">
                  These {label.toLowerCase()} files are not tied to a single unit, so they are relevant to this unit too.
                </p>
              </div>
              <Link href={`/subjects/${subject.slug}/${category}/all`} className="btn btn-ghost btn-sm">
                All {label.toLowerCase()}
              </Link>
            </div>
            <ul className="mt-2 divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
              {data.subjectLevel.map((item) => (
                <CatalogueItemCard key={`${item.source}-${item.id}`} item={item} variant="row" />
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}

/** `/all` view: every item in the category, including subject-wide files. */
async function getCategoryUnitCatalogueForAll(slug: string, category: CatalogueSection) {
  const data = await getCategoryCatalogue(slug, category);
  if (!data) return null;
  return {
    subject: data.subject,
    section: data.section,
    label: data.label,
    blurb: data.blurb,
    categories: data.categories,
    units: data.units,
    unit: { unitNo: 0, title: null, itemCount: data.items.length },
    unitItems: [...data.unitItems, ...data.subjectLevel],
    subjectLevel: data.subjectLevel,
  };
}
