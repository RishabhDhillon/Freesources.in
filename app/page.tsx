import Link from "next/link";
import { BookOpen, FileText, GraduationCap, Layers, Search } from "lucide-react";

import SearchBar from "@/components/search-bar";
import UniversityCard from "@/components/university-card";
import { getHomeData, getSiteSetting, getUniversityTopSubjects } from "@/lib/queries";
import { SITE } from "@/lib/site";

export const metadata = {
  title: "OKNotes.in — Previous Year Papers, Notes & Syllabus for Indian Universities",
  description:
    "Find previous year question papers, handwritten notes, syllabus and practical files by university, course, semester and subject. Free, organised and student-run.",
  alternates: { canonical: "/" },
};

const QUICK_LINKS = [
  { label: "Previous papers", href: "/pyqs", icon: FileText },
  { label: "Notes", href: "/notes", icon: BookOpen },
  { label: "Syllabus", href: "/syllabus", icon: Layers },
  { label: "Practicals", href: "/resources?group=practical", icon: GraduationCap },
  { label: "Everything", href: "/resources", icon: Search },
];

// The home page is the shop window: AKTU first, IGNOU second, then the rest.
const UNIVERSITY_ORDER = ["aktu", "ignou", "dtu", "ccsu"];

function orderUniversities<T extends { slug: string }>(universities: T[]): T[] {
  const rank = (slug: string) => {
    const index = UNIVERSITY_ORDER.indexOf(slug);
    return index === -1 ? UNIVERSITY_ORDER.length : index;
  };
  // Array.prototype.sort is stable, so unlisted universities keep the
  // featured-then-name order that the query returns.
  return [...universities].sort((a, b) => rank(a.slug) - rank(b.slug));
}

export default async function HomePage() {
  const data = await getHomeData();
  const headline = await getSiteSetting("home_headline", SITE.domain);
  const subhead = await getSiteSetting(
    "home_subhead",
    "PYQs, Notes, syllabus, etc.",
  );
  const universities = orderUniversities(data.featured);
  const ignouSubjects = await getUniversityTopSubjects("ignou", 5);

  return (
    <>
      <section className="border-b border-line">
        <div className="mx-auto max-w-4xl px-4 py-16 text-center sm:px-6 sm:py-20">
          <p className="eyebrow">Free · Student-run</p>
          <h1 className="mx-auto mt-4 max-w-3xl text-[2.3rem] leading-[1.1] tracking-tight sm:text-[3.1rem]">
            {headline}
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-[0.95rem] leading-relaxed text-muted">{subhead}</p>

          <div className="mx-auto mt-7 max-w-2xl text-left">
            <SearchBar variant="hero" />
          </div>

          <div className="mt-6 grid grid-cols-2 gap-3 text-left sm:grid-cols-3 lg:grid-cols-5">
            {QUICK_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-4 py-3 text-sm transition hover:border-primary/40 hover:bg-mint/40"
              >
                <link.icon size={16} className="shrink-0 text-primary" />
                <span className="font-medium">{link.label}</span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="flex items-end justify-between gap-3">
          <h2 className="text-xl">Universities</h2>
          <Link href="/universities" className="text-xs font-medium text-primary hover:underline">
            All universities
          </Link>
        </div>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {universities.map((university) => (
            <UniversityCard
              key={university.slug}
              university={university}
              subjects={university.slug === "ignou" ? ignouSubjects : undefined}
            />
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-4xl px-4 pb-16 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-mint/60 px-6 py-5">
          <div>
            <p className="text-sm font-medium">Have a paper or notes to share?</p>
            <p className="mt-0.5 text-xs text-muted">Every file is reviewed before it goes live.</p>
          </div>
          <Link href="/contribute" className="btn btn-primary btn-sm">
            Contribute
          </Link>
        </div>
      </section>
    </>
  );
}
