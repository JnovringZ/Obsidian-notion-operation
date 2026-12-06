export interface TablePasteDependencies {
  quoteMarkerPrefix(text: string): string | null;
  buildQuotedPaste(lineText: string, cursor: number, markdown: string): string | null;
  formatTable(markdown: string): string;
  parseCalloutHeader(text: string): unknown;
  quoteDepth(text: string): number;
}

export interface TablePasteLanding {
  insert: string;
  caretLineOffset: number;
  caretCh: number;
}

/** Table clipboard conversion and blank-line placement rules. */
export function createTablePasteHelpers(deps: TablePasteDependencies) {
  const blankPasteLine = (text: string): boolean =>
    text.slice(deps.quoteMarkerPrefix(text)?.length ?? 0).trim() === "";

  const htmlHasTable = (html: string | null | undefined): boolean =>
    !!html && /<table[\s>]/i.test(html);

  const splitDelimitedRow = (line: string, delimiter: string): string[] => {
    if (delimiter === "\t") return line.split("\t");
    const cells: string[] = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"') {
          if (line[i + 1] === '"') { cell += '"'; i++; }
          else quoted = false;
        } else cell += ch;
      } else if (ch === '"' && cell.trim() === "") {
        cell = "";
        quoted = true;
      } else if (ch === delimiter) {
        cells.push(cell);
        cell = "";
      } else cell += ch;
    }
    cells.push(cell);
    return cells;
  };

  const delimitedTextToTable = (text: string, format = deps.formatTable): string | null => {
    const lines = text.replace(/\r\n?/g, "\n").split("\n").filter((line) => line.trim() !== "");
    if (lines.length === 0) return null;
    const delimiter = lines.some((line) => line.includes("\t")) ? "\t" : ",";
    const rows = lines.map((line) =>
      splitDelimitedRow(line, delimiter).map((cell) =>
        cell.replace(/[\r\n]+/g, " ").trim().replace(/\\?\|/g, "\\|")
      )
    );
    const width = Math.max(...rows.map((cells) => cells.length));
    for (const cells of rows) while (cells.length < width) cells.push("");
    const row = (cells: string[]) => "| " + cells.join(" | ") + " |";
    const md = [row(rows[0]), row(Array(width).fill("---")), ...rows.slice(1).map(row)].join("\n");
    return format(md);
  };

  const tablePasteReplacement = (lineText: string, md: string): string => {
    const prefix = deps.quoteMarkerPrefix(lineText);
    return prefix == null ? md : deps.buildQuotedPaste(lineText, prefix.length, md) ?? md;
  };

  const tablePasteLanding = (
    lineText: string,
    nextLineText: string | null,
    md: string,
    around: { previous?: string | null; following?: string | null } = {}
  ): TablePasteLanding => {
    const prefix = deps.quoteMarkerPrefix(lineText) ?? "";
    const previous = around.previous ?? null;
    const following = around.following ?? null;
    const lead = previous !== null && !blankPasteLine(previous) &&
      !(deps.parseCalloutHeader(previous) && deps.quoteDepth(lineText) >= deps.quoteDepth(previous))
      ? "\n" + prefix : "";
    const replacement = lead + tablePasteReplacement(lineText, md);
    const rows = replacement.split("\n").length;
    const nextBlank = nextLineText !== null && blankPasteLine(nextLineText);
    const nextFree = nextBlank &&
      (deps.quoteMarkerPrefix(nextLineText) ?? "").trimEnd() === prefix.trimEnd() &&
      (following === null || blankPasteLine(following));
    if (nextFree) return { insert: replacement, caretLineOffset: rows, caretCh: nextLineText.length };
    const seam = nextLineText !== null && !nextBlank ? "\n" + prefix.trimEnd() : "";
    return { insert: replacement + "\n" + prefix + seam, caretLineOffset: rows, caretCh: prefix.length };
  };

  return { blankPasteLine, htmlHasTable, splitDelimitedRow, delimitedTextToTable, tablePasteReplacement, tablePasteLanding };
}
