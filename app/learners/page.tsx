import type { Metadata } from "next";
import Link from "next/link";
import { GraduationCap } from "lucide-react";

import UniversityTag from "@/components/university-tag";
import { countLearners, learnerUniversityCounts, listPublicLearners } from "@/lib/learners";
import { first, type SearchParams } from "@/lib/params";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Our Learners",
  description:
    "Students who chose to be listed after studying with OKNotes, grouped by university — AKTU, IGNOU, DTU and more.",
  alternates: { canonical: "/learners" },
};

const PAGE_SIZE = 24;

function pageHref(university: string, page: number): string {
  const params = new URLSearchParams();
  if (university) params.set("university", university);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/learners?${query}` : "/learners";
}

/** Only students who explicitly opted in appear here. Nothing is generated. */
export default async function LearnersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const requested = first(params.university) ?? "";
  const page = Math.max(1, Number(first(params.page) ?? "1") || 1);

  const [counts, countsPerUniversity] = await Promise.all([countLearners(), learnerUniversityCounts()]);
  // An unknown slug falls back to the full list instead of an empty page.
  const university = countsPerUniversity.universities.some((item) => item.slug === requested) ? requested : "";
  const listingVisible = counts.publicCount > 0;
  const learners = await listPublicLearners({ university: university || undefined, page, pageSize: PAGE_SIZE });

  return (
    <div className="mx-auto max-w-5xl px-4 py-12">
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-mint text-primary">
          <GraduationCap size={20} />
        </span>
        <div>
          <h1 className="text-3xl font-semibold">Our Learners</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            Students who signed in to OKNotes. A display name is listed here automatically when a profile is created,
            and can be hidden or changed at any time from{" "}
            <Link href="/profile" className="text-primary hover:underline">
              your profile
            </Link>
            . Only the display name, university and any course or branch a student adds are shown — never an email
            address.
          </p>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap gap-3 text-sm">
        <span className="rounded-full border border-line bg-paper px-3 py-1.5">
          {counts.total} profile{counts.total === 1 ? "" : "s"} created
        </span>
        <span className="rounded-full border border-line bg-paper px-3 py-1.5">
          {counts.publicCount} listed publicly
        </span>
        {countsPerUniversity.unselected > 0 && (
          <span className="rounded-full border border-line bg-paper px-3 py-1.5 text-muted">
            {countsPerUniversity.unselected} without a university yet
          </span>
        )}
      </div>

      {countsPerUniversity.universities.length > 0 && listingVisible && (
        <nav aria-label="Filter learners by university" className="mt-5 flex flex-wrap gap-2">
          <Link
            href={pageHref("", 1)}
            aria-current={university === "" ? "page" : undefined}
            className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
              university === ""
                ? "border-primary/30 bg-mint text-primary"
                : "border-line bg-surface text-muted hover:text-ink"
            }`}
          >
            All universities
          </Link>
          {countsPerUniversity.universities.map((item) => (
            <Link
              key={item.slug}
              href={pageHref(item.slug, 1)}
              aria-current={university === item.slug ? "page" : undefined}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                university === item.slug
                  ? "border-primary/30 bg-mint text-primary"
                  : "border-line bg-surface text-muted hover:text-ink"
              }`}
            >
              {item.shortName} <span className="text-[0.68rem] opacity-70">{item.count}</span>
            </Link>
          ))}
        </nav>
      )}

      {learners.items.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-dashed border-line bg-paper p-8 text-center">
          <p className="text-sm font-medium">
            {university ? "No listed learner has chosen this university yet." : "Nobody has joined the community listing yet."}
          </p>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
            We do not invent learner names or numbers. Students appear here only after they create a profile and keep
            their listing public.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link href="/login" className="btn btn-primary btn-sm">
              Create your profile
            </Link>
            {university && (
              <Link href="/learners" className="btn btn-secondary btn-sm">
                All universities
              </Link>
            )}
          </div>
        </div>
      ) : (
        <>
          <ul className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {learners.items.map((learner) => (
              <li
                key={`${learner.displayName}-${learner.joined}`}
                className="flex items-start gap-3 rounded-xl border border-line bg-surface px-4 py-3"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-mint text-sm font-semibold text-primary">
                  {learner.displayName.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{learner.displayName}</p>
                  <p className="mt-0.5 truncate text-[0.7rem] text-muted">
                    {[learner.course, learner.branch, learner.semester ? `Sem ${learner.semester}` : null]
                      .filter(Boolean)
                      .join(" · ") || "OKNotes learner"}
                  </p>
                  <div className="mt-1.5">
                    {learner.universityShort && learner.universitySlug ? (
                      <UniversityTag shortName={learner.universityShort} name={learner.universityName} />
                    ) : (
                      <span className="text-[0.68rem] text-muted">University not chosen yet</span>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>

          {learners.pages > 1 && (
            <nav aria-label="Learner pages" className="mt-6 flex items-center justify-between gap-3 text-xs">
              {page > 1 ? (
                <Link href={pageHref(university, page - 1)} className="btn btn-secondary btn-sm">
                  Previous
                </Link>
              ) : (
                <span />
              )}
              <span className="text-muted">
                Page {learners.page} of {learners.pages} · {learners.total} learner
                {learners.total === 1 ? "" : "s"}
              </span>
              {page < learners.pages ? (
                <Link href={pageHref(university, page + 1)} className="btn btn-secondary btn-sm">
                  Next
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </>
      )}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-4">
        <div>
          <p className="text-sm font-medium">Studying this semester?</p>
          <p className="mt-0.5 text-xs text-muted">
            Your name joins this page automatically. You can hide it whenever you want.
          </p>
        </div>
        <Link href="/login" className="btn btn-primary btn-sm">
          Join with Google
        </Link>
      </div>
    </div>
  );
}
