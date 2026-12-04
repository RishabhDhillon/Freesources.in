import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download, ExternalLink, FileText, Sigma } from "lucide-react";

import EmptyState from "@/components/empty-state";
import { formatBytes, formatDate } from "@/lib/format";
import { getUnitCatalogue, type CatalogueItem } from "@/lib/catalogue";

export const dynamic = "force-dynamic";

function verificationLabel(value: string): string {
  switch (value) {
    case "reviewed":
      return "Human-reviewed";
    case "source-grounded":
      return "Source-grounded";
    case "verified":
      return "Verified";
    default:
      return "Unverified";
  }
}

function UnitItem({ item }: { item: CatalogueItem }) {
  const Icon = item.section === "formula-sheets" || item.section === "key-concepts" ? Sigma : FileText;
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-mint text-primary">
            <Icon size={13} />
          </span>
          <p className="text-sm font-medium">{item.title}</p>
          <span className="chip">{item.typeLabel}</span>
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.68rem] text-muted">
          <span>{item.originLabel}</span>
          <span>·</span>
          <span>{verificationLabel(item.verification)}</span>
          <span>·</span>
          <span>{item.sizeBytes ? formatBytes(item.sizeBytes) : "Size unknown"}</span>
          <span>·</span>
          <span>Updated {formatDate(item.updatedAt)}</span>
          {!item.unitNo && <span className="chip">Whole subject</span>}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {item.previewHref && (
          <a href={item.previewHref} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
            <ExternalLink size={12} /> Preview
          </a>
        )}
        {item.downloadHref && (
          <a href={item.downloadHref} className="btn btn-primary btn-sm">
            <Download size={12} /> Download
          </a>
        )}
      </div>
    </li>
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; unit: string }>;
}): Promise<Metadata> {
  const { slug, unit } = await params;
  const data = await getUnitCatalogue(slug, Number(unit));
  if (!data) return { title: "Unit not found" };
  const title = `${data.subject.name} Unit ${data.unit.unitNo}${data.unit.title ? ` — ${data.unit.title}` : ""}`;
  return {
    title: `${title} notes and PDFs | OKNotes`,
    description: `${data.items.length} PDF(s) for ${data.subject.name} (${data.subject.code ?? ""}) Unit ${data.unit.unitNo}.`,
    alternates: { canonical: `/subjects/${slug}/unit/${data.unit.unitNo}` },
  };
}

export default async function SubjectUnitPage({ params }: { params: Promise<{ slug: string; unit: string }> }) {
  const { slug, unit } = await params;
  const unitNo = Number(unit);
  if (!Number.isInteger(unitNo) || unitNo < 1) notFound();

  const data = await getUnitCatalogue(slug, unitNo);
  if (!data) notFound();

  const { subject, units, unit: currentUnit, unitItems, subjectLevel, sections } = data;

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
            <Link href={`/subjects/${subject.slug}`} className="hover:text-primary">{subject.name}</Link>
            <span>/</span>
            <span className="text-ink">Unit {currentUnit.unitNo}</span>
          </nav>

          <h1 className="mt-3 text-[1.8rem] leading-tight sm:text-[2.1rem]">
            Unit {currentUnit.unitNo}
            {currentUnit.title ? ` — ${currentUnit.title}` : ""}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {subject.name}
            {subject.code ? ` (${subject.code})` : ""} · Semester {subject.semester} · {unitItems.length} unit file(s)
            {subjectLevel.length > 0 ? ` · ${subjectLevel.length} subject-wide` : ""}
          </p>
        </div>
      </div>

      <div className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center gap-1.5">
          <Link href={`/subjects/${subject.slug}`} className="btn btn-ghost btn-sm">
            <ArrowLeft size={12} /> All units
          </Link>
          {units.map((entry) => (
            <Link
              key={entry.unitNo}
              href={`/subjects/${subject.slug}/unit/${entry.unitNo}`}
              className={`rounded-lg border px-2.5 py-1 text-[0.7rem] transition ${
                entry.unitNo === currentUnit.unitNo
                  ? "border-primary bg-mint text-primary"
                  : "border-line bg-surface text-muted hover:border-primary/40"
              }`}
            >
              Unit {entry.unitNo}
            </Link>
          ))}
        </div>

        {sections.length === 0 ? (
          <EmptyState
            title="No files for this unit yet"
            description="Nothing has been published for this unit. Request the material and it will appear here, or ask Parrot AI to generate unit-wise notes."
            actionHref={`/request?subject=${encodeURIComponent(subject.name)}&code=${encodeURIComponent(subject.code ?? "")}&unit=${currentUnit.unitNo}`}
            actionLabel="Request this unit"
          />
        ) : (
          sections.map((section) => (
            <section key={section.section}>
              <div className="flex items-end justify-between gap-3">
                <h2 className="text-lg">{section.label}</h2>
                <p className="text-[0.68rem] text-muted">{section.items.length} file(s)</p>
              </div>
              <ul className="mt-2 divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                {section.items.map((item) => (
                  <UnitItem key={`${item.source}-${item.id}`} item={item} />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </>
  );
}
