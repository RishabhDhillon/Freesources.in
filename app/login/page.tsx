import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import AuthForm from "@/components/auth-form";
import GoogleSignIn from "@/components/google-signin";
import LearnerNameForm from "@/components/learner-name-form";
import { getCurrentUser } from "@/lib/auth";
import { googleConfig } from "@/lib/oauth";
import { first, type SearchParams } from "@/lib/params";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Log in",
  description: "Continue with Google to keep your downloads, bookmarks and Parrot AI chats on one profile.",
  alternates: { canonical: "/login" },
  robots: { index: true, follow: true },
};

const ERRORS: Record<string, string> = {
  "google-not-configured": "Google sign-in is not configured on this environment yet.",
  "google-cancelled": "Google sign-in was cancelled. You can try again.",
  "google-state": "That sign-in attempt expired. Please start again.",
  "google-missing-code": "Google did not return a sign-in code. Please try again.",
  "google-email": "Google did not return a verified email address for that account.",
  "google-failed": "Google sign-in could not be completed. Please try again.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const nextPath = first(params.next);
  const errorKey = first(params.error);
  const user = await getCurrentUser();
  if (user) redirect(user.role === "admin" ? "/admin" : "/my-learning");

  return (
    <div className="mx-auto grid min-h-[70vh] max-w-5xl items-center gap-10 px-4 py-12 lg:grid-cols-[1.05fr_1fr] lg:py-16">
      <div>
        <p className="eyebrow">OKNotes account</p>
        <h1 className="mt-3 text-[2rem] leading-tight sm:text-[2.4rem]">One account for your whole semester.</h1>
        <p className="mt-3 max-w-md text-sm leading-relaxed text-muted">
          Sign in with Google and your display name joins the OKNotes Learners community. Bookmarks, downloads and
          Parrot AI history stay attached to the same profile.
        </p>
        <ul className="mt-5 space-y-2 text-sm text-muted">
          <li className="flex gap-2">
            <span className="text-primary">·</span> Read every PDF with Parrot AI beside it.
          </li>
          <li className="flex gap-2">
            <span className="text-primary">·</span> Keep Your bookmarks, downloads and AI usage in one place.
          </li>
          <li className="flex gap-2">
            <span className="text-primary">·</span> Hide your name or change it whenever you want.
          </li>
        </ul>
      </div>

      <div className="rounded-2xl border border-line bg-surface p-6 shadow-sm">
        <h2 className="text-lg font-semibold">Log in or create your profile</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Your display name will appear in the OKNotes Learners community. You can hide it anytime from your profile.
        </p>

        {errorKey && ERRORS[errorKey] && (
          <p className="mt-4 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger" role="alert">
            {ERRORS[errorKey]}
          </p>
        )}

        <div className="mt-5">
          <GoogleSignIn next={nextPath} configured={googleConfig().configured} />
        </div>

        <div className="my-5 flex items-center gap-3 text-[0.68rem] uppercase tracking-wide text-muted">
          <span className="h-px flex-1 bg-line" />
          or continue with a name
          <span className="h-px flex-1 bg-line" />
        </div>

        <LearnerNameForm next={nextPath ?? null} />

        <p className="mt-4 text-[0.7rem] leading-relaxed text-muted">
          A name-only profile is a guest profile, not a verified account: it is stored on this browser and does not
          prove who you are. Signing in with Google later links the same profile, so nothing is lost.
        </p>

        <details className="mt-5 border-t border-line pt-4">
          <summary className="cursor-pointer text-xs font-medium text-muted hover:text-ink">
            Admin or contributor email sign-in
          </summary>
          <div className="mt-3">
            <AuthForm mode="login" nextPath={nextPath} />
          </div>
        </details>

        <p className="mt-4 text-center text-[0.7rem] text-muted">
          <Link href="/privacy" className="hover:text-primary">
            Privacy
          </Link>{" "}
          ·{" "}
          <Link href="/learners" className="hover:text-primary">
            Our Learners
          </Link>
        </p>
      </div>
    </div>
  );
}
