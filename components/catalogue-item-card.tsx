import Link from "next/link";
import { Download, ExternalLink, FileText, Sigma } from "lucide-react";

import { formatBytes, formatDate } from "@/lib/format";
import type { CatalogueItem } from "@/lib/catalogue";

export function verificationLabel(value: string): string {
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

/**
 * One PDF in the library. Shared by every listing so a file always shows the
 * same subject, unit, type, origin, verification status and working links.
 */
export default function CatalogueItemCard({
  item,
  variant = "grid",
}: {
  item: CatalogueItem;
  variant?: "grid" | "row";
}) {
  const Icon = item.section === "formula-sheets" ? Sigma : FileText;
  const unitText = item.unitNo ? `Unit ${item.unitNo}${item.unitTitle ? ` — ${item.unitTitle}` : ""}` : "Whole subject";

  const actions = (
    <div className="flex flex-wrap gap-1.5">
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
  );

  if (variant === "row") {
    return (
      <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-mint text-primary">
              <Icon size={13} />
            </span>
            <p className="text-sm font-medium">{item.title}</p>
            <span className="chip">{item.typeLabel}</span>
            {item.origin === "oknotes-self-made" && (
              <span className="badge-sample !bg-mint !text-primary">OKNotes Self-Made</span>
            )}
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.68rem] text-muted">
            <span>
              {item.subjectName}
              {item.subjectCode ? ` (${item.subjectCode})` : ""}
            </span>
            <span>·</span>
            <span>{unitText}</span>
            <span>·</span>
            <span>{item.originLabel}</span>
            <span>·</span>
            <span>{verificationLabel(item.verification)}</span>
            <span>·</span>
            <span>{item.sizeBytes ? formatBytes(item.sizeBytes) : "Size unknown"}</span>
            <span>·</span>
            <span>Updated {formatDate(item.updatedAt)}</span>
          </p>
        </div>
        <div className="shrink-0">{actions}</div>
      </li>
    );
  }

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
          <dd className="inline">{unitText}</dd>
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

      <div className="mt-3">{actions}</div>
    </article>
  );
}
