"use client";

import {
  BookOpen,
  Bird,
  FileClock,
  GraduationCap,
  Home,
  LayoutGrid,
  LibraryBig,
  LogIn,
  Menu,
  NotebookPen,
  PenLine,
  Search,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { SITE } from "@/lib/site";

import SearchBar from "./search-bar";

type NavUser = { name: string; role: "student" | "admin" } | null;

const TABS = [
  { href: "/", label: "Home", icon: Home },
  { href: "/resources", label: "Explore", icon: LibraryBig },
  { href: "/pyqs", label: "PYQs", icon: FileClock },
  { href: "/notes", label: "Notes", icon: NotebookPen },
];

const SECTIONS: { title: string; links: { href: string; label: string; icon: typeof Home }[] }[] = [
  {
    title: "Library",
    links: [
      { href: "/universities", label: "Universities", icon: GraduationCap },
      { href: "/resources", label: "All resources", icon: LayoutGrid },
      { href: "/syllabus", label: "Syllabus", icon: BookOpen },
      { href: "/revision", label: "Revision sheets", icon: FileClock },
      { href: "/search", label: "Search the library", icon: Search },
    ],
  },
  {
    title: "Take part",
    links: [
      { href: "/contribute", label: "Contribute a resource", icon: Upload },
      { href: "/send", label: "Send to OKNotes", icon: PenLine },
      { href: "/request", label: "Request a resource", icon: Search },
      { href: "/community", label: "Community", icon: UserRound },
      { href: "/learners", label: "Our learners", icon: GraduationCap },
      { href: "/support", label: "Support", icon: Bird },
    ],
  },
];

export default function MobileNav({ user }: { user: NavUser }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <>
      {/* Bottom tab bar: touch-first navigation for phones */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-10px_30px_-24px_rgba(10,40,30,0.5)] backdrop-blur-xl lg:hidden"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5 px-1">
          {TABS.map((tab) => {
            const active = isActive(tab.href);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className="flex min-h-[3.7rem] flex-col items-center justify-center gap-0.5 px-1 py-2 text-[0.66rem] font-medium"
              >
                <span
                  className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                    active ? "bg-mint text-primary" : "text-muted"
                  }`}
                >
                  <tab.icon size={18} strokeWidth={active ? 2.2 : 1.8} />
                </span>
                <span className={active ? "text-primary" : "text-muted"}>{tab.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-expanded={open}
            aria-haspopup="dialog"
            aria-label="Open menu"
            className="flex min-h-[3.7rem] flex-col items-center justify-center gap-0.5 px-1 py-2 text-[0.66rem] font-medium"
          >
            <span className="flex h-7 w-12 items-center justify-center rounded-full text-muted">
              <Menu size={18} strokeWidth={1.8} />
            </span>
            <span className="text-muted">More</span>
          </button>
        </div>
      </nav>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Site menu">
          <button
            type="button"
            aria-label="Close menu"
            className="absolute inset-0 bg-ink/45 backdrop-blur-sm"
            onClick={() => setOpen(false)}
          />
          <div className="sheet-in absolute inset-x-0 bottom-0 flex max-h-[90dvh] flex-col overflow-y-auto rounded-t-3xl border-t border-line bg-paper px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-3 shadow-2xl">
            <div className="mx-auto h-1.5 w-10 rounded-full bg-line-strong" aria-hidden="true" />
            <div className="mt-3 flex items-center justify-between">
              <span className="font-display text-lg font-semibold">
                {SITE.domain}
                <span className="text-[0.68rem] font-medium uppercase tracking-[0.14em] text-muted"> · Menu</span>
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="icon-btn"
                aria-label="Close menu"
              >
                <X size={19} />
              </button>
            </div>

            <div className="mt-4">
              <SearchBar variant="compact" placeholder="Search subject, code or university..." />
            </div>

            {SECTIONS.map((section) => (
              <div key={section.title} className="mt-5">
                <p className="px-1 text-[0.66rem] font-bold uppercase tracking-[0.14em] text-muted">
                  {section.title}
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {section.links.map((link) => (
                    <Link
                      key={link.href}
                      href={link.href}
                      className={`flex min-h-[3rem] items-center gap-2.5 rounded-xl border px-3 py-2.5 text-[0.82rem] font-medium transition ${
                        isActive(link.href)
                          ? "border-primary/35 bg-mint text-primary"
                          : "border-line bg-surface text-ink"
                      }`}
                    >
                      <link.icon size={16} className="shrink-0" />
                      {link.label}
                    </Link>
                  ))}
                </div>
              </div>
            ))}

            <div className="mt-6 flex flex-col gap-2 border-t border-line pt-5">
              <Link href="/contribute" className="btn btn-primary w-full">
                <Upload size={15} /> Contribute resources
              </Link>
              {user ? (
                <>
                  <p className="mt-1 px-1 text-[0.68rem] text-muted">Signed in as {user.name}</p>
                  {user.role === "admin" && (
                    <Link href="/admin" className="btn btn-secondary w-full">
                      Admin dashboard
                    </Link>
                  )}
                  <Link href="/my-learning" className="btn btn-secondary w-full">
                    <BookOpen size={15} /> My learning
                  </Link>
                  <Link href="/dashboard" className="btn btn-secondary w-full">
                    Dashboard
                  </Link>
                  <Link href="/profile" className="btn btn-secondary w-full">
                    Profile
                  </Link>
                  <form action="/api/auth/logout" method="post">
                    <button className="btn btn-ghost w-full" type="submit">
                      Log out
                    </button>
                  </form>
                </>
              ) : (
                <Link href="/login" className="btn btn-secondary w-full">
                  <LogIn size={15} /> Log in
                </Link>
              )}
            </div>

            <p className="pt-5 text-center text-xs text-muted">
              Free for every student. Files are reviewed before publishing.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
