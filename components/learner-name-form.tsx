"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

/** The name form used when a file URL is opened directly, without a session. */
export default function LearnerNameForm({ next }: { next: string | null }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [publicListing, setPublicListing] = useState(false);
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
      if (publicListing) {
        await fetch("/api/learner", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ publicListing: true }),
        });
      }
      if (next) window.location.href = next;
      else router.push("/universities/aktu");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save your name.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-6 space-y-3">
      <label className="block text-xs font-medium" htmlFor="learner-name">
        Your name
      </label>
      <input
        id="learner-name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="e.g. Ananya Singh"
        maxLength={60}
        required
        autoFocus
        className="input h-10 w-full text-sm"
      />

      <label className="flex items-start gap-2 text-xs text-muted">
        <input
          type="checkbox"
          checked={publicListing}
          onChange={(event) => setPublicListing(event.target.checked)}
          className="mt-0.5"
        />
        <span>Show my name in the OKNotes Learners community. You can change this later.</span>
      </label>

      <p className="text-[0.7rem] leading-relaxed text-muted">
        This is a guest profile, not a verified account: a name alone cannot prove who you are, and it will not follow
        you to another device.
      </p>

      {error && <p className="rounded-lg bg-danger/10 px-2.5 py-2 text-[0.72rem] text-danger">{error}</p>}

      <button type="submit" disabled={busy || name.trim().length < 2} className="btn btn-primary w-full">
        {busy ? <Loader2 size={14} className="animate-spin" /> : null}
        Continue
      </button>
    </form>
  );
}
