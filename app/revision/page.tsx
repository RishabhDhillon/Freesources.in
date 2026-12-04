import Link from "next/link";
import { BookOpen, FileText, Zap } from "lucide-react";

import { listSubjects } from "@/lib/queries";

export const metadata = { title: "Last-Minute Revision — OKNotes" };

export default async function RevisionCentrePage() {
  const subjects = await listSubjects({ university: "aktu", programme: "b-tech", branch: "aktu-btech-cse", semester: "3" });
  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex items-center gap-2">
        <Zap size={20} className="text-primary" />
        <h1 className="text-3xl font-semibold">Last-Minute Revision</h1>
      </div>
      <p className="mt-2 text-sm text-muted">
        Compact one-page notes and formula sheets for AKTU B.Tech CSE Semester 3. Separate from the main resource library.
      </p>
      <div className="mt-8 grid gap-3 sm:grid-cols-2">
        {subjects.map((s) => (
          <Link
            key={s.id}
            href={`/subjects/${s.slug}`}
            className="card card-hover flex items-center justify-between gap-3 p-4"
          >
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-mint text-primary">
                <BookOpen size={16} />
              </span>
              <div>
                <p className="text-sm font-medium">{s.name}</p>
                <p className="text-[0.7rem] text-muted">{s.code ?? ""} · Semester {s.semester}</p>
              </div>
            </div>
            <FileText size={15} className="text-muted" />
          </Link>
        ))}
      </div>
      <p className="mt-8 text-xs text-muted">
        Use Parrot AI to generate a one-page revision sheet or formula sheet for any unit. Open Parrot AI and ask: "Create a one-page revision sheet for Data Structures Unit 3".
      </p>
    </div>
  );
}