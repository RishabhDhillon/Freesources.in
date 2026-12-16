"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Loader2, X } from "lucide-react";

/**
 * Asks for a name the first time a student previews or downloads a PDF.
 *
 * Browsing stays fully anonymous. The gate intercepts clicks on the two file
 * endpoints only, so a student can read every subject and unit page without an
 * account. The same endpoints also create the profile on the server when a
 * student opens a file URL directly, so this modal is the friendly path, not the
 * only one.
 *
 * The name is not identity verification, and the copy says so.
 */

type Profile = { name: string | null; publicListing: boolean };

const FILE_LINK = 'a[href^="/api/preview/"], a[href^="/api/download/"]';

export default function LearnerGate() {
  const pathname = usePathname();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [target, setTarget] = useState<{ href: string; blank: boolean } | null>(null);
  const [name, setName] = useState("");
  const [publicListing, setPublicListing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const loaded = useRef(false);

  const isAdmin = pathname === "/admin" || pathname.startsWith("/admin/");

  useEffect(() => {
    if (isAdmin || loaded.current) return;
    loaded.current = true;
    fetch("/api/learner", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : { name: null, publicListing: false }))
      .then((data: Profile) => setProfile(data))
      .catch(() => setProfile({ name: null, publicListing: false }));
  }, [isAdmin]);

  useEffect(() => {
    if (isAdmin) return;
    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const anchor = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>(FILE_LINK);
      if (!anchor) return;
      if (profile?.name) return;
      event.preventDefault();
      setError("");
      setTarget({ href: anchor.getAttribute("href") ?? "", blank: anchor.target === "_blank" });
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [profile, isAdmin]);

  const submit = useCallback(
    async (event: React.FormEvent) => {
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
        const data = (await response.json().catch(() => ({}))) as Profile & { error?: string };
        if (!response.ok) throw new Error(data.error || "Could not save your name.");
        if (publicListing) {
          await fetch("/api/learner", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ publicListing: true }),
          });
        }
        setProfile({ name: data.name, publicListing });
        const destination = target;
        setTarget(null);
        if (destination) {
          if (destination.blank) window.open(destination.href, "_blank", "noopener");
          else window.location.href = destination.href;
        }
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Could not save your name.");
      } finally {
        setBusy(false);
      }
    },
    [busy, name, publicListing, target],
  );

  if (isAdmin || !target) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-ink/45 p-4 backdrop-blur-sm sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="learner-gate-title"
        className="sheet-in w-full max-w-sm rounded-3xl border border-line bg-surface p-5 shadow-2xl sm:rounded-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="learner-gate-title" className="text-lg font-semibold">
              What should we call you?
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              One name is all we ask. It keeps your downloads, bookmarks and Parrot chats together on this device.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setTarget(null)}
            aria-label="Close"
            className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={submit} className="mt-4 space-y-3">
          <label className="block text-xs font-medium" htmlFor="learner-name">
            Your name
          </label>
          <input
            id="learner-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Ananya Singh"
            autoFocus
            maxLength={60}
            required
            className="input h-11 w-full text-sm"
          />

          <label className="flex items-start gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={publicListing}
              onChange={(event) => setPublicListing(event.target.checked)}
              className="mt-0.5"
            />
            <span>Show my name in the OKNotes Learners community.</span>
          </label>

          <p className="text-[0.68rem] leading-relaxed text-muted">
            This is a guest profile, not a verified account: a name alone cannot prove who you are, and it will not
            follow you to another device.
          </p>

          {error && <p className="rounded-lg bg-danger/10 px-2.5 py-2 text-[0.72rem] text-danger">{error}</p>}

          <button type="submit" disabled={busy || name.trim().length < 2} className="btn btn-primary min-h-11 w-full">
            {busy ? <Loader2 size={14} className="animate-spin" /> : null}
            Continue to the PDF
          </button>
        </form>
      </div>
    </div>
  );
}
