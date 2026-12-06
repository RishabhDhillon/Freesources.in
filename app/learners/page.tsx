import type { Metadata } from "next";
import Link from "next/link";
import { GraduationCap } from "lucide-react";

import { countLearners, listPublicLearners } from "@/lib/learners";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Our Learners",
  description:
    "Students who chose to be listed after studying with OKNotes — AKTU, B.Tech, notes and previous year papers.",
  alternates: { canonical: "/learners" },
};

/** Only students who explicitly opted in appear here. Nothing is generated. */
export default async function LearnersPage() {
  const [learners, counts] = await Promise.all([listPublicLearners(120), countLearners()]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-12">
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-mint text-primary">
          <GraduationCap size={20} />
        </span>
        <div>
          <h1 className="text-3xl font-semibold">Our Learners</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            Students who signed in to OKNotes. A display name is listed here automatically when a profile is created,
            and can be hidden or changed at any time from{" "}
            <Link href="/profile" className="text-primary hover:underline">
              your profile
            </Link>
            . Only the display name and any course or branch a student adds are shown — never an email address.
          </p>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap gap-3 text-sm">
        <span className="rounded-full border border-line bg-paper px-3 py-1.5">
          {counts.total} profile{counts.total === 1 ? "" : "s"} created
        </span>
        <span className="rounded-full border border-line bg-paper px-3 py-1.5">
          {counts.publicCount} listed publicly
        </span>
      </div>

      {learners.length === 0 ? (
        <div className="mt-10 rounded-2xl border border-dashed border-line bg-paper p-8 text-center">
          <p className="text-sm font-medium">Nobody has joined the community listing yet.</p>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
            We do not invent learner names or numbers. The first student who creates a profile will appear here.
          </p>
          <Link href="/login" className="btn btn-primary btn-sm mt-4">
            Create your profile
          </Link>
        </div>
      ) : (
        <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {learners.map((learner, index) => (
            <li
              key={`${learner.displayName}-${index}`}
              className="flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-mint text-sm font-semibold text-primary">
                {learner.displayName.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{learner.displayName}</p>
                <p className="truncate text-[0.7rem] text-muted">
                  {[learner.course, learner.branch, learner.semester ? `Sem ${learner.semester}` : null]
                    .filter(Boolean)
                    .join(" · ") || "OKNotes learner"}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-4">
        <div>
          <p className="text-sm font-medium">Studying this semester?</p>
          <p className="mt-0.5 text-xs text-muted">Your name joins this page automatically. You can hide it whenever you want.</p>
        </div>
        <Link href="/login" className="btn btn-primary btn-sm">
          Join with Google
        </Link>
      </div>
    </div>
  );
}
