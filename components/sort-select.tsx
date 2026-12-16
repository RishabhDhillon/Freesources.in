"use client";

import { ArrowUpDown } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

const OPTIONS = [
  { value: "recent", label: "Newest first" },
  { value: "downloads", label: "Most downloaded" },
  { value: "title", label: "Title A–Z" },
];

export default function SortSelect() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const current = searchParams.get("sort") ?? "recent";

  function change(value: string) {
    const next = new URLSearchParams(searchParams.toString());
    if (value === "recent") next.delete("sort");
    else next.set("sort", value);
    next.delete("page");
    router.push(`${pathname}${next.toString() ? `?${next}` : ""}`, { scroll: false });
  }

  return (
    <label className="inline-flex items-center gap-2 text-xs text-muted">
      <ArrowUpDown size={14} aria-hidden="true" />
      <span className="sr-only sm:not-sr-only">Sort</span>
      <select
        value={current}
        onChange={(event) => change(event.target.value)}
        className="h-10 rounded-xl border border-line bg-surface pl-3 pr-8 text-xs font-medium text-ink shadow-sm transition hover:border-primary/40"
      >
        {OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
