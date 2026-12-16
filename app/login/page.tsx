import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Bird, Bookmark, GraduationCap, NotebookPen, ShieldCheck } from "lucide-react";

import AuthForm from "@/components/auth-form";
import GoogleSignIn from "@/components/google-signin";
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

const BENEFITS = [
  { icon: NotebookPen, title: "Read every PDF with Parrot AI", copy: "Page-aware explanations, quizzes and revision notes beside the document." },
  { icon: Bookmark, title: "Keep your study list in one place", copy: "Bookmarks, downloads and recent subjects stay on the same profile." },
  { icon: GraduationCap, title: "Add your university", copy: "A small tag on your profile; you can change it or hide your name anytime." },
];

export default async function LoginPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const nextPath = first(params.next);
  const errorKey = first(params.error);
  const user = await getCurrentUser();
  if (user) redirect(user.role === "admin" ? "/admin" : "/my-learning");

  return (
    <div className="relative overflow-hidden">
      <div className="bg-grid-paper pointer-events-none absolute inset-0 opacity-50 [mask-image:linear-gradient(to_bottom,black,transparent_80%)]" />
      <div className="container-page relative grid items-center gap-10 py-10 sm:py-14 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14 lg:py-16">
        <div>
          <p className="eyebrow">OKNotes account</p>
          <h1 className="mt-3 max-w-xl text-[2.1rem] leading-[1.08] sm:text-[2.75rem]">
            One account for your whole semester.
          </h1>
          <p className="mt-4 max-w-md text-[0.95rem] leading-relaxed text-muted">
            Sign in with Google and your display name joins the OKNotes Learners community. Bookmarks, downloads and
            Parrot AI history stay attached to the same profile.
          </p>

          <ul className="mt-7 space-y-3">
            {BENEFITS.map((item) => (
              <li key={item.title} className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-mint text-primary">
                  <item.icon size={17} />
                </span>
                <div>
                  <p className="text-sm font-semibold">{item.title}</p>
                  <p className="mt-0.5 text-[0.8rem] leading-relaxed text-muted">{item.copy}</p>
                </div>
              </li>
            ))}
          </ul>

          <p className="mt-6 inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-[0.72rem] text-muted">
            <ShieldCheck size={14} className="text-primary" /> Browsing and downloading never need an account.
          </p>
        </div>

        <div className="relative">
          <div className="card overflow-hidden shadow-[var(--shadow-lg)]">
            <div className="h-1 w-full bg-gradient-to-r from-primary via-accent to-primary/60" aria-hidden="true" />
            <div className="p-6 sm:p-8">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-mint text-primary">
                  <Bird size={17} />
                </span>
                <div>
                  <h2 className="font-display text-xl leading-tight">Log in or create your profile</h2>
                  <p className="text-[0.72rem] text-muted">Free, and takes one tap with Google.</p>
                </div>
              </div>

              {errorKey && ERRORS[errorKey] && (
                <p
                  className="mt-5 rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs text-danger"
                  role="alert"
                >
                  {ERRORS[errorKey]}
                </p>
              )}

              <div className="mt-5">
                <GoogleSignIn next={nextPath} configured={googleConfig().configured} />
              </div>

              <div className="my-5 flex items-center gap-3 text-[0.66rem] font-semibold uppercase tracking-[0.12em] text-muted">
                <span className="h-px flex-1 bg-line" aria-hidden="true" />
                Admin or contributor
                <span className="h-px flex-1 bg-line" aria-hidden="true" />
              </div>

              <details className="group">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between rounded-xl border border-line bg-paper px-3.5 text-xs font-medium text-ink-soft transition hover:border-primary/35 hover:text-ink">
                  Sign in with email and password
                  <span className="text-muted transition group-open:rotate-45" aria-hidden="true">
                    +
                  </span>
                </summary>
                <div className="mt-3 rounded-xl border border-line bg-surface p-4">
                  <AuthForm mode="login" nextPath={nextPath} />
                </div>
              </details>

              <p className="mt-5 text-center text-[0.7rem] text-muted">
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
        </div>
      </div>
    </div>
  );
}
