import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Download, ExternalLink, FileText, Layers, Sigma, Zap } from "lucide-react";

import EmptyState from "@/components/empty-state";
import { formatBytes, formatDate } from "@/lib/format";
import { getSubjectCatalogue, type CatalogueItem } from "@/lib/catalogue";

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
        ? `${total} PDF${total === 1 ? "" : "s"} for ${s.name} (${s.code ?? "—"}), ${s.universityShort} ${s.programmeShort} semester ${s.semester}: unit-wise notes, previous-year questions and OKNotes revision sheets.`
        : `${s.name} resources for ${s.universityShort} ${s.programmeShort}, semester ${s.semester}.`,
    alternates: { canonical: `/subjects/${slug}` },
  };
}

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

function ItemCard({ item }: { item: CatalogueItem }) {
  const Icon = item.section === "formula-sheets" || item.section === "key-concepts" ? Sigma : FileText;
  return (
    <article className="card flex flex-col p-4">
      <div className="flex items-start gap-2.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-mint text-primary">
          <Icon size={16} />
        </span>
        <div className="min-w-0">
          <p className="text-[0.66rem] font-semibold uppercase tracking-wide text-primary">{item.typeLabel}</p>
          <h3 className="mt-0.5 text-sm font-medium leading-snug">{item.title}</h3>
        </div>
      </div>

      <dl className="mt-3 space-y-1 text-[0.68rem] text-muted">
        <div>
          <dt className="inline font-semibold text-ink">Subject: </dt>
          <dd className="inline">
            {item.subjectName}
            {item.subjectCode ? ` (${item.subjectCode})` : ""}
          </dd>
        </div>
        <div>
          <dt className="inline font-semibold text-ink">Unit: </dt>
          <dd className="inline">
            {item.unitNo ? `Unit ${item.unitNo}${item.unitTitle ? ` — ${item.unitTitle}` : ""}` : "Whole subject"}
          </dd>
        </div>
        <div>
          <dt className="inline font-semibold text-ink">Source: </dt>
          <dd className="inline">{item.originLabel}</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-ink">Verification: </dt>
          <dd className="inline">{verificationLabel(item.verification)}</dd>
        </div>
        <div className="flex flex-wrap gap-x-3">
          <span>{item.sizeBytes ? formatBytes(item.sizeBytes) : "Size unknown"}</span>
          <span>· Updated {formatDate(item.updatedAt)}</span>
        </div>
      </dl>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {item.previewHref && (
          <a href={item.previewHref} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
            <ExternalLink size={12} /> Preview
          </a>
        )}
        {item.downloadHref && (
          <a href={item.downloadHref} className="btn btn-primary btn-sm">
            <Download size={12} /> Download PDF
          </a>
        )}
        {item.openHref && (
          <Link href={item.openHref} className="btn btn-ghost btn-sm">
            Details
          </Link>
        )}
      </div>
    </article>
  );
}

export default async function SubjectPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await getSubjectCatalogue(slug);
  if (!data) notFound();

  const { subject, units, items, sections, subjectLevel } = data;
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
                <span className="chip">{items.length} PDF{items.length === 1 ? "" : "s"}</span>
              </div>
              <h1 className="mt-2 text-[2rem] leading-tight sm:text-[2.5rem]">{subject.name}</h1>
              <p className="mt-1 text-sm text-muted">
                {subject.universityName} · {subject.programmeName}
                {subject.branchName ? ` · ${subject.branchName}` : ""}
              </p>
            </div>
            <Link href={contributeHref} className="btn btn-secondary btn-sm shrink-0">
              Contribute
            </Link>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-6xl space-y-8 px-4 py-9 sm:px-6 lg:px-8">
        {units.length > 0 && (
          <section>
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="eyebrow">Browse</p>
                <h2 className="mt-1 text-xl">Units</h2>
              </div>
              <p className="text-[0.68rem] text-muted">Open a unit to see every file for it</p>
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

        {items.length === 0 ? (
          <EmptyState
            title="No PDFs for this subject yet"
            description="Nothing has been published for this subject. Request the material and it will be added to this page — or use Parrot AI to generate unit-wise notes now."
            actionHref={`/request?subject=${encodeURIComponent(subject.name)}&code=${encodeURIComponent(subject.code ?? "")}`}
            actionLabel="Request material"
          />
        ) : (
          sections.map((section) => (
            <section key={section.section} id={section.section}>
              <div className="flex items-end justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Layers size={16} className="text-primary" />
                  <h2 className="text-xl">{section.label}</h2>
                </div>
                <p className="text-[0.68rem] text-muted">
                  {section.items.length} file{section.items.length === 1 ? "" : "s"}
                </p>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {section.items.map((item) => (
                  <ItemCard key={`${item.source}-${item.id}`} item={item} />
                ))}
              </div>
            </section>
          ))
        )}

        {subjectLevel.length > 0 && (
          <p className="text-[0.68rem] text-muted">
            {subjectLevel.length} file(s) apply to the whole subject and appear on every unit page.
          </p>
        )}

        <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex items-start gap-2">
            <Zap size={16} className="mt-0.5 shrink-0 text-primary" />
            <p className="text-xs text-muted">
              Missing a topic? Parrot AI can answer now, and any PDF it generates is saved to this library.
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
