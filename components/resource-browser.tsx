import Link from "next/link";
import { Suspense } from "react";
import { Search } from "lucide-react";

import EmptyState from "@/components/empty-state";
import Pagination from "@/components/pagination";
import ResourceCard from "@/components/resource-card";
import ResourceFilters from "@/components/resource-filters";
import SortSelect from "@/components/sort-select";
import { getFilterOptions, listResources, resourceFacets, type ResourceFilters as Filters } from "@/lib/queries";
import { CATEGORY_GROUPS } from "@/lib/site";
import type { SearchParams } from "@/lib/params";
import { first } from "@/lib/params";

export default async function ResourceBrowser({
  filters,
  searchParams,
  basePath,
}: {
  filters: Filters;
  searchParams: SearchParams;
  basePath: string;
}) {
  const [results, facets, options] = await Promise.all([
    listResources(filters),
    resourceFacets({ ...filters, page: undefined }),
    getFilterOptions(),
  ]);
  const total = results.total;
  const sampleCount = results.items.filter((item) => item.isSample).length;
  const activeGroup = filters.group ?? "all";

  const groupHref = (group: string) => {
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...searchParams, group, page: undefined })) {
      const single = first(value);
      if (single) next.set(key, single);
    }
    if (group === "all") next.delete("group");
    const qs = next.toString();
    return `${basePath}${qs ? `?${qs}` : ""}`;
  };

  return (
    <div className="container-page py-8 sm:py-10">
      <div className="mb-7 flex gap-2 overflow-x-auto pb-1 hide-scrollbar" role="tablist" aria-label="Resource groups">
        <Link
          href={groupHref("all")}
          role="tab"
          aria-selected={activeGroup === "all"}
          className={`chip-tab shrink-0 ${activeGroup === "all" ? "chip-tab-active" : ""}`}
        >
          All files
          <span className="opacity-70">{total}</span>
        </Link>
        {CATEGORY_GROUPS.map((group) => {
          const count = facets.byGroup.find((g) => g.slug === group.slug)?.count ?? 0;
          return (
            <Link
              key={group.slug}
              href={groupHref(group.slug)}
              role="tab"
              aria-selected={activeGroup === group.slug}
              className={`chip-tab shrink-0 ${activeGroup === group.slug ? "chip-tab-active" : ""}`}
            >
              {group.short}
              <span className="opacity-70">{count}</span>
            </Link>
          );
        })}
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:gap-8">
        <Suspense fallback={<div className="card h-12 w-full animate-pulse lg:h-24 lg:w-72" />}>
          <ResourceFilters
            options={options}
            group={filters.group && filters.group !== "all" ? filters.group : undefined}
          />
        </Suspense>

        <div className="min-w-0 flex-1">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted">
              <strong className="font-semibold text-ink">{total}</strong>{" "}
              {total === 1 ? "file" : "files"}
              {filters.q ? (
                <>
                  {" "}
                  for <span className="font-medium text-ink">“{filters.q}”</span>
                </>
              ) : null}
            </p>
            <Suspense fallback={null}>
              <SortSelect />
            </Suspense>
          </div>

          {results.items.length === 0 ? (
            <EmptyState
              title="No resources match these filters"
              description="Try clearing a filter or searching for the subject code instead. If the material genuinely does not exist yet, request it and we will look for it."
              actionHref="/request"
              actionLabel="Request this resource"
            >
              <Link href={basePath} className="btn btn-secondary btn-sm">
                <Search size={13} /> Clear filters
              </Link>
            </EmptyState>
          ) : (
            <>
              <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {results.items.map((resource) => (
                  <ResourceCard key={resource.id} resource={resource} />
                ))}
              </div>

              {sampleCount > 0 && (
                <p className="mt-5 rounded-xl border border-line bg-surface px-4 py-3 text-[0.75rem] leading-relaxed text-muted">
                  {sampleCount} of these files {sampleCount === 1 ? "is a" : "are"} labelled{" "}
                  <span className="badge-sample">Sample</span> — demonstration uploads that show how the library
                  works. They are not verified university papers.
                </p>
              )}

              <Pagination
                page={results.page}
                pages={results.pages}
                params={searchParams}
                basePath={basePath}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
