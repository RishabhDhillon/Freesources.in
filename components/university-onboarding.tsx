"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";

import UniversityPicker, { type UniversityOption } from "@/components/university-picker";

/**
 * One screen, one question. The slug is posted to the server, which validates it
 * against the published university list before saving it on the profile.
 */
export default function UniversityOnboarding({
  universities,
  next,
  initialSlug,
}: {
  universities: UniversityOption[];
  next: string;
  initialSlug: string | null;
}) {
  const [slug, setSlug] = useState<string | null>(initialSlug);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(choice: string | null) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/learner", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ universitySlug: choice }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save your university.");
      window.location.assign(next);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save your university.");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <UniversityPicker universities={universities} value={slug} onChange={setSlug} />

      {error && (
        <p className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger" role="alert">
          {error}
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          onClick={() => void save(slug)}
          disabled={busy}
          className="btn btn-primary h-11 flex-1"
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : null}
          {slug ? "Save and continue" : "Continue without a university"}
        </button>
        {slug && (
          <button type="button" onClick={() => void save(null)} disabled={busy} className="btn btn-ghost h-11">
            Not now
          </button>
        )}
      </div>

      <p className="text-center text-[0.7rem] leading-relaxed text-muted">
        Your university shows as a tag on your profile and on Our Learners. You can change it anytime.
      </p>
    </div>
  );
}
