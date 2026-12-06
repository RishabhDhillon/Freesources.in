"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

import type { LearnerProfile } from "@/lib/learners";

/** Privacy controls for the learner's own profile. */
export default function LearnerSettings({ profile }: { profile: LearnerProfile }) {
  const router = useRouter();
  const [publicListing, setPublicListing] = useState(profile.publicListing);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function save(nextPublic: boolean) {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/learner", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publicListing: nextPublic }),
      });
      if (!response.ok) throw new Error("Could not save that preference.");
      setPublicListing(nextPublic);
      setMessage(nextPublic ? "Your name is listed in Our Learners." : "Your name is no longer listed publicly.");
      router.refresh();
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Could not save that preference.");
    } finally {
      setBusy(false);
    }
  }

  async function clearHistory() {
    if (!window.confirm("Clear your views, downloads, bookmarks and AI usage on this profile?")) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/learner", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clearHistory: true }),
      });
      if (!response.ok) throw new Error("Could not clear your history.");
      setMessage("Your learning history has been cleared.");
      router.refresh();
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Could not clear your history.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 rounded-xl border border-line bg-surface p-4">
      <h2 className="text-sm font-semibold">Privacy</h2>
      <label className="mt-3 flex items-start gap-2 text-xs">
        <input
          type="checkbox"
          checked={publicListing}
          disabled={busy}
          onChange={(event) => void save(event.target.checked)}
          className="mt-0.5"
        />
        <span>Show my name in the OKNotes Learners community.</span>
      </label>
      <button type="button" onClick={clearHistory} disabled={busy} className="btn btn-secondary btn-sm mt-3">
        {busy ? <Loader2 size={12} className="animate-spin" /> : null}
        Clear my learning history
      </button>
      {message && <p className="mt-2 text-[0.7rem] text-muted">{message}</p>}
      <p className="mt-2 text-[0.68rem] leading-relaxed text-muted">
        We store the name you typed, your activity on this profile and your AI usage. No email, phone number or
        password is collected for a guest profile.
      </p>
    </section>
  );
}
