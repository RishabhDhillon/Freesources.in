import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  Clock,
  FileText,
  GraduationCap,
  Heart,
  Linkedin,
  Mail,
  NotebookPen,
  Search,
  Users,
} from "lucide-react";

import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "About us",
  description:
    "OKNotes is a free, student-run academic library for Indian universities — previous year papers, notes, revision material and practical files, organised by university, semester and subject.",
  alternates: { canonical: "/about" },
  openGraph: {
    type: "website",
    title: "About OKNotes.in",
    description:
      "Why OKNotes exists, what we are building and the students behind it.",
    url: `${SITE.url}/about`,
  },
};

const PILLARS = [
  {
    icon: FileText,
    title: "Previous year papers",
    body: "Question papers grouped by subject and exam session, so you can see what was actually asked.",
  },
  {
    icon: NotebookPen,
    title: "Notes and revision material",
    body: "Handwritten and digital notes, important questions and short revision sheets for the units that matter.",
  },
  {
    icon: GraduationCap,
    title: "Practical files and labs",
    body: "Lab manuals, practical files and assignments filed separately from theory material.",
  },
  {
    icon: BookOpen,
    title: "Syllabus, semester by semester",
    body: "The official syllabus for each subject, kept next to the papers and notes for the same subject.",
  },
];

const PRINCIPLES = [
  {
    icon: Heart,
    title: "Free to use",
    body: "No subscription, no paywall and no account needed to open a public file.",
  },
  {
    icon: Search,
    title: "Easy to find",
    body: "Material is filed by university, programme, semester and subject, not dumped in a folder.",
  },
  {
    icon: Users,
    title: "Checked by people",
    body: "Files are reviewed before publishing, and sample files are always labelled as samples.",
  },
];

type Person = {
  name: string;
  role: string;
  linkedin?: string;
  email?: string;
  note?: string;
};

const FOUNDERS: Person[] = [
  {
    name: "Rishabh Dhillon",
    role: "Co-founder",
    linkedin: "https://www.linkedin.com/in/rishabh-dhillon-47b13a381/",
    email: "rishabhdhillon.06@gmail.com",
  },
  {
    name: "Pratham Bansal",
    role: "Co-founder",
    email: "prathambansal.ias.official@gmail.com",
  },
];

const THANKS: Person[] = [
  {
    name: "Mohd. Taiyab Jazim",
    role: "Special thanks",
    linkedin: "https://www.linkedin.com/in/mohd-taiyab/",
    email: "taiyabjazim0@gmail.com",
  },
  {
    name: "Vivek Kumar",
    role: "Special thanks",
    linkedin: "https://www.linkedin.com/in/vivek-kumar-3b8232365/",
    email: "vivek.ky9304@gmail.com",
  },
  {
    name: "Akshar Sharma",
    role: "Special thanks",
    linkedin: "https://www.linkedin.com/in/dwakshar/",
  },
];

function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function SectionHeading({
  eyebrow,
  title,
  children,
  id,
}: {
  eyebrow: string;
  title: string;
  children?: React.ReactNode;
  id?: string;
}) {
  return (
    <div id={id} className="max-w-2xl scroll-mt-24">
      <p className="eyebrow">{eyebrow}</p>
      <h2 className="mt-2 text-[1.6rem] leading-tight sm:text-[1.9rem]">{title}</h2>
      {children && <p className="mt-3 text-sm leading-relaxed text-muted sm:text-[0.95rem]">{children}</p>}
    </div>
  );
}

function ContactLinks({ person, compact = false }: { person: Person; compact?: boolean }) {
  const size = compact ? 13 : 14;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      {person.linkedin && (
        <a
          href={person.linkedin}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted transition hover:text-primary"
        >
          <Linkedin size={size} />
          <span>LinkedIn</span>
        </a>
      )}
      {person.email && (
        <a
          href={`mailto:${person.email}`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted transition hover:text-primary"
        >
          <Mail size={size} />
          <span className="break-all">{person.email}</span>
        </a>
      )}
    </div>
  );
}

export default function AboutPage() {
  return (
    <>
      {/* Hero */}
      <section className="border-b border-line bg-surface/60">
        <div className="mx-auto max-w-5xl px-4 pb-12 pt-12 sm:px-6 sm:pb-16 sm:pt-16 lg:px-8">
          <p className="eyebrow">About OKNotes</p>
          <h1 className="mt-3 max-w-3xl text-[2.15rem] leading-[1.1] tracking-tight sm:text-[2.9rem]">
            One calm place for the papers, notes and syllabus your semester needs
          </h1>
          <p className="mt-4 max-w-2xl text-[0.95rem] leading-relaxed text-muted sm:text-base">
            OKNotes is a free academic library for students of Indian universities. We collect the material that
            already exists — previous year papers, notes, revision sheets and practical files — and file it by
            university, semester and subject so it is quick to find and easy to trust.
          </p>

          <div className="mt-7 flex flex-wrap gap-2.5">
            <Link href="/universities" className="btn btn-primary btn-sm">
              Browse universities
              <ArrowRight size={14} />
            </Link>
            <Link href="/resources" className="btn btn-secondary btn-sm">
              Explore resources
            </Link>
            <Link href="/contribute" className="btn btn-ghost btn-sm">
              Share a file
            </Link>
          </div>

          <div className="mt-9 grid gap-2 sm:grid-cols-3">
            {[
              "Free for every student",
              "Run by students, not a company",
              "Files reviewed before publishing",
            ].map((item) => (
              <div
                key={item}
                className="flex items-center gap-2 rounded-lg border border-line bg-paper px-3 py-2 text-xs text-muted"
              >
                <Clock size={13} className="shrink-0 text-accent" aria-hidden="true" />
                <span>{item}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Our story */}
      <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-14 lg:px-8">
        <SectionHeading eyebrow="Our story" title="It started with a paper nobody could find" />
        <div className="mt-6 grid gap-8 md:grid-cols-[1.5fr_1fr] md:gap-10">
          <div className="prose-page">
            <p>
              Most students already have what they need. A senior has last year's paper. Someone in the class group
              has the notes. The syllabus exists on a university site that is hard to search and harder to navigate.
              The material is not scarce — it is scattered.
            </p>
            <p>
              The same problem repeats every semester. A file arrives with a name like <em>IMG_2043.pdf</em>. It sits
              in a group you left in July. The link expires. Or there are four versions of the same paper and no way
              to tell which one is real. Finding a single question paper can take longer than reading it.
            </p>
            <p>
              OKNotes was built to remove that small, repetitive frustration. Instead of one more drive folder, we
              built a library with a structure behind it: university, programme, semester, subject, and then the type
              of resource. A question paper stays a question paper. Notes stay notes. Nothing is bundled into a
              single “downloads” folder, and nothing is invented to fill an empty shelf.
            </p>
          </div>

          <aside className="card h-fit bg-mint/60 p-5">
            <p className="font-display text-base leading-snug text-ink">
              “The material is not scarce. It is scattered.”
            </p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              That one sentence is the reason OKNotes exists. Everything on this site is an attempt to put the same
              material back in a sensible order.
            </p>
          </aside>
        </div>
      </section>

      {/* Mission */}
      <section className="border-y border-line bg-surface/60">
        <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-14 lg:px-8">
          <SectionHeading eyebrow="Our mission" title="Make academic resources easy to reach">
            A student should be able to reach the right material for their semester without paying for it, asking in
            five groups, or guessing which of ten files is the correct paper. That is the standard we build against.
          </SectionHeading>

          <div className="mt-7 grid gap-3 sm:grid-cols-3">
            {PRINCIPLES.map((item) => (
              <div key={item.title} className="card p-5">
                <item.icon size={18} className="text-primary" aria-hidden="true" />
                <p className="mt-2 text-sm font-medium">{item.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* What we're building */}
      <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-14 lg:px-8">
        <SectionHeading eyebrow="What we're building" title="A library that matches how a semester works">
          Each resource has a clear type and a clear place. You can start from your university, or search directly
          for a subject code.
        </SectionHeading>

        <div className="mt-7 grid gap-3 sm:grid-cols-2">
          {PILLARS.map((item) => (
            <div key={item.title} className="card flex gap-4 p-5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-mint text-primary">
                <item.icon size={17} aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-medium">{item.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">{item.body}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 rounded-2xl border border-line bg-surface p-5 sm:p-6">
          <p className="text-sm font-medium">Universities we cover today</p>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
            AKTU, IGNOU, DTU, CCSU, GGSIPU, NSUT, DU, AUD and more are already on the site. The university
            structure is stored in the database, so a new institution can be added without rebuilding the site. If
            yours is missing, use the request form and tell us what it needs.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link href="/universities" className="btn btn-secondary btn-sm">
              See all universities
            </Link>
            <Link href="/request" className="btn btn-ghost btn-sm">
              Request a subject
            </Link>
          </div>
        </div>
      </section>

      {/* Vision */}
      <section className="border-y border-line bg-mint/40">
        <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-14 lg:px-8">
          <SectionHeading eyebrow="Our vision" title="A connected student learning community">
            A library is only as good as the people who keep it filled. Our long-term goal is a place where students
            from different universities help each other: one student uploads a paper, another adds the notes for the
            same subject, and a third requests the syllabus that is still missing.
          </SectionHeading>
          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            {[
              { step: "Read", body: "Find the paper or notes for the subject you are studying right now." },
              { step: "Give back", body: "Upload a file from a subject you have already completed." },
              { step: "Ask", body: "Request what is missing so the next student finds it ready." },
            ].map((item, index) => (
              <div key={item.step} className="card p-5">
                <span className="font-display text-lg text-accent">0{index + 1}</span>
                <p className="mt-1 text-sm font-medium">{item.step}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Founders */}
      <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
        <SectionHeading eyebrow="Meet the founders" title="The People Behind OKNotes">
          OKNotes is built and maintained by two co-founders who started it as students.
        </SectionHeading>

        <div className="mt-7 grid items-start gap-4 sm:grid-cols-2">
          {FOUNDERS.map((person) => (
            <article key={person.name} className="card p-5 sm:p-6">
              <div className="flex items-start gap-3">
                <span
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-mint font-display text-sm text-primary"
                  aria-hidden="true"
                >
                  {initials(person.name)}
                </span>
                <div className="min-w-0">
                  <p className="text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-muted">
                    {person.role}
                  </p>
                  <h3 className="mt-1 font-display text-xl leading-tight">{person.name}</h3>
                </div>
              </div>
              <ContactLinks person={person} compact />
            </article>
          ))}
        </div>
      </section>

      {/* Special thanks */}
      <section className="border-t border-line bg-surface/60">
        <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-14 lg:px-8">
          <SectionHeading eyebrow="Special thanks" title="Special Thanks">
            OKNotes would not be where it is without the help, feedback and encouragement of these people. Thank you
            for giving your time to a project built for students.
          </SectionHeading>

          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            {THANKS.map((person) => (
              <article key={person.name} className="card flex flex-col p-5">
                <p className="text-sm font-medium">{person.name}</p>
                <ContactLinks person={person} compact />
              </article>
            ))}
          </div>

          <p className="mt-6 max-w-2xl text-xs leading-relaxed text-muted">
            Questions, corrections or a file to share? Write to{" "}
            <a
              href={`mailto:${SITE.email}`}
              className="text-primary underline-offset-2 hover:underline"
            >
              {SITE.email}
            </a>{" "}
            or use the{" "}
            <Link href="/support" className="text-primary underline-offset-2 hover:underline">
              support form
            </Link>
            .
          </p>
        </div>
      </section>
    </>
  );
}
