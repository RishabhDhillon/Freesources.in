import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import PageHeader from "@/components/page-header";
import ResourceBrowser from "@/components/resource-browser";
import SearchBar from "@/components/search-bar";
import SelfMadeShelf from "@/components/self-made-shelf";
import { all } from "@/lib/db";
import { parseResourceFilters, type SearchParams } from "@/lib/params";

export const metadata: Metadata = {
  title: "Notes, handwritten notes and question banks",
  description:
    "Handwritten notes, digital class notes, toppers' notes, important questions, unit-wise notes and revision material for Indian university courses.",
  alternates: { canonical: "/notes" },
};

export default async function NotesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const filters = parseResourceFilters(params, { group: "notes" });
  const noteSubjects = await all<{ slug: string; name: string; code: string | null; semester: number | null }>(
    `SELECT DISTINCT s.slug, s.name, s.code, s.semester
       FROM subjects s
       JOIN resources r ON r.subject_id = s.id
       JOIN categories c ON c.id = r.category_id
      WHERE r.status = 'published' AND r.is_sample = 0 AND s.is_sample = 0 AND s.status = 'published'
        AND c.group_slug = 'notes'
      ORDER BY s.semester, s.code`,
  );

  return (
    <>
      <PageHeader
        eyebrow="Notes library"
        title="Notes that match your syllabus"
        description="Handwritten, typed, unit-wise and toppers' notes — each kept as its own category, so a question bank never gets mixed up with a revision sheet."
      >
        <div className="max-w-2xl">
          <Suspense fallback={<div className="h-12 rounded-full border border-line bg-surface" />}>
            <SearchBar variant="compact" defaultValue={filters.q ?? ""} placeholder="Search notes by subject or code..." />
          </Suspense>
        </div>
      </PageHeader>

      <ResourceBrowser filters={filters} searchParams={params} basePath="/notes" />

      <SelfMadeShelf
        q={filters.q}
        page={filters.page}
        basePath="/notes"
        sections={["short-notes", "detailed-notes", "one-page-notes", "formula-sheets", "important-questions"]}
      />

      <section className="mx-auto max-w-6xl px-4 pb-12 sm:px-6 lg:px-8">
        <h2 className="text-xl">Notes by subject</h2>
        <p className="mt-1 text-sm text-muted">
          Unit-wise notes, revision sheets and important questions, listed against the official syllabus units of each
          subject.
        </p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {noteSubjects.map((subject) => (
            <li key={subject.slug}>
              <Link
                href={`/notes/${subject.slug}`}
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
