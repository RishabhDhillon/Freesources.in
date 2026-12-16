import Link from "next/link";
import { ArrowUpRight, MapPin } from "lucide-react";

import type { UniversityCard as UniversityCardType, UniversitySubjectLink } from "@/lib/queries";
import { universityLogo } from "@/lib/university-logos";

export default function UniversityCard({
  university,
  subjects,
}: {
  university: UniversityCardType;
  /** Optional short list of the university's most used subjects. */
  subjects?: UniversitySubjectLink[];
}) {
  const logo = university.logoUrl || universityLogo(university.slug);

  return (
    <div className="card card-hover group relative flex h-full flex-col overflow-hidden">
      <Link
        href={`/universities/${university.slug}`}
        aria-label={`${university.name} — papers, notes and syllabus`}
        className="absolute inset-0 z-0 rounded-[inherit]"
      />

      <div className="flex items-start gap-3 p-5 pb-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-white p-1.5 shadow-sm">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- local, fixed-size logos
            <img
              src={logo}
              alt={`${university.shortName} logo`}
              decoding="async"
              className="h-full w-full object-contain"
            />
          ) : (
            <span className="font-display text-[0.88rem] font-semibold text-primary">
              {university.shortName.slice(0, 4)}
            </span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <span className="inline-flex items-center rounded-md bg-mint px-1.5 py-0.5 text-[0.6rem] font-bold uppercase tracking-[0.08em] text-primary">
            {university.shortName}
          </span>
          <h3 className="mt-1 font-display text-[1rem] leading-snug transition group-hover:text-primary">
            {university.name}
          </h3>
        </div>
        <ArrowUpRight
          size={17}
          className="mt-1 shrink-0 text-muted transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary"
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 text-[0.72rem] text-muted">
        <span className="inline-flex items-center gap-1">
          <MapPin size={12} />
          {university.city ? `${university.city}, ` : ""}
          {university.state}
        </span>
        <span className="text-line-strong" aria-hidden="true">
          |
        </span>
        <span>{university.type}</span>
      </div>

      {subjects && subjects.length > 0 ? (
        <div className="mx-5 mt-4 rounded-xl border border-line bg-paper/70 p-3">
          <p className="text-[0.64rem] font-bold uppercase tracking-[0.12em] text-muted">Top subjects</p>
          <ul className="mt-1.5 space-y-1">
            {subjects.map((subject) => (
              <li key={subject.slug}>
                <Link
                  href={`/subjects/${subject.slug}`}
                  className="relative z-10 flex items-baseline justify-between gap-2 rounded-md px-1 py-0.5 text-[0.78rem] text-ink-soft transition hover:text-primary"
                >
                  <span className="truncate">{subject.name}</span>
                  <span className="shrink-0 text-[0.66rem] text-muted">Sem {subject.semester}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-auto flex items-center justify-between gap-2 px-5 pb-5 pt-4 text-[0.72rem] text-muted">
        <span>
          <strong className="font-semibold text-ink">{university.resourceCount}</strong> file
          {university.resourceCount === 1 ? "" : "s"} · {university.subjectCount} subject
          {university.subjectCount === 1 ? "" : "s"}
        </span>
        <span className="text-[0.7rem] font-semibold text-primary opacity-0 transition group-hover:opacity-100">
          Open
        </span>
      </div>
    </div>
  );
}
