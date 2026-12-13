import type { Metadata } from "next";
import Link from "next/link";

import LearnerSettings from "@/components/learner-settings";
import UniversityTag from "@/components/university-tag";
import { getCurrentUser } from "@/lib/auth";
import { getLearningHistory, getLearner, listUniversityOptions } from "@/lib/learners";
import { readUsage, limits } from "@/lib/ai-quota";
import { one } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "My Learning",
  description: "Your recent subjects, downloads, bookmarks and AI usage on OKNotes.",
  robots: { index: false, follow: false },
};

function when(value: string): string {
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export default async function MyLearningPage() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16">
        <h1 className="text-2xl font-semibold">My Learning</h1>
        <p className="mt-2 text-sm text-muted">
          Open any PDF and enter a name to start a learning profile. Browsing the library never needs one.
        </p>
        <Link href="/universities/aktu" className="btn btn-primary btn-sm mt-5">
          Browse subjects
        </Link>
      </div>
    );
  }

  const profile = await getLearner(user.id);
  const [history, usage, linked, universities] = await Promise.all([
    getLearningHistory(user.id),
    readUsage(user.id),
    one<{ google_sub: string | null }>("SELECT google_sub FROM users WHERE id = ?", [user.id]),
    listUniversityOptions(),
  ]);
  const config = limits();
  const googleLinked = Boolean(linked?.google_sub);

  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-3xl font-semibold">My Learning</h1>
        {profile?.universityShort && (
          <UniversityTag shortName={profile.universityShort} name={profile.universityName} size="md" />
        )}
      </div>
      <p className="mt-1 text-sm text-muted">
        {profile ? `Signed in as ${profile.displayName}` : user.name} · {googleLinked ? "synced to your Google account" : "this browser only"}
      </p>

      {profile && !profile.universitySlug && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/20 bg-mint/60 px-4 py-3">
          <div>
            <p className="text-sm font-medium">Choose your university</p>
            <p className="mt-0.5 text-xs text-muted">
              It adds a tag to your profile and helps you find students from your university.
            </p>
          </div>
          <Link href="/welcome/university?next=/my-learning" className="btn btn-primary btn-sm">
            Choose university
          </Link>
        </div>
      )}

      <section className="mt-8 grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-line bg-surface p-4">
          <h2 className="text-sm font-semibold">Recently viewed</h2>
          {history.recent.length === 0 ? (
            <p className="mt-2 text-xs text-muted">Open a resource and it will appear here.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {history.recent.map((item) => (
                <li key={`${item.resourceId}-${item.at}`} className="text-xs">
                  <Link href={`/resource/${item.slug ?? ""}`} className="font-medium hover:text-primary">
                    {item.title}
                  </Link>
                  <span className="text-muted">
                    {item.unitNo ? ` · Unit ${item.unitNo}` : ""} · {when(item.at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-line bg-surface p-4">
          <h2 className="text-sm font-semibold">Downloads</h2>
          {history.downloads.length === 0 ? (
            <p className="mt-2 text-xs text-muted">No downloads yet.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {history.downloads.map((item) => (
                <li key={`${item.resourceId}-${item.at}`} className="text-xs">
                  <span className="font-medium">{item.title}</span>
                  <span className="text-muted"> · {when(item.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div id="bookmarks" className="scroll-mt-28 rounded-xl border border-line bg-surface p-4">
          <h2 className="text-sm font-semibold">Bookmarks</h2>
          {history.bookmarks.length === 0 ? (
            <p className="mt-2 text-xs text-muted">Bookmark a resource from its detail page.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {history.bookmarks.map((item) => (
                <li key={item.resourceId} className="text-xs font-medium">
                  {item.title}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div id="usage" className="scroll-mt-28 rounded-xl border border-line bg-surface p-4">
          <h2 className="text-sm font-semibold">This month with Parrot AI</h2>
          <dl className="mt-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-muted">Questions today</dt>
              <dd className="font-medium">
                {usage.requests} / {config.dailyRequests}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">PDFs generated today</dt>
              <dd className="font-medium">
                {usage.pdfs} / {config.dailyPdfs}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Tokens today</dt>
              <dd className="font-medium">
                {usage.prompt_tokens + usage.completion_tokens} / {config.dailyTokens}
              </dd>
            </div>
          </dl>
          <p className="mt-2 text-[0.68rem] leading-relaxed text-muted">
            Counts are measured on the server per profile, not by the browser.
          </p>
        </div>
      </section>

      {profile && (
        <LearnerSettings profile={profile} googleLinked={googleLinked} universities={universities} />
      )}
    </div>
  );
}
