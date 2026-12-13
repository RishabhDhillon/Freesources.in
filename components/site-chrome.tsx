"use client";

import { usePathname } from "next/navigation";

import LearnerGate from "./learner-gate";
import ParrotAI from "./parrot-ai";

/**
 * Admin pages have their own shell. The public chrome is rendered on the
 * server and passed in, so client navigation can hide it without importing
 * server-only components into this bundle.
 */
export default function SiteChrome({
  header,
  footer,
  children,
}: {
  header: React.ReactNode;
  footer: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isAdmin = pathname === "/admin" || pathname.startsWith("/admin/");
  // The PDF reader supplies its own page-aware Parrot panel. Rendering the
  // site-wide assistant on top of it stacked two chat surfaces over the
  // document on a phone, so the reader keeps the only one.
  const isReader = pathname === "/read" || pathname.startsWith("/read/");

  if (isAdmin) {
    return (
      <main id="main" className="min-h-screen">
        {children}
      </main>
    );
  }

  // The reader is a workspace: the document and Parrot fill the whole screen,
  // so the site header, footer and the site-wide assistant stay out of it.
  if (isReader) {
    return (
      <>
        <main id="main" className="h-dvh w-full overflow-hidden">
          {children}
        </main>
        <LearnerGate />
      </>
    );
  }

  return (
    <>
      {header}
      <main id="main" className="min-h-[60vh]">
        {children}
      </main>
      {footer}
      {!isReader && <ParrotAI />}
      <LearnerGate />
    </>
  );
}
