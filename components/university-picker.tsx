"use client";

import { Check, ChevronDown, Search, X } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";

export type UniversityOption = { slug: string; name: string; shortName: string };

/**
 * Searchable university dropdown.
 *
 * A plain text input filters a listbox, so it works with a phone keyboard and
 * with a screen reader (combobox pattern). No external library is needed and
 * the chosen value is only ever a slug from the list.
 */
export default function UniversityPicker({
  universities,
  value,
  onChange,
  label = "Your university",
  allowClear = true,
}: {
  universities: UniversityOption[];
  value: string | null;
  onChange: (slug: string | null) => void;
  label?: string;
  allowClear?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const selected = universities.find((u) => u.slug === value) ?? null;

  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return universities;
    return universities.filter((u) =>
      `${u.name} ${u.shortName} ${u.slug}`.toLowerCase().includes(term),
    );
  }, [query, universities]);

  function choose(slug: string) {
    onChange(slug);
    setQuery("");
    setOpen(false);
    inputRef.current?.blur();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(index + 1, matches.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter") {
      if (open && matches[active]) {
        event.preventDefault();
        choose(matches[active].slug);
      }
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="relative">
      <label className="label" htmlFor={`${listId}-input`}>
        {label}
      </label>

      <div className="relative mt-1.5 flex items-center">
        <Search size={15} className="pointer-events-none absolute left-3 text-muted" aria-hidden="true" />
        <input
          ref={inputRef}
          id={`${listId}-input`}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          value={open ? query : selected ? `${selected.name} (${selected.shortName})` : query}
          placeholder="Search your university"
          onFocus={() => {
            setOpen(true);
            setQuery("");
            setActive(0);
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="input h-11 w-full pl-9 pr-16 text-sm"
        />
        <div className="absolute right-2 flex items-center gap-0.5">
          {selected && allowClear && (
            <button
              type="button"
              onClick={() => {
                onChange(null);
                setQuery("");
                setOpen(false);
              }}
              aria-label="Clear university"
              className="rounded-full p-1.5 text-muted hover:bg-paper hover:text-ink"
            >
              <X size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setOpen((current) => !current);
              inputRef.current?.focus();
            }}
            aria-label={open ? "Close university list" : "Open university list"}
            className="rounded-full p-1.5 text-muted hover:bg-paper hover:text-ink"
          >
            <ChevronDown size={15} className={open ? "rotate-180 transition" : "transition"} />
          </button>
        </div>
      </div>

      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-xl border border-line bg-surface p-1 shadow-lg"
        >
          {matches.length === 0 ? (
            <li className="px-3 py-3 text-xs text-muted">
              No university matches “{query}”. Leave it empty and continue — you can add it later.
            </li>
          ) : (
            matches.map((university, index) => (
              <li key={university.slug}>
                <button
                  type="button"
                  role="option"
                  aria-selected={university.slug === value}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(university.slug)}
                  onMouseEnter={() => setActive(index)}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm ${
                    index === active ? "bg-mint/70" : "hover:bg-paper"
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block truncate">{university.name}</span>
                    <span className="block text-[0.68rem] text-muted">{university.shortName}</span>
                  </span>
                  {university.slug === value && <Check size={15} className="shrink-0 text-primary" />}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
