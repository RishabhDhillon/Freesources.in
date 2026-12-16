import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock3,
  FileText,
  FileUp,
  ListChecks,
  NotebookPen,
  Upload,
  UserRound,
} from "lucide-react";

import LogoutButton from "@/components/logout-button";
import UniversityTag from "@/components/university-tag";
import { all } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { getLearner } from "@/lib/learners";

export const metadata: Metadata = {
  title: "My dashboard",
  description: "Track your contributions and account.",
  robots: { index: false, follow: false },
};

type ContributionRow = {
  id: string;
  publicId: string;
  title: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  reviewNotes: string | null;
  reviewedAt: string | null;
  universityShort: string;
  resourceSlug: string | null;
  fileName: string;
};

const STATUS_LABEL: Record<string, string> = {
  pending: "In review",
  approved: "Published",
  rejected: "Needs changes",
};

const STATUS_CLASS: Record<string, string> = {
  pending: "status-pill status-pending",
  approved: "status-pill status-approved",
  rejected: "status-pill status-rejected",
};

const QUICK_ACTIONS = [
  { href: "/contribute", label: "Upload resources", hint: "Share a PDF", icon: Upload },
  { href: "/pyqs", label: "Explore PYQs", hint: "Past papers", icon: ListChecks },
  { href: "/notes", label: "Browse notes", hint: "Unit-wise notes", icon: NotebookPen },
  { href: "/syllabus", label: "Explore syllabus", hint: "Scheme & topics", icon: BookOpen },
];

export default async function DashboardPage() {
  const user = await requireUser();
  const profile = await getLearner(user.id);

  const contributions = await all<ContributionRow>(
    `SELECT c.id, c.public_id AS publicId, c.title, c.status, c.created_at AS createdAt,
            c.review_notes AS reviewNotes, c.reviewed_at AS reviewedAt, c.file_name AS fileName,
            u.short_name AS universityShort, r.slug AS resourceSlug
       FROM contributions c
       JOIN universities u ON u.id = c.university_id
       LEFT JOIN resources r ON r.id = c.resource_id
      WHERE c.user_id = ? OR c.email = ?
      ORDER BY c.created_at DESC LIMIT 50`,
    [user.id, user.email],
  );

  const pending = contributions.filter((c) => c.status === "pending").length;
  const approved = contributions.filter((c) => c.status === "approved").length;
  const initial = (profile?.displayName ?? user.name).slice(0, 1).toUpperCase();

  const stats = [
    { label: "Submissions", value: contributions.length, icon: FileText, note: "All time" },
    { label: "Awaiting review", value: pending, icon: Clock3, note: "In the queue" },
    { label: "Published", value: approved, icon: CheckCircle2, note: "Live in the library" },
  ];

  return (
    <div className="container-page py-8 sm:py-10">
      <div className="max-w-5xl">
        {/* Welcome header */}
        <section className="relative overflow-hidden rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-sm)] sm:p-7">
          <div className="bg-grid-paper pointer-events-none absolute inset-0 opacity-50 [mask-image:linear-gradient(to_left,black,transparent_70%)]" />
          <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-forest font-display text-xl font-semibold text-forest-ink shadow-sm">
                {initial}
              </span>
              <div className="min-w-0">
                <p className="eyebrow eyebrow-plain">Your workspace</p>
                <h1 className="mt-1 text-[1.8rem] leading-tight sm:text-[2.1rem]">
                  Hello, {user.name.split(" ")[0]}
                </h1>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
                  {profile?.universityShort && (
                    <UniversityTag shortName={profile.universityShort} name={profile.universityName} size="md" />
                  )}
                  <span className="truncate">{user.email}</span>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link href="/contribute" className="btn btn-primary btn-sm">
                <Upload size={14} /> Contribute
              </Link>
              <Link href="/profile" className="btn btn-secondary btn-sm">
                <UserRound size={14} /> Profile
              </Link>
              <LogoutButton />
            </div>
          </div>
        </section>

        {/* Overview cards */}
        <section aria-label="Overview" className="mt-4 grid gap-3 sm:grid-cols-3">
          {stats.map((stat) => (
            <div key={stat.label} className="card flex items-start justify-between gap-3 p-5">
              <div>
                <p className="text-[0.68rem] font-semibold uppercase tracking-[0.12em] text-muted">
                  {stat.label}
                </p>
                <p className="mt-1.5 font-display text-[2rem] leading-none">{stat.value}</p>
                <p className="mt-1.5 text-[0.7rem] text-muted">{stat.note}</p>
              </div>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-mint text-primary">
                <stat.icon size={18} />
              </span>
            </div>
          ))}
        </section>

        {/* Quick actions */}
        <section aria-label="Quick actions" className="mt-6">
          <h2 className="text-lg">Quick actions</h2>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {QUICK_ACTIONS.map((action) => (
              <Link
                key={action.href}
                href={action.href}
                className="card card-hover group flex flex-col gap-3 p-4"
              >
                <div className="flex items-start justify-between">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-mint text-primary transition group-hover:bg-primary group-hover:text-on-primary">
                    <action.icon size={18} />
                  </span>
                  <ArrowRight
                    size={15}
                    className="mt-1 text-muted transition group-hover:translate-x-0.5 group-hover:text-primary"
                  />
                </div>
                <div>
                  <p className="text-sm font-semibold leading-snug">{action.label}</p>
                  <p className="mt-0.5 text-[0.7rem] text-muted">{action.hint}</p>
                </div>
              </Link>
            ))}
          </div>
        </section>

        {/* Contributions */}
        <section className="mt-8" aria-label="Your contributions">
          <div className="flex items-end justify-between gap-3">
            <div>
              <h2 className="text-xl">Your contributions</h2>
              <p className="mt-1 text-sm text-muted">
                {contributions.length === 0
                  ? "Files you submit will show their review status here."
                  : `Latest ${contributions.length} submission${contributions.length === 1 ? "" : "s"}.`}
              </p>
            </div>
            <span className="shrink-0 whitespace-nowrap text-xs text-muted">Latest 50</span>
          </div>

          {contributions.length === 0 ? (
            <div className="card relative mt-4 flex flex-col items-center overflow-hidden px-6 py-14 text-center">
              <div className="bg-grid-paper pointer-events-none absolute inset-0 opacity-40 [mask-image:radial-gradient(circle_at_center,black,transparent_70%)]" />
              <span className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-mint text-primary">
                <FileUp size={24} />
              </span>
              <h3 className="relative mt-4 font-display text-xl">No submissions yet</h3>
              <p className="relative mt-2 max-w-sm text-sm leading-relaxed text-muted">
                Upload a paper, notes or syllabus from your course. You will see its review status and any reviewer
                notes right here.
              </p>
              <Link href="/contribute" className="btn btn-primary btn-sm relative mt-5">
                <Upload size={14} /> Contribute your first file
              </Link>
              <p className="relative mt-3 text-[0.7rem] text-muted">
                Every file is reviewed by an admin before it goes live.
              </p>
            </div>
          ) : (
            <ul className="mt-4 space-y-3">
              {contributions.map((item) => (
                <li key={item.id} className="card p-4 sm:p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-[1.05rem] leading-snug">{item.title}</h3>
                        <span className={STATUS_CLASS[item.status] ?? STATUS_CLASS.pending}>
                          {STATUS_LABEL[item.status] ?? item.status}
                        </span>
                      </div>
                      <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[0.74rem] text-muted">
                        <div className="inline-flex items-center gap-1.5">
                          <FileText size={12} />
                          <dt className="sr-only">File</dt>
                          <dd className="max-w-[16rem] truncate">{item.fileName}</dd>
                        </div>
                        <div className="inline-flex items-center gap-1.5">
                          <dt className="sr-only">University</dt>
                          <dd>{item.universityShort}</dd>
                        </div>
                        <div>
                          <dt className="sr-only">Submitted</dt>
                          <dd>Submitted {formatDate(item.createdAt)}</dd>
                        </div>
                        <div>
                          <dt className="sr-only">Reference</dt>
                          <dd className="font-mono text-[0.7rem]">{item.publicId}</dd>
                        </div>
                      </dl>
                      {item.reviewNotes && (
                        <p className="mt-3 rounded-xl border border-line bg-paper px-3 py-2 text-[0.76rem] leading-relaxed text-ink-soft">
                          <span className="font-semibold">Reviewer note:</span> {item.reviewNotes}
                        </p>
                      )}
                    </div>
                    {item.status === "approved" && item.resourceSlug && (
                      <Link
                        href={`/resource/${item.resourceSlug}`}
                        className="btn btn-secondary btn-sm shrink-0 self-start"
                      >
                        View published resource <ArrowRight size={13} />
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className="mt-8 text-xs text-muted">
          Need to update a submission?{" "}
          <Link href="/support?category=general-enquiry" className="font-medium text-primary hover:underline">
            Open a support ticket
          </Link>{" "}
          with the reference ID.
        </p>
      </div>
    </div>
  );
}
