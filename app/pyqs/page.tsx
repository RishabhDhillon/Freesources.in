import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import PageHeader from "@/components/page-header";
import ResourceBrowser from "@/components/resource-browser";
import SearchBar from "@/components/search-bar";
import { all } from "@/lib/db";
import { parseResourceFilters, type SearchParams } from "@/lib/params";

export const metadata: Metadata = {
  title: "Previous year question papers",
  description:
    "University-wise previous year question papers with subject code, examination session and semester. Preview before you download.",
  alternates: { canonical: "/pyqs" },
};

export default async function PyqsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const filters = parseResourceFilters(params, { group: "pyq" });
  const paperSubjects = await all<{ slug: string; name: string; code: string | null; semester: number | null }>(
    `SELECT DISTINCT s.slug, s.name, s.code, s.semester
       FROM subjects s
       JOIN resources r ON r.subject_id = s.id
       JOIN categories c ON c.id = r.category_id
      WHERE r.status = 'published' AND r.is_sample = 0 AND s.is_sample = 0 AND s.status = 'published'
        AND c.group_slug = 'pyq'
      ORDER BY s.semester, s.code`,
  );

  return (
    <>
      <PageHeader
        eyebrow="PYQ library"
        title="Previous year question papers"
        description="End-semester papers organised by university, course, branch, semester and examination session. Search a subject code like BCS301 to jump straight to its papers."
      >
        <div className="max-w-2xl">
          <Suspense fallback={<div className="h-12 rounded-full border border-line bg-surface" />}>
            <SearchBar variant="compact" defaultValue={filters.q ?? ""} placeholder="Search by subject or subject code..." />
          </Suspense>
        </div>
      </PageHeader>

      <ResourceBrowser filters={filters} searchParams={params} basePath="/pyqs" />

      <section className="mx-auto max-w-6xl px-4 pb-12 sm:px-6 lg:px-8">
        <h2 className="text-xl">Papers by subject</h2>
        <p className="mt-1 text-sm text-muted">
          Each page lists the sessions the library actually holds and the paper format printed on them.
        </p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {paperSubjects.map((subject) => (
            <li key={subject.slug}>
              <Link
                href={`/pyqs/${subject.slug}`}
                className="block rounded-xl border border-line bg-surface px-3 py-2.5 text-sm transition hover:border-primary/40 hover:text-primary"
              >
                <span className="font-medium">{subject.name}</span>
                <span className="mt-0.5 block text-[0.68rem] text-muted">
                  {subject.code ?? "—"}
                  {subject.semester ? ` · Semester ${subject.semester}` : ""}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
