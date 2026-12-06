import type { ReactNode } from "react";

/**
 * A small Markdown renderer for the chat surfaces.
 *
 * Parrot AI and the operations copilot both answer in Markdown. Rendering the
 * raw string showed the syntax itself (`**bold**`, `## Heading`, `| a | b |`),
 * which is what made the output look messy. This turns the subset the models
 * actually use into real elements: headings, bold, italics, inline code,
 * fenced code, bullet and numbered lists, quotes, tables and rules.
 *
 * It builds React elements from text and never injects HTML, so model output
 * cannot introduce markup.
 */

type Props = { text: string; className?: string };

function inline(source: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Order matters: code spans, then bold, then italics, then links.
  const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\n]+\*)|(\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = pattern.exec(source)) !== null) {
    if (match.index > last) nodes.push(source.slice(last, match.index));
    const token = match[0];
    const key = `${keyPrefix}-i${index++}`;
    if (token.startsWith("`")) {
      nodes.push(
        <code key={key} className="rounded bg-surface-2 px-1 py-0.5 font-mono text-[0.92em]">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**")) {
      nodes.push(
        <strong key={key} className="font-semibold text-ink">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("[")) {
      const link = token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      if (link) {
        nodes.push(
          <a key={key} href={link[2]} target="_blank" rel="noopener noreferrer" className="text-primary underline">
            {link[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    }
    last = match.index + token.length;
  }
  if (last < source.length) nodes.push(source.slice(last));
  return nodes;
}

function splitRow(line: string): string[] {
  return line
    .replace(/^\s*\|/, "")
    .replace(/\|\s*$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isTableDivider(line: string): boolean {
  return /^\s*\|?[\s:-]*-[\s|:-]*\|?\s*$/.test(line) && line.includes("-");
}

export default function Markdown({ text, className }: Props) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let code: { lang: string; lines: string[] } | null = null;
  let table: { head: string[]; rows: string[][] } | null = null;
  let key = 0;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push(
      <p key={`p-${key++}`} className="leading-relaxed">
        {inline(paragraph.join(" "), `p${key}`)}
      </p>,
    );
    paragraph = [];
  };

  const flushList = () => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    blocks.push(
      <Tag
        key={`l-${key++}`}
        className={`space-y-1 pl-4 ${list.ordered ? "list-decimal" : "list-disc"} marker:text-muted`}
      >
        {list.items.map((item, i) => (
          <li key={i} className="leading-relaxed">
            {inline(item, `li${key}-${i}`)}
          </li>
        ))}
      </Tag>,
    );
    list = null;
  };

  const flushTable = () => {
    if (!table) return;
    blocks.push(
      <div key={`t-${key++}`} className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[0.92em]">
          <thead>
            <tr>
              {table.head.map((cell, i) => (
                <th key={i} className="border-b border-line px-2 py-1 font-semibold text-ink">
                  {inline(cell, `th${key}-${i}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c} className="border-b border-line/60 px-2 py-1 align-top">
                    {inline(cell, `td${key}-${r}-${c}`)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>,
    );
    table = null;
  };

  const flushAll = () => {
    flushParagraph();
    flushList();
    flushTable();
  };

  for (const raw of lines) {
    const line = raw.trimEnd();

    // Fenced code
    const fence = line.match(/^\s*```(\w*)\s*$/);
    if (code) {
      if (fence) {
        blocks.push(
          <pre
            key={`c-${key++}`}
            className="overflow-x-auto rounded-lg border border-line bg-surface-2 p-2 font-mono text-[0.85em] leading-relaxed"
          >
            <code>{code.lines.join("\n")}</code>
          </pre>,
        );
        code = null;
      } else {
        code.lines.push(raw);
      }
      continue;
    }
    if (fence) {
      flushAll();
      code = { lang: fence[1], lines: [] };
      continue;
    }

    if (line.trim() === "") {
      flushAll();
      continue;
    }

    // Table rows
    if (line.includes("|") && line.trim().startsWith("|")) {
      if (isTableDivider(line)) continue;
      const cells = splitRow(line);
      if (!table) {
        flushParagraph();
        flushList();
        table = { head: cells, rows: [] };
      } else {
        table.rows.push(cells);
      }
      continue;
    }

    flushTable();

    // Horizontal rule
    if (/^\s*---+\s*$/.test(line)) {
      flushAll();
      blocks.push(<hr key={`h-${key++}`} className="border-line" />);
      continue;
    }

    // Headings
    const heading = line.match(/^\s*(#{1,6})\s+(.*)$/);
    if (heading) {
      flushAll();
      const level = Math.min(heading[1].length + 2, 5); // never larger than the panel title
      const content = inline(heading[2], `h${key}`);
      const cls =
        level <= 3
          ? "mt-1 text-[1.02em] font-semibold text-ink"
          : "mt-1 text-[0.95em] font-semibold text-ink";
      blocks.push(
        level <= 3 ? (
          <h3 key={`h-${key++}`} className={cls}>
            {content}
          </h3>
        ) : (
          <h4 key={`h-${key++}`} className={cls}>
            {content}
          </h4>
        ),
      );
      continue;
    }

    // Quotes
    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      flushAll();
      blocks.push(
        <blockquote key={`q-${key++}`} className="border-l-2 border-line pl-3 text-muted">
          {inline(quote[1], `q${key}`)}
        </blockquote>,
      );
      continue;
    }

    // Lists
    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (bullet || ordered) {
      flushParagraph();
      const wantsOrdered = Boolean(ordered);
      if (!list || list.ordered !== wantsOrdered) {
        flushList();
        list = { ordered: wantsOrdered, items: [] };
      }
      list.items.push((bullet ?? ordered)![1]);
      continue;
    }

    // Continuation of the previous list item (indented text).
    if (list && /^\s{2,}\S/.test(raw)) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
      continue;
    }

    flushList();
    paragraph.push(line.trim());
  }

  if (code) {
    blocks.push(
      <pre
        key={`c-${key++}`}
        className="overflow-x-auto rounded-lg border border-line bg-surface-2 p-2 font-mono text-[0.85em] leading-relaxed"
      >
        <code>{code.lines.join("\n")}</code>
      </pre>,
    );
  }
  flushAll();

  return <div className={className ?? "space-y-2"}>{blocks}</div>;
}
