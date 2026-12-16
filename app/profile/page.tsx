import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import LearnerSettings from "@/components/learner-settings";
import LogoutButton from "@/components/logout-button";
import UniversityTag from "@/components/university-tag";
import { limits, readUsage } from "@/lib/ai-quota";
import { getCurrentUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { getLearner, listUniversityOptions } from "@/lib/learners";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your profile",
  description: "Your OKNotes display name, learner listing and AI usage.",
  robots: { index: false, follow: false },
};

export default async function ProfilePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/profile");

  const linked = await one<{ google_sub: string | null }>("SELECT google_sub FROM users WHERE id = ?", [user.id]);
  const googleLinked = Boolean(linked?.google_sub);
  const profile = await getLearner(user.id);
  const displayName = profile?.displayName ?? user.name;

  if (!profile) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16">
        <h1 className="text-2xl font-semibold">Your profile</h1>
        <p className="mt-2 text-sm text-muted">
          This account has no learner profile yet. Create one from the{" "}
          <Link href="/login" className="text-primary hover:underline">
            sign-in page
          </Link>
          .
        </p>
      </div>
    );
  }

  const usage = await readUsage(user.id);
  const config = limits();
  const universities = await listUniversityOptions();

  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-forest font-display text-xl font-semibold text-forest-ink shadow-sm">
            {displayName.slice(0, 1).toUpperCase()}
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold">{displayName}</h1>
              {profile.universityShort && (
                <UniversityTag shortName={profile.universityShort} name={profile.universityName} size="md" />
              )}
            </div>
            <p className="mt-1 text-xs text-muted">
              {googleLinked ? "Google account" : "Guest profile"} ·{" "}
              {profile.publicListing ? "Listed in Our Learners" : "Not listed publicly"}
            </p>
          </div>
        </div>
        <LogoutButton compact />
      </div>

      <p className="mt-4 rounded-xl border border-line bg-surface px-4 py-3 text-[0.75rem] leading-relaxed text-muted">
        Your email address is never shown on OKNotes. The Our Learners page shows only your display name and any
        course, branch or semester you add yourself.
      </p>

      <section className="mt-6 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-[0.68rem] uppercase tracking-wide text-muted">Questions today</p>
          <p className="mt-1 text-lg font-semibold">
            {usage.requests} <span className="text-xs font-normal text-muted">/ {config.dailyRequests}</span>
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-[0.68rem] uppercase tracking-wide text-muted">PDFs today</p>
          <p className="mt-1 text-lg font-semibold">
            {usage.pdfs} <span className="text-xs font-normal text-muted">/ {config.dailyPdfs}</span>
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-[0.68rem] uppercase tracking-wide text-muted">Tokens today</p>
          <p className="mt-1 text-lg font-semibold">
            {usage.prompt_tokens + usage.completion_tokens}{" "}
            <span className="text-xs font-normal text-muted">/ {config.dailyTokens}</span>
          </p>
        </div>
      </section>

      <LearnerSettings profile={profile} googleLinked={googleLinked} universities={universities} />

      <div className="mt-6 flex flex-wrap gap-3 text-xs">
        <Link href="/my-learning" className="btn btn-secondary btn-sm">
          My Learning
        </Link>
        <Link href="/my-learning#bookmarks" className="btn btn-ghost btn-sm">
          Bookmarks
        </Link>
        <Link href="/learners" className="btn btn-ghost btn-sm">
          Our Learners
        </Link>
      </div>
    </div>
  );
}
