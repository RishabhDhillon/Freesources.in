import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import SendForm from "@/components/send-form";
import { getCurrentUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { getLearner } from "@/lib/learners";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Send to OKNotes",
  description:
    "Send a PDF, scan or course document to OKNotes. It is validated, deduplicated and filed under the right AKTU subject and unit.",
  alternates: { canonical: "/send" },
};

export default async function SendPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/send");
  const profile = await getLearner(user.id);

  const [subjects, categories] = await Promise.all([
    all<{ id: string; name: string; code: string | null; semester: number }>(
      `SELECT s.id, s.name, s.code, s.semester
         FROM subjects s JOIN universities u ON u.id = s.university_id
        WHERE u.slug = 'aktu' AND s.status = 'published' AND s.is_sample = 0
        ORDER BY s.semester, s.name`,
    ),
    all<{ slug: string; name: string }>(
      "SELECT slug, name FROM categories ORDER BY sort_order",
    ),
  ]);

  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <p className="eyebrow">Send to OKNotes</p>
      <h1 className="mt-2 text-3xl font-semibold">Add a document to the library</h1>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
        Upload a course PDF, scan or textbook chapter. OKNotes reads the document itself — its printed paper code,
        subject, unit and type, with OCR for scans — shows you the destination it detected, refuses duplicates, and
        files it where you confirm. Nothing is published if the file looks personal or if the document contradicts the
        subject you choose.
      </p>

      {!profile && (
        <p className="mt-4 rounded-xl border border-line bg-surface px-4 py-3 text-xs text-muted">
          Your account has no learner profile yet. You can still send a document, but it will not be credited.
        </p>
      )}

      <SendForm subjects={subjects} categories={categories} />

      <div className="mt-8 grid gap-3 text-[0.75rem] leading-relaxed text-muted sm:grid-cols-2">
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="font-medium text-ink">What happens to the file</p>
          <p className="mt-1">
            It is read (text layer, or page OCR for a scan), losslessly optimised when that makes it smaller, hashed
            for duplicate detection, stored in the OKNotes file bucket, registered in the catalogue and verified
            through the same query students use. Every attempt is logged.
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="font-medium text-ink">What is never published</p>
          <p className="mt-1">
            Private documents, password-protected PDFs, unreadable files and any document whose printed paper code
            contradicts the subject you selected. Chat attachments are never published at all.
          </p>
        </div>
      </div>

      <p className="mt-5 text-[0.7rem] text-muted">
        Prefer the classic form?{" "}
        <Link href="/contribute" className="text-primary hover:underline">
          Contribute resources
        </Link>{" "}
        goes through review instead.
      </p>
    </div>
  );
}
