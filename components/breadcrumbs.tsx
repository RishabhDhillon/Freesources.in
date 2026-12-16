import Link from "next/link";
import { ChevronRight } from "lucide-react";

export type Crumb = { href?: string; label: string };

/** Consistent academic breadcrumb trail used on detail pages. */
export default function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1 text-[0.74rem] text-muted">
        {items.map((item, index) => {
          const last = index === items.length - 1;
          return (
            <li key={`${item.label}-${index}`} className="flex min-w-0 items-center gap-1">
              {item.href && !last ? (
                <Link
                  href={item.href}
                  className="rounded px-1 py-0.5 transition hover:bg-surface-2 hover:text-primary"
                >
                  {item.label}
                </Link>
              ) : (
                <span className={`truncate px-1 py-0.5 ${last ? "font-medium text-ink-soft" : ""}`} aria-current={last ? "page" : undefined}>
                  {item.label}
                </span>
              )}
              {!last && <ChevronRight size={12} className="shrink-0 text-line-strong" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
