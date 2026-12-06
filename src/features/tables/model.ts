import { structuralContentPrefix } from "../../shared/markdown/structure";

/* ------------------------------------------------------------------ */
/* Table model (parse / format / edit)                                 */
/* ------------------------------------------------------------------ */

export const RE_TABLE = /^\s*\|/;

/**
 * A table row and the structural prefix it carries: indentation plus any
 * quote markers, captured as group 1.
 *
 * The prefix is the ONLY thing about a quoted table that differs from a
 * plain one. Everything below works from the first "|" onward — pipe
 * offsets, cell parsing, navigation, colour markers — so teaching the
 * model where a row's cells begin is enough to make a table inside a
 * Callout editable, without a projection or a second code path.
 *
 * `RE_TABLE` stays whitespace-only on purpose: it decides *block*
 * structure, where a quoted row is a row of its quote and must reach
 * getBlockRange()'s quote branch first.
 */
const RE_DELIM_ROW_CONTENT = /^\|(?:\s*:?-+:?\s*\|)+\s*$/;

function tableRowParts(text: string): { prefix: string; content: string } | null {
  const prefix = structuralContentPrefix(text);
  if (text[prefix.length] !== "|") return null;
  return { prefix, content: text.slice(prefix.length) };
}

/** Whether a source row is a table row, inside a quote/Callout or not. */
export function isTableRow(text: string): boolean {
  return tableRowParts(text) != null;
}

/** The indentation and quote markers a table row carries ("" when plain). */
export function tableRowPrefix(text: string): string {
  return tableRowParts(text)?.prefix ?? "";
}

export function isDelimRow(line: string): boolean {
  const row = tableRowParts(line);
  return !!row && RE_DELIM_ROW_CONTENT.test(row.content);
}

export function pipePositions(line: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") {
      i++;
      continue;
    }
    if (line[i] === "|") out.push(i);
  }
  return out;
}

/** Trimmed cell texts of a row (surrounding pipes dropped, "\|" kept). */
export function parseRow(line: string): string[] {
  const pipes = pipePositions(line);
  if (pipes.length === 0) return [line.trim()];
  const cells: string[] = [];
  for (let i = 0; i < pipes.length - 1; i++) {
    cells.push(line.slice(pipes[i] + 1, pipes[i + 1]).trim());
  }
  // A row typed without its closing pipe still has a last cell.
  const tail = line.slice(pipes[pipes.length - 1] + 1).trim();
  if (tail) cells.push(tail);
  return cells;
}

/** Symbols outside the emoji blocks that fonts render as a two-column
 *  emoji by default (Unicode Emoji_Presentation), as inclusive ranges. */
const EMOJI_PRESENTATION_RANGES: [number, number][] = [
  [0x231a, 0x231b], [0x23e9, 0x23ec], [0x23f0, 0x23f0], [0x23f3, 0x23f3],
  [0x25fd, 0x25fe], [0x2614, 0x2615], [0x2648, 0x2653], [0x267f, 0x267f],
  [0x2693, 0x2693], [0x26a1, 0x26a1], [0x26aa, 0x26ab], [0x26bd, 0x26be],
  [0x26c4, 0x26c5], [0x26ce, 0x26ce], [0x26d4, 0x26d4], [0x26ea, 0x26ea],
  [0x26f2, 0x26f3], [0x26f5, 0x26f5], [0x26fa, 0x26fa], [0x26fd, 0x26fd],
  [0x2705, 0x2705], [0x270a, 0x270b], [0x2728, 0x2728], [0x274c, 0x274c],
  [0x274e, 0x274e], [0x2753, 0x2755], [0x2757, 0x2757], [0x2795, 0x2797],
  [0x27b0, 0x27b0], [0x27bf, 0x27bf], [0x2b1b, 0x2b1c], [0x2b50, 0x2b50],
  [0x2b55, 0x2b55],
];

/** Rendered width of cell text: CJK, fullwidth characters and emoji
 *  occupy two columns, so mixed Chinese/English tables still align in the
 *  editor. HTML tags (color markers, inline spans) render invisibly and an
 *  escaped pipe renders as one character — neither counts. Combining marks,
 *  variation selectors, skin tones and the joiner-glued members of a ZWJ
 *  sequence (👨‍👩‍👧 is one glyph) take no column of their own. */
export function displayWidth(s: string): number {
  s = s.replace(/<[^>]*>/g, "").replace(/\\\|/g, "|");
  let w = 0;
  let afterJoiner = false;
  let afterRegional = false;
  let prevNarrowSymbol = false;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    const glued = afterJoiner;
    afterJoiner = c === 0x200d;
    const regional = c >= 0x1f1e6 && c <= 0x1f1ff;
    const flagTail = regional && afterRegional;
    afterRegional = regional && !afterRegional;
    if (c === 0xfe0f && prevNarrowSymbol) {
      // U+FE0F asks for emoji presentation of a text-default symbol
      // (❤ + FE0F is the red heart emoji): the pair takes two columns.
      w += 1;
      prevNarrowSymbol = false;
      continue;
    }
    if (
      glued ||
      flagTail ||
      c === 0x200d || // zero-width joiner
      c === 0x20e3 || // combining keycap
      (c >= 0xfe0e && c <= 0xfe0f) || // variation selectors
      (c >= 0x1f3fb && c <= 0x1f3ff) || // skin tone modifiers
      (c >= 0x0300 && c <= 0x036f) // combining diacritics
    ) {
      continue;
    }
    const wide =
      (c >= 0x1100 && c <= 0x115f) || // Hangul Jamo
      (c >= 0x2e80 && c <= 0xa4cf) || // CJK radicals … Yi syllables
      (c >= 0xac00 && c <= 0xd7a3) || // Hangul syllables
      (c >= 0xf900 && c <= 0xfaff) || // CJK compatibility ideographs
      (c >= 0xfe30 && c <= 0xfe4f) || // CJK compatibility forms
      (c >= 0xff00 && c <= 0xff60) || // fullwidth forms
      (c >= 0xffe0 && c <= 0xffe6) ||
      (c >= 0x1f000 && c <= 0x1faff) || // emoji blocks
      (c >= 0x20000 && c <= 0x3fffd) || // CJK extensions B+
      EMOJI_PRESENTATION_RANGES.some(([lo, hi]) => c >= lo && c <= hi);
    w += wide ? 2 : 1;
    // Symbols and dingbats that FE0F can promote; letters and digits
    // (1️⃣ is a keycap, still one column) it cannot.
    prevNarrowSymbol = !wide && c >= 0x2000 && c <= 0x2bff;
  }
  return w;
}

/** Pretty-print a table: pad every column to its widest cell (CJK-aware)
 *  and rebuild the delimiter row, preserving alignment colons. */
export function formatTable(text: string): string {
  const lines = text.split("\n");
  const indent = tableRowPrefix(lines[0]);
  const rows = lines.map(parseRow);
  const delims = lines.map(isDelimRow);
  const nCols = Math.max(...rows.map((r) => r.length));
  const widths: number[] = [];
  for (let c = 0; c < nCols; c++) {
    let w = 3;
    rows.forEach((r, i) => {
      if (!delims[i]) w = Math.max(w, displayWidth(r[c] ?? ""));
    });
    widths.push(w);
  }
  return lines
    .map((_, i) => {
      const cells = widths.map((w, c) => {
        if (delims[i]) {
          const cell = rows[i][c] ?? "---";
          const left = cell.startsWith(":");
          const right = cell.endsWith(":");
          const dashes = "-".repeat(Math.max(1, w - (left ? 1 : 0) - (right ? 1 : 0)));
          return " " + (left ? ":" : "") + dashes + (right ? ":" : "") + " ";
        }
        const cell = rows[i][c] ?? "";
        return " " + cell + " ".repeat(w - displayWidth(cell)) + " ";
      });
      return indent + "|" + cells.join("|") + "|";
    })
    .join("\n");
}

/** A blank row with n columns: "|   |   |". */
export function emptyRow(n: number, indent = ""): string {
  return indent + "|" + Array(n).fill("   ").join("|") + "|";
}

/** Markdown skeleton for a rendered `rows` × `cols` table. The delimiter
 * row is structural and does not count toward the rendered row total. */
export function buildTableTemplate(rows = 3, cols = 3): string {
  rows = Math.max(1, Math.min(20, Math.floor(rows) || 1));
  cols = Math.max(1, Math.min(20, Math.floor(cols) || 1));
  const cells = Array(cols).fill("     ");
  const header = [...cells];
  header[0] = " ‸    ";
  const line = (values: string[]) => `|${values.join("|")}|`;
  const out = [line(header), line(Array(cols).fill(" --- "))];
  for (let row = 1; row < rows; row++) out.push(line(cells));
  return out.join("\n");
}

/** Append an empty row and re-align the whole table. */
export function tableAddRow(text: string): string {
  return tableInsertRow(text, text.split("\n").length - 1, "below");
}

/** Insert an empty body row immediately below the header delimiter. */
export function tableAddRowTop(text: string): string {
  return tableInsertRow(text, 0, "below");
}

/** Append an empty column on the right and re-align the whole table. */
export function tableAddColumn(text: string): string {
  const out = text.split("\n").map((l) => {
    const body = l.replace(/\s*$/, "");
    const closed = body.endsWith("|") ? body : body + " |";
    return closed + (isDelimRow(l) ? " --- |" : "   |");
  });
  return formatTable(out.join("\n"));
}

/** A table as parsed rows (cells + delimiter flag), padded to a rectangle. */
interface ParsedTable {
  indent: string;
  rows: { delim: boolean; cells: string[] }[];
  nCols: number;
}

function parseTable(text: string): ParsedTable {
  const lines = text.split("\n");
  const indent = tableRowPrefix(lines[0]);
  const rows = lines.map((l) => ({ delim: isDelimRow(l), cells: parseRow(l) }));
  const nCols = Math.max(1, ...rows.map((r) => r.cells.length));
  for (const r of rows) while (r.cells.length < nCols) r.cells.push(r.delim ? "---" : "");
  return { indent, rows, nCols };
}

/** Reassemble parsed rows into aligned markdown. */
function rebuildTable({ indent, rows }: ParsedTable): string {
  const raw = rows
    .map((r) => indent + "|" + r.cells.map((c) => ` ${c} `).join("|") + "|")
    .join("\n");
  return formatTable(raw);
}

/** Index of the delimiter row, or -1 for a header-only fragment. */
function delimIndex(rows: { delim: boolean }[]): number {
  return rows.findIndex((r) => r.delim);
}

/** Markdown row index at which an above/below insertion will land. Keeping
 * this separate makes cursor re-homing use exactly the same clamping rules
 * as the edit itself (especially when invoked from the header row). */
export function tableInsertRowIndex(
  text: string,
  row: number,
  where: "above" | "below"
): number {
  const tbl = parseTable(text);
  const d = delimIndex(tbl.rows);
  const minBody = d < 0 ? 2 : d + 1;
  // Synthesizing a missing delimiter shifts every pre-existing row after
  // the header down by one before the relative insertion is calculated.
  const mappedRow = d < 0 && row >= 1 ? row + 1 : row;
  const requested = where === "below" ? mappedRow + 1 : mappedRow;
  const finalLength = tbl.rows.length + (d < 0 ? 1 : 0);
  return Math.max(minBody, Math.min(requested, finalLength));
}

/** Insert a blank row above/below `row`, never between header and delimiter. */
export function tableInsertRow(text: string, row: number, where: "above" | "below"): string {
  const tbl = parseTable(text);
  const at = tableInsertRowIndex(text, row, where);
  if (delimIndex(tbl.rows) < 0) {
    tbl.rows.splice(1, 0, { delim: true, cells: Array(tbl.nCols).fill("---") });
  }
  tbl.rows.splice(at, 0, { delim: false, cells: Array(tbl.nCols).fill("") });
  return rebuildTable(tbl);
}

/** Delete a body row (header and delimiter are protected — no-op there). */
export function tableDeleteRow(text: string, row: number): string {
  const tbl = parseTable(text);
  const d = delimIndex(tbl.rows);
  if (row <= (d < 0 ? 0 : d) || row >= tbl.rows.length) return text;
  tbl.rows.splice(row, 1);
  return rebuildTable(tbl);
}

/** Insert a blank column left/right of `col`. */
export function tableInsertColumn(text: string, col: number, where: "left" | "right"): string {
  // The table tint marker is anchored to the first header cell. Moving a
  // column across that cell must move the marker too, rather than leaving a
  // stale marker in a later column that can no longer be recolored/cleared.
  const tableColor = tableBgColor(text);
  const tbl = parseTable(text.replace(RE_TBL_MARKER, ""));
  const at = Math.max(0, Math.min(where === "right" ? col + 1 : col, tbl.nCols));
  for (const r of tbl.rows) r.cells.splice(at, 0, r.delim ? "---" : "");
  return tableWithBg(rebuildTable(tbl), tableColor);
}

/** Delete a column (no-op on a single-column table). */
export function tableDeleteColumn(text: string, col: number): string {
  const tbl = parseTable(text);
  if (tbl.nCols <= 1) return text;
  const tableColor = tableBgColor(text);
  // Remove every old table marker before rebuilding, then restore exactly
  // one marker in the new first header cell.
  const clean = parseTable(text.replace(RE_TBL_MARKER, ""));
  const at = Math.max(0, Math.min(col, tbl.nCols - 1));
  for (const r of clean.rows) r.cells.splice(at, 1);
  return tableWithBg(rebuildTable(clean), tableColor);
}

/** First markdown row index that is a body row: everything from there on
 *  may move, be duplicated or sorted; the header (and delimiter) may not. */
function tableBodyStart(rows: { delim: boolean }[]): number {
  const d = delimIndex(rows);
  return d < 0 ? 1 : d + 1;
}

/** Swap body row `row` with its neighbour above (`dir` -1) or below
 *  (`dir` 1). The header and the delimiter never move, and a row never
 *  crosses them: a no-op returns the text unchanged. */
export function tableMoveRow(text: string, row: number, dir: -1 | 1): string {
  const tbl = parseTable(text);
  const first = tableBodyStart(tbl.rows);
  const target = row + dir;
  if (row < first || target < first || row >= tbl.rows.length || target >= tbl.rows.length) {
    return text;
  }
  [tbl.rows[row], tbl.rows[target]] = [tbl.rows[target], tbl.rows[row]];
  return rebuildTable(tbl);
}

/** Swap column `col` with its neighbour left (`dir` -1) or right (`dir`
 *  1) in every row, delimiter included, so alignment colons travel with
 *  their column. A no-op at either edge. */
export function tableMoveColumn(text: string, col: number, dir: -1 | 1): string {
  const tbl = parseTable(text);
  const target = col + dir;
  if (col < 0 || target < 0 || col >= tbl.nCols || target >= tbl.nCols) return text;
  // The table tint marker is anchored to the first header cell: lift it
  // out before the swap and put it back afterwards, or a column moved
  // across that cell would carry the marker away (see tableInsertColumn).
  const tableColor = tableBgColor(text);
  const clean = parseTable(text.replace(RE_TBL_MARKER, ""));
  for (const r of clean.rows) {
    [r.cells[col], r.cells[target]] = [r.cells[target], r.cells[col]];
  }
  return tableWithBg(rebuildTable(clean), tableColor);
}

/** Insert a copy of body row `row` directly below it (cell colors travel
 *  with the copy). The header and delimiter cannot be duplicated. */
export function tableDuplicateRow(text: string, row: number): string {
  const tbl = parseTable(text);
  if (row < tableBodyStart(tbl.rows) || row >= tbl.rows.length) return text;
  tbl.rows.splice(row + 1, 0, { delim: false, cells: [...tbl.rows[row].cells] });
  return rebuildTable(tbl);
}

/** The text a sort compares: the cell without its color wrapper, table
 *  marker or any inline HTML. */
function sortKeyOf(cell: string): string {
  const inner = splitTableMarkers(cell).inner;
  const unwrapped = inner.match(RE_CELL_BG)?.[1] ?? inner;
  return unwrapped.replace(/<[^>]*>/g, "").trim();
}

/**
 * Sort the body rows by column `col` (header and delimiter stay put), in
 * natural order — "item 2" before "item 10", case and accents ignored —
 * and stably, so rows equal in that column keep their order. `rowMap`
 * gives each original markdown row's new index, so a caret can follow
 * the row it was in. A header-only fragment (no delimiter) is left alone.
 */
export function tableSortByColumn(
  text: string,
  col: number,
  dir: "asc" | "desc"
): { text: string; rowMap: number[] } {
  const tbl = parseTable(text);
  const d = delimIndex(tbl.rows);
  const identity = tbl.rows.map((_, i) => i);
  if (d < 0 || col < 0 || col >= tbl.nCols) return { text, rowMap: identity };
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const body = tbl.rows
    .map((r, index) => ({ r, index, key: sortKeyOf(r.cells[col] ?? "") }))
    .slice(d + 1);
  const sign = dir === "asc" ? 1 : -1;
  body.sort((a, b) => sign * collator.compare(a.key, b.key));
  const rowMap = [...identity];
  body.forEach((entry, i) => {
    rowMap[entry.index] = d + 1 + i;
  });
  tbl.rows = [...tbl.rows.slice(0, d + 1), ...body.map((entry) => entry.r)];
  return { text: rebuildTable(tbl), rowMap };
}

/** A cursor-relative table edit and where the caret lands afterwards
 *  (only asked when the edit changed something). The command palette,
 *  the right-click menu and the toolbar overflow share these. */
export interface TableEditRecipe {
  edit: (text: string, row: number, col: number) => string;
  target: (row: number, col: number, oldText: string, newText: string) => { row: number; col: number };
}

export type TableStructureEdit =
  | "move-row-up"
  | "move-row-down"
  | "move-column-left"
  | "move-column-right"
  | "duplicate-row"
  | "sort-asc"
  | "sort-desc";

/** The edit behind each structural table command, with a caret target
 *  that follows the moved row or column (the copy, for a duplicate; the
 *  row's new place, for a sort). Fresh closures each call: a sort keeps
 *  its row map between the edit and the target. */
export function tableEditRecipe(kind: TableStructureEdit): TableEditRecipe {
  switch (kind) {
    case "move-row-up":
      return { edit: (t, r) => tableMoveRow(t, r, -1), target: (r, c) => ({ row: r - 1, col: c }) };
    case "move-row-down":
      return { edit: (t, r) => tableMoveRow(t, r, 1), target: (r, c) => ({ row: r + 1, col: c }) };
    case "move-column-left":
      return { edit: (t, _r, c) => tableMoveColumn(t, c, -1), target: (r, c) => ({ row: r, col: c - 1 }) };
    case "move-column-right":
      return { edit: (t, _r, c) => tableMoveColumn(t, c, 1), target: (r, c) => ({ row: r, col: c + 1 }) };
    case "duplicate-row":
      return { edit: (t, r) => tableDuplicateRow(t, r), target: (r, c) => ({ row: r + 1, col: c }) };
    case "sort-asc":
    case "sort-desc": {
      let rowMap: number[] | null = null;
      return {
        edit: (t, _r, c) => {
          const sorted = tableSortByColumn(t, c, kind === "sort-asc" ? "asc" : "desc");
          rowMap = sorted.rowMap;
          return sorted.text;
        },
        target: (r, c) => ({ row: rowMap?.[r] ?? r, col: c }),
      };
    }
  }
}

/** Which structural edits apply at (row, col) of a table, for graying
 *  out menu rows: a header row cannot move or be duplicated, an edge
 *  column cannot move outward, and a sort needs a delimiter and two body
 *  rows. */
export function tableStructureEditEnabled(
  text: string,
  row: number,
  col: number,
  kind: TableStructureEdit
): boolean {
  const tbl = parseTable(text);
  const first = tableBodyStart(tbl.rows);
  const last = tbl.rows.length - 1;
  const onBody = row >= first && row <= last && !tbl.rows[row].delim;
  switch (kind) {
    case "move-row-up":
      return onBody && row > first;
    case "move-row-down":
      return onBody && row < last;
    case "duplicate-row":
      return onBody;
    case "move-column-left":
      return col > 0 && col < tbl.nCols;
    case "move-column-right":
      return col >= 0 && col < tbl.nCols - 1;
    case "sort-asc":
    case "sort-desc":
      return delimIndex(tbl.rows) >= 0 && last - first >= 1;
  }
}

/** Menu rows for the structural edits, in the order every surface shows
 *  them: row moves and duplicate, column moves, then the sorts. */
export const TABLE_STRUCTURE_ROWS: { kind: TableStructureEdit; title: string; icon: string }[] = [
  { kind: "duplicate-row", title: "Duplicate row", icon: "copy" },
  { kind: "move-row-up", title: "Move row up", icon: "arrow-up" },
  { kind: "move-row-down", title: "Move row down", icon: "arrow-down" },
  { kind: "move-column-left", title: "Move table column left", icon: "arrow-left" },
  { kind: "move-column-right", title: "Move table column right", icon: "arrow-right" },
  // Obsidian 1.13's Lucide set spells these without the inner dash; an
  // unknown id renders no glyph and shifts the row's title left.
  { kind: "sort-asc", title: "Sort column A→Z", icon: "arrow-down-az" },
  { kind: "sort-desc", title: "Sort column Z→A", icon: "arrow-down-za" },
];

/** Icons of the table's two deletes, on the toolbar and in every menu. */
export const TABLE_DELETE_ICONS = { row: "rows-2", column: "columns-2" } as const;

/* ---------- Per-table / per-cell backgrounds ----------------------- */
/* Colors live in the markdown itself as class-only spans, so they      */
/* survive sync/copy and render in reading view: a cell's content is    */
/* wrapped in <span class="nf-cell-COLOR">…</span>, and a whole table   */
/* carries an invisible <span class="nf-tbl-COLOR"></span> marker in    */
/* its first header cell. styles.css turns the markers into cell / row  */
/* tints via :has().                                                    */

const RE_CELL_BG = /^<span class="nf-cell-[a-z]+">([\s\S]*)<\/span>$/;
const RE_CELL_BG_COLOR = /^<span class="nf-cell-([a-z]+)">/;
const RE_TBL_MARKER = /<span class="nf-tbl-[a-z]+"><\/span>[ \t]*/g;
const RE_TBL_COLOR = /<span class="nf-tbl-([a-z]+)"><\/span>/;

/** A whole-table marker shares the first header cell with its content but
 * is not part of that cell's background wrapper. Pull it out before reading
 * or replacing nf-cell-* so the two independent colors never nest/corrupt
 * each other, regardless of which one the user applied first. */
function splitTableMarkers(content: string): { markers: string; inner: string } {
  const markers: string[] = [];
  const inner = content
    .replace(RE_TBL_MARKER, (marker) => {
      markers.push(marker.trim());
      return "";
    })
    .trim();
  return { markers: markers.join(""), inner };
}

/** Stored background color of one cell, if present. */
export function cellBgColorAt(text: string, row: number, col: number): string | null {
  const lines = text.split("\n");
  if (row < 0 || row >= lines.length || isDelimRow(lines[row])) return null;
  const cell = parseRow(lines[row])[col] ?? "";
  return splitTableMarkers(cell).inner.match(RE_CELL_BG_COLOR)?.[1] ?? null;
}

/** Stored whole-table tint, if present. */
export function tableBgColor(text: string): string | null {
  return text.match(RE_TBL_COLOR)?.[1] ?? null;
}

/** Wrap/unwrap one cell's markdown in a background-color marker. */
export function cellWithBg(content: string, color: string | null): string {
  const parts = splitTableMarkers(content);
  const m = parts.inner.match(RE_CELL_BG);
  const inner = (m ? m[1] : parts.inner).trim();
  const wrapped = color ? `<span class="nf-cell-${color}">${inner}</span>` : inner;
  return parts.markers + wrapped;
}

/** Set/clear the background of one cell in table `text` (row = markdown
 *  line index within the table, col = cell index). */
export function setCellBgAt(
  text: string,
  row: number,
  col: number,
  color: string | null
): string {
  const lines = text.split("\n");
  if (row < 0 || row >= lines.length || isDelimRow(lines[row])) return text;
  const pipes = pipePositions(lines[row]);
  if (pipes.length < 2) return text;
  const c = Math.max(0, Math.min(col, pipes.length - 2));
  const content = lines[row].slice(pipes[c] + 1, pipes[c + 1]).trim();
  lines[row] =
    lines[row].slice(0, pipes[c]) +
    "| " +
    cellWithBg(content, color) +
    " " +
    lines[row].slice(pipes[c + 1]);
  return lines.join("\n");
}

/** Set/clear the whole table's tint: an invisible marker span in the
 *  first header cell drives table-scoped CSS. */
export function tableWithBg(text: string, color: string | null): string {
  // Normalize legacy/stale markers anywhere in the table before writing the
  // single canonical marker. This also repairs tables produced by older
  // column operations where the marker could drift out of the first cell.
  const lines = text.replace(RE_TBL_MARKER, "").split("\n");
  const i = lines.findIndex((l) => isTableRow(l) && !isDelimRow(l));
  if (i < 0) return text;
  const pipes = pipePositions(lines[i]);
  if (pipes.length < 2) return text;
  const content = lines[i]
    .slice(pipes[0] + 1, pipes[1])
    .trim()
    .replace(RE_TBL_MARKER, "");
  const marked = color ? `<span class="nf-tbl-${color}"></span>${content}` : content;
  lines[i] = lines[i].slice(0, pipes[0]) + "| " + marked + " " + lines[i].slice(pipes[1]);
  return lines.join("\n");
}

export type ColumnAlign = "left" | "center" | "right" | "none";

/** Explicit alignment stored in a column's delimiter cell. */
export function tableColumnAlignment(text: string, col: number): ColumnAlign {
  const tbl = parseTable(text);
  const d = delimIndex(tbl.rows);
  if (d < 0) return "none";
  const at = Math.max(0, Math.min(col, tbl.nCols - 1));
  const marker = tbl.rows[d].cells[at]?.trim() ?? "";
  const left = marker.startsWith(":");
  const right = marker.endsWith(":");
  return left && right ? "center" : right ? "right" : left ? "left" : "none";
}

/** Closest editable (non-delimiter) markdown row after a structural edit. */
export function nearestTableDataRow(text: string, preferred: number): number {
  const lines = text.split("\n");
  const rows = lines
    .map((line, i) => ({ line, i }))
    .filter(({ line }) => !isDelimRow(line) && pipePositions(line).length >= 2)
    .map(({ i }) => i);
  if (rows.length === 0) return 0;
  return rows.reduce((best, row) =>
    Math.abs(row - preferred) < Math.abs(best - preferred) ? row : best
  );
}

/** Set a column's alignment via the delimiter row's colons; a header-only
 *  fragment gains a delimiter row so the alignment has somewhere to live. */
export function tableSetAlignment(text: string, col: number, align: ColumnAlign): string {
  const tbl = parseTable(text);
  const at = Math.max(0, Math.min(col, tbl.nCols - 1));
  const marker =
    align === "left" ? ":---" : align === "center" ? ":---:" : align === "right" ? "---:" : "---";
  let d = delimIndex(tbl.rows);
  if (d < 0) {
    tbl.rows.splice(1, 0, { delim: true, cells: Array(tbl.nCols).fill("---") });
    d = 1;
  }
  tbl.rows[d].cells[at] = marker;
  return rebuildTable(tbl);
}

/** Apply one alignment to every column. Used by the whole-table handle menu,
 * where there is deliberately no active row/column target. */
export function tableSetAllAlignment(text: string, align: ColumnAlign): string {
  const tableColor = tableBgColor(text);
  const tbl = parseTable(text.replace(RE_TBL_MARKER, ""));
  const marker =
    align === "left" ? ":---" : align === "center" ? ":---:" : align === "right" ? "---:" : "---";
  let d = delimIndex(tbl.rows);
  if (d < 0) {
    tbl.rows.splice(1, 0, { delim: true, cells: Array(tbl.nCols).fill("---") });
    d = 1;
  }
  tbl.rows[d].cells = Array(tbl.nCols).fill(marker);
  return tableWithBg(rebuildTable(tbl), tableColor);
}

const RE_TBL_MARKER_PREFIX = /^<span class="nf-tbl-[a-z]+"><\/span>[ \t]*/;
const RE_CELL_BG_PREFIX = /^<span class="nf-cell-[a-z]+">/;

/** Editable content-start position of cell c. Color markers are storage
 * wrappers, not text: navigation must land inside them so subsequent typing
 * keeps the table/cell tint intact. */
export function cellStart(line: string, c: number): number {
  const pipes = pipePositions(line);
  const p = pipes[Math.max(0, Math.min(c, pipes.length - 2))];
  const base = p + (line[p + 1] === " " ? 2 : 1);
  let pos = base;
  while (line[pos] === " " || line[pos] === "\t") pos++;
  let rest = line.slice(pos);
  // Ordinary leading/placeholder spaces are editable content. Only cross
  // the extra whitespace when it actually introduces one of our markers.
  if (!RE_TBL_MARKER_PREFIX.test(rest) && !RE_CELL_BG_PREFIX.test(rest)) return base;
  let marker = rest.match(RE_TBL_MARKER_PREFIX);
  while (marker) {
    pos += marker[0].length;
    rest = line.slice(pos);
    marker = rest.match(RE_TBL_MARKER_PREFIX);
  }
  const cellWrapper = rest.match(RE_CELL_BG_PREFIX);
  if (cellWrapper) pos += cellWrapper[0].length;
  return pos;
}

/** Where the caret goes after a table edit: the content start of cell
 *  (row, col) in the rebuilt table `out`, which begins at document
 *  position `from`. The row is clamped into the table and moved off the
 *  delimiter to the nearest data row; the column is clamped to that row. */
export function tableCellAnchor(from: number, out: string, row: number, col: number): number {
  const lines = out.split("\n");
  const r = nearestTableDataRow(out, Math.max(0, Math.min(row, lines.length - 1)));
  const cols = Math.max(1, parseRow(lines[r]).length);
  const c = Math.max(0, Math.min(col, cols - 1));
  const before = lines.slice(0, r).reduce((sum, line) => sum + line.length + 1, 0);
  return from + before + cellStart(lines[r], c);
}

/** Cell index at ch: how many pipes sit strictly before the cursor. */
export function cellAt(line: string, ch: number): number {
  const pipes = pipePositions(line);
  return Math.max(0, Math.min(pipes.filter((p) => p < ch).length - 1, pipes.length - 2));
}

/**
 * Where Tab / Shift-Tab lands from (row, ch) inside table `lines`
 * (row is 0-based within the table). Skips the delimiter row; returns
 * "append" when tabbing forward out of the very last cell.
 */
export function tableNavigate(
  lines: string[],
  row: number,
  ch: number,
  dir: 1 | -1
): { row: number; ch: number } | "append" | null {
  const dataRows = lines
    .map((_, i) => i)
    .filter((i) => !isDelimRow(lines[i]) && pipePositions(lines[i]).length >= 2);
  if (dataRows.length === 0) return null;
  const cellCount = (i: number) => pipePositions(lines[i]).length - 1;

  let r = dataRows.indexOf(row);
  let c: number;
  if (r < 0) {
    // On the delimiter row: hop into the neighboring data row.
    if (dir === 1) {
      r = dataRows.findIndex((i) => i > row);
      if (r < 0) return "append";
      c = 0;
    } else {
      r = -1;
      for (let j = 0; j < dataRows.length; j++) if (dataRows[j] < row) r = j;
      if (r < 0) return null;
      c = cellCount(dataRows[r]) - 1;
    }
  } else {
    c = cellAt(lines[row], ch);
    if (dir === 1) {
      if (c + 1 < cellCount(row)) c++;
      else if (r + 1 < dataRows.length) {
        r++;
        c = 0;
      } else return "append";
    } else {
      if (c > 0) c--;
      else if (r > 0) {
        r--;
        c = cellCount(dataRows[r]) - 1;
      } else return null;
    }
  }
  const target = dataRows[r];
  return { row: target, ch: cellStart(lines[target], c) };
}

/** Enter inside a table: the same-column cell in the row below, skipping
 *  the delimiter row; "append" when there is no row below. */
export function tableRowBelow(
  lines: string[],
  row: number,
  ch: number
): { row: number; ch: number } | "append" {
  const c = cellAt(lines[row], ch);
  for (let i = row + 1; i < lines.length; i++) {
    if (isDelimRow(lines[i]) || pipePositions(lines[i]).length < 2) continue;
    return { row: i, ch: cellStart(lines[i], c) };
  }
  return "append";
}

