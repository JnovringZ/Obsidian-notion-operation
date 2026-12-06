const RE_LIST = /^(\s*)(?:[-*+]|\d+[.)])([ \t]+)/;

/** Markdown content column immediately after a list marker. */
export function listContentIndent(text: string): number | null {
  const m = text.match(RE_LIST);
  if (!m) return null;
  // Tabs advance to a four-column stop. Counting characters would report
  // "-   item" as column 2 even though its content really begins at 4.
  let column = 0;
  for (const ch of m[0]) {
    column += ch === "\t" ? 4 - (column % 4) : 1;
  }
  return column;
}

