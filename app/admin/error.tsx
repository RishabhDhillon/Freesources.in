"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RotateCcw } from "lucide-react";

/**
 * Admin-wide error boundary.
 *
 * A failed read inside one admin page (a missing table, a D1 hiccup, an outage
 * in an external provider) used to take the whole page down with an opaque
 * digest. This keeps the admin shell usable and shows what actually failed.
 */
export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[admin] page error:", error.message, error.digest ?? "");
  }, [error]);

  return (
    <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
      <div className="card p-6">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <AlertTriangle size={17} />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-semibold">This admin page could not load</h1>
            <p className="mt-1 text-sm text-muted">
              The rest of the site and the other admin sections are unaffected. The failure is usually a failed database
              read or an external service that did not answer.
            </p>
            <p className="mt-3 rounded-lg bg-paper px-3 py-2 font-mono text-[0.68rem] text-muted break-words">
              {error.message || "Unknown error"}
              {error.digest ? ` · digest ${error.digest}` : ""}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={reset} className="btn btn-primary btn-sm">
                <RotateCcw size={14} /> Try again
              </button>
              <Link href="/admin" className="btn btn-secondary btn-sm">
                Admin home
              </Link>
              <Link href="/admin/acquisition" className="btn btn-ghost btn-sm">
                Acquisition
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
