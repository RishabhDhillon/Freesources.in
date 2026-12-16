"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

const LINKS = [
  { href: "/my-learning", label: "My Learning" },
  { href: "/my-learning#bookmarks", label: "Bookmarks" },
  { href: "/my-learning#usage", label: "AI usage" },
  { href: "/learners", label: "Our Learners" },
  { href: "/profile", label: "Profile" },
];

export default function AccountMenu({ name, role }: { name: string; role: "student" | "admin" }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex h-9 items-center gap-1.5 rounded-[0.65rem] border border-line-strong bg-surface px-2 py-1.5 text-xs font-semibold text-ink shadow-sm transition hover:border-primary/40"
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-mint text-[0.68rem] font-bold text-primary">
          {name.slice(0, 1).toUpperCase()}
        </span>
        <span className="hidden max-w-[8rem] truncate sm:inline">{name}</span>
        <ChevronDown size={13} className={`text-muted transition ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-56 overflow-hidden rounded-xl border border-line bg-surface p-1.5 shadow-xl"
        >
          <p className="px-3 pb-1.5 pt-1 text-[0.64rem] font-semibold uppercase tracking-[0.12em] text-muted">
            {role === "admin" ? "Admin account" : "Student account"}
          </p>
          {role === "admin" && (
            <Link
              href="/admin"
              role="menuitem"
              className="block rounded-lg px-3 py-2 text-xs font-semibold text-primary hover:bg-surface-2"
            >
              Admin dashboard
            </Link>
          )}
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              role="menuitem"
              className="block rounded-lg px-3 py-2 text-xs text-ink-soft hover:bg-surface-2 hover:text-ink"
            >
              {link.label}
            </Link>
          ))}
          <form action="/api/auth/logout" method="post" className="mt-1 border-t border-line pt-1">
            <button
              type="submit"
              role="menuitem"
              className="w-full rounded-lg px-3 py-2 text-left text-xs text-muted hover:bg-surface-2 hover:text-danger"
            >
              Log out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
