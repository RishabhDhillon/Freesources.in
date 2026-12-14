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
    <div className="card card-hover group relative flex h-full flex-col p-5">
      <Link
        href={`/universities/${university.slug}`}
        aria-label={`${university.name} — papers, notes and syllabus`}
        className="absolute inset-0 rounded-[inherit]"
      />

      <div className="flex items-start justify-between">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-white p-1">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- local, fixed-size logos
            <img
              src={logo}
              alt={`${university.shortName} logo`}
              decoding="async"
              className="h-full w-full object-contain"
            />
          ) : (
            <span className="font-display text-[0.85rem] font-semibold text-primary">
              {university.shortName.slice(0, 4)}
            </span>
          )}
        </span>
        <ArrowUpRight size={16} className="text-muted transition group-hover:text-primary" />
      </div>

      <h3 className="mt-3 font-display text-[1.02rem] leading-snug">{university.name}</h3>

      {subjects && subjects.length > 0 ? (
        <div className="mt-3 border-t border-line pt-3">
          <p className="text-[0.68rem] font-medium uppercase tracking-wide text-muted">Top subjects</p>
          <ul className="mt-1.5 space-y-1">
            {subjects.map((subject) => (
              <li key={subject.slug}>
                <Link
                  href={`/subjects/${subject.slug}`}
                  className="relative z-10 flex items-baseline justify-between gap-2 text-[0.78rem] text-ink hover:text-primary"
                >
                  <span className="truncate">{subject.name}</span>
                  <span className="shrink-0 text-[0.68rem] text-muted">Sem {subject.semester}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-4 text-[0.72rem] text-muted">
        <span className="inline-flex items-center gap-1">
          <MapPin size={12} />
          {university.city ? `${university.city}, ` : ""}
          {university.state}
        </span>
        <span>{university.resourceCount} files</span>
      </div>
    </div>
  );
}
