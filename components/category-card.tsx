import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  FileClock,
  FileText,
  FlaskConical,
  Folder,
  ListChecks,
  PenLine,
  Sigma,
  Star,
} from "lucide-react";

import type { CatalogueCategorySummary, CatalogueSection } from "@/lib/catalogue";

const ICONS: Record<CatalogueSection, typeof FileText> = {
  "short-notes": FileText,
  "detailed-notes": BookOpen,
  "previous-year-questions": FileClock,
  "solved-papers": CheckCircle2,
  "one-page-notes": ClipboardList,
  "formula-sheets": Sigma,
  "important-questions": Star,
  syllabus: ListChecks,
  "lab-manuals": FlaskConical,
  assignments: PenLine,
  other: Folder,
};

/** A category tile on the subject dashboard. */
export default function CategoryCard({
  category,
  subjectSlug,
}: {
  category: CatalogueCategorySummary;
  subjectSlug: string;
}) {
  const Icon = ICONS[category.section];
  const empty = category.itemCount === 0;

  return (
    <Link
      href={`/subjects/${subjectSlug}/${category.section}`}
      className={`card card-hover group flex flex-col gap-2 p-4 ${
        empty ? "bg-surface/60 shadow-none" : ""
      }`}
      aria-label={`${category.label} — ${category.itemCount} file(s)`}
    >
      <div className="flex items-start justify-between gap-2">
        <span
          className={`flex h-10 w-10 items-center justify-center rounded-xl ${
            empty ? "bg-surface-2 text-muted" : "bg-mint text-primary"
          }`}
        >
          <Icon size={17} />
        </span>
        <span
          className={`rounded-full border px-2 py-0.5 text-[0.64rem] font-semibold ${
            empty ? "border-line bg-paper text-muted" : "border-transparent bg-mint text-primary"
          }`}
        >
          {empty ? "Empty" : `${category.itemCount} PDF${category.itemCount === 1 ? "" : "s"}`}
        </span>
      </div>

      <div>
        <h3 className={`text-[0.95rem] font-semibold leading-snug ${empty ? "text-ink-soft" : ""}`}>
          {category.label}
        </h3>
        <p className="mt-1 text-[0.72rem] leading-relaxed text-muted">{category.blurb}</p>
      </div>

      <div className="mt-auto flex items-center justify-between pt-2 text-[0.66rem] text-muted">
        <span>
          {empty
            ? "Nothing published yet"
            : `${category.unitCount} unit${category.unitCount === 1 ? "" : "s"} covered`}
        </span>
        <ArrowRight
          size={13}
          className="text-muted transition group-hover:translate-x-0.5 group-hover:text-primary"
        />
      </div>
    </Link>
  );
}
