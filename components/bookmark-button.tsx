"use client";

import { useState } from "react";
import { Bookmark, BookmarkCheck, Loader2 } from "lucide-react";

/**
 * Saves a resource to the learner's own list.
 *
 * Bookmarks are per profile, so an anonymous visitor is told to start a profile
 * rather than shown a button that silently does nothing.
 */
export default function BookmarkButton({ resourceId, signedIn }: { resourceId: string; signedIn: boolean }) {
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function toggle() {
    if (!signedIn) {
      setMessage("Open any PDF and enter a name to save bookmarks.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/learner/bookmark", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resourceId, action: saved ? "remove" : "add" }),
      });
      const data = (await response.json().catch(() => ({}))) as { bookmarked?: boolean; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not update the bookmark.");
      setSaved(data.bookmarked === true);
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Could not update the bookmark.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" onClick={toggle} disabled={busy} className="btn btn-secondary btn-sm">
        {busy ? (
          <Loader2 size={12} className="animate-spin" />
        ) : saved ? (
          <BookmarkCheck size={12} />
        ) : (
          <Bookmark size={12} />
        )}
        {saved ? "Saved" : "Bookmark"}
      </button>
      {message && <p className="mt-1 text-[0.68rem] text-muted">{message}</p>}
    </div>
  );
}
