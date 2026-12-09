import Link from "next/link";
import { AlertTriangle, CheckCircle2 } from "lucide-react";

import CatalogueRepair from "@/components/admin/catalogue-repair";
import { catalogueHealth } from "@/lib/catalogue-health";

export const dynamic = "force-dynamic";

export const metadata = { title: "Library visibility health" };

export default async function CatalogueHealthPage() {
  const health = await catalogueHealth();

  const cards: [string, number | string, string][] = [
    ["PDFs stored", health.totals.storedPdfs, "distinct objects in the file store"],
    ["Resources in D1", health.totals.resources, "rows in resources"],
    ["Revision sheets in D1", health.totals.revisionSheets, "rows in revision_sheets"],
    ["Valid PDFs", health.files.validPdf, "existence and %PDF- header confirmed"],
    ["Missing from R2", health.files.missingFromStorage, "record present, object absent"],
    ["Not a PDF", health.files.notPdf, "object present, invalid header"],
    ["No file record", health.files.noFileRecord, "resource with no resource_files row"],
    ["Visible via public API", health.visibility.visibleThroughApi, "returned by the catalogue"],
    ["Visible on subject pages", health.visibility.visibleOnSubjectPage, "same query the page renders"],
    ["Visible on unit pages", health.visibility.visibleOnUnitPage, "has a unit association"],
    ["Unreachable", health.visibility.unreachable, "valid file but not in the catalogue"],
    ["Hidden by status", health.filters.hiddenByStatus, "draft records"],
    ["Hidden (sample flag)", health.filters.hiddenBySampleFlag, "demo rows, intentionally hidden"],
    ["Missing unit", health.associations.missingUnit, "subject-level only"],
    ["Missing subject", health.associations.missingSubject, "cannot be shown on any page"],
    ["Duplicate content", health.integrity.duplicateContent, "repeated content hash"],
    ["Orphaned objects", health.integrity.orphanedObjects, "R2 object with no record"],
  ];

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow">Library</p>
        <h1 className="mt-1 text-2xl">Visibility health</h1>
        <p className="mt-1 text-sm text-muted">
          Checked {new Date(health.generatedAt).toISOString().slice(0, 16).replace("T", " ")} UTC. Every stored key is
          inspected, then confirmed against the exact catalogue query the subject and unit pages use.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {cards.map(([label, value, note]) => (
          <div key={label} className="card px-4 py-3">
            <p className="text-[0.62rem] uppercase tracking-wide text-muted">{label}</p>
            <p className="mt-0.5 font-display text-xl">{value}</p>
            <p className="mt-0.5 text-[0.62rem] leading-snug text-muted">{note}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <section className="card p-5">
          <div className="flex items-center gap-2">
            {health.visibility.unreachable === 0 ? (
              <CheckCircle2 size={16} className="text-primary" />
            ) : (
              <AlertTriangle size={16} className="text-accent" />
            )}
            <h2 className="text-sm font-semibold">
              {health.visibility.unreachable === 0
                ? "Every valid PDF is reachable"
                : `${health.visibility.unreachable} valid PDF(s) not reachable`}
            </h2>
          </div>
          {health.issues.unreachable.length > 0 ? (
            <ul className="mt-3 divide-y divide-line text-xs">
              {health.issues.unreachable.slice(0, 30).map((row) => (
                <li key={`${row.kind}-${row.id}`} className="py-1.5">
                  <p className="font-medium">{row.title}</p>
                  <p className="text-[0.66rem] text-muted">
                    {row.kind} · {row.id} · {row.reason}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-muted">
              Stored, associated and published records all appear in the public catalogue. Sample rows stay hidden
              deliberately.
            </p>
          )}
        </section>

        <section className="card p-5">
          <h2 className="text-sm font-semibold">Repair</h2>
          <div className="mt-3">
            <CatalogueRepair />
          </div>
          <div className="mt-4 border-t border-line pt-3">
            <h3 className="text-xs font-semibold">File store</h3>
            <p className="mt-1 text-[0.68rem] text-muted">
              {health.storage.listed
                ? `${health.storage.objects} object(s) listed in the bucket.`
                : "Object listing is unavailable in this runtime, so orphan detection is skipped."}
            </p>
          </div>
          <div className="mt-3">
            <h3 className="text-xs font-semibold">Student-facing pages</h3>
            <ul className="mt-1 space-y-0.5 text-[0.68rem] text-primary">
              <li>
                <Link href="/subjects/aktu-btech-cse-sem3-data-structures" className="hover:underline">
                  Data Structures subject page
                </Link>
              </li>
              <li>
                <Link href="/revision" className="hover:underline">
                  Revision centre
                </Link>
              </li>
              <li>
                <Link href="/api/catalogue?code=BCS301" className="hover:underline">
                  Public catalogue API
                </Link>
              </li>
            </ul>
          </div>
        </section>
      </div>

      {health.issues.missingObjects.length > 0 && (
        <section className="card p-5">
          <h2 className="text-sm font-semibold">Records with a missing object ({health.issues.missingObjects.length})</h2>
          <ul className="mt-3 divide-y divide-line text-xs">
            {health.issues.missingObjects.slice(0, 50).map((row) => (
              <li key={`${row.kind}-${row.id}`} className="py-1.5">
                <p className="font-medium">{row.title}</p>
                <p className="font-mono text-[0.64rem] text-muted">
                  {row.kind} · {row.id} · {row.storageKey}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
