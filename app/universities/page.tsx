import type { Metadata } from "next";
import Link from "next/link";

import EmptyState from "@/components/empty-state";
import PageHeader from "@/components/page-header";
import UniversityCard from "@/components/university-card";
import { first, type SearchParams } from "@/lib/params";
import { listUniversities } from "@/lib/queries";

export const metadata: Metadata = {
  title: "University directory",
  description:
    "Browse supported Indian universities and colleges. Filter by state and university type, then jump into programmes, semesters and subject resources.",
  alternates: { canonical: "/universities" },
};

export default async function UniversitiesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const q = first(params.q) ?? "";
  const state = first(params.state) ?? "";
  const type = first(params.type) ?? "";

  const universities = await listUniversities({ q: q || undefined, state: state || undefined, type: type || undefined });

  return (
    <>
      <PageHeader
        eyebrow="University directory"
        title="Find your university"
        description="Each university shelf follows its real academic structure: programme, branch, year and subject. Pick yours, then open the semester you are studying."
      />

      <section className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        {universities.length === 0 ? (
          <EmptyState
            title="No university matches that search"
            description="Check the spelling or clear the filters. If your university is genuinely missing, request it and we will add its academic structure."
            actionHref="/request"
            actionLabel="Request your university"
          />
        ) : (
          <>
            <p className="mb-5 text-sm text-muted">
              Showing <strong className="text-ink">{universities.length}</strong>{" "}
              {universities.length === 1 ? "university" : "universities"}
              {state ? ` in ${state}` : ""}
              {type ? ` · ${type}` : ""}
            </p>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {universities.map((university) => (
                <UniversityCard key={university.id} university={university} />
              ))}
            </div>
          </>
        )}

        <div className="mt-12 rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg">Missing your institution?</h2>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">
            The hierarchy is fully database-driven: an admin can add a university, its colleges, programmes,
            branches and subjects without touching code. Send us the details and we will set it up.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/request" className="btn btn-primary btn-sm">
              Request a university
            </Link>
            <Link href="/contribute" className="btn btn-secondary btn-sm">
              Contribute material
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
