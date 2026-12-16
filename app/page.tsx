import Link from "next/link";
import {
  ArrowRight,
  Bird,
  BookOpen,
  CheckCircle2,
  Download,
  FileClock,
  FileText,
  FlaskConical,
  GraduationCap,
  Layers,
  LibraryBig,
  ListChecks,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Upload,
  ZoomIn,
} from "lucide-react";

import SearchBar from "@/components/search-bar";
import SectionHeading from "@/components/section-heading";
import UniversityCard from "@/components/university-card";
import { getHomePage } from "@/lib/queries";
import { SITE } from "@/lib/site";

export const metadata = {
  title: "OKNotes.in — Previous Year Papers, Notes & Syllabus for Indian Universities",
  description:
    "Find previous year question papers, handwritten notes, syllabus and practical files by university, course, semester and subject. Free, organised and student-run.",
  alternates: { canonical: "/" },
};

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

const DEFAULT_HEADLINE = "Everything your semester needs. In one place.";
const DEFAULT_SUBHEAD =
  "Previous year papers, notes, syllabus and practical files for your university — organised by course, semester and subject, with Parrot AI beside every page.";

/** A composed preview of the OKNotes study workspace. Decorative, not live data. */
function WorkspacePreview() {
  return (
    <div className="relative mx-auto w-full max-w-[34rem] select-none" aria-hidden="true">
      <div className="absolute inset-8 rounded-[2rem] bg-mint/70 blur-2xl" />

      {/* Main reader window */}
      <div className="relative overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-lg)]">
        <div className="flex items-center justify-between gap-3 border-b border-line bg-surface-2/70 px-4 py-2.5">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-accent/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
            <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
          </div>
          <span className="rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[0.62rem] text-muted">
            BCS301 · Data Structures
          </span>
          <span className="inline-flex items-center gap-1 text-[0.62rem] text-muted">
            <ZoomIn size={11} /> 115%
          </span>
        </div>

        <div className="grid grid-cols-[1fr_auto]">
          <div className="bg-surface-2/60 p-4 sm:p-5">
            <div className="rounded-lg border border-line bg-white p-4 shadow-sm sm:p-5">
              <div className="flex items-center justify-between border-b border-[#e5e0d3] pb-2.5">
                <p className="font-display text-[0.72rem] font-semibold text-[#14211c]">
                  End Semester Examination · 2024–25
                </p>
                <span className="rounded-sm border border-[#d9d3c4] px-1.5 py-0.5 text-[0.52rem] font-semibold tracking-wide text-[#7a6a4f]">
                  PYQ
                </span>
              </div>
              <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[0.62rem] font-semibold text-[#14211c]">Q1. Define a circular queue.</p>
                  <span className="text-[0.55rem] text-[#8a8577]">5 marks</span>
                </div>
                <div className="h-1.5 w-[92%] rounded-full bg-[#ece8dc]" />
                <div className="h-1.5 w-[78%] rounded-full bg-[#ece8dc]" />
                <div className="pt-1.5">
                  <p className="text-[0.62rem] font-semibold text-[#14211c]">Q2. Explain BFS with an example.</p>
                </div>
                <div className="h-1.5 w-[88%] rounded-full bg-[#ece8dc]" />
                <div className="h-1.5 w-[64%] rounded-full bg-[#ece8dc]" />
                <div className="pt-1.5">
                  <p className="text-[0.62rem] font-semibold text-[#14211c]">Q3. Compare AVL and Red-Black trees.</p>
                </div>
                <div className="h-1.5 w-[82%] rounded-full bg-[#ece8dc]" />
                <div className="h-1.5 w-[70%] rounded-full bg-[#ece8dc]" />
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between px-1 text-[0.62rem] text-muted">
              <span>Page 4 of 12</span>
              <span className="hidden items-center gap-1 sm:inline-flex">
                <Download size={11} /> PDF · 1.2 MB
              </span>
            </div>
          </div>

          {/* Parrot side panel */}
          <div className="hidden w-[10.5rem] border-l border-line bg-surface p-3 sm:block">
            <div className="flex items-center gap-1.5">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-mint text-primary">
                <Bird size={12} />
              </span>
              <p className="text-[0.68rem] font-semibold">Parrot AI</p>
            </div>
            <div className="mt-3 rounded-lg rounded-tl-sm bg-mint/70 px-2.5 py-2 text-[0.6rem] leading-relaxed text-ink-soft">
              Circular queue connects the last position back to the first. Here is a simple analogy…
            </div>
            <div className="mt-2 space-y-1.5">
              <div className="h-1.5 w-full rounded-full bg-surface-2" />
              <div className="h-1.5 w-5/6 rounded-full bg-surface-2" />
              <div className="h-1.5 w-2/3 rounded-full bg-surface-2" />
            </div>
            <div className="mt-4 flex items-center gap-1.5 rounded-lg border border-dashed border-line px-2 py-1.5 text-[0.58rem] text-muted">
              <Sparkles size={10} className="text-accent" /> Explain this page
            </div>
          </div>
        </div>
      </div>

      {/* Floating notes card */}
      <div className="animate-float absolute -bottom-8 -left-3 w-[11.5rem] rounded-xl border border-line bg-surface p-3 shadow-[var(--shadow-md)] sm:-bottom-9 sm:-left-12 sm:w-[13rem]">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1 rounded-md bg-mint px-1.5 py-0.5 text-[0.56rem] font-bold uppercase tracking-wide text-primary">
            <BookOpen size={10} /> Short notes
          </span>
          <span className="text-[0.56rem] text-muted">Sem 3</span>
        </div>
        <p className="mt-2 font-display text-[0.8rem] font-semibold leading-snug">Unit 3 — Trees & Graphs</p>
        <div className="mt-2 space-y-1.5">
          <div className="h-1.5 w-full rounded-full bg-mint" />
          <div className="h-1.5 w-4/5 rounded-full bg-mint" />
          <div className="h-1.5 w-2/3 rounded-full bg-mint" />
        </div>
        <div className="mt-2.5 flex items-center justify-between text-[0.56rem] text-muted">
          <span>Handwritten · Unit-wise</span>
          <span className="font-semibold text-primary">Open</span>
        </div>
      </div>

      {/* Floating patch */}
      <div className="animate-float-slow absolute -top-9 right-2 hidden items-center gap-2 rounded-full border border-line bg-surface py-1.5 pl-1.5 pr-3 shadow-[var(--shadow-md)] sm:flex">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-mint text-primary">
          <CheckCircle2 size={13} />
        </span>
        <span className="text-[0.64rem] font-semibold">Reviewed before publishing</span>
      </div>
    </div>
  );
}

const DISCOVERY = [
  {
    href: "/pyqs",
    icon: FileClock,
    title: "Previous Year Questions",
    copy: "End-semester papers filed by university, branch, semester and examination session.",
    meta: "Question papers by subject",
    tone: "forest",
  },
  {
    href: "/notes",
    icon: BookOpen,
    title: "Notes",
    copy: "Handwritten, typed, unit-wise and toppers' notes, kept separate from question banks.",
    meta: "Unit-wise study material",
    tone: "mint",
  },
  {
    href: "/syllabus",
    icon: ListChecks,
    title: "Syllabus",
    copy: "Official scheme and unit-wise topic lists for each subject.",
    meta: "Scheme documents",
    tone: "plain",
  },
  {
    href: "/resources?group=practical",
    icon: FlaskConical,
    title: "Practicals",
    copy: "Lab manuals, experiment lists and practical files.",
    meta: "Lab files & manuals",
    tone: "amber",
  },
  {
    href: "/revision",
    icon: Layers,
    title: "Revision sheets",
    copy: "One-page notes, formula sheets and key-concept sheets from OKNotes.",
    meta: "Last-minute revision",
    tone: "plain",
  },
];

export default async function HomePage() {
  const data = await getHomePage();
  const rawHeadline = data.settings.home_headline?.trim();
  const rawSubhead = data.settings.home_subhead?.trim();
  // The editable settings still drive the hero. The old seed value was the
  // previous brand name, so it falls back to the new default headline.
  const headline = rawHeadline && rawHeadline !== "FreeResources.in" ? rawHeadline : DEFAULT_HEADLINE;
  const subhead = rawSubhead && rawSubhead !== "PYQs, Notes, syllabus, etc." ? rawSubhead : DEFAULT_SUBHEAD;
  const universities = orderUniversities(data.featured);
  const ignouSubjects = data.ignouSubjects;

  return (
    <>
      {/* ---------------------------------------------------------------- hero */}
      <section className="relative overflow-hidden border-b border-line">
        <div className="bg-grid-paper pointer-events-none absolute inset-0 opacity-60 [mask-image:linear-gradient(to_bottom,black,transparent_88%)]" />
        <div className="pointer-events-none absolute -left-40 top-0 h-[28rem] w-[28rem] rounded-full bg-mint/70 blur-3xl" />
        <div className="pointer-events-none absolute -right-32 bottom-0 h-[24rem] w-[24rem] rounded-full bg-accent-soft/70 blur-3xl" />

        <div className="container-page relative grid items-center gap-12 py-12 sm:py-16 lg:grid-cols-[1.05fr_0.95fr] lg:gap-10 lg:py-20">
          <div className="reveal">
            <p className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/80 px-3 py-1.5 text-[0.72rem] font-medium text-ink-soft shadow-sm backdrop-blur">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
              Free · Student-run · No account needed to browse
            </p>

            <h1 className="mt-5 max-w-2xl text-[2.35rem] leading-[1.08] tracking-tight sm:text-[3.2rem] lg:text-[3.55rem]">
              {headline}
            </h1>

            <p className="mt-4 max-w-xl text-[0.98rem] leading-relaxed text-muted sm:text-[1.05rem]">
              {subhead}
            </p>

            <div className="mt-7 max-w-xl">
              <SearchBar variant="hero" />
            </div>

            <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <Link href="/resources" className="btn btn-primary btn-lg">
                Explore resources <ArrowRight size={16} />
              </Link>
              <Link href="/universities" className="btn btn-secondary btn-lg">
                <GraduationCap size={17} /> Find your university
              </Link>
            </div>

            <ul className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.76rem] text-muted">
              <li className="inline-flex items-center gap-1.5">
                <CheckCircle2 size={14} className="text-primary" /> Free for every student
              </li>
              <li className="inline-flex items-center gap-1.5">
                <CheckCircle2 size={14} className="text-primary" /> Reviewed uploads
              </li>
              <li className="inline-flex items-center gap-1.5">
                <CheckCircle2 size={14} className="text-primary" /> Built for phones
              </li>
            </ul>
          </div>

          <div className="reveal reveal-d2 pb-6 lg:pb-4">
            <WorkspacePreview />
          </div>
        </div>
      </section>

      {/* ----------------------------------------------------------- discovery */}
      <section className="container-page py-14 sm:py-16">
        <SectionHeading
          eyebrow="Quick discovery"
          title="Go straight to what you need"
          description="Five shelves, one library. Each shelf keeps its own format, so a revision sheet never gets mixed up with a question paper."
          href="/resources"
          linkLabel="Browse all resources"
        />

        <div className="stagger mt-7 grid gap-3.5 sm:gap-4 lg:grid-cols-12">
          {/* PYQs — hero tile */}
          <Link
            href="/pyqs"
            className="panel-forest group relative flex flex-col justify-between overflow-hidden p-6 transition duration-200 hover:-translate-y-1 sm:p-7 lg:col-span-7 lg:min-h-[16rem]"
          >
            <div
              className="pointer-events-none absolute -right-8 -top-10 w-44 rotate-6 rounded-xl border border-white/15 bg-white/10 p-4 shadow-xl backdrop-blur-sm transition duration-300 group-hover:rotate-3"
              aria-hidden="true"
            >
              <div className="h-1.5 w-14 rounded-full bg-white/50" />
              <div className="mt-3 space-y-1.5">
                <div className="h-1 w-full rounded-full bg-white/25" />
                <div className="h-1 w-5/6 rounded-full bg-white/25" />
                <div className="h-1 w-2/3 rounded-full bg-white/25" />
              </div>
              <p className="mt-3 text-right font-mono text-[0.6rem] text-white/60">2024–25</p>
            </div>

            <div className="relative max-w-[70%]">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/12 text-forest-ink ring-1 ring-white/15">
                <FileClock size={20} />
              </span>
              <h3 className="mt-4 text-2xl sm:text-[1.7rem]">Previous Year Questions</h3>
              <p className="mt-2 text-sm leading-relaxed text-forest-muted">
                End-semester papers filed by university, branch, semester and examination session. Preview before you
                download.
              </p>
            </div>

            <div className="relative mt-6 flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-forest-ink">
                Browse PYQs
                <ArrowRight size={15} className="transition group-hover:translate-x-1" />
              </span>
              <span className="hidden rounded-full border border-white/15 px-2.5 py-1 text-[0.64rem] text-forest-muted sm:inline">
                Session-wise · subject-wise
              </span>
            </div>
          </Link>

          {/* Notes */}
          <Link
            href="/notes"
            className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-primary/10 bg-mint p-6 transition duration-200 hover:-translate-y-1 hover:shadow-[var(--shadow-md)] sm:p-7 lg:col-span-5 lg:min-h-[16rem]"
          >
            <div
              className="pointer-events-none absolute -bottom-8 -right-6 h-32 w-32 rounded-2xl border border-primary/10 bg-surface/50"
              aria-hidden="true"
            />
            <div className="relative">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface text-primary shadow-sm">
                <BookOpen size={20} />
              </span>
              <h3 className="mt-4 text-2xl">Notes</h3>
              <p className="mt-2 max-w-sm text-sm leading-relaxed text-ink-soft">
                Handwritten, typed and unit-wise notes, kept in their own categories so you can revise without sorting
                through papers.
              </p>
            </div>
            <span className="relative mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
              Open notes library
              <ArrowRight size={15} className="transition group-hover:translate-x-1" />
            </span>
          </Link>

          {/* Small tiles */}
          {DISCOVERY.slice(2).map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`group flex flex-col rounded-2xl border p-5 transition duration-200 hover:-translate-y-1 hover:shadow-[var(--shadow-md)] lg:col-span-4 ${
                item.tone === "amber"
                  ? "border-accent/20 bg-accent-soft/70"
                  : "border-line bg-surface"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <span
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                    item.tone === "amber" ? "bg-surface text-accent-ink" : "bg-mint text-primary"
                  }`}
                >
                  <item.icon size={18} />
                </span>
                <ArrowRight
                  size={16}
                  className="mt-1 text-muted transition group-hover:translate-x-1 group-hover:text-primary"
                />
              </div>
              <h3 className="mt-4 text-[1.15rem]">{item.title}</h3>
              <p className="mt-1.5 flex-1 text-[0.82rem] leading-relaxed text-muted">{item.copy}</p>
              <p className="mt-4 text-[0.68rem] font-semibold uppercase tracking-[0.1em] text-muted">{item.meta}</p>
            </Link>
          ))}

          {/* All resources strip */}
          <Link
            href="/resources"
            className="group flex flex-col items-start gap-4 rounded-2xl border border-line bg-surface p-5 transition duration-200 hover:border-primary/35 hover:shadow-[var(--shadow-md)] sm:flex-row sm:items-center sm:justify-between sm:p-6 lg:col-span-12"
          >
            <div className="flex items-start gap-3.5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-forest text-forest-ink">
                <LibraryBig size={19} />
              </span>
              <div>
                <h3 className="text-[1.1rem]">All resources</h3>
                <p className="mt-0.5 text-[0.82rem] leading-relaxed text-muted">
                  Combine university, programme, branch, semester, subject and category filters to narrow the full
                  catalogue to one shelf.
                </p>
              </div>
            </div>
            <span className="btn btn-secondary btn-sm shrink-0">
              <Search size={14} /> Open the library
            </span>
          </Link>
        </div>
      </section>

      {/* --------------------------------------------------------- universities */}
      <section className="border-y border-line bg-surface/70">
        <div className="container-page py-14 sm:py-16">
          <SectionHeading
            eyebrow="University shelves"
            title="Start with your university"
            description="Each shelf follows the real academic structure: programme, branch, semester and subject."
            href="/universities"
            linkLabel="All universities"
          />
          <div className="stagger mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {universities.map((university) => (
              <UniversityCard
                key={university.slug}
                university={university}
                subjects={university.slug === "ignou" ? ignouSubjects : undefined}
              />
            ))}
          </div>
        </div>
      </section>

      {/* --------------------------------------------------------- how it works */}
      <section className="container-page py-14 sm:py-16">
        <SectionHeading
          eyebrow="How OKNotes works"
          title="A library that matches how a semester works"
          description="No folders full of renamed PDFs. Every file has a clear type, subject and place."
        />

        <div className="mt-7 grid gap-4 lg:grid-cols-3">
          {[
            {
              step: "01",
              icon: Search,
              title: "Find your shelf",
              copy: "Pick your university and course, or search a subject code like BCS301. Start from the paper, the notes or the unit you are on.",
            },
            {
              step: "02",
              icon: Bird,
              title: "Read with Parrot AI",
              copy: "Open any PDF in the reader. Parrot sees the page you are on, so it can explain a passage, make a quiz or build a revision plan.",
            },
            {
              step: "03",
              icon: Upload,
              title: "Pass it on",
              copy: "Have a paper from a completed subject? Upload the PDF. An admin reviews it, then it goes live for the next student.",
            },
          ].map((item) => (
            <div key={item.step} className="card relative flex flex-col overflow-hidden p-6">
              <span className="absolute right-5 top-4 font-display text-[2.6rem] leading-none text-line-strong/70">
                {item.step}
              </span>
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-mint text-primary">
                <item.icon size={19} />
              </span>
              <h3 className="mt-4 text-lg">{item.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{item.copy}</p>
            </div>
          ))}
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { icon: ShieldCheck, title: "Reviewed, not scraped", copy: "Files are checked before publishing. Sample files are always labelled." },
            { icon: Smartphone, title: "Made for a phone", copy: "Touch-first navigation, readable type and a PDF reader that fits a small screen." },
            { icon: FileText, title: "Free PDF downloads", copy: "No paywall and no account needed to browse public pages." },
            { icon: Sparkles, title: "Self-made revision sheets", copy: "One-page notes and formula sheets built from official syllabus topics." },
          ].map((item) => (
            <div key={item.title} className="flex items-start gap-3 rounded-xl border border-line bg-surface/60 px-4 py-4">
              <item.icon size={17} className="mt-0.5 shrink-0 text-primary" />
              <div>
                <p className="text-sm font-semibold">{item.title}</p>
                <p className="mt-0.5 text-[0.78rem] leading-relaxed text-muted">{item.copy}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* -------------------------------------------------------------- contribute */}
      <section className="container-page pb-4">
        <div className="relative overflow-hidden rounded-2xl border border-line bg-mint px-6 py-8 sm:px-9 sm:py-9">
          <div
            className="pointer-events-none absolute -right-10 -top-14 h-48 w-48 rounded-full border border-primary/10"
            aria-hidden="true"
          />
          <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-2xl">
              <p className="eyebrow">Contribute to the library</p>
              <h2 className="mt-2 text-2xl leading-tight sm:text-[1.85rem]">
                Your old paper is someone&apos;s lifesaver next semester.
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-soft">
                Share end-semester papers, notes, syllabus or lab files. Every submission is reviewed before it goes
                live, and you are credited on the resource page.
              </p>
              <div className="mt-5 flex flex-wrap gap-2.5">
                <Link href="/contribute" className="btn btn-primary">
                  <Upload size={15} /> Contribute a resource
                </Link>
                <Link href="/request" className="btn btn-secondary">
                  Request something missing
                </Link>
              </div>
            </div>
            <div className="hidden shrink-0 items-center gap-3 rounded-2xl border border-primary/10 bg-surface/70 p-4 lg:flex">
              <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface text-primary shadow-sm">
                <GraduationCap size={22} />
              </span>
              <div className="max-w-[11rem]">
                <p className="text-sm font-semibold">{SITE.domain}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">Open academic library, run by students.</p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
