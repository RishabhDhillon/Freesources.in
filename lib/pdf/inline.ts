import type { PDFFont } from "pdf-lib";

/**
 * Inline text engine for OKNotes PDFs.
 *
 * The previous builder drew raw lines of Markdown: students saw `**Bold**`,
 * `$O(n \log n)$` and `\(x^2\)` printed literally, and Greek letters were
 * dropped because the Helvetica/WinAnsi encoding has no glyph for them.
 *
 * This module turns Markdown + LaTeX-ish source into styled runs, then selects
 * the right standard PDF font per character:
 *
 *   - Latin, punctuation and Latin-1 maths (`× ± ÷ ° ² ³ ·`) → Helvetica.
 *   - Greek and maths symbols (`α ≤ Σ ∞ → ∫`) → the PDF standard Symbol font,
 *     which is part of every PDF reader and needs no embedding, so this also
 *     works inside a Cloudflare Worker.
 *
 * Nothing that reaches this module can leak `$`, `**`, `\(` or `\[` into the
 * finished document: those are consumed as markup and every run is sanitised.
 */

export type Script = "none" | "super" | "sub";

export type Run = {
  text: string;
  bold: boolean;
  italic: boolean;
  script: Script;
};

export type FontSet = {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
  symbol: PDFFont;
};

/** A run fragment rendered with one concrete font. */
export type Chunk = {
  text: string;
  font: PDFFont;
  size: number;
  rise: number;
  bold: boolean;
  italic: boolean;
};

/* ------------------------------------------------------------------ symbols */

const GREEK: Record<string, string> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "θ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  omicron: "ο",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  varsigma: "ς",
  tau: "τ",
  upsilon: "υ",
  phi: "φ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Upsilon: "Υ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
};

const OPERATORS: Record<string, string> = {
  times: "×",
  cdot: "·",
  pm: "±",
  mp: "∓",
  div: "÷",
  ast: "*",
  star: "⋆",
  leq: "≤",
  le: "≤",
  geq: "≥",
  ge: "≥",
  neq: "≠",
  ne: "≠",
  approx: "≈",
  equiv: "≡",
  propto: "∝",
  sim: "~",
  simeq: "≈",
  ll: "≪",
  gg: "≫",
  infty: "∞",
  partial: "∂",
  nabla: "∇",
  to: "→",
  rightarrow: "→",
  longrightarrow: "→",
  leftarrow: "←",
  Rightarrow: "⇒",
  Leftarrow: "⇐",
  leftrightarrow: "↔",
  Leftrightarrow: "⇔",
  mapsto: "↦",
  uparrow: "↑",
  downarrow: "↓",
  sum: "∑",
  prod: "∏",
  int: "∫",
  oint: "∮",
  sqrt: "√",
  in: "∈",
  notin: "∉",
  subset: "⊂",
  supset: "⊃",
  subseteq: "⊆",
  supseteq: "⊇",
  cup: "∪",
  cap: "∩",
  emptyset: "∅",
  forall: "∀",
  exists: "∃",
  neg: "¬",
  land: "∧",
  lor: "∨",
  oplus: "⊕",
  otimes: "⊗",
  perp: "⊥",
  angle: "∠",
  circ: "°",
  degree: "°",
  therefore: "∴",
  because: "∵",
  ldots: "…",
  dots: "…",
  cdots: "…",
  log: "log",
  ln: "ln",
  lg: "lg",
  sin: "sin",
  cos: "cos",
  tan: "tan",
  cot: "cot",
  sec: "sec",
  csc: "csc",
  arcsin: "arcsin",
  arccos: "arccos",
  arctan: "arctan",
  sinh: "sinh",
  cosh: "cosh",
  tanh: "tanh",
  lim: "lim",
  max: "max",
  min: "min",
  sup: "sup",
  inf: "inf",
  exp: "exp",
  mod: "mod",
  bmod: "mod",
  pmod: "(mod",
  det: "det",
  gcd: "gcd",
  lcm: "lcm",
  begin: "",
  end: "",
  left: "",
  right: "",
  big: "",
  Big: "",
  bigg: "",
  displaystyle: "",
  limits: "",
  nolimits: "",
  quad: " ",
  qquad: "  ",
  hspace: " ",
  textbf: "",
  mathbf: "",
  mathrm: "",
  mathit: "",
  operatorname: "",
  text: "",
  mathbb: "",
  mathcal: "",
  langle: "(",
  rangle: ")",
  lfloor: "[",
  rfloor: "]",
  lceil: "[",
  rceil: "]",
  vert: "|",
  Vert: "‖",
  "%": "%",
  _: "_",
  "&": "&",
  "#": "#",
  "{": "{",
  "}": "}",
  "\\": " ",
  ",": " ",
  ";": " ",
  ":": " ",
  "!": "",
  " ": " ",
};

/** Characters the Symbol font can draw that WinAnsi cannot. */
const SYMBOL_ONLY = new Set(
  Array.from(
    "αβγδεζηθικλμνξοπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ" +
      "≤≥≠≈∞→←↑↓↔⇒⇐⇔↦√∑∏∫∮∂∆∇∈∉⊂⊃⊆⊇∪∩∅∀∃¬∧∨⊕⊗⊥∠∴∵≪≫∝⋆∓−",
  ),
);

/** Characters neither standard font has; replaced by a readable equivalent. */
const APPROXIMATIONS: Record<string, string> = {
  "≡": "=",
  "≅": "≈",
  "∼": "~",
  "⟶": "→",
  "⟹": "⇒",
  "∘": "o",
  "‑": "-",
  "‒": "-",
  "―": "-",
  "′": "'",
  "″": '"',
  "\\": " ",
  "\u00a0": " ",
  "\u2009": " ",
  "\u200b": "",
  "\ufeff": "",
};

const LATIN1_EXTRA = Array.from("×±÷°µ·²³¹½¼–—“”‘’…•");

/**
 * True when Helvetica (WinAnsi) can draw the character. Basic Latin, Latin-1 and
 * the cp1252 extras are safe; everything else is left to the Symbol font.
 */
function isLatinChar(code: number): boolean {
  if (code === 9 || code === 10 || code === 13) return true;
  if (code >= 0x20 && code <= 0x7e) return true;
  if (code >= 0xa0 && code <= 0xff) return true;
  return false;
}

const LATIN_EXTRA_SET = new Set(LATIN1_EXTRA.map((ch) => ch.codePointAt(0)!));

export function sanitizeChar(ch: string): { ch: string; symbol: boolean } | null {
  const code = ch.codePointAt(0)!;
  if (isLatinChar(code) || LATIN_EXTRA_SET.has(code)) return { ch, symbol: false };
  if (SYMBOL_ONLY.has(ch)) return { ch, symbol: true };
  const approx = APPROXIMATIONS[ch];
  if (approx !== undefined) {
    if (approx === "") return null;
    return { ch: approx, symbol: SYMBOL_ONLY.has(approx) };
  }
  // Drop what cannot be drawn rather than printing a replacement box.
  return null;
}

/* ------------------------------------------------------ LaTeX normalisation */

function replaceBalanced(source: string, start: number, open: string, close: string): { inner: string; end: number } | null {
  if (source[start] !== open) return null;
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === open) depth += 1;
    else if (source[i] === close) {
      depth -= 1;
      if (depth === 0) return { inner: source.slice(start + 1, i), end: i + 1 };
    }
  }
  return null;
}

/** `\frac{a}{b}` → `(a)/(b)`, `\sqrt{x}` → `√(x)`, `\text{X}` → `X`. */
function normaliseStructures(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    if (source[i] !== "\\") {
      out += source[i];
      i += 1;
      continue;
    }
    const match = /^\\([A-Za-z]+)/.exec(source.slice(i));
    if (!match) {
      out += source[i];
      i += 1;
      continue;
    }
    const name = match[1];
    const after = i + match[0].length;

    if (name === "frac" || name === "dfrac" || name === "tfrac") {
      const a = replaceBalanced(source, after, "{", "}");
      const b = a ? replaceBalanced(source, a.end, "{", "}") : null;
      if (a && b) {
        out += `(${normaliseStructures(a.inner)})/(${normaliseStructures(b.inner)})`;
        i = b.end;
        continue;
      }
    }
    if (name === "sqrt") {
      const a = replaceBalanced(source, after, "{", "}");
      if (a) {
        out += `√(${normaliseStructures(a.inner)})`;
        i = a.end;
        continue;
      }
    }
    if (["text", "mathrm", "mathbf", "mathit", "operatorname", "textnormal", "mbox"].includes(name)) {
      const a = replaceBalanced(source, after, "{", "}");
      if (a) {
        out += normaliseStructures(a.inner);
        i = a.end;
        continue;
      }
    }
    if (name === "overline" || name === "bar") {
      const a = replaceBalanced(source, after, "{", "}");
      if (a) {
        const inner = normaliseStructures(a.inner).trim();
        // No combining overline exists in the standard fonts, so negation is
        // written with the logical NOT sign the Symbol font provides.
        out += /^[A-Za-z0-9α-ωΑ-Ω]$/.test(inner) ? `¬${inner}` : `¬(${inner})`;
        i = a.end;
        continue;
      }
    }
    if (name === "vec") {
      const a = replaceBalanced(source, after, "{", "}");
      if (a) {
        out += `${normaliseStructures(a.inner)}`;
        i = a.end;
        continue;
      }
    }
    if (name === "begin" || name === "end") {
      const a = replaceBalanced(source, after, "{", "}");
      i = a ? a.end : after;
      continue;
    }
    out += match[0];
    i = after;
  }
  return out;
}

/** Replace `\alpha`-style commands with the glyphs the Symbol font can draw. */
function mapCommands(source: string): string {
  return source.replace(/\\([A-Za-z]+|.)/gs, (_whole, name: string) => {
    if (GREEK[name] !== undefined) return GREEK[name];
    if (OPERATORS[name] !== undefined) return OPERATORS[name];
    // Unknown command: keep the readable name instead of the backslash noise.
    return name.replace(/_/g, " ");
  });
}

/** Strips Markdown/LaTeX delimiters so nothing raw can reach the page. */
export function preprocessInline(source: string): string {
  let text = source.replace(/\r\n?/g, "\n");
  text = text.replace(/\\\[/g, "$$").replace(/\\\]/g, "$$");
  text = text.replace(/\\\(/g, "$").replace(/\\\)/g, "$");
  text = text.replace(/\\\|/g, "|");
  text = normaliseStructures(text);
  text = mapCommands(text);
  text = text.replace(/\\/g, "");
  return text;
}

/* ------------------------------------------------------------- inline parse */

function pushRun(runs: Run[], text: string, style: { bold: boolean; italic: boolean }, script: Script) {
  if (!text) return;
  const last = runs[runs.length - 1];
  if (last && last.bold === style.bold && last.italic === style.italic && last.script === script) {
    last.text += text;
    return;
  }
  runs.push({ text, bold: style.bold, italic: style.italic, script });
}

function readGroup(source: string, start: number): { inner: string; end: number } {
  if (source[start] === "{") {
    const balanced = replaceBalanced(source, start, "{", "}");
    if (balanced) return balanced;
  }
  const single = /^[A-Za-z0-9.+\-]+/.exec(source.slice(start));
  if (single) return { inner: single[0], end: start + single[0].length };
  return { inner: source[start] ?? "", end: Math.min(start + 1, source.length) };
}

/**
 * Parses one line of inline Markdown with LaTeX-ish scripts into styled runs.
 *
 * Handles `**bold**`, `*italic*`, `_italic_`, `` `code` ``, `$x^2$`, `x^{2}`,
 * `x_{i}`, and leaves no delimiters behind.
 */
export function parseInline(source: string): Run[] {
  const text = preprocessInline(source);
  const runs: Run[] = [];
  let bold = false;
  let italic = false;
  let math = false;
  let buffer = "";
  let i = 0;

  const flush = () => {
    pushRun(runs, buffer, { bold, italic }, "none");
    buffer = "";
  };

  while (i < text.length) {
    const ch = text[i];

    if (ch === "$") {
      flush();
      math = !math;
      i += 1;
      continue;
    }

    if (!math && text.startsWith("**", i)) {
      flush();
      bold = !bold;
      i += 2;
      continue;
    }

    if (!math && ch === "*") {
      flush();
      italic = !italic;
      i += 1;
      continue;
    }

    if (!math && ch === "_" && text[i + 1] !== "_" && text[i + 1] !== "(") {
      // `_italic_` only when it closes later; otherwise it is a literal underscore.
      const close = text.indexOf("_", i + 1);
      if (close > i + 1) {
        flush();
        italic = !italic;
        i += 1;
        continue;
      }
    }

    if (ch === "`") {
      flush();
      i += 1;
      continue;
    }

    if (ch === "^" || (ch === "_" && (math || text[i + 1] === "{"))) {
      flush();
      const group = readGroup(text, i + 1);
      pushRun(runs, group.inner, { bold, italic }, ch === "^" ? "super" : "sub");
      i = group.end;
      continue;
    }

    if (ch === "{" || ch === "}") {
      // Remaining braces are grouping only.
      i += 1;
      continue;
    }

    buffer += ch;
    i += 1;
  }

  flush();

  // Final sanitation: drop undrawable characters and any stray markup.
  return runs
    .map((run) => ({
      ...run,
      text: Array.from(run.text.replace(/\$/g, ""))
        .map((ch) => sanitizeChar(ch)?.ch ?? "")
        .join(""),
    }))
    .filter((run) => run.text.length > 0);
}

/* ----------------------------------------------------------------- wrapping */

function pickFont(fonts: FontSet, run: Run, symbol: boolean): PDFFont {
  if (symbol) return fonts.symbol;
  if (run.bold && run.italic) return fonts.boldItalic;
  if (run.bold) return fonts.bold;
  if (run.italic) return fonts.italic;
  return fonts.regular;
}

/** Splits a run into chunks that each use a single font. */
export function toChunks(run: Run, fonts: FontSet, size: number): Chunk[] {
  const scale = run.script === "none" ? 1 : 0.72;
  const chunkSize = size * scale;
  const rise = run.script === "super" ? size * 0.34 : run.script === "sub" ? -size * 0.2 : 0;
  const chunks: Chunk[] = [];
  let current: Chunk | null = null;

  for (const ch of Array.from(run.text)) {
    const info = sanitizeChar(ch);
    if (!info) continue;
    const font = pickFont(fonts, run, info.symbol);
    const bold = info.symbol ? false : run.bold;
    const italic = info.symbol ? false : run.italic;
    if (current && current.font === font && current.bold === bold && current.italic === italic) {
      current.text += info.ch;
      continue;
    }
    current = { text: info.ch, font, size: chunkSize, rise, bold, italic };
    chunks.push(current);
  }
  return chunks;
}

export function chunksWidth(chunks: Chunk[]): number {
  let width = 0;
  for (const chunk of chunks) {
    width += chunk.font.widthOfTextAtSize(chunk.text, chunk.size);
  }
  return width;
}

export function runsWidth(runs: Run[], fonts: FontSet, size: number): number {
  let width = 0;
  for (const run of runs) width += chunksWidth(toChunks(run, fonts, size));
  return width;
}

type Piece = { text: string; run: Run };

/**
 * Greedy word wrap across mixed styles. Returns one array of runs per line, so
 * bold/italic/superscript boundaries are preserved exactly across line breaks.
 */
export function wrapRuns(runs: Run[], fonts: FontSet, size: number, maxWidth: number): Run[][] {
  const words: Piece[][] = [];
  let current: Piece[] = [];

  for (const run of runs) {
    const parts = run.text.split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        if (current.length) {
          words.push(current);
          current = [];
        }
        continue;
      }
      current.push({ text: part, run });
    }
  }
  if (current.length) words.push(current);

  const spaceWidth = Math.max(fonts.regular.widthOfTextAtSize(" ", size), 2);
  const lines: Run[][] = [];
  let line: Run[] = [];
  let lineWidth = 0;

  const appendLine = () => {
    if (line.length) lines.push(line);
    line = [];
    lineWidth = 0;
  };

  for (const word of words) {
    const wordRuns: Run[] = word.map((piece) => ({ ...piece.run, text: piece.text }));
    const wordWidth = runsWidth(wordRuns, fonts, size);

    if (lineWidth > 0 && lineWidth + spaceWidth + wordWidth > maxWidth) {
      appendLine();
    }

    if (wordWidth > maxWidth) {
      // A single unbreakable token wider than the column: break it by character.
      let buffer: Run[] = [];
      let width = lineWidth;
      for (const run of wordRuns) {
        for (const ch of Array.from(run.text)) {
          const pieceWidth = runsWidth([{ ...run, text: ch }], fonts, size);
          if (width + pieceWidth > maxWidth && width > 0) {
            if (buffer.length) line.push(...buffer);
            appendLine();
            buffer = [];
            width = 0;
          }
          buffer.push({ ...run, text: ch });
          width += pieceWidth;
        }
      }
      line.push(...buffer);
      lineWidth = width;
      continue;
    }

    if (line.length && lineWidth > 0) {
      const last = line[line.length - 1];
      line.push({ text: " ", bold: last.bold, italic: last.italic, script: "none" });
      lineWidth += spaceWidth;
    }
    line.push(...wordRuns);
    lineWidth += wordWidth;
  }
  appendLine();
  return lines.length ? lines : [[]];
}
