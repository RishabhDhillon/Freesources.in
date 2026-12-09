/**
 * Normalises model output so the chat surfaces read like a normal assistant
 * answer instead of a wall of decoration.
 *
 * The tutor and the operations copilot are both told to answer in light
 * Markdown, but a prompt is a request, not a guarantee. Models still emit
 * emoji, `=====` rules, star-only separators, deep heading levels and doubled
 * blank lines. The renderer handles real Markdown; this strips the noise so
 * nothing decorative reaches the student's screen.
 */

const EMOJI =
  /[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{2B00}-\u{2BFF}]/gu;

/** Lines that are nothing but a repeated symbol are visual noise, not content. */
function isNoiseRule(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 4) return false;
  if (/^[-=_*~#]{4,}$/.test(trimmed)) return true;
  return false;
}

export function cleanChatText(input: string): string {
  if (!input) return "";

  let text = input.replace(/\r\n?/g, "\n");

  // A model that wraps the whole answer in a fenced block is not showing code.
  const fenced = text.match(/^\s*```(?:markdown|md)?\n([\s\S]*?)\n```\s*$/);
  if (fenced) text = fenced[1];

  text = text.replace(EMOJI, "");

  const lines = text.split("\n").map((line) => {
    // Normalise bullet glyphs the renderer does not recognise.
    let next = line.replace(/^\s*[•▪◦]\s+/, "- ");
    // Bold-only headings ("**Unit 1**") become real headings.
    const boldHeading = next.match(/^\s*\*\*([^*]{3,80})\*\*:?\s*$/);
    if (boldHeading) next = `### ${boldHeading[1].trim()}`;
    // Collapse headings deeper than three levels; four levels in a chat panel
    // looks like a broken table of contents.
    next = next.replace(/^\s*#{4,6}\s+/, "### ");
    return next;
  });

  const kept: string[] = [];
  let blankRun = 0;
  for (const line of lines) {
    if (isNoiseRule(line)) {
      // A rule directly between two blank lines is pure decoration.
      if (kept.length === 0 || kept[kept.length - 1].trim() === "") continue;
      kept.push("---");
      blankRun = 0;
      continue;
    }
    if (line.trim() === "") {
      blankRun += 1;
      if (blankRun > 1) continue;
      kept.push("");
      continue;
    }
    blankRun = 0;
    kept.push(line.replace(/\s+$/, ""));
  }

  return kept.join("\n").trim();
}

/** Plain text for speech synthesis: no Markdown syntax read aloud. */
export function speakableText(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_`>]/g, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\|/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}
