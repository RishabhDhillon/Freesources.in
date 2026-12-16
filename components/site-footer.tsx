import Link from "next/link";
import { ArrowRight, Mail } from "lucide-react";

import { SITE } from "@/lib/site";

import { BrandMark } from "./brand";

const COLUMNS = [
  {
    title: "Explore",
    links: [
      { href: "/universities", label: "Universities" },
      { href: "/resources", label: "All resources" },
      { href: "/pyqs", label: "Previous year papers" },
      { href: "/notes", label: "Notes" },
      { href: "/syllabus", label: "Syllabus" },
      { href: "/revision", label: "Revision sheets" },
    ],
  },
  {
    title: "Participate",
    links: [
      { href: "/contribute", label: "Contribute resources" },
      { href: "/send", label: "Send to OKNotes" },
      { href: "/request", label: "Request a resource" },
      { href: "/community", label: "Community" },
      { href: "/learners", label: "Our learners" },
      { href: "/my-learning", label: "My learning" },
      { href: "/support", label: "Report / support" },
      { href: "/faq", label: "FAQ" },
    ],
  },
  {
    title: "OKNotes",
    links: [
      { href: "/about", label: "About us" },
      { href: "/contact", label: "Contact" },
      { href: "/privacy", label: "Privacy policy" },
      { href: "/terms", label: "Terms & conditions" },
      { href: "/disclaimer", label: "Disclaimer" },
      { href: "/admin", label: "Admin portal" },
    ],
  },
];

export default function SiteFooter() {
  return (
    <footer className="mt-16 border-t border-line bg-surface pb-[calc(5.25rem+env(safe-area-inset-bottom))] lg:pb-0">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="panel-forest relative overflow-hidden p-6 sm:p-8">
          <div
            className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full border border-white/10"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute -right-4 -top-8 h-36 w-36 rounded-full border border-white/10"
            aria-hidden="true"
          />
          <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-xl">
              <p className="text-[0.68rem] font-bold uppercase tracking-[0.16em] text-forest-muted">
                Give one, take one
              </p>
              <h2 className="mt-2 text-xl leading-snug sm:text-2xl">
                Have a paper or notes from your course?
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-forest-muted">
                Upload it once. An admin reviews it, and it stays useful for every student who takes that subject after you.
              </p>
            </div>
            <Link href="/contribute" className="btn btn-light shrink-0 self-start sm:self-auto">
              Contribute a resource <ArrowRight size={15} />
            </Link>
          </div>
        </div>

        <div className="mt-12 grid gap-9 md:grid-cols-[1.35fr_repeat(3,minmax(0,1fr))]">
          <div className="max-w-xs">
            <div className="flex items-center gap-2.5">
              <BrandMark className="h-9 w-9" />
              <span className="font-display text-lg font-semibold">
                OKNotes<span className="text-accent">.in</span>
              </span>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted">
              A free, student-run academic library for Indian universities. Papers, notes, syllabus and revision material,
              filed by course and subject.
            </p>
            <a
              href={`mailto:${SITE.email}`}
              className="mt-4 inline-flex items-center gap-2 text-xs font-medium text-ink-soft transition hover:text-primary"
            >
              <Mail size={14} /> {SITE.email}
            </a>
          </div>

          {COLUMNS.map((column) => (
            <div key={column.title}>
              <h3 className="text-[0.68rem] font-bold uppercase tracking-[0.14em] text-muted">{column.title}</h3>
              <ul className="mt-3 space-y-1">
                {column.links.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="inline-flex py-1 text-sm text-ink-soft transition hover:text-primary"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-10 flex flex-col gap-2 border-t border-line pt-6 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {new Date().getFullYear()} {SITE.domain}. Built by students, for students.
          </p>
          <p>No paywall. Sample files are always labelled.</p>
        </div>
      </div>
    </footer>
  );
}
