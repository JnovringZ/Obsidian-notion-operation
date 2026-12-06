import { Text } from "@codemirror/state";
import type { ColumnInnerLineOrigin, ColumnInnerSource, ColumnsSourceLayout } from "./types";

const COLS_TYPE = "nf-cols";
const COL_TYPE = "nf-col";

export interface ColumnSourceDependencies {
  quoteDepth(text: string): number;
  quoteMarkerPrefix(text: string): string | null;
  parseCalloutHeader(text: string): { type: string } | null;
  columnWidthPercent(meta: string | null): number | null;
  reLeadingWhitespace: RegExp;
  reFenceOpen: RegExp;
  reFenceOpenItem: RegExp;
  isBlank(text: string): boolean;
  isQuote(text: string): boolean;
  indentWidth(text: string): number;
  stripIndentColumns(text: string, columns: number): string;
}

export function createColumnSourceModel(deps: ColumnSourceDependencies) {
  const { quoteDepth, quoteMarkerPrefix, parseCalloutHeader, columnWidthPercent,
    reLeadingWhitespace, reFenceOpen, reFenceOpenItem, isBlank, isQuote, indentWidth, stripIndentColumns } = deps;
/** Structural quote depth of the nf-col containing `lineNo`, or null.
 * Content may add deeper user-authored quotes, but it must never be
 * dedented past the direct [!nf-col] header's depth. */
function columnContentQuoteDepth(doc: Text, lineNo: number): number | null {
  if (lineNo < 1 || lineNo > doc.lines) return null;
  const currentDepth = quoteDepth(doc.line(lineNo).text);
  if (currentDepth < 2) return null;

  for (let i = lineNo; i >= 1; i--) {
    const text = doc.line(i).text;
    const depth = quoteDepth(text);
    const header = parseCalloutHeader(text);
    if (header?.type !== COL_TYPE || depth > currentDepth) {
      if (i < lineNo && depth === 0) return null;
      continue;
    }

    for (let outer = i - 1; outer >= 1; outer--) {
      const outerText = doc.line(outer).text;
      const outerDepth = quoteDepth(outerText);
      const outerHeader = parseCalloutHeader(outerText);
      if (outerHeader?.type === COLS_TYPE && outerDepth === depth - 1) {
        return depth;
      }
      if (!isBlank(outerText) && outerDepth < depth - 1) break;
    }
    return null;
  }
  return null;
}

/** Remove exactly `levels` leading quote markers and their optional one
 * following whitespace character. Null means the line is shallower. */
function stripQuoteLevels(text: string, levels: number): string | null {
  let index = text.match(reLeadingWhitespace)?.[0].length ?? 0;
  for (let depth = 0; depth < levels; depth++) {
    if (text[index] !== ">") return null;
    index++;
    if (text[index] === " " || text[index] === "\t") index++;
  }
  return text.slice(index);
}

/** Remove quote markers `firstLevel…firstLevel + count - 1` (1-based)
 * while preserving ancestor markers before them and content markers after
 * them. Used when unwrapping nested column rows. */
function removeQuoteLevels(
  text: string,
  firstLevel: number,
  count: number
): string | null {
  if (firstLevel < 1 || count < 1) return text;
  const leading = text.match(reLeadingWhitespace)?.[0].length ?? 0;
  const spans: Array<{ from: number; to: number }> = [];
  let index = leading;
  while (text[index] === ">") {
    const from = spans.length === 0 ? leading : index;
    index++;
    if (text[index] === " " || text[index] === "\t") index++;
    spans.push({ from, to: index });
  }
  const first = spans[firstLevel - 1];
  const last = spans[firstLevel + count - 2];
  if (!first || !last) return null;
  return text.slice(0, first.from) + text.slice(last.to);
}

/** Parse the direct columns of one nf-cols source block. Nested nf-cols
 * rows remain ordinary content of their parent segment. */
function parseColumnsSource(lines: string[]): ColumnsSourceLayout | null {
  const first = lines[0] ?? "";
  if (parseCalloutHeader(first)?.type !== COLS_TYPE) return null;
  const outerDepth = quoteDepth(first);
  const directDepth = outerDepth + 1;
  const headers: number[] = [];
  let openFenceChar = "";
  let openFenceLength = 0;
  for (let index = 1; index < lines.length; index++) {
    const local = stripQuoteLevels(lines[index], directDepth);
    const plainFence = local?.match(reFenceOpen) ?? null;
    if (openFenceChar) {
      if (
        plainFence &&
        plainFence[2][0] === openFenceChar &&
        plainFence[2].length >= openFenceLength &&
        /^[ \t]*$/.test(plainFence[3])
      ) {
        openFenceChar = "";
        openFenceLength = 0;
      }
      continue;
    }
    if (
      quoteDepth(lines[index]) === directDepth &&
      /^\[!nf-col(?:\|[^\]\r\n]*)?\](?:[+-])?(?:\s|$)/i.test(local ?? "") &&
      parseCalloutHeader(lines[index])?.type === COL_TYPE
    ) {
      headers.push(index);
      continue;
    }
    if (local != null) {
      const itemFence = plainFence ? null : local.match(reFenceOpenItem);
      const marker = plainFence?.[2] ?? itemFence?.[3];
      const info = plainFence?.[3] ?? itemFence?.[4];
      if (marker && info != null && !(marker[0] === "`" && info.includes("`"))) {
        openFenceChar = marker[0];
        openFenceLength = marker.length;
      }
    }
  }
  if (headers.length === 0) return null;
  const outerMarker = (quoteMarkerPrefix(first) ?? ">").trimEnd();
  const seams: string[][] = [];
  let tail: string[] = [];
  const columns = headers.map((headerIndex, columnIndex) => {
    const rawEnd = headers[columnIndex + 1] ?? lines.length;
    let endIndex = rawEnd;
    // The canonical seam between columns belongs to the wrapper, not to
    // either neighboring segment. Deeper marker-only rows are real blank
    // content and must stay with the column.
    while (
      endIndex > headerIndex + 1 &&
      quoteDepth(lines[endIndex - 1]) <= outerDepth
    ) {
      endIndex--;
    }
    const wrapperRows = lines.slice(endIndex, rawEnd);
    if (columnIndex < headers.length - 1) seams.push(wrapperRows);
    else tail = wrapperRows;
    const header = parseCalloutHeader(lines[headerIndex]);
    const meta =
      lines[headerIndex].match(/\[!nf-col(?:\|([^\]\r\n]*))?\]/i)?.[1] ?? null;
    return {
      headerIndex,
      endIndex,
      lines: lines.slice(headerIndex, endIndex),
      width: header?.type === COL_TYPE ? columnWidthPercent(meta) : null,
    };
  });
  return {
    lines,
    outerDepth,
    outerMarker,
    head: lines.slice(0, headers[0]),
    columns,
    seams,
    tail,
  };
}

/** Project one column body into ordinary Markdown by hiding every ancestor
 * and structural quote marker. Line count stays one-to-one for exact source
 * mapping; deeper user-authored quote markers remain in the inner text. */
function columnInnerSource(
  layout: ColumnsSourceLayout,
  columnIndex: number
): ColumnInnerSource | null {
  const column = layout.columns[columnIndex];
  if (!column) return null;
  const sourceStarts: number[] = [];
  let sourceOffset = 0;
  for (const line of layout.lines) {
    sourceStarts.push(sourceOffset);
    sourceOffset += line.length + 1;
  }
  const lines: string[] = [];
  const origins: ColumnInnerLineOrigin[] = [];
  for (
    let blockLineIndex = column.headerIndex + 1;
    blockLineIndex < column.endIndex;
    blockLineIndex++
  ) {
    const source = layout.lines[blockLineIndex];
    const inner = stripQuoteLevels(source, layout.outerDepth + 1);
    const text = inner ?? source;
    const sourceCh = inner == null ? 0 : source.length - inner.length;
    lines.push(text);
    origins.push({
      blockLineIndex,
      sourceCh,
      sourceFrom: sourceStarts[blockLineIndex] + sourceCh,
      sourceTo: sourceStarts[blockLineIndex] + source.length,
    });
  }
  if (lines.length === 0) return null;
  return { columnIndex, lines, origins, doc: Text.of(lines) };
}

/** Relative source offset for an inner-document position. */
function mapColumnInnerOffset(
  inner: ColumnInnerSource,
  pos: number
): number | null {
  if (pos < 0 || pos > inner.doc.length) return null;
  const line = inner.doc.lineAt(pos);
  const origin = inner.origins[line.number - 1];
  if (!origin) return null;
  return origin.sourceFrom + Math.min(pos - line.from, line.length);
}

/** Replace one projected column body and reapply its canonical structural
 * prefix to every line. This is the transaction primitive used by a visual
 * column editor; the outer Markdown remains the only source of truth. */
function replaceColumnBody(
  lines: string[],
  columnIndex: number,
  innerLines: readonly string[]
): string[] | null {
  const layout = parseColumnsSource(lines);
  const column = layout?.columns[columnIndex];
  if (!layout || !column) return null;
  const childMarker = `${layout.outerMarker} >`;
  const body = (innerLines.length > 0 ? innerLines : [""]).map(
    (line) => `${childMarker} ${line}`
  );
  const segments = layout.columns.map((segment, index) =>
    index === columnIndex ? [segment.lines[0], ...body] : segment.lines
  );
  const out = [...layout.head];
  for (let index = 0; index < segments.length; index++) {
    if (index > 0) out.push(...(layout.seams[index - 1]?.length ? layout.seams[index - 1] : [layout.outerMarker]));
    out.push(...segments[index]);
  }
  out.push(...layout.tail);
  return out;
}

/** Rebuild a parsed row with canonical marker-only seams. Segment source
 * itself is preserved byte-for-byte, so moving a column never rewrites its
 * Markdown content. */
function serializeColumnsSource(
  layout: ColumnsSourceLayout,
  segments: readonly string[][]
): string[] {
  const out = [...layout.head];
  for (let index = 0; index < segments.length; index++) {
    if (index > 0) {
      const seam = layout.seams[index - 1];
      out.push(...(seam?.length ? seam : [layout.outerMarker]));
    }
    out.push(...segments[index]);
  }
  out.push(...layout.tail);
  return out;
}

function emptyColumnSource(layout: ColumnsSourceLayout): string[] {
  const childMarker = `${layout.outerMarker} >`;
  return [`${childMarker} [!${COL_TYPE}]`, `${childMarker} `];
}

/** Insert an empty column before `index` (0…length). */
function insertColumnAt(lines: string[], index: number): string[] | null {
  const layout = parseColumnsSource(lines);
  if (!layout) return null;
  const segments = layout.columns.map((column) => column.lines);
  const at = Math.max(0, Math.min(index, segments.length));
  segments.splice(at, 0, emptyColumnSource(layout));
  return serializeColumnsSource(layout, segments);
}

/** Move one direct column by one or more slots. */
function moveColumnTo(
  lines: string[],
  fromIndex: number,
  toIndex: number
): string[] | null {
  const layout = parseColumnsSource(lines);
  if (!layout || fromIndex < 0 || fromIndex >= layout.columns.length) return null;
  const segments = layout.columns.map((column) => column.lines);
  const [moved] = segments.splice(fromIndex, 1);
  const at = Math.max(0, Math.min(toIndex, segments.length));
  segments.splice(at, 0, moved);
  return serializeColumnsSource(layout, segments);
}

/** Delete one direct column. With one survivor the structural wrappers are
 * removed as well, leaving that content as normal stacked Markdown. */
function removeColumnAt(lines: string[], index: number): string[] | null {
  const layout = parseColumnsSource(lines);
  if (!layout || layout.columns.length < 2 || index < 0 || index >= layout.columns.length) {
    return null;
  }
  const segments = layout.columns.map((column) => column.lines);
  segments.splice(index, 1);
  const rebuilt = serializeColumnsSource(layout, segments);
  return segments.length === 1 ? unwrapColumnsLines(rebuilt) : rebuilt;
}

/** Remove the first line's leading whitespace from every line, so an
 * indented block (a dragged list child) becomes top-level before it is
 * wrapped into a column. Shallower lines lose only their own prefix. */
function dedentLines(lines: string[]): string[] {
  const lead = indentWidth(lines[0]?.match(reLeadingWhitespace)?.[0] ?? "");
  if (lead === 0) return lines;
  return lines.map((line) => stripIndentColumns(line, lead));
}

/** The lines of one "[!nf-col]" child holding `lines` as its content. */
function wrapAsColumn(lines: string[]): string[] {
  return [
    `> > [!${COL_TYPE}]`,
    ...lines.map((line) => (isBlank(line) ? "> >" : "> > " + line)),
  ];
}

/** A whole columns block: `first` beside `second`. */
function buildColumnsWrap(first: string[], second: string[]): string[] {
  return [
    `> [!${COLS_TYPE}]`,
    ...wrapAsColumn(dedentLines(first)),
    ">",
    ...wrapAsColumn(dedentLines(second)),
  ];
}

/** Lines appended to an existing "[!nf-cols]" block for one new column. */
function appendColumnLines(lines: string[]): string[] {
  return [">", ...wrapAsColumn(dedentLines(lines))];
}

/** Fresh n-column scaffold for the slash menu ("‸" marks the caret). */
function buildColumnsTemplate(n: number): string {
  const col = (caret: boolean) => `> > [!${COL_TYPE}]\n> > ${caret ? "‸" : ""}`;
  const cols = Array.from({ length: Math.max(2, n) }, (_, i) => col(i === 0));
  return `> [!${COLS_TYPE}]\n` + cols.join("\n>\n");
}


/** Direct (depth-2) "[!nf-col]" header line count of a columns block. */
function countColumns(lines: string[]): number {
  return parseColumnsSource(lines)?.columns.length ?? 0;
}

/**
 * A columns block flattened back into ordinary stacked blocks: each
 * column's content in source order, blank lines between columns. Content
 * nested deeper than the two structural marker levels keeps its own
 * markers. Null when the lines are not an nf-cols block or hold nothing.
 */
function unwrapColumnsLines(lines: string[]): string[] | null {
  const layout = parseColumnsSource(lines);
  if (!layout) return null;
  const out: string[] = [];
  for (let columnIndex = 0; columnIndex < layout.columns.length; columnIndex++) {
    if (columnIndex > 0 && out.length > 0 && out[out.length - 1] !== "") {
      out.push("");
    }
    for (const line of layout.columns[columnIndex].lines.slice(1)) {
      // Shed exactly the two structural levels: the nf-cols wrapper and
      // its nf-col child. Any deeper quote markers belong to real content.
      const stripped =
        removeQuoteLevels(line, layout.outerDepth, 2) ??
        removeQuoteLevels(line, layout.outerDepth, 1) ??
        line;
      if (!stripped.trim() && !isQuote(stripped)) {
        if (out.length > 0 && out[out.length - 1] !== "") out.push("");
        continue;
      }
      out.push(stripped);
    }
  }
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.length > 0 ? out : null;
}


  return { columnContentQuoteDepth, stripQuoteLevels, removeQuoteLevels, parseColumnsSource,
    columnInnerSource, mapColumnInnerOffset, replaceColumnBody, insertColumnAt, moveColumnTo,
    removeColumnAt, dedentLines, buildColumnsWrap, appendColumnLines, buildColumnsTemplate,
    countColumns, unwrapColumnsLines };
}
