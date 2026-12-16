"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";

/**
 * Google is the primary sign-in. The button is a plain link to the server flow,
 * so no OAuth secret or token ever reaches this component.
 */
export default function GoogleSignIn({
  next,
  configured,
}: {
  next?: string;
  configured: boolean;
}) {
  const [leaving, setLeaving] = useState(false);
  const href = `/api/auth/google/start${next ? `?next=${encodeURIComponent(next)}` : ""}`;

  if (!configured) {
    return (
      <div className="rounded-xl border border-line bg-surface-2 px-4 py-3 text-xs leading-relaxed text-muted">
        <p className="font-medium text-ink">Google sign-in is not configured on this environment yet.</p>
        <p className="mt-1">
          An administrator needs to set <code className="font-mono">GOOGLE_CLIENT_ID</code> and{" "}
          <code className="font-mono">GOOGLE_CLIENT_SECRET</code> as Worker secrets. Until then, an administrator can
          sign in with the email form below.
        </p>
      </div>
    );
  }

  return (
    <a
      href={href}
      onClick={() => setLeaving(true)}
      className="flex min-h-12 w-full items-center justify-center gap-2.5 rounded-xl border border-line-strong bg-white px-4 text-sm font-semibold text-[#1f1f1f] shadow-sm transition hover:bg-[#f7f7f7] hover:shadow-md active:translate-y-px"
    >
      {leaving ? (
        <Loader2 size={17} className="animate-spin text-[#4285F4]" />
      ) : (
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M45.12 24.5c0-1.56-.14-3.06-.4-4.5H24v8.51h11.84c-.51 2.75-2.06 5.08-4.39 6.64v5.52h7.11c4.16-3.83 6.56-9.47 6.56-16.17z"
          />
          <path
            fill="#34A853"
            d="M24 46c5.94 0 10.92-1.97 14.56-5.33l-7.11-5.52c-1.97 1.32-4.49 2.1-7.45 2.1-5.73 0-10.58-3.87-12.31-9.07H4.34v5.7C7.96 41.07 15.4 46 24 46z"
          />
          <path
            fill="#FBBC05"
            d="M11.69 28.18c-.44-1.32-.69-2.73-.69-4.18s.25-2.86.69-4.18v-5.7H4.34A21.99 21.99 0 0 0 2 24c0 3.55.85 6.91 2.34 9.88l7.35-5.7z"
          />
          <path
            fill="#EA4335"
            d="M24 10.75c3.23 0 6.13 1.11 8.41 3.29l6.31-6.31C34.91 4.18 29.93 2 24 2 15.4 2 7.96 6.93 4.34 14.12l7.35 5.7c1.73-5.2 6.58-9.07 12.31-9.07z"
          />
        </svg>
      )}
      Continue with Google
    </a>
  );
}
