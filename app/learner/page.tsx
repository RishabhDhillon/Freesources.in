import type { Metadata } from "next";
import { redirect } from "next/navigation";

import LearnerNameForm from "@/components/learner-name-form";
import { getCurrentUser } from "@/lib/auth";
import { getLearner } from "@/lib/learners";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Continue to your PDF",
  description: "Tell OKNotes what to call you, then continue to the document you opened.",
  robots: { index: false, follow: false },
};

/**
 * Fallback for a file URL opened directly (a shared link, a new tab, a bookmark).
 * The server sends the student here when there is no session, and the form
 * returns them to the exact file they asked for.
 */
export default async function LearnerPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const user = await getCurrentUser();
  if (user) {
    const profile = await getLearner(user.id);
    if (profile && next && /^\/(api\/(preview|download)\/|subjects\/|resource\/)/.test(next)) {
      redirect(next);
    }
  }

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col justify-center px-4 py-16">
      <h1 className="text-2xl font-semibold">What should we call you?</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        One name is all we ask. It keeps your downloads, bookmarks and Parrot chats together on this device.
      </p>
      <LearnerNameForm next={next && next.startsWith("/") ? next : null} />
    </div>
  );
}
