import type { Metadata } from "next";
import Link from "next/link";

import { all } from "@/lib/db";
import { SITE } from "@/lib/site";

export const dynamic = "force-dynamic";

const TITLE = "AKTU B.Tech Semester 3 Notes and PYQs — BCS301, BCS302, BCS303";
const DESCRIPTION =
  "AKTU B.Tech semester 3 study material: Data Structures (BCS301), Computer Organization (BCS302), Discrete Structures (BCS303) and Cyber Security (BCC301) — previous year papers, unit-wise notes and revision sheets, free to read and download.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/aktu-semester-3" },
  openGraph: { title: TITLE, description: DESCRIPTION, url: `${SITE.url}/aktu-semester-3`, type: "website" },
};

type Row = {
  id: string;
  slug: string;
  name: string;
  code: string | null;
  branch: string | null;
  total: number;
  pyqs: number;
  notes: number;
};

export default async function AktuSemesterThreePage() {
  const subjects = (
    await all<Row>(
      `SELECT s.id, s.slug, s.name, s.code, b.name AS branch,
              (SELECT COUNT(*) FROM resources r WHERE r.subject_id = s.id AND r.status = 'published' AND r.is_sample = 0) AS total,
              (SELECT COUNT(*) FROM resources r JOIN categories c ON c.id = r.category_id
                WHERE r.subject_id = s.id AND r.status = 'published' AND c.group_slug = 'pyq') AS pyqs,
              (SELECT COUNT(*) FROM resources r JOIN categories c ON c.id = r.category_id
                WHERE r.subject_id = s.id AND r.status = 'published' AND c.group_slug = 'notes') AS notes
         FROM subjects s
         JOIN universities u ON u.id = s.university_id
         LEFT JOIN branches b ON b.id = s.branch_id
        WHERE u.slug = 'aktu' AND s.semester = 3 AND s.status = 'published' AND s.is_sample = 0
        ORDER BY s.code, s.name`,
    )
  ).map((row) => ({ ...row, total: Number(row.total), pyqs: Number(row.pyqs), notes: Number(row.notes) }));

  const withMaterial = subjects.filter((subject) => subject.total > 0);
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: TITLE,
    description: DESCRIPTION,
    url: `${SITE.url}/aktu-semester-3`,
    about: { "@type": "CollegeOrUniversity", name: "Dr. A.P.J. Abdul Kalam Technical University" },
    hasPart: withMaterial.slice(0, 12).map((subject) => ({
      "@type": "Course",
      name: `${subject.name}${subject.code ? ` (${subject.code})` : ""}`,
      url: `${SITE.url}/subjects/${subject.slug}`,
    })),
    breadcrumb: {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: SITE.url },
        { "@type": "ListItem", position: 2, name: "AKTU", item: `${SITE.url}/universities/aktu` },
        { "@type": "ListItem", position: 3, name: "Semester 3", item: `${SITE.url}/aktu-semester-3` },
      ],
    },
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <div className="mx-auto max-w-5xl px-4 py-12">
        <nav className="flex flex-wrap items-center gap-1.5 text-xs text-muted" aria-label="Breadcrumb">
          <Link href="/" className="hover:text-primary">
            Home
          </Link>
          <span>/</span>
          <Link href="/universities/aktu" className="hover:text-primary">
            AKTU
          </Link>
          <span>/</span>
          <span className="text-ink">Semester 3</span>
        </nav>

        <h1 className="mt-4 text-3xl font-semibold sm:text-4xl">AKTU B.Tech semester 3 notes and previous year papers</h1>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">
          Everything OKNotes holds for the AKTU third semester, organised by subject. Each subject page separates actual
          previous year papers from notes, practice questions and revision sheets, so a practice set is never presented
          as a real exam paper.
        </p>

        <div className="mt-8 space-y-3">
          {withMaterial.length === 0 && (
            <p className="rounded-xl border border-dashed border-line bg-paper p-6 text-sm text-muted">
              No semester 3 material is published yet. Browse{" "}
              <Link href="/universities/aktu" className="text-primary hover:underline">
                all AKTU subjects
              </Link>
              .
            </p>
          )}
          {withMaterial.map((subject) => (
            <div
              key={subject.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-4"
            >
              <div className="min-w-0">
                <Link href={`/subjects/${subject.slug}`} className="text-base font-medium hover:text-primary">
                  {subject.name}
                </Link>
                <p className="mt-0.5 text-xs text-muted">
                  {subject.code ?? "Course code not recorded"}
                  {subject.branch ? ` · ${subject.branch}` : ""} · {subject.total} file
                  {subject.total === 1 ? "" : "s"} · {subject.pyqs} previous year paper
                  {subject.pyqs === 1 ? "" : "s"} · {subject.notes} notes
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href={`/subjects/${subject.slug}/previous-year-papers`} className="btn btn-secondary btn-sm">
                  PYQs
                </Link>
                <Link href={`/subjects/${subject.slug}/unit-wise-notes`} className="btn btn-ghost btn-sm">
                  Notes
                </Link>
              </div>
            </div>
          ))}
        </div>

        <section className="mt-10 rounded-xl border border-line bg-paper p-5">
          <h2 className="text-lg font-semibold">How to use this page</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Start with the previous year papers for a subject to see the pattern and marking, then read the unit-wise
            notes for the topics the paper actually asks. Open any file in the OKNotes reader to keep Parrot AI beside
            the page and ask about a specific question or formula.
          </p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <Link href="/universities/aktu" className="btn btn-secondary btn-sm">
              All AKTU semesters
            </Link>
            <Link href="/notes" className="btn btn-ghost btn-sm">
              Notes library
            </Link>
            <Link href="/pyqs" className="btn btn-ghost btn-sm">
              PYQ library
            </Link>
          </div>
        </section>
      </div>
    </>
  );
}
