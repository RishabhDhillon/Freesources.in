import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Check, MapPin } from "lucide-react";

import Breadcrumbs from "@/components/breadcrumbs";
import EmptyState from "@/components/empty-state";
import { first, type SearchParams } from "@/lib/params";
import { getUniversity } from "@/lib/queries";
import { universityLogo } from "@/lib/university-logos";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const data = await getUniversity(slug);
  if (!data) return { title: "University not found" };
  return {
    title: `${data.university.shortName} previous year papers, notes and syllabus`,
    description:
      data.university.description ??
      `Resources for ${data.university.name}: previous year papers, notes, syllabus and practical files by programme and semester.`,
    alternates: { canonical: `/universities/${slug}` },
  };
}

export default async function UniversityPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const data = await getUniversity(slug);
  if (!data) notFound();

  const { university, programmes, branches, subjects, stats } = data;
  const programme = programmes.find((item) => item.slug === first(query.programme));
  const programmeBranches = programme ? branches.filter((item) => item.programmeSlug === programme.slug) : [];
  const branch = programmeBranches.find((item) => item.slug === first(query.branch));
  const selectedYear = first(query.year);
  const YEAR_SEMESTERS: Record<string, number[]> = {
    "1": [1, 2],
    "2": [3, 4],
    "3": [5, 6],
    "4": [7, 8],
  };
  const yearLabel = (y: string) =>
    `${y}${y === "1" ? "st" : y === "2" ? "nd" : y === "3" ? "rd" : "th"} Year`;

  // A subject belongs to the stream it is mapped to. Unmapped subjects are
  // programme-level entries, never evidence that every stream teaches them:
  // showing them here made the Civil and Mechanical pages list CSE subjects.
  const programmeSubjects = programme
    ? subjects.filter((item) => item.programmeSlug === programme.slug)
    : [];
  const visibleSubjects = (
    branch
      ? programmeSubjects.filter((item) => item.branchSlug === branch.slug)
      : programme && programmeBranches.length === 0
        ? programmeSubjects
        : []
  ).sort((a, b) => a.semester - b.semester || a.name.localeCompare(b.name));

  const yearFilteredSubjects =
    selectedYear && YEAR_SEMESTERS[selectedYear]
      ? visibleSubjects.filter((item) => YEAR_SEMESTERS[selectedYear].includes(item.semester))
      : visibleSubjects;

  const logo = university.logoUrl || universityLogo(university.slug);

  return (
    <>
      <div className="relative overflow-hidden border-b border-line bg-surface/70">
        <div className="bg-grid-paper pointer-events-none absolute inset-0 opacity-45 [mask-image:linear-gradient(to_bottom,black,transparent_92%)]" />
        <div className="relative mx-auto max-w-5xl px-4 pb-8 pt-6 sm:px-6 lg:px-8">
          <Breadcrumbs
            items={[
              { href: "/", label: "Home" },
              { href: "/universities", label: "Universities" },
              { label: university.shortName },
            ]}
          />
          <div className="mt-5 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex items-start gap-4">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-line bg-white p-2 shadow-sm">
                {logo ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local, fixed-size logos
                  <img src={logo} alt={`${university.shortName} logo`} className="h-full w-full object-contain" />
                ) : (
                  <span className="font-display text-sm font-semibold text-primary">
                    {university.shortName.slice(0, 4)}
                  </span>
                )}
              </span>
              <div className="min-w-0">
                <span className="inline-flex items-center rounded-md bg-mint px-1.5 py-0.5 text-[0.62rem] font-bold uppercase tracking-[0.08em] text-primary">
                  {university.shortName}
                </span>
                <h1 className="mt-1.5 text-[1.9rem] leading-[1.12] sm:text-[2.35rem]">{university.name}</h1>
                <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                  <span className="inline-flex items-center gap-1">
                    <MapPin size={12} /> {university.city ? `${university.city}, ` : ""}
                    {university.state}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{university.type} university</span>
                  <span aria-hidden="true">·</span>
                  <span>{stats.subjects} subjects</span>
                  <span aria-hidden="true">·</span>
                  <span>{stats.resources} files</span>
                </p>
              </div>
            </div>
            <Link href={`/contribute?university=${university.slug}`} className="btn btn-secondary btn-sm shrink-0 self-start sm:self-auto">
              Contribute
            </Link>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-5xl px-4 py-9 sm:px-6 lg:px-8">
        <section>
          {!programme ? (
            <>
              <StepHeading step={1} title="Choose your programme" description="Pick the degree you are studying." />

              {programmes.length === 0 ? (
                <div className="mt-5">
                  <EmptyState
                    title="No programmes mapped yet"
                    description="An administrator can add programmes, streams and subjects for this university."
                    actionHref={`/contribute?university=${university.slug}`}
                    actionLabel="Contribute material"
                  />
                </div>
              ) : (
                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  {programmes.map((item) => (
                    <Link
                      key={item.id}
                      href={`/universities/${university.slug}?programme=${item.slug}`}
                      className="card card-hover group flex items-center justify-between gap-4 p-5"
                    >
                      <div>
                        <p className="font-display text-lg font-semibold">{item.shortName}</p>
                        <p className="mt-0.5 text-xs text-muted">{item.name}</p>
                        <p className="mt-3 text-[0.72rem] text-muted">
                          {item.branchCount} streams · {item.subjectCount} subjects · {item.resourceCount} files
                        </p>
                      </div>
                      <ArrowRight size={16} className="shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-primary" />
                    </Link>
                  ))}
                </div>
              )}
            </>
          ) : programmeBranches.length > 0 && !branch ? (
            <>
              <StepHeading
                step={2}
                title="Choose your stream"
                description={`Select your specialisation or branch in ${programme.shortName}.`}
              />

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {programmeBranches.map((item) => (
                  <Link
                    key={item.id}
                    href={`/universities/${university.slug}?programme=${programme.slug}&branch=${item.slug}`}
                    className="card card-hover group flex items-center justify-between gap-4 p-4"
                  >
                    <div>
                      <p className="text-sm font-semibold">{item.name}</p>
                      <p className="mt-1 text-[0.72rem] text-muted">
                        {item.code ? `${item.code} · ` : ""}
                        {item.subjectCount} subjects · {item.resourceCount} files
                      </p>
                    </div>
                    <ArrowRight size={15} className="shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-primary" />
                  </Link>
                ))}
              </div>

              <p className="mt-6 text-xs text-muted">
                {programme.shortName} ·{" "}
                <Link href={`/universities/${university.slug}`} className="font-medium text-primary hover:underline">
                  Change programme
                </Link>
              </p>
            </>
          ) : branch && !selectedYear ? (
            <>
              <StepHeading
                step={3}
                title="Choose your year"
                description={`Select your year in ${branch.name}.`}
              />

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {Object.keys(YEAR_SEMESTERS).map((y) => (
                  <Link
                    key={y}
                    href={`/universities/${university.slug}?programme=${programme.slug}&branch=${branch.slug}&year=${y}`}
                    className="card card-hover group flex items-center justify-between gap-4 p-4"
                  >
                    <div>
                      <p className="text-sm font-semibold">{yearLabel(y)}</p>
                      <p className="mt-1 text-[0.72rem] text-muted">
                        Semesters {YEAR_SEMESTERS[y].join(" & ")}
                      </p>
                    </div>
                    <ArrowRight size={15} className="shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-primary" />
                  </Link>
                ))}
              </div>

              <p className="mt-6 text-xs text-muted">
                {programme.shortName} · {branch.name} ·{" "}
                <Link
                  href={`/universities/${university.slug}?programme=${programme.slug}`}
                  className="font-medium text-primary hover:underline"
                >
                  Change stream
                </Link>
              </p>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
                <StepHeading
                  step={4}
                  title="Choose your subject"
                  description="Open a subject to see papers, notes, syllabus and revision sheets."
                />
                <p className="text-xs text-muted">
                  {programme.shortName}
                  {branch ? ` · ${branch.name}` : ""}
                  {selectedYear ? ` · ${yearLabel(selectedYear)}` : ""} ·{" "}
                  <Link
                    href={
                      selectedYear && branch
                        ? `/universities/${university.slug}?programme=${programme.slug}&branch=${branch.slug}`
                        : branch
                          ? `/universities/${university.slug}?programme=${programme.slug}`
                          : `/universities/${university.slug}`
                    }
                    className="font-medium text-primary hover:underline"
                  >
                    Change
                  </Link>
                </p>
              </div>

              {yearFilteredSubjects.length === 0 ? (
                <div className="mt-4">
                  <EmptyState
                    title="No subjects here yet"
                    description="This stream has no published subjects. Request the subject or contribute material to get it started."
                    actionHref={`/contribute?university=${university.slug}&programme=${programme.slug}${
                      branch ? `&branch=${branch.slug}` : ""
                    }`}
                    actionLabel="Contribute material"
                  />
                </div>
              ) : (
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {yearFilteredSubjects.map((item) => (
                    <Link
                      key={item.id}
                      href={`/subjects/${item.slug}`}
                      className="card card-hover group flex items-center justify-between gap-4 p-4"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold transition group-hover:text-primary">
                          {item.name}
                        </p>
                        <p className="mt-1 text-[0.72rem] text-muted">
                          {item.code ? `${item.code} · ` : ""}Semester {item.semester}
                        </p>
                      </div>
                      <span className="flex shrink-0 items-center gap-2 text-xs text-muted">
                        {item.resourceCount} {item.resourceCount === 1 ? "file" : "files"}
                        <ArrowRight size={14} className="transition group-hover:translate-x-0.5 group-hover:text-primary" />
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </>
  );
}

function StepHeading({ step, title, description }: { step: number; title: string; description: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-forest font-mono text-xs font-semibold text-forest-ink">
        <Check size={14} className="hidden" aria-hidden="true" />
        {step}
      </span>
      <div>
        <h2 className="text-xl sm:text-[1.35rem]">{title}</h2>
        <p className="mt-1 text-xs text-muted">{description}</p>
      </div>
    </div>
  );
}
