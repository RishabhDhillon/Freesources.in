"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";

/** The name form used for a guest profile (login page and direct file links). */
export default function LearnerNameForm({ next }: { next: string | null }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/learner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save your name.");
      // A new guest profile picks a university once, then continues to where
      // they were going. Skipping the picker still honours that destination.
      const destination = next && next.startsWith("/") ? next : "/my-learning?welcome=1";
      window.location.href = `/welcome/university?next=${encodeURIComponent(destination)}`;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save your name.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block text-xs font-medium" htmlFor="learner-name">
        Your display name
      </label>
      <input
        id="learner-name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="e.g. Ananya Singh"
        maxLength={60}
        required
        autoComplete="name"
        className="input h-11 w-full text-sm"
      />

      <p className="rounded-lg bg-mint/60 px-3 py-2 text-[0.72rem] leading-relaxed text-muted">
        Your display name will appear in the OKNotes Learners community. You can hide it anytime from your profile.
      </p>

      {error && <p className="rounded-lg bg-danger/10 px-2.5 py-2 text-[0.72rem] text-danger">{error}</p>}

      <button type="submit" disabled={busy || name.trim().length < 2} className="btn btn-secondary w-full">
        {busy ? <Loader2 size={14} className="animate-spin" /> : null}
        Continue with a name
      </button>
    </form>
  );
}
