import { ChangeSet, Text } from "@codemirror/state";
import type { BlockCaptionMeta } from "../blocks/captions";
import { listContentIndent } from "../lists";
import { indentWidth } from "../../shared/markdown/indentation";
import { quoteDepth, quoteMarkerPrefix, quotePrefixDepth } from "../../shared/markdown/structure";
import { parseBlockCaption } from "../blocks/captions";
import type { FenceRange } from "../columns/types";

/** A fenced code block, marker lines included (1-based, inclusive). */
export const RE_FENCE_OPEN = /^(\s*)(`{3,}|~{3,})(.*)$/;
// CommonMark also allows a fence to open right on a list-marker line.
export const RE_FENCE_OPEN_ITEM = /^(\s*)((?:[-*+]|\d+[.)])[ \t]+)(`{3,}|~{3,})(.*)$/;

/**
 * Every prefix a fence marker can carry: indentation, quote markers, the
 * indentation the fence has inside the quote, and a list marker it opens
 * on. Peeling these apart rather than matching a handful of fixed shapes
 * is what lets a code block live wherever Markdown allows one — a fence
 * inside a list inside a Callout is all four at once.
 *
 * Two passes, not one: in a single pattern the whitespace before and after
 * the (possibly empty) quote markers can be split any number of ways, and
 * a line that turns out to hold no fence makes the engine try all of them.
 * Matched separately, the container part always succeeds and the marker
 * part has only one place to start.
 */
const RE_FENCE_MARKER =
  /^([ \t]*)((?:[-*+]|\d+[.)])[ \t]+)?(`{3,}|~{3,})(.*)$/;

interface FenceLineParts {
  /** Indentation before any quote markers. */
  ws: string;
  /** A list marker that comes before the first quote marker (`- > ``` `). */
  outerListMarker: string;
  /** Quote markers as the source spells them ("" outside a quote). */
  quotePrefix: string;
  quoteDepth: number;
  /** Indentation the fence has *inside* its quote container. */
  innerWs: string;
  /** List marker the fence opens on, or "". */
  listMarker: string;
  marker: string;
  info: string;
}

export function fenceLineParts(text: string): FenceLineParts | null {
  const ws = text.match(/^[ \t]*/)?.[0] ?? "";
  let rest = text.slice(ws.length);
  let outerListMarker = "";
  let quotePrefix = "";

  // Quote-first is the common path, and quoteMarkerPrefix deliberately
  // accepts list content indentation between markers (`>   >`).
  const quoted = quoteMarkerPrefix(text);
  if (quoted) {
    quotePrefix = quoted.slice(ws.length);
    rest = text.slice(quoted.length);
  } else {
    // A fence may open on a list item whose first child is a quote:
    // `- > ```js`.  The list marker remains visible while the quote/fence
    // token becomes the visual code header; body rows carry the marker's
    // content indentation instead (`  > code`).
    const item = rest.match(/^((?:[-*+]|\d+[.)])[ \t]+)(?=>)/);
    if (item) {
      const afterItem = rest.slice(item[1].length);
      const innerQuote = quoteMarkerPrefix(afterItem);
      if (innerQuote) {
        outerListMarker = item[1];
        quotePrefix = innerQuote;
        rest = afterItem.slice(innerQuote.length);
      }
    }
  }

  const marker = rest.match(RE_FENCE_MARKER);
  if (!marker) return null;
  return {
    ws,
    outerListMarker,
    quotePrefix,
    quoteDepth: (quotePrefix.match(/>/g) ?? []).length,
    innerWs: marker[1],
    listMarker: marker[2] ?? "",
    marker: marker[3],
    info: marker[4],
  };
}

/** Source indentation carried between quote markers, beyond the single
 * optional padding character each marker owns.  This is the list content
 * column in a path such as `>   >` (two extra columns). */
function quoteInterMarkerIndent(prefix: string): number {
  const markers = [...prefix.matchAll(/>/g)];
  let columns = 0;
  for (let i = 0; i + 1 < markers.length; i++) {
    const from = (markers[i].index ?? 0) + 1;
    const to = markers[i + 1].index ?? from;
    let gap = prefix.slice(from, to);
    if (gap[0] === " " || gap[0] === "\t") gap = gap.slice(1);
    columns += indentWidth(gap);
  }
  return columns;
}

/**
 * Scan the whole document once and return all fenced code blocks.
 * Handles indented fences (inside lists/quotes), fences opening on a
 * list-marker line, tilde fences, marker-length matching per CommonMark,
 * and an unclosed trailing fence.
 */
export function scanFences(doc: Text): FenceRange[] {
  const fences: FenceRange[] = [];
  let openLine = -1;
  let openChar = "";
  let openLen = 0;
  let openIndent = 0;
  let openMarker = "";
  let openBodyPrefix = "";
  let openQuotePrefix = "";
  let openQuoteDepth = 0;
  let openOnItem = false;
  for (let i = 1; i <= doc.lines; i++) {
    const text = doc.line(i).text;
    // A fenced block cannot lazily continue after its blockquote container
    // ends.  Finalise it at that boundary instead of letting an unfinished
    // quoted fence swallow the rest of the note as code.
    if (
      openLine >= 0 &&
      openQuoteDepth > 0 &&
      quotePrefixDepth(quoteMarkerPrefix(text) ?? "") < openQuoteDepth
    ) {
      fences.push({
        startLine: openLine,
        endLine: Math.max(openLine, i - 1),
        indent: openIndent,
        closed: false,
        marker: openMarker,
        bodyPrefix: openBodyPrefix,
        quotePrefix: openQuotePrefix,
        quoteDepth: openQuoteDepth,
        markerOpener: openOnItem,
      });
      openLine = -1;
      i--;
      continue;
    }
    const parts = fenceLineParts(text);
    if (openLine < 0) {
      // Backtick info strings cannot themselves contain a backtick.
      if (parts && !(parts.marker[0] === "`" && parts.info.includes("`"))) {
        const outerIndent = indentWidth(parts.ws);
        const outerContentIndent = parts.outerListMarker
          ? listContentIndent(parts.ws + parts.outerListMarker) ?? outerIndent
          : outerIndent;
        openLine = i;
        openChar = parts.marker[0];
        openLen = parts.marker.length;
        openMarker = parts.marker;
        openOnItem =
          parts.outerListMarker !== "" || parts.listMarker !== "";
        openQuotePrefix = parts.quotePrefix;
        openQuoteDepth = parts.quoteDepth;
        if (parts.quoteDepth > 0) {
          // `indent` stays in the outer document's columns: it is what the
          // surrounding list compares its content column against. The body
          // prefix is the full container path, so a block nested in a list
          // inside a Callout keeps both the markers and the list column.
          const inner = parts.innerWs + parts.listMarker;
          const innerColumn = parts.listMarker
            ? listContentIndent(inner) ?? indentWidth(parts.innerWs)
            : indentWidth(parts.innerWs);
          openIndent =
            outerContentIndent +
            quoteInterMarkerIndent(parts.quotePrefix) +
            innerColumn;
          const beforeQuote = parts.outerListMarker
            ? parts.ws + " ".repeat(Math.max(0, outerContentIndent - outerIndent))
            : parts.ws;
          openBodyPrefix =
            beforeQuote + parts.quotePrefix + " ".repeat(innerColumn);
        } else if (parts.listMarker) {
          openIndent = listContentIndent(text) ?? outerIndent;
          openBodyPrefix =
            parts.ws + " ".repeat(Math.max(0, openIndent - outerIndent));
        } else {
          openIndent = outerIndent;
          openBodyPrefix = parts.ws;
        }
      }
    } else {
      // A closing marker never rides on a list marker: that row opens a new
      // item, so it cannot also be this block's terminator.
      if (!(
        parts &&
        parts.outerListMarker === "" &&
        parts.listMarker === "" &&
        parts.quoteDepth === openQuoteDepth &&
        parts.marker[0] === openChar &&
        parts.marker.length >= openLen &&
        /^[ \t]*$/.test(parts.info) &&
        indentWidth(parts.ws) <= openIndent + 3
      )) continue;
      fences.push({
        startLine: openLine,
        endLine: i,
        indent: openIndent,
        closed: true,
        marker: openMarker,
        bodyPrefix: openBodyPrefix,
        quotePrefix: openQuotePrefix,
        quoteDepth: openQuoteDepth,
        markerOpener: openOnItem,
      });
      openLine = -1;
    }
  }
  if (openLine > 0) {
    fences.push({
      startLine: openLine,
      endLine: doc.lines,
      indent: openIndent,
      closed: false,
      marker: openMarker,
      bodyPrefix: openBodyPrefix,
      quotePrefix: openQuotePrefix,
      quoteDepth: openQuoteDepth,
      markerOpener: openOnItem,
    });
  }
  return fences;
}

/** scanFences memoized on the (immutable) document identity. Key handlers,
 * paste hooks, and toolbar refreshes all ask for the same doc's fences many
 * times per keystroke — one scan serves them all.
 *
 * Keyed per document rather than held in one slot: split panes and the
 * column sub-editors interleave requests for different documents, and a
 * single slot made each of those a miss, re-scanning both documents on
 * every keystroke. Documents are immutable, so an entry stays valid for as
 * long as anything can still ask about it, and the map lets the rest go. */
const fenceCache = new WeakMap<Text, FenceRange[]>();
export function cachedFences(doc: Text): FenceRange[] {
  let fences = fenceCache.get(doc);
  if (!fences) {
    fences = scanFences(doc);
    fenceCache.set(doc, fences);
  }
  return fences;
}

/**
 * Give `next` the fence ranges already scanned for `prev` when `changes`
 * (prev → next) cannot have moved them: the line count is the same, and
 * every row the edit touches keeps its quote depth and neither was nor
 * became a possible fence marker. Fence ranges are line-based, so they
 * carry over as they are. An inline format applied row by row (see
 * formatAcrossLines) makes a new document per row; without this each one
 * re-scanned the whole note.
 */
export function carryFences(prev: Text, next: Text, changes: ChangeSet): void {
  if (fenceCache.has(next) || prev.lines !== next.lines) return;
  const fences = fenceCache.get(prev);
  if (!fences) return;
  let same = true;
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (!same) return;
    const first = prev.lineAt(fromA).number;
    const last = prev.lineAt(toA).number;
    if (next.lineAt(fromB).number !== first || next.lineAt(toB).number !== last) {
      same = false;
      return;
    }
    for (let n = first; n <= last && same; n++) {
      const before = prev.line(n).text;
      const after = next.line(n).text;
      if (fenceLineParts(before) || fenceLineParts(after) || quoteDepth(before) !== quoteDepth(after)) same = false;
    }
  });
  if (same) fenceCache.set(next, fences);
}

/**
 * The fence containing `lineNo`, or null. Binary search rather than a walk:
 * this is the single hottest predicate in the plugin (every block-range,
 * quote-container and decoration pass consults it per line), so a linear
 * scan made whole-document analysis O(lines x fences). scanFences() emits
 * ranges in ascending, non-overlapping line order and every caller passes
 * either that array or an order-preserving filter of it, so the invariant
 * the search needs holds by construction.
 */
export function fenceAt(fences: FenceRange[], lineNo: number): FenceRange | null {
  let lo = 0;
  let hi = fences.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const f = fences[mid];
    if (lineNo < f.startLine) hi = mid - 1;
    else if (lineNo > f.endLine) lo = mid + 1;
    else return f;
  }
  return null;
}

/** A fenced multitabs block is an interactive container, not a code card. */
export function isMultitabsFence(doc: Text, fence: FenceRange | null | undefined): boolean {
  if (!fence || fence.startLine < 1 || fence.startLine > doc.lines) return false;
  const info = fenceLineParts(doc.line(fence.startLine).text)?.info.trimStart() ?? "";
  return /^multitabs(?:[ \t]|$)/.test(info);
}

/** Caption metadata directly following a closed fence. */
export function codeCaptionMeta(
  doc: Text,
  fence: FenceRange
): (BlockCaptionMeta & { lineNo: number }) | null {
  if (!fence.closed || fence.endLine >= doc.lines) return null;
  const lineNo = fence.endLine + 1;
  const meta = parseBlockCaption(doc.line(lineNo).text);
  return meta?.kind === "code"
    ? { ...meta, collapsed: isMultitabsFence(doc, fence) ? false : meta.collapsed, lineNo }
    : null;
}

export function imageCaptionMeta(
  doc: Text,
  imageLine: number
): (BlockCaptionMeta & { lineNo: number }) | null {
  if (imageLine < 1 || imageLine >= doc.lines) return null;
  const meta = parseBlockCaption(doc.line(imageLine + 1).text);
  return meta?.kind === "image" ? { ...meta, lineNo: imageLine + 1 } : null;
}

/** Caption metadata following a table. Unlike an image the owner spans
 * several rows, so the caption is looked up from the table's LAST row. */
export function tableCaptionMeta(
  doc: Text,
  tableEndLine: number
): (BlockCaptionMeta & { lineNo: number }) | null {
  if (tableEndLine < 1 || tableEndLine >= doc.lines) return null;
  const meta = parseBlockCaption(doc.line(tableEndLine + 1).text);
  return meta?.kind === "table" ? { ...meta, lineNo: tableEndLine + 1 } : null;
}

/**
 * The fence whose BODY (marker lines excluded) contains both document
 * positions, or null. Formatting switches to HTML tags there: Markdown
 * markers inside fenced code stay literal text and never render.
 */
export function fenceBodyRange(
  doc: Text,
  from: number,
  to: number,
  fences: FenceRange[] = cachedFences(doc)
): FenceRange | null {
  const a = doc.lineAt(from).number;
  const b = doc.lineAt(to).number;
  const fence = fenceAt(fences, a);
  if (!fence || fenceAt(fences, b) !== fence) return null;
  const bodyEnd = fence.closed ? fence.endLine - 1 : fence.endLine;
  return a > fence.startLine && b <= bodyEnd ? fence : null;
}

/** Leading characters that reach `columns` (tabs advance to 4-column stops).
 * Stops early at the first non-whitespace character, so a body line that is
 * shallower than its fence opener anchors at its own outermost column. */
export function indentCharsForColumns(text: string, columns: number): number {
  let column = 0;
  let i = 0;
  while (i < text.length && column < columns) {
    const ch = text[i];
    if (ch === " ") column += 1;
    else if (ch === "\t") column += 4 - (column % 4);
    else break;
    i++;
  }
  return i;
}

/** Lines that can anchor a nested fence's painted layer: non-blank body
 * rows only. Marker rows are unreliable anchors — Live Preview replaces
 * their fence syntax with widgets while the cursor is outside the block,
 * so measuring them would return the collapsed replacement's edge. */
export function fenceMeasureLines(doc: Text, fence: FenceRange): number[] {
  const lines: number[] = [];
  const bodyEnd = fence.closed ? fence.endLine - 1 : fence.endLine;
  for (let n = fence.startLine + 1; n <= bodyEnd; n++) {
    if (doc.line(n).text.trim()) lines.push(n);
  }
  return lines;
}

/** The code a fence holds, as it would be pasted elsewhere: quote markers
 * and the block's own indentation shed, the code's own indentation kept. */
export function fenceBodyText(doc: Text, fence: FenceRange): string {
  const bodyEnd = fence.closed ? fence.endLine - 1 : fence.endLine;
  const rows: string[] = [];
  for (let n = fence.startLine + 1; n <= bodyEnd; n++) {
    let text = doc.line(n).text;
    if (fence.quoteDepth > 0) {
      const prefix = quoteMarkerPrefix(text);
      // A row without markers has left the quote; so has the code.
      if (prefix == null) break;
      text = text.slice(prefix.length);
    }
    rows.push(text.slice(indentCharsForColumns(text, fence.indent)));
  }
  return rows.join("\n");
}

