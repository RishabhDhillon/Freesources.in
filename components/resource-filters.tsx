"use client";

import { Check, SlidersHorizontal, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useMemo, useState } from "react";

export type FilterOptions = {
  universities: { id: string; slug: string; name: string; shortName: string }[];
  colleges: { id: string; slug: string; name: string; universitySlug: string }[];
  programmes: { id: string; slug: string; name: string; shortName: string }[];
  branches: { id: string; slug: string; name: string; universityId: string; programmeId: string }[];
  subjects: {
    id: string;
    slug: string;
    name: string;
    code: string | null;
    semester: number;
    universitySlug: string;
    universityShort: string;
    programmeSlug: string;
    branchSlug: string | null;
  }[];
  categories: { id: string; slug: string; name: string; group: string }[];
  sessions: string[];
};

const SEMESTERS = [1, 2, 3, 4, 5, 6, 7, 8];

const FILTER_LABELS: Record<string, string> = {
  university: "University",
  college: "College",
  programme: "Programme",
  branch: "Branch",
  semester: "Semester",
  subject: "Subject",
  category: "Category",
  session: "Session",
  format: "Format",
};

export default function ResourceFilters({
  options,
  group,
  locked,
}: {
  options: FilterOptions;
  group?: string;
  locked?: { university?: string; programme?: string; subject?: string };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(searchParams.get("q") ?? "");

  const current = {
    q: searchParams.get("q") ?? "",
    university: searchParams.get("university") ?? "",
    college: searchParams.get("college") ?? "",
    programme: searchParams.get("programme") ?? "",
    branch: searchParams.get("branch") ?? "",
    semester: searchParams.get("semester") ?? "",
    subject: searchParams.get("subject") ?? "",
    category: searchParams.get("category") ?? "",
    session: searchParams.get("session") ?? "",
    format: searchParams.get("format") ?? "",
  };

  const uni = options.universities.find((u) => u.slug === (locked?.university ?? current.university));
  const programme = options.programmes.find((p) => p.slug === (locked?.programme ?? current.programme));

  const branches = useMemo(
    () =>
      options.branches.filter(
        (b) => (!uni || b.universityId === uni.id) && (!programme || b.programmeId === programme.id),
      ),
    [options.branches, uni, programme],
  );

  const subjects = useMemo(
    () =>
      options.subjects.filter(
        (s) =>
          (!uni || s.universitySlug === uni.slug) &&
          (!programme || s.programmeSlug === programme.slug) &&
          (!current.branch || s.branchSlug === current.branch) &&
          (!current.semester || String(s.semester) === current.semester),
      ),
    [options.subjects, uni, programme, current.branch, current.semester],
  );

  const categories = options.categories.filter((c) => !group || c.group === group);
  const colleges = options.colleges.filter((c) => !uni || c.universitySlug === uni.slug);

  const activeEntries = Object.entries(current).filter(([key, value]) => key !== "q" && value);
  const activeCount = activeEntries.length;

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    setQuery(searchParams.get("q") ?? "");
  }, [searchParams]);

  function update(key: string, value: string) {
    const next = new URLSearchParams(searchParams.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    if (key === "university") {
      next.delete("college");
      next.delete("branch");
      next.delete("subject");
    }
    if (key === "programme") {
      next.delete("branch");
      next.delete("subject");
    }
    if (key === "branch" || key === "semester") next.delete("subject");
    router.push(`${pathname}${next.toString() ? `?${next}` : ""}`, { scroll: false });
  }

  function applySearch(event: React.FormEvent) {
    event.preventDefault();
    update("q", query.trim());
  }

  function clearAll() {
    setQuery("");
    router.push(pathname, { scroll: false });
  }

  const fields = (
    <>
      <form onSubmit={applySearch}>
        <label className="label" htmlFor="filter-q">
          Search within results
        </label>
        <div className="flex gap-2">
          <input
            id="filter-q"
            className="input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Subject or code"
          />
          <button type="submit" className="btn btn-secondary shrink-0 px-3">
            Go
          </button>
        </div>
      </form>

      <div className="mt-4 space-y-4">
        {!locked?.university && (
          <Select
            label="University"
            value={current.university}
            onChange={(v) => update("university", v)}
            placeholder="All universities"
            options={options.universities.map((u) => ({ value: u.slug, label: u.shortName }))}
          />
        )}

        {colleges.length > 0 && !locked?.university && (
          <Select
            label="College"
            value={current.college}
            onChange={(v) => update("college", v)}
            placeholder="All colleges"
            options={colleges.map((c) => ({ value: c.slug, label: c.name }))}
          />
        )}

        {!locked?.programme && (
          <Select
            label="Programme"
            value={current.programme}
            onChange={(v) => update("programme", v)}
            placeholder="All programmes"
            options={options.programmes.map((p) => ({ value: p.slug, label: p.shortName }))}
          />
        )}

        {branches.length > 0 && (
          <Select
            label="Branch"
            value={current.branch}
            onChange={(v) => update("branch", v)}
            placeholder="All branches"
            options={branches.map((b) => ({ value: b.slug, label: b.name }))}
          />
        )}

        <Select
          label="Semester"
          value={current.semester}
          onChange={(v) => update("semester", v)}
          placeholder="All semesters"
          options={SEMESTERS.map((s) => ({ value: String(s), label: `Semester ${s}` }))}
        />

        {!locked?.subject && (
          <Select
            label="Subject"
            value={current.subject}
            onChange={(v) => update("subject", v)}
            placeholder="All subjects"
            options={subjects.map((s) => ({
              value: s.slug,
              label: `${s.name}${s.code ? ` (${s.code})` : ""} · ${s.universityShort}`,
            }))}
          />
        )}

        {(!group || group === "all") && (
          <Select
            label="Category"
            value={current.category}
            onChange={(v) => update("category", v)}
            placeholder="All categories"
            options={categories.map((c) => ({ value: c.slug, label: c.name }))}
          />
        )}

        {group && group !== "all" && categories.length > 0 && (
          <Select
            label="Resource type"
            value={current.category}
            onChange={(v) => update("category", v)}
            placeholder="All types"
            options={categories.map((c) => ({ value: c.slug, label: c.name }))}
          />
        )}

        <Select
          label="Academic session"
          value={current.session}
          onChange={(v) => update("session", v)}
          placeholder="All sessions"
          options={options.sessions.map((s) => ({ value: s, label: s }))}
        />

        <Select
          label="File format"
          value={current.format}
          onChange={(v) => update("format", v)}
          placeholder="Any format"
          options={[{ value: "pdf", label: "PDF" }]}
        />
      </div>

      <p className="mt-5 rounded-xl bg-paper px-3 py-2.5 text-[0.7rem] leading-relaxed text-muted">
        Filters combine. Pick a university first to see its branches and subjects.
      </p>
    </>
  );

  const activeChips = activeEntries.length > 0 && (
    <div className="flex flex-wrap gap-1.5">
      {activeEntries.map(([key, value]) => (
        <button
          key={key}
          type="button"
          onClick={() => update(key, "")}
          className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-mint px-2.5 py-1 text-[0.7rem] font-medium text-primary transition hover:border-primary/50"
          aria-label={`Remove ${FILTER_LABELS[key] ?? key} filter`}
        >
          {FILTER_LABELS[key] ?? key}: {value}
          <X size={11} />
        </button>
      ))}
    </div>
  );

  return (
    <>
      {/* Mobile: trigger + bottom sheet */}
      <div className="lg:hidden">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="btn btn-secondary w-full justify-between"
          aria-haspopup="dialog"
          aria-expanded={open}
        >
          <span className="inline-flex items-center gap-2">
            <SlidersHorizontal size={16} /> Filters
            {activeCount > 0 && (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[0.66rem] font-bold text-on-primary">
                {activeCount}
              </span>
            )}
          </span>
          <span className="text-xs text-muted">{activeCount > 0 ? "Refine" : "Show"}</span>
        </button>

        {open && (
          <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Filter resources">
            <button
              type="button"
              aria-label="Close filters"
              className="absolute inset-0 bg-ink/45 backdrop-blur-sm"
              onClick={() => setOpen(false)}
            />
            <div className="sheet-in absolute inset-x-0 bottom-0 flex max-h-[88dvh] flex-col overflow-hidden rounded-t-3xl border-t border-line bg-paper shadow-2xl">
              <div className="flex shrink-0 flex-col border-b border-line bg-paper px-5 pb-3 pt-2.5">
                <div className="mx-auto h-1.5 w-10 rounded-full bg-line-strong" aria-hidden="true" />
                <div className="mt-3 flex items-center justify-between">
                  <div>
                    <p className="font-display text-lg font-semibold">Filters</p>
                    <p className="text-[0.7rem] text-muted">
                      {activeCount > 0 ? `${activeCount} active` : "Narrow down the shelf"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {activeCount > 0 && (
                      <button
                        type="button"
                        onClick={clearAll}
                        className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-muted hover:bg-surface-2 hover:text-danger"
                      >
                        <X size={13} /> Clear
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      className="icon-btn"
                      aria-label="Close filters"
                    >
                      <X size={18} />
                    </button>
                  </div>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                {activeChips && <div className="mb-4">{activeChips}</div>}
                {fields}
              </div>

              <div className="shrink-0 border-t border-line bg-paper px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3">
                <button type="button" onClick={() => setOpen(false)} className="btn btn-primary w-full">
                  <Check size={16} /> Show results
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Desktop: sticky sidebar */}
      <aside className="hidden lg:block lg:w-72 lg:shrink-0">
        <div className="card sticky top-24 p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="inline-flex items-center gap-2 text-sm font-semibold">
              <SlidersHorizontal size={15} className="text-primary" /> Refine results
            </p>
            {activeCount > 0 && (
              <button
                type="button"
                onClick={clearAll}
                className="inline-flex items-center gap-1 text-[0.72rem] font-medium text-muted transition hover:text-danger"
              >
                <X size={12} /> Clear all
              </button>
            )}
          </div>
          {activeChips && <div className="mt-3">{activeChips}</div>}
          <div className="mt-4">{fields}</div>
        </div>
      </aside>
    </>
  );
}

function Select({
  label,
  value,
  onChange,
  placeholder,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  options: { value: string; label: string }[];
}) {
  const id = useId();
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className={`input ${value ? "border-primary/50 font-medium" : ""}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
