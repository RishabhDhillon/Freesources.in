"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

import UniversityPicker, { type UniversityOption } from "@/components/university-picker";
import UniversityTag from "@/components/university-tag";
import type { LearnerProfile } from "@/lib/learners";

/** Profile controls: display name, university, public listing and history. */
export default function LearnerSettings({
  profile,
  googleLinked = false,
  universities,
}: {
  profile: LearnerProfile;
  googleLinked?: boolean;
  universities: UniversityOption[];
}) {
  const router = useRouter();
  const [name, setName] = useState(profile.displayName);
  const [publicListing, setPublicListing] = useState(profile.publicListing);
  const [university, setUniversity] = useState<string | null>(profile.universitySlug);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function patch(body: Record<string, unknown>, success: string) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/learner", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; publicListing?: boolean };
      if (!response.ok) throw new Error(data.error || "Could not save that change.");
      setMessage(success);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save that change.");
    } finally {
      setBusy(false);
    }
  }

  async function saveName(event: React.FormEvent) {
    event.preventDefault();
    await patch({ displayName: name }, "Your display name has been updated.");
  }

  async function setListing(next: boolean) {
    setPublicListing(next);
    await patch(
      { publicListing: next },
      next ? "Your name is listed in Our Learners." : "Your name is no longer listed publicly.",
    );
  }

  async function saveUniversity() {
    await patch(
      { universitySlug: university },
      university ? "Your university has been updated." : "Your university has been removed.",
    );
  }

  async function clearHistory() {
    if (!window.confirm("Clear your views, downloads, bookmarks and AI usage on this profile?")) return;
    await patch({ clearHistory: true }, "Your learning history has been cleared.");
  }

  return (
    <section className="mt-6 space-y-5 rounded-xl border border-line bg-surface p-5">
      <div>
        <h2 className="text-sm font-semibold">Profile</h2>
        <p className="mt-1 text-[0.72rem] text-muted">
          {googleLinked
            ? "Signed in with Google. Your email is stored for account matching and is never shown publicly."
            : "Guest profile on this browser. Link Google from the sign-in page to keep it across devices."}
        </p>
      </div>

      <form onSubmit={saveName} className="space-y-2">
        <label className="label" htmlFor="display-name">
          Display name
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id="display-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={60}
            className="input h-10 flex-1 text-sm"
            required
          />
          <button
            type="submit"
            disabled={busy || name.trim().length < 2 || name.trim() === profile.displayName}
            className="btn btn-secondary btn-sm"
          >
            {busy ? <Loader2 size={12} className="animate-spin" /> : null}
            Save name
          </button>
        </div>
      </form>

      <div className="border-t border-line pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">University</h3>
          {profile.universityShort ? (
            <UniversityTag shortName={profile.universityShort} name={profile.universityName} />
          ) : (
            <span className="text-[0.68rem] text-muted">Not chosen yet</span>
          )}
        </div>
        <p className="mt-1 text-[0.72rem] leading-relaxed text-muted">
          Your university shows as a tag on your profile and on Our Learners. Choose from the list so the name always
          matches the university directory.
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <UniversityPicker universities={universities} value={university} onChange={setUniversity} />
          </div>
          <button
            type="button"
            onClick={() => void saveUniversity()}
            disabled={busy || university === profile.universitySlug}
            className="btn btn-secondary btn-sm h-11"
          >
            {busy ? <Loader2 size={12} className="animate-spin" /> : null}
            Save university
          </button>
        </div>
      </div>

      <div className="border-t border-line pt-4">
        <h3 className="text-sm font-semibold">Our Learners listing</h3>
        <p className="mt-1 text-[0.72rem] leading-relaxed text-muted">
          {publicListing
            ? "Your display name is visible on the Our Learners page. Only the name and the course or branch you add are shown."
            : "Your profile is private. Nothing about you appears on the Our Learners page."}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void setListing(true)}
            disabled={busy || publicListing}
            className="btn btn-secondary btn-sm"
          >
            Show my name
          </button>
          <button
            type="button"
            onClick={() => void setListing(false)}
            disabled={busy || !publicListing}
            className="btn btn-ghost btn-sm"
          >
            Hide my name
          </button>
          <button
            type="button"
            onClick={() => void setListing(false)}
            disabled={busy || !publicListing}
            className="btn btn-ghost btn-sm text-danger"
          >
            Remove my public listing
          </button>
        </div>
      </div>

      <div className="border-t border-line pt-4">
        <h3 className="text-sm font-semibold">Learning history</h3>
        <p className="mt-1 text-[0.72rem] leading-relaxed text-muted">
          Views, downloads, bookmarks and AI usage are stored against this profile only.
        </p>
        <button type="button" onClick={clearHistory} disabled={busy} className="btn btn-secondary btn-sm mt-3">
          {busy ? <Loader2 size={12} className="animate-spin" /> : null}
          Clear my learning history
        </button>
      </div>

      {(message || error) && (
        <p className={`text-[0.72rem] ${error ? "text-danger" : "text-muted"}`}>{error || message}</p>
      )}
    </section>
  );
}
