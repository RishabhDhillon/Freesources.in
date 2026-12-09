"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";

/**
 * Acquisition-scoped error boundary.
 *
 * Kept separate from the admin-wide one so a failure in research, the pipeline
 * or coverage still lets the operator move to a working acquisition page, and
 * so the message can name the research tables and provider keys that cause most
 * failures here.
 */
export default function AcquisitionError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <AlertTriangle size={17} />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold">Acquisition data could not be read</h2>
            <p className="mt-1 text-sm text-muted">
              Nothing was changed and no research or collection run was started. Previously collected data is untouched.
            </p>
            <p className="mt-3 rounded-lg bg-paper px-3 py-2 font-mono text-[0.68rem] text-muted break-words">
              {error.message || "Unknown error"}
              {error.digest ? ` · digest ${error.digest}` : ""}
            </p>
            <p className="mt-3 text-xs text-muted">
              If this follows a deployment, check that the D1 migrations are applied and that the AI and search provider
              keys are set on this Worker.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={reset} className="btn btn-primary btn-sm">
                Retry
              </button>
              <Link href="/admin/acquisition/health" className="btn btn-secondary btn-sm">
                Health check
              </Link>
              <Link href="/admin/acquisition" className="btn btn-ghost btn-sm">
                Acquisition home
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
