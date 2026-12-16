import Link from "next/link";
import {
  ArrowUpRight,
  BookOpen,
  FileClock,
  FileText,
  FlaskConical,
  ListChecks,
} from "lucide-react";

import { formatDate } from "@/lib/format";
import type { ResourceListItem } from "@/lib/queries";

const GROUP_META: Record<string, { label: string; icon: typeof FileText; bar: string; tile: string }> = {
  pyq: { label: "PYQ", icon: FileClock, bar: "bg-accent", tile: "bg-accent-soft text-accent-ink" },
  notes: { label: "Notes", icon: BookOpen, bar: "bg-primary", tile: "bg-mint text-primary" },
  syllabus: { label: "Syllabus", icon: ListChecks, bar: "bg-primary/60", tile: "bg-mint text-primary" },
  practical: { label: "Practical", icon: FlaskConical, bar: "bg-accent/70", tile: "bg-accent-soft text-accent-ink" },
  other: { label: "Resource", icon: FileText, bar: "bg-line-strong", tile: "bg-surface-2 text-ink-soft" },
};

export default function ResourceCard({ resource }: { resource: ResourceListItem }) {
  const meta = GROUP_META[resource.categoryGroup] ?? GROUP_META.other;
  const Icon = meta.icon;

  return (
    <article className="card card-hover group relative flex h-full flex-col overflow-hidden">
      <span className={`h-1 w-full shrink-0 ${meta.bar}`} aria-hidden="true" />

      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${meta.tile}`}>
            <Icon size={18} />
          </span>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {resource.isSample && <span className="badge-sample shrink-0">Sample</span>}
            <span className="chip !py-1 text-[0.66rem]">{meta.label}</span>
          </div>
        </div>

        <h3 className="mt-4 font-display text-[1.08rem] leading-snug text-ink">
          <Link href={`/resource/${resource.slug}`} className="transition group-hover:text-primary">
            {resource.title}
          </Link>
        </h3>

        <p className="mt-2 line-clamp-1 text-[0.8rem] font-medium text-ink-soft">
          {resource.subjectName}
          {resource.subjectCode ? <span className="font-normal text-muted"> · {resource.subjectCode}</span> : null}
        </p>
        <p className="mt-0.5 text-[0.76rem] text-muted">
          {resource.universityShort} · {resource.programmeShort} · Semester {resource.semester}
        </p>

        <div className="mt-auto flex items-center justify-between gap-2 border-t border-line/80 pt-3.5 text-[0.7rem] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <FileText size={12} />
            {resource.categoryName}
          </span>
          <span className="inline-flex items-center gap-1">
            {formatDate(resource.publishedAt ?? resource.createdAt)}
            <ArrowUpRight
              size={13}
              className="ml-1 text-muted transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary"
            />
          </span>
        </div>
      </div>
    </article>
  );
}
