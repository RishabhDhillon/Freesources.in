import Link from "next/link";
import { CheckCircle2 } from "lucide-react";

import { SITE } from "@/lib/site";

import { BrandMark } from "./brand";

export default function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="container-page grid max-w-6xl gap-8 py-10 sm:py-14 lg:grid-cols-2 lg:items-center lg:gap-12 lg:py-20">
      <div className="hidden rounded-2xl border border-line bg-mint/80 p-9 lg:block">
        <div className="flex items-center gap-2.5">
          <BrandMark className="h-10 w-10" />
          <span className="font-display text-lg font-semibold">{SITE.domain}</span>
        </div>
        <h2 className="mt-8 max-w-sm text-3xl leading-tight">An account is only for contributing.</h2>
        <p className="mt-3 max-w-sm text-sm leading-relaxed text-muted">
          Browsing, previewing and downloading stay free and open. Sign in only when you want to upload files, track
          their review or keep a Parrot AI study profile.
        </p>
        <ul className="mt-6 space-y-2.5 text-sm text-ink-soft">
          {[
            "Contribute papers, notes and syllabus",
            "Track every submission in your dashboard",
            "Keep bookmarks and AI history on one profile",
          ].map((item) => (
            <li key={item} className="flex items-start gap-2">
              <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-primary" />
              {item}
            </li>
          ))}
        </ul>
      </div>

      <div className="card p-6 shadow-[var(--shadow-lg)] sm:p-8">
        <p className="eyebrow">OKNotes account</p>
        <h1 className="mt-2 text-[1.9rem] leading-tight sm:text-[2.1rem]">{title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">{subtitle}</p>
        <div className="mt-6">{children}</div>
        {footer && <div className="mt-5 border-t border-line pt-4 text-[0.7rem] leading-relaxed text-muted">{footer}</div>}
      </div>
    </div>
  );
}
