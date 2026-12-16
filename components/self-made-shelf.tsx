import Link from "next/link";
import { ArrowRight, Sparkles } from "lucide-react";

import CatalogueItemCard from "@/components/catalogue-item-card";
import { listSelfMadeSheets, type CatalogueSection } from "@/lib/catalogue";

/**
 * Every OKNotes self-made PDF, across all subjects, on one shelf.
 *
 * The global Notes / Resources / Search pages otherwise only show collected
 * files from the `resources` table, so the generated revision material was only
 * reachable by picking the right university, branch and semester first.
 */
export default async function SelfMadeShelf({
  title = "OKNotes self-made revision sheets",
  description = "Unit-wise notes, one-page revisions and formula sheets generated from official AKTU syllabus topics. Open one to preview or download the PDF.",
  sections,
  q,
  page = 1,
  pageSize = 6,
  basePath,
}: {
  title?: string;
  description?: string;
  sections?: CatalogueSection[];
  q?: string;
  page?: number;
  pageSize?: number;
  basePath: string;
}) {
  const result = await listSelfMadeSheets({ q, sections, page, pageSize });
  if (!result.items.length) return null;

  const pageHref = (target: number) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (target > 1) params.set("page", String(target));
    const qs = params.toString();
    return `${basePath}${qs ? `?${qs}` : ""}`;
  };

  return (
    <section className="container-page pb-12">
      <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow eyebrow-plain inline-flex items-center gap-1.5">
              <Sparkles size={12} className="text-accent" /> Self-made library
            </p>
            <h2 className="mt-1.5 text-xl sm:text-2xl">{title}</h2>
            <p className="mt-1.5 max-w-2xl text-[0.8rem] leading-relaxed text-muted">{description}</p>
          </div>
          <span className="chip">
            {result.total} sheet{result.total === 1 ? "" : "s"}
          </span>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {result.items.map((item) => (
            <CatalogueItemCard key={item.id} item={item} />
          ))}
        </div>

        {result.pages > 1 && (
          <div className="mt-5 flex items-center justify-between border-t border-line pt-3.5 text-xs text-muted">
            <span>
              Page {result.page} of {result.pages}
            </span>
            <div className="flex gap-1.5">
              {result.page > 1 && (
                <Link href={pageHref(result.page - 1)} className="btn btn-secondary btn-sm">
                  Previous
                </Link>
              )}
              {result.page < result.pages && (
                <Link href={pageHref(result.page + 1)} className="btn btn-secondary btn-sm">
                  Next <ArrowRight size={12} />
                </Link>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
