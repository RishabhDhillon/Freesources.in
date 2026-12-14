import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import UniversityOnboarding from "@/components/university-onboarding";
import { getCurrentUser } from "@/lib/auth";
import { getLearner, listUniversityOptions } from "@/lib/learners";
import { safeNext } from "@/lib/oauth";
import { first, type SearchParams } from "@/lib/params";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Choose your university",
  robots: { index: false, follow: false },
};

/**
 * Shown once after sign-in when the profile has no university yet, and reachable
 * later from the profile. Skipping is always allowed, so nobody is locked out.
 */
export default async function UniversityWelcomePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const next = safeNext(first(params.next)) || "/my-learning";
  const change = first(params.change) === "1";

  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/welcome/university?next=${next}`)}`);

  const profile = await getLearner(user.id);
  if (!profile) {
    // Accounts without a learner profile (admin email logins) can still browse.
    redirect("/my-learning");
  }
  if (profile.universitySlug && !change) redirect(next);

  const universities = await listUniversityOptions();

  return (
    <div className="mx-auto max-w-lg px-4 py-12 sm:py-16">
      <p className="eyebrow">One quick step</p>
      <h1 className="mt-2 text-[1.9rem] leading-tight sm:text-[2.2rem]">Which university are you from?</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        This adds a university tag to your profile and helps other students find their people. We never guess it from
        your email address.
      </p>

      <div className="mt-6 rounded-2xl border border-line bg-surface p-5">
        <UniversityOnboarding universities={universities} next={next} initialSlug={profile.universitySlug} />
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
        <Link href={next} className="hover:text-primary">
          Skip for now
        </Link>
        <Link href="/request" className="hover:text-primary">
          My university is not listed
        </Link>
      </div>
    </div>
  );
}
