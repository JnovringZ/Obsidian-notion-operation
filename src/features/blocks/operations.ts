import { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { BlockFence, BlockRange } from "./model";

interface IndentUnit { width: number; useTab: boolean }
export type BlockWrapKind = "callout" | "toggle" | "code" | "equation";

export interface BlockTextChange {
  from: number;
  to: number;
  insert: string;
}

export interface DropLevel {
  quotePrefix: string;
  indent: number;
}
export interface HandleControlPlacement {
  left: number;
  compact: boolean;
  edge: boolean;
}
export interface InPlaceChange {
  from: number;
  to: number;
  insert: string;
  landedOffset: number;
}
export interface DuplicateBlockChange {
  /** Insertion point: the end of the block's last row. */
  from: number;
  insert: string;
  /** The row between the block and its copy, or null when there is none. */
  seam: string | null;
  /** Characters from `from` to the copy's first row. */
  copyOffset: number;
  /** The copy's first line once the change is applied. */
  copyLine: number;
}
export interface BatchFormatMarkers {
  /** Markdown pair; absent for HTML-only formats (underline). */
  marker?: string;
  endMarker?: string;
  /** HTML pair for lines that already carry plugin HTML tags — mixing
   * families breaks Live Preview (see rangeTouchesHtmlPairIn). */
  open: string;
  close: string;
}

export type BlockOperationHost = Record<string, any>;

/** Pure block transforms and selection plans, connected to the document
 * model and container parsers through the host adapter. */
export function createBlockOperations(host: BlockOperationHost) {
  const {
    RE_LIST, RE_HEADING, RE_HR, RE_FENCE, RE_QUOTE, RE_BLANK, RE_QUOTE_PREFIX,
    cachedFences, fenceAt, getBlockRange, sameBlockRange,
    innerBlockAt, quoteMarkerPrefix, quotePrefixDepth, indentWidth, listContentIndent, parseCalloutHeader,
    parseBlockCaption, getTableRange, isTableRow,
    frontmatterEndLine, quoteContainerRange, quoteProjection, isPlainBlockLine, splitQuoteMarkers,
    removeFirstQuoteMarker, RE_TABLE, RE_LEADING_WS, DEFAULT_INDENT_UNIT, indentPrefix,
    COLS_TYPE, COL_TYPE, quoteDepth, calloutToQuote, setBlockBgMarker,
    canTurnBlockInto, isMultiLineQuoteBlock, canWrapBlockInto, buildBlockWrap,
    rangeTouchesHtmlPairIn, scanFences, TOGGLE_TYPE, defaultCalloutTitle,
    RE_CALLOUT_HEAD_CONTENT,
  } = host;

function stripIndentColumns(text: string, columns: number): string {
  if (columns <= 0) return text;
  let index = 0;
  let column = 0;
  while (index < text.length && column < columns) {
    const ch = text[index];
    if (ch !== " " && ch !== "\t") break;
    const width = ch === "\t" ? 4 - (column % 4) : 1;
    if (column + width > columns) break;
    column += width;
    index++;
  }
  return text.slice(index);
}

/** Shift every non-blank line of a block by `delta` columns. */
function reindentBlock(
  text: string,
  delta: number,
  unit: IndentUnit = DEFAULT_INDENT_UNIT
): string {
  if (delta === 0) return text;
  return text
    .split("\n")
    .map((l) => {
      if (RE_BLANK.test(l)) return l;
      const ws = l.match(/^\s*/)?.[0] ?? "";
      const target = Math.max(0, indentWidth(ws) + delta);
      // Rebuild the prefix by columns. Removing two columns from a leading
      // tab must leave two spaces, not consume all four columns at once.
      return indentPrefix(target, unit) + l.slice(ws.length);
    })
    .join("\n");
}

/**
 * Indentation a block should adopt when inserted before `targetLine`:
 * match the line the block will sit on top of; when dropping at the very
 * end, stay a sibling of a trailing list item, otherwise go top-level.
 */
function computeTargetIndent(
  doc: Text,
  fences: BlockFence[],
  targetLine: number
): number {
  for (let n = Math.min(targetLine, doc.lines); n <= doc.lines && n > 0; n++) {
    const t = doc.line(n).text;
    if (RE_BLANK.test(t) && !fenceAt(fences, n)) continue;
    const f = fenceAt(fences, n);
    return f ? f.indent : indentWidth(t);
  }
  for (let n = Math.min(targetLine - 1, doc.lines); n >= 1; n--) {
    const t = doc.line(n).text;
    if (RE_BLANK.test(t) && !fenceAt(fences, n)) continue;
    if (RE_LIST.test(t)) return indentWidth(t);
    return 0;
  }
  return 0;
}

/** Lines a block directly above can absorb as lazy continuation:
 *  plain paragraph text and table rows. Headings, lists, fences, and
 *  dividers interrupt a paragraph, so they always stay separate. */
function lazyGrabbable(s: string): boolean {
  return (
    !RE_BLANK.test(s) &&
    !RE_HEADING.test(s) &&
    !RE_LIST.test(s) &&
    !RE_HR.test(s) &&
    !RE_FENCE.test(s) &&
    !RE_QUOTE.test(s)
  );
}

/** Lines that keep a paragraph "open": a quote/callout, list item, or
 *  paragraph line pulls a following lazyGrabbable line into itself. */
function continuable(s: string): boolean {
  return RE_QUOTE.test(s) || RE_LIST.test(s) || lazyGrabbable(s);
}

/** Whether adjacent source lines need a blank seam to stay separate. */
function needsBlankBetween(above: string, below: string): boolean {
  if (!above || !below || RE_BLANK.test(above) || RE_BLANK.test(below)) return false;
  // An unindented quote directly after a list marker is interpreted as
  // attached list content. A deliberate outdent needs a blank to detach it.
  if (
    RE_LIST.test(above) &&
    RE_QUOTE.test(below) &&
    indentWidth(below) <= indentWidth(above)
  ) return true;
  if (RE_QUOTE.test(above)) {
    // Quotes/callouts merge with another quote, absorb lazy paragraphs, and
    // in Live Preview keep a same/shallower sibling inside their edit widget.
    return indentWidth(below) <= indentWidth(above);
  }
  // A paragraph placed under a list marker without a blank is merely a
  // continuation of that item's first paragraph, not an independent block.
  if (RE_LIST.test(above) && lazyGrabbable(below)) return true;
  return (
    continuable(above) &&
    lazyGrabbable(below) &&
    indentWidth(below) <= indentWidth(above)
  );
}

function isCompactProseSeam(above: string, below: string): boolean {
  const plain = (text: string) => isPlainBlockLine(text) && indentWidth(text) === 0 &&
    !/^(?:<|%%|\$\$|(?:=+|-+)[ \t]*$|\[[^\]]+\]:)/.test(text);
  return plain(above) && plain(below);
}

/** Stronger semantic seam protection. Tables and horizontal rules need a
 * blank above even though they are not lazy paragraph continuations: without
 * it a table stops rendering and `---` turns the preceding text into H2. */
function needsProtectedSeam(above: string, below: string): boolean {
  if (!above || !below || RE_BLANK.test(above) || RE_BLANK.test(below)) return false;
  return RE_TABLE.test(below) || RE_HR.test(below) || needsBlankBetween(above, below);
}

/**
 * The row that must sit between `above` and `below` to keep them separate
 * blocks, or null when they already are. Inside a quote/Callout the seam is
 * an empty quote row (">"), never a bare blank line — a bare blank line
 * would close the container and split it in two.
 *
 * `"protect"` asks only what Markdown needs. `"style"` — for a block that
 * lands somewhere (a move, a drop, a duplicate) — asks what the note
 * should look like: at the top level every block keeps one blank row from
 * its neighbours, except items of one list, and indented rows (list
 * children, nested content) keep the protected answer. Inside a container
 * both modes agree.
 */
function seamRowBetween(
  above: string,
  below: string,
  containerPrefix = "",
  mode: "protect" | "style" = "protect"
): string | null {
  const depth = quotePrefixDepth(containerPrefix);
  const depthAbove = quotePrefixDepth(quoteMarkerPrefix(above) ?? "");
  // `below` rides inside a container that is open above it: the question is
  // about the content the container holds, not about the markers.
  if (depth > 0 && depthAbove >= depth) {
    const split = splitQuoteMarkers(above, depth);
    // "> [!note] Title" introduces its content; the row under it is the
    // Callout's first block, not a continuation of the title.
    if (RE_CALLOUT_HEAD_CONTENT.test(split.rest)) return null;
    return needsProtectedSeam(split.rest, splitQuoteMarkers(below, depth).rest)
      // Spelled from the row it follows rather than from the canonical
      // prefix: a Callout nested in a list item carries that item's
      // indentation on every row, and a seam that drops it sits at a
      // different column — which splits the box in two.
      ? split.prefix.trimEnd()
      : null;
  }
  if (mode === "style") {
    if (!above || !below || RE_BLANK.test(above) || RE_BLANK.test(below)) return null;
    if (isCompactProseSeam(above, below)) return null;
    const keepsProtected =
      indentWidth(above) > 0 ||
      indentWidth(below) > 0 ||
      (RE_LIST.test(above) && RE_LIST.test(below));
    if (!keepsProtected) return "";
  }
  return needsProtectedSeam(above, below) ? "" : null;
}

/** Deletion span for a block: its lines plus the newline that separates it. */
function blockRemovalRange(doc: Text, block: BlockRange): { from: number; to: number } {
  let from = doc.line(block.startLine).from;
  const lastLine = doc.line(block.endLine);
  const hasTrailingNewline = lastLine.to < doc.length;
  let to = hasTrailingNewline ? lastLine.to + 1 : lastLine.to;
  // Block sits at the very end of the doc: also consume the newline before it
  // so we don't leave a stray blank line behind.
  if (!hasTrailingNewline && from > 0) from -= 1;
  // Separator rows on BOTH sides would merge into a double seam where the
  // block used to be — consume the one below as well. Inside a Callout the
  // separator is an empty quote row rather than a blank line.
  const nextLineNo = block.endLine + 1;
  const aboveText = block.startLine > 1 ? doc.line(block.startLine - 1).text : null;
  const belowText = nextLineNo <= doc.lines ? doc.line(nextLineNo).text : null;
  const seamDepth = (text: string | null) =>
    text == null || !RE_BLANK.test(text.replace(RE_QUOTE_PREFIX, ""))
      ? null
      : quotePrefixDepth(quoteMarkerPrefix(text) ?? "");
  const depthAbove = seamDepth(aboveText);
  const depthBelow = seamDepth(belowText);
  if (
    hasTrailingNewline &&
    depthAbove != null &&
    depthBelow != null &&
    depthAbove === depthBelow
  ) {
    const nl = doc.line(nextLineNo);
    return { from, to: nl.to < doc.length ? nl.to + 1 : nl.to };
  }
  // Last row of a Callout: the empty quote row that separated it from the
  // row above is now trailing the container.
  if (
    depthAbove != null &&
    depthAbove > 0 &&
    quotePrefixDepth(quoteMarkerPrefix(belowText ?? "") ?? "") < depthAbove
  ) {
    const seamFrom = doc.line(block.startLine - 1).from;
    return {
      from: !hasTrailingNewline && seamFrom > 0 ? seamFrom - 1 : seamFrom,
      to,
    };
  }
  // First row of a Callout: the separator below it would otherwise open the
  // container with an empty row.
  if (
    hasTrailingNewline &&
    depthBelow != null &&
    depthBelow > 0 &&
    aboveText != null &&
    RE_CALLOUT_HEAD_CONTENT.test(aboveText.replace(RE_QUOTE_PREFIX, ""))
  ) {
    const nl = doc.line(nextLineNo);
    return { from, to: nl.to < doc.length ? nl.to + 1 : nl.to };
  }
  return { from, to };
}

/**
 * The blank rows a top-level block takes with it, so that a move leaves
 * exactly one blank seam behind — and a move and its opposite restore the
 * note byte for byte. Null when the ordinary removal already does that.
 * - First block: the blank rows under it go too (no leading blank line).
 * - A non-list block between two items of a list: the blank row above goes
 *   as well, so the items rejoin the way they were before it arrived.
 * - Last block: the blank row above goes instead of whatever follows, so a
 *   note keeps the trailing newline(s) it had.
 */
function topLevelSeamRemoval(
  doc: Text,
  block: BlockRange,
  range: { from: number; to: number }
): { from: number; to: number } | null {
  const blank = (n: number) => n >= 1 && n <= doc.lines && RE_BLANK.test(doc.line(n).text);
  const last = doc.line(block.endLine);
  const hasTrailingNewline = last.to < doc.length;
  if (block.startLine === 1) {
    let n = block.endLine + 1;
    if (!blank(n)) return null;
    while (blank(n + 1)) n++;
    const row = doc.line(n);
    return { from: range.from, to: row.to < doc.length ? row.to + 1 : row.to };
  }
  if (!blank(block.startLine - 1)) return null;
  let tail = true;
  for (let n = block.endLine + 1; n <= doc.lines && tail; n++) tail = blank(n);
  if (tail) {
    const seam = doc.line(block.startLine - 1);
    return {
      from: hasTrailingNewline || seam.from === 0 ? seam.from : seam.from - 1,
      to: last.to + (hasTrailingNewline ? 1 : 0),
    };
  }
  const rowAfter = range.to < doc.length ? doc.lineAt(range.to).text : null;
  const listAbove = block.startLine > 2 ? doc.line(block.startLine - 2).text : null;
  if (
    listAbove != null &&
    rowAfter != null &&
    !RE_LIST.test(doc.line(block.startLine).text) &&
    // A deeper row after the gap would become the child of the item above.
    indentWidth(rowAfter) <= indentWidth(listAbove) &&
    continuesList(listAbove, rowAfter)
  ) {
    return { from: doc.line(block.startLine - 1).from, to: range.to };
  }
  return null;
}

/** Whether list row `below` directly under list row `above` stays in the
 *  same list: a sibling with the same marker kind, or a row at another
 *  depth (a child, or the parent level resuming after one). A different
 *  bullet character or ordered delimiter would start a new list. */
function continuesList(above: string, below: string): boolean {
  const kind = (s: string) => {
    const m = s.match(/^\s*(?:([-*+])|\d+([.)]))[ \t]/);
    return m ? m[1] ?? m[2] : null;
  };
  const a = kind(above);
  const b = kind(below);
  if (a == null || b == null) return false;
  return indentWidth(above) !== indentWidth(below) || a === b;
}

/** Removal range that does not fuse the source block's former neighbors. */
function protectedBlockRemovalRange(
  doc: Text,
  block: BlockRange,
  tidySeams = true
): { from: number; to: number } {
  const range = blockRemovalRange(doc, block);
  const above = block.startLine > 1 ? doc.line(block.startLine - 1).text : "";
  const below = block.endLine < doc.lines ? doc.line(block.endLine + 1).text : "";
  // Rows of one container: what is left behind still belongs to it, so the
  // removal needs no seam. Depths, not spellings — ">" and "> " are the
  // same level, and an empty seam row is spelled the short way.
  const removedDepth = quotePrefixDepth(
    quoteMarkerPrefix(doc.line(block.startLine).text) ?? ""
  );
  if (
    removedDepth > 0 &&
    quotePrefixDepth(quoteMarkerPrefix(above) ?? "") === removedDepth &&
    quotePrefixDepth(quoteMarkerPrefix(below) ?? "") === removedDepth
  ) {
    return range;
  }
  const seams =
    block.quotePrefix || !tidySeams ? null : topLevelSeamRemoval(doc, block, range);
  if (seams) return seams;
  const nestedListContinuation =
    RE_LIST.test(above) && indentWidth(below) > indentWidth(above);
  if (needsProtectedSeam(above, below) && !nestedListContinuation && !isCompactProseSeam(above, below)) {
    // The block's own first row stays behind as the seam. Inside a quote
    // container it has to keep its markers — a bare blank row closes the
    // box, turning one Callout into two. Only the levels BOTH neighbours
    // still sit inside are kept, so the seam can never open a level of
    // its own between them.
    const start = doc.line(block.startLine);
    const seamDepth = Math.min(
      quotePrefixDepth(quoteMarkerPrefix(above) ?? ""),
      quotePrefixDepth(quoteMarkerPrefix(below) ?? "")
    );
    const seam =
      seamDepth > 0 ? splitQuoteMarkers(start.text, seamDepth).prefix.trimEnd() : "";
    return { from: start.from + seam.length, to: doc.line(block.endLine).to };
  }
  return range;
}

interface QuotePrefixParts {
  whitespace: string;
  quotePrefix: string;
  length: number;
}

/** Structural quote prefix at the start of a source row. */
function quotePrefixParts(text: string): QuotePrefixParts | null {
  const full = quoteMarkerPrefix(text);
  if (!full) return null;
  const whitespace = text.match(/^[ \t]*/)?.[0] ?? "";
  return {
    whitespace,
    quotePrefix: full.slice(whitespace.length),
    length: full.length,
  };
}

/** Replace only the quote-container markers of a block. Whitespace
 * indentation remains available to the ordinary list nesting model. */
function rewriteQuotePrefix(
  text: string,
  sourceDepth: number,
  targetQuotePrefix: string
): string {
  return text.split("\n").map((line) => {
    const whitespace = line.match(/^[ \t]*/)?.[0] ?? "";
    const split = splitQuoteMarkers(line, sourceDepth);
    const rest = split.prefix ? split.rest : line.slice(whitespace.length);
    return whitespace + targetQuotePrefix + rest;
  }).join("\n");
}

/**
 * Valid indentation levels for a block inserted before `targetLine`,
 * sorted ascending. During an actual drag (`exclude` is present), each
 * ancestor contributes exactly one semantic level: content columns for
 * ordinary blocks, or an existing child marker column for moved list items.
 * Calls without a moving block retain the broader source-position query.
 */
function computeDropIndents(
  doc: Text,
  fences: BlockFence[],
  targetLine: number,
  exclude?: BlockRange
): number[] {
  const cands = new Set<number>([0]);
  // Lines of the block being dragged don't count as context — they are
  // about to move, and must not offer a "nest under itself" level.
  const skip = (n: number) =>
    exclude !== undefined && n >= exclude.startLine && n <= exclude.endLine;

  // A non-list block belongs at a list item's content column. A moved list
  // joins an existing child marker column when available. In either case,
  // treating both columns as separate visual depths creates false levels in
  // four-space or tab-indented lists. Semantic containment exposes exactly
  // one candidate per ancestor.
  const movingList = exclude !== undefined &&
    !fenceAt(fences, exclude.startLine) &&
    RE_LIST.test(doc.line(exclude.startLine).text);
  if (exclude !== undefined) {
    let contextLine = Math.min(doc.lines, Math.max(0, targetLine - 1));
    // In-place horizontal drags point at the source block itself; loose
    // lists may also leave one or more blank separator rows. Resolve the
    // destination context to the closest real row above both.
    while (
      contextLine >= 1 &&
      (skip(contextLine) ||
        (RE_BLANK.test(doc.line(contextLine).text) &&
          !fenceAt(fences, contextLine)))
    ) contextLine--;

    const ancestors: Array<{ markerIndent: number; contentIndent: number }> = [];
    let ceiling = Infinity;
    for (let n = contextLine; n >= 1; n--) {
      if (skip(n)) continue;
      const text = doc.line(n).text;
      const contentIndent = listContentIndent(text);
      if (contentIndent == null) continue;
      const markerIndent = indentWidth(text);
      if (markerIndent >= ceiling) continue;
      const parent = getBlockRange(doc, n, fences);
      if (parent?.startLine === n && parent.endLine >= contextLine) {
        ancestors.push({ markerIndent, contentIndent });
        ceiling = markerIndent;
        if (markerIndent === 0) break;
      }
    }
    ancestors.reverse();
    for (let i = 0; i < ancestors.length; i++) {
      if (movingList) {
        // Match an existing child list's marker column at this semantic
        // depth; otherwise use the parent item's canonical content column.
        // This collapses equivalent 2/4-column spellings into one visual
        // drag step while still joining the existing Markdown list.
        cands.add(ancestors[i + 1]?.markerIndent ?? ancestors[i].contentIndent);
      } else {
        cands.add(ancestors[i].contentIndent);
      }
    }
    return [...cands].sort((a, b) => a - b);
  }

  // Below reference: joining the level of what follows is always valid.
  for (let n = Math.min(targetLine, doc.lines); n <= doc.lines && n >= 1; n++) {
    if (skip(n)) continue;
    const f = fenceAt(fences, n);
    const t = doc.line(n).text;
    if (RE_BLANK.test(t) && !f) continue;
    cands.add(f ? f.indent : indentWidth(t));
    break;
  }

  // Ancestor chain above: walk upward through strictly shallower lines.
  let ceiling = Infinity;
  for (let n = Math.min(targetLine - 1, doc.lines); n >= 1; n--) {
    if (skip(n)) continue;
    const f = fenceAt(fences, n);
    const t = doc.line(n).text;
    if (RE_BLANK.test(t) && !f) continue;
    const ind = f ? f.indent : indentWidth(t);
    if (ind >= ceiling) continue;
    ceiling = ind;
    cands.add(ind);
    if (!f) {
      const m = t.match(RE_LIST);
      // A list item's child level is its real Markdown content column:
      // 2 after "- ", 3 after "1. ", etc. Using the editor's four-column
      // Tab width here turns an indented callout into an indented code
      // block, so block dragging must follow Markdown structure instead.
      if (m) {
        const contentIndent = listContentIndent(t);
        if (contentIndent != null) cands.add(contentIndent);
      }
    }
    if (ind === 0) break;
  }
  return [...cands].sort((a, b) => a - b);
}

/** The candidate indent closest to `desired` (ties go shallower). */
function pickIndent(cands: number[], desired: number): number {
  let best = cands[0] ?? 0;
  let bestDist = Math.abs(desired - best);
  for (const c of cands) {
    const d = Math.abs(desired - c);
    if (d < bestDist) {
      best = c;
      bestDist = d;
    }
  }
  return best;
}

/**
 * Pick a structural indent from horizontal drag distance. A vertical drag
 * starts at the candidate closest to the block's current indent; only a
 * deliberate horizontal move of roughly one visual list step changes level.
 */
function pickIndentByDrag(
  cands: number[],
  currentIndent: number,
  deltaX: number,
  visualStepPx: number
): number {
  if (cands.length === 0) return 0;
  const current = pickIndent(cands, currentIndent);
  const baseIndex = Math.max(0, cands.indexOf(current));
  const step = Math.max(12, visualStepPx || 0);
  const shift = Math.round(deltaX / step);
  return cands[Math.max(0, Math.min(cands.length - 1, baseIndex + shift))];
}

/** One place a dropped block can land at a seam: how deep inside the
 *  quote containers, and at which list indent. */


/** Every prefix from one marker up to `prefix` ("> ", "> > ", …). */
function quotePrefixLadder(prefix: string): string[] {
  const ladder: string[] = [];
  for (const marker of prefix.matchAll(/>[ \t]?/g)) {
    const end = (marker.index ?? 0) + marker[0].length;
    ladder.push(prefix.slice(0, end));
  }
  return ladder;
}

/**
 * Where a drop before `targetLine` may land, shallowest first: the ordinary
 * list indents outside any quote, then one level per quote marker the seam
 * sits inside. Horizontal drag walks this single ladder, so the gesture that
 * outdents a list item is also the gesture that lifts a row out of a Callout
 * — and the one that tucks a paragraph into the Callout above it.
 *
 * Only the row ABOVE the seam decides how deep a drop may go: a container is
 * joinable where it is already open. Landing in front of a container's first
 * row would put content ahead of its "[!type]" header and stop it rendering.
 */
function computeDropLevels(
  doc: Text,
  fences: BlockFence[],
  targetLine: number,
  exclude?: BlockRange
): DropLevel[] {
  const levels: DropLevel[] = computeDropIndents(
    doc,
    fences,
    targetLine,
    exclude
  ).map((indent) => ({ quotePrefix: "", indent }));

  let above = targetLine - 1;
  if (exclude && above >= exclude.startLine && above <= exclude.endLine) {
    above = exclude.startLine - 1;
  }
  if (above < 1 || above > doc.lines) return levels;
  const aboveText = doc.line(above).text;
  const openFence = fenceAt(fences, above);
  const markers = openFence
    ? openFence.quotePrefix
    : quotePrefixParts(aboveText)?.quotePrefix ?? "";
  const indent = indentWidth(aboveText);
  for (const quotePrefix of quotePrefixLadder(markers)) {
    levels.push({ quotePrefix, indent });
  }
  return levels;
}

/**
 * Pick a drop level from horizontal drag distance. The seam's own depth is
 * the starting point — pointing at a row inside a Callout means "here",
 * not "one step out" — and only a deliberate horizontal move of about one
 * visual step changes level.
 */
function pickDropLevel(
  levels: DropLevel[],
  seamQuotePrefix: string,
  currentIndent: number,
  deltaX: number,
  visualStepPx: number
): DropLevel {
  if (levels.length === 0) return { quotePrefix: "", indent: 0 };
  const nearest = (pool: DropLevel[]) =>
    pool.reduce((best, level) =>
      Math.abs(level.indent - currentIndent) < Math.abs(best.indent - currentIndent)
        ? level
        : best
    );
  const exact = levels.filter((level) => level.quotePrefix === seamQuotePrefix);
  // A pointed row can sit deeper than the seam accepts (the first row of a
  // Callout: its container only opens below it). Clamp to the deepest
  // container the seam does leave open.
  const joinable = levels.filter(
    (level) => level.quotePrefix !== "" && seamQuotePrefix.startsWith(level.quotePrefix)
  );
  const plain = levels.filter((level) => level.quotePrefix === "");
  const base = exact.length > 0
    ? nearest(exact)
    : joinable.length > 0
      ? joinable[joinable.length - 1]
      : plain.length > 0
        ? nearest(plain)
        : levels[0];
  const baseIndex = Math.max(0, levels.indexOf(base));
  const step = Math.max(12, visualStepPx || 0);
  const shift = Math.round(deltaX / step);
  return levels[Math.max(0, Math.min(levels.length - 1, baseIndex + shift))];
}

/**
 * Where a block dropped at list indent `indent` before `targetLine` shows
 * its words: the text start of the nearest list item above whose content
 * column is `indent` — the item the drop nests into or sits beside. The
 * scan skips the dragged block, blank rows and code rows, and stops at a
 * top-level row that is neither a list item nor a quote. A to-do anchors
 * at its checkbox, not after it: a paragraph dropped under `- [ ] task`
 * starts there in both views (measured 486.3 / 485.2 px against the box
 * at 485.2 and the words at 490.8). Reading view puts every dropped block
 * on this column; Live Preview draws the tab the drop writes at its own
 * width, so under a 2-space or 3-space list it can land a few px off.
 * Null for indent 0 or when no item matches; the caller falls back to its
 * step formula.
 */
function dropLevelAnchor(
  doc: Text,
  targetLine: number,
  indent: number,
  fences: BlockFence[],
  exclude?: BlockRange | null
): { line: number; offset: number } | null {
  if (indent <= 0) return null;
  for (let n = Math.min(targetLine - 1, doc.lines); n >= 1; n--) {
    if (exclude && n >= exclude.startLine && n <= exclude.endLine) continue;
    if (fenceAt(fences, n)) continue;
    const text = doc.line(n).text;
    if (RE_BLANK.test(text)) continue;
    const m = text.match(RE_LIST);
    if (m) {
      if (listContentIndent(text) === indent) return { line: n, offset: m[0].length };
      continue;
    }
    if (indentWidth(text) === 0 && !RE_QUOTE.test(text)) return null;
  }
  return null;
}

/** Whether the drag handle may come back by itself once a scroll settles
 *  (Chromium sends no mousemove to a pointer resting under a wheel
 *  scroll). Never mid-drag or mid-marquee, never without a hover pointer
 *  over the editor, and never after an edit since the pointer last moved:
 *  typing hides the handle until the mouse moves, and the scroll that
 *  follows the caret must not undo that. */
function canRehover(state: {
  destroyed: boolean;
  dragging: boolean;
  pendingDrag: boolean;
  selecting: boolean;
  pendingSelect: boolean;
  hasPointer: boolean;
  enabled: boolean;
  editedSincePointer: boolean;
}): boolean {
  return (
    !state.destroyed &&
    !state.dragging &&
    !state.pendingDrag &&
    !state.selecting &&
    !state.pendingSelect &&
    state.hasPointer &&
    state.enabled &&
    !state.editedSincePointer
  );
}

/**
 * Left edge for the 46px `+` / drag-handle pair. The ideal pair starts
 * 50px before the block's real visual anchor, but narrow editor panes must
 * keep the complete control group inside the scroll viewport.
 */
function clampHandlePairLeft(
  anchorX: number,
  viewportLeft: number,
  viewportRight: number,
  pairWidth = 46,
  viewportPadding = 4
): number {
  const min = viewportLeft + viewportPadding;
  const max = Math.max(min, viewportRight - viewportPadding - pairWidth);
  return Math.max(min, Math.min(anchorX - 50, max));
}



/**
 * Place the handle pair without covering a native fold indicator. When a
 * narrow pane cannot fit both 22px controls, keep the drag/menu handle and
 * hide `+` (insertion remains available from the handle menu).
 */
function placeHandleControls(
  anchorX: number,
  viewportLeft: number,
  viewportRight: number,
  foldLeft?: number,
  pairWidth = 46,
  compactWidth = 22,
  viewportPadding = 4,
  obstacleGap = 4
): HandleControlPlacement {
  const min = viewportLeft + viewportPadding;
  const maxRight = Math.max(min, viewportRight - viewportPadding);
  const foldRightLimit = Number.isFinite(foldLeft)
    ? (foldLeft as number) - obstacleGap
    : Infinity;
  const desiredRight = Math.min(anchorX - 4, foldRightLimit, maxRight);
  const fullLeft = desiredRight - pairWidth;
  if (fullLeft >= min) return { left: fullLeft, compact: false, edge: false };
  const compactLeft = desiredRight - compactWidth;
  if (compactLeft >= min) {
    return { left: compactLeft, compact: true, edge: false };
  }
  // With a fold lane hard against the viewport edge, forcing the handle
  // back to `min` would recreate the overlap. Keep a single handle on the
  // far edge of the hovered row instead.
  if (Number.isFinite(foldLeft)) {
    return {
      left: Math.max(min, maxRight - compactWidth),
      compact: true,
      edge: true,
    };
  }
  return {
    left: Math.max(min, compactLeft),
    compact: true,
    edge: false,
  };
}

/** Half-open editor widgets can report `to` at the next line's start.
 * Match only the source characters that genuinely belong to the widget. */
const H1_HANDLE_LINE_GAP = 1;
const DEFAULT_HANDLE_DISTANCE = 20;
function headingHandleInset(style: CSSStyleDeclaration): number {
  return (Number.parseFloat(style.borderLeftWidth) || 0) + (Number.parseFloat(style.paddingLeft) || 0);
}
function hasHeadingLeftBorder(style: CSSStyleDeclaration): boolean {
  const color = style.borderLeftColor;
  return Number.parseFloat(style.borderLeftWidth) > 0 && !["none", "hidden"].includes(style.borderLeftStyle) &&
    color !== "transparent" && !/^rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(color ?? "");
}

function isWidgetSourcePosition(
  pos: number,
  sourceFrom: number,
  sourceEnd: number
): boolean {
  return pos >= sourceFrom && pos <= sourceEnd;
}

/** One in-place re-level of a block, as a change to dispatch. `landedOffset`
 *  is how many rows a seam sealed in above pushed the block's first row. */


/**
 * The change that re-levels `block` where it stands: re-indented to
 * `targetIndent` and, when `quotePrefixOverride` differs from the markers
 * it carries, moved into or out of a quote container, with the seam rows
 * the new neighbours need. Null when nothing would change. Pure, so a
 * batch step can build one change per block against the same document
 * and dispatch them as a single transaction.
 */
function reindentInPlaceChange(
  doc: Text,
  block: BlockRange,
  targetIndent: number,
  unit: IndentUnit = DEFAULT_INDENT_UNIT,
  quotePrefixOverride?: string,
  fences: BlockFence[] = cachedFences(doc)
): InPlaceChange | null {
  const sourceQuotePrefix = block.quotePrefix ??
    (fenceAt(fences, block.startLine)?.quotePrefix ?? "");
  const sourceQuoteDepth = quotePrefixDepth(sourceQuotePrefix);
  const requoting =
    quotePrefixOverride !== undefined && quotePrefixOverride !== sourceQuotePrefix;
  const baseIndent = indentWidth(doc.line(block.startLine).text);
  if (targetIndent === baseIndent && !requoting) return null;
  const from = doc.line(block.startLine).from;
  const to = doc.line(block.endLine).to;
  const source = doc.sliceString(from, to);
  const structural = source
    .split("\n")
    .some((line) => RE_QUOTE.test(line) || RE_FENCE.test(line) || RE_TABLE.test(line));
  const reindented = reindentBlock(
    source,
    targetIndent - baseIndent,
    structural ? { ...unit, useTab: false } : unit
  );
  let shifted =
    quotePrefixOverride !== undefined &&
    (sourceQuoteDepth > 0 || quotePrefixOverride !== "")
      ? rewriteQuotePrefix(reindented, sourceQuoteDepth, quotePrefixOverride)
      : reindented;
  const shiftedLines = shifted.split("\n");
  const above = block.startLine > 1 ? doc.line(block.startLine - 1).text : "";
  const below = block.endLine < doc.lines ? doc.line(block.endLine + 1).text : "";
  const landing = quotePrefixOverride ?? sourceQuotePrefix;
  const seamAbove = seamRowBetween(above, shiftedLines[0], landing);
  const seamBelow = seamRowBetween(
    shiftedLines[shiftedLines.length - 1],
    below,
    landing
  );
  const sealAbove = seamAbove !== null;
  if (sealAbove) shifted = seamAbove + "\n" + shifted;
  if (seamBelow !== null) shifted += "\n" + seamBelow;
  return { from, to, insert: shifted, landedOffset: sealAbove ? 1 : 0 };
}

/** Rotate source rows at the precise pointer boundary, preserving blank rows. */
function exactBlockDropChange(doc: Text, block: BlockRange, targetLine: number):
  { from: number; to: number; insert: string; landed: number } | null {
  const { startLine, endLine } = block;
  if (!Number.isInteger(targetLine) || targetLine < 1 || targetLine > doc.lines + 1 ||
      (targetLine >= startLine && targetLine <= endLine + 1)) return null;
  const up = targetLine < startLine;
  const first = up ? targetLine : startLine;
  const last = up ? endLine : targetLine - 1;
  const textAt = (n: number) => n >= 1 && n <= doc.lines ? doc.line(n).text : "";
  const leftFirst = up ? startLine : endLine + 1;
  const leftLast = up ? endLine : last;
  const rightFirst = up ? first : startLine;
  const rightLast = up ? startLine - 1 : endLine;
  const seam = (above: string, below: string) =>
    isCompactProseSeam(above, below) ? null : seamRowBetween(above, below);
  const before = seam(textAt(first - 1), textAt(leftFirst));
  const between = seam(textAt(leftLast), textAt(rightFirst));
  const after = seam(textAt(rightLast), textAt(last + 1));
  const span = (a: number, b: number) => doc.sliceString(doc.line(a).from, doc.line(b).to);
  const from = doc.line(first).from;
  const to = doc.line(last).to;
  const insert = [before, span(leftFirst, leftLast), between, span(rightFirst, rightLast), after]
    .filter((part): part is string => part !== null).join("\n");
  if (doc.sliceString(from, to) === insert) return null;
  const landed = first + (before !== null ? 1 : 0) +
    (up ? 0 : leftLast - leftFirst + 1 + (between !== null ? 1 : 0));
  return { from, to, insert, landed };
}

/**
 * Move a block so it starts at targetLine (1-based, doc.lines + 1 = end),
 * re-indenting it to fit the destination context — dragging a nested code
 * block out of a list de-indents it; dropping a paragraph between list
 * children indents it to match. `indentOverride` (from the drag's mouse X)
 * takes precedence over the inferred indentation.
 */
function moveBlock(
  view: EditorView,
  block: BlockRange,
  targetLine: number,
  fences: BlockFence[] = cachedFences(view.state.doc),
  indentOverride?: number,
  unit: IndentUnit = DEFAULT_INDENT_UNIT,
  quotePrefixOverride?: string,
  exactDrop = false
): number | null {
  const doc = view.state.doc;
  if (exactDrop) {
    const metadataEnd = frontmatterEndLine(doc);
    if (targetLine < 1 || targetLine > doc.lines + 1 || block.startLine <= metadataEnd || targetLine <= metadataEnd) return null;
  }
  // "Below the last row" of a note that ends with a newline means its
  // empty last line: the block lands above it, so the note still ends
  // with its newline rather than spending it on the seam.
  if (
    !exactDrop && targetLine > doc.lines &&
    doc.lines > 1 &&
    doc.line(doc.lines).length === 0 &&
    block.endLine < doc.lines &&
    !fenceAt(fences, doc.lines)
  ) {
    targetLine = doc.lines;
  }
  // Whether the only thing between the block and the drop point is
  // separator rows — blank lines, or the empty quote rows that separate
  // blocks inside a Callout.
  const onlySeams = (from: number, to: number) => {
    for (let n = from; n <= to && n <= doc.lines; n++) {
      if (n < 1) continue;
      if (fenceAt(fences, n)) return false;
      if (!RE_BLANK.test(doc.line(n).text.replace(RE_QUOTE_PREFIX, ""))) return false;
    }
    return true;
  };
  const adjacent =
    (targetLine < block.startLine && onlySeams(targetLine, block.startLine - 1)) ||
    (targetLine > block.endLine + 1 && onlySeams(block.endLine + 1, targetLine - 1));
  // The quote markers this block carries as a passenger of its container.
  // A fence keeps its own tally; a whole container's markers are its own
  // content and must survive the move untouched.
  const sourceQuotePrefix = block.quotePrefix ??
    (fenceAt(fences, block.startLine)?.quotePrefix ?? "");
  const sourceQuoteDepth = quotePrefixDepth(sourceQuotePrefix);
  const requoting =
    quotePrefixOverride !== undefined && quotePrefixOverride !== sourceQuotePrefix;
  const inPlace = targetLine >= block.startLine && targetLine <= block.endLine + 1;
  if (inPlace && indentOverride === undefined && !requoting) return null;

  const baseIndent = indentWidth(doc.line(block.startLine).text);
  const targetIndent =
    indentOverride !== undefined
      ? pickIndent(computeDropIndents(doc, fences, targetLine, block), indentOverride)
      : computeTargetIndent(doc, fences, targetLine);
  const applyQuotePrefix = (source: string) =>
    quotePrefixOverride !== undefined &&
    (sourceQuoteDepth > 0 || quotePrefixOverride !== "")
      ? rewriteQuotePrefix(source, sourceQuoteDepth, quotePrefixOverride)
      : source;
  // Dropped on the other side of nothing but seam rows, at the level it
  // already has: the block is being put back exactly where it was, and
  // rewriting it would only shuffle blank rows around.
  if (exactDrop && !inPlace && !requoting && targetIndent === baseIndent && baseIndent === 0 && sourceQuoteDepth === 0) {
    const change = exactBlockDropChange(doc, block, targetLine);
    if (!change) return null;
    const { landed, ...changes } = change;
    view.dispatch({ changes, userEvent: "move.block" });
    return landed;
  }
  if (!exactDrop && adjacent && !requoting && targetIndent === baseIndent) return null;

  // Dropped back onto its own position: a horizontal drag still changes
  // the nesting level, so re-level the block where it stands.
  if (inPlace) {
    const change = reindentInPlaceChange(
      doc,
      block,
      targetIndent,
      unit,
      quotePrefixOverride,
      fences
    );
    if (!change) return null;
    view.dispatch({
      changes: { from: change.from, to: change.to, insert: change.insert },
      userEvent: "move.block",
    });
    return block.startLine + change.landedOffset;
  }

  // The seam rows a move tidies away never include the row it lands on.
  let { from, to } = protectedBlockRemovalRange(doc, block);
  if (targetLine <= doc.lines) {
    const at = doc.line(targetLine).from;
    if (at > from && at < to) ({ from, to } = protectedBlockRemovalRange(doc, block, false));
  }
  let text = doc.sliceString(doc.line(block.startLine).from, doc.line(block.endLine).to);
  // Tabs plus a partial content-column remainder (for example "\t  >")
  // produce unstable Live Preview widgets. Structural multi-line blocks use
  // exact spaces when moved; ordinary text/list lines still honor the vault.
  const structural = text
    .split("\n")
    .some((line) => RE_QUOTE.test(line) || RE_FENCE.test(line) || RE_TABLE.test(line));
  text = applyQuotePrefix(
    reindentBlock(
      text,
      targetIndent - baseIndent,
      structural ? { ...unit, useTab: false } : unit
    )
  );

  // Seam rows at the destination, so a drop never changes the meaning of
  // its neighbors. Above: a table or divider directly under a text line
  // would not render (a divider even turns that line into a setext
  // heading); a quote dropped against a quote merges into one callout; a
  // paragraph dropped directly under a quote, list item, or paragraph is
  // absorbed into it. Below: the dropped block would swallow a following
  // paragraph-ish line the same way. Inside a Callout the seam is an empty
  // quote row, which separates two paragraphs without breaking the box.
  const movedLines = text.split("\n");
  const firstMoved = movedLines[0];
  const lastMoved = movedLines[movedLines.length - 1];
  let prev = targetLine - 1;
  if (prev >= block.startLine && prev <= block.endLine) prev = block.startLine - 1;
  const landing = quotePrefixOverride ?? sourceQuotePrefix;
  // A top-level list item landing on the far side of the blank row that
  // closes (or opens) a list of its kind joins that list instead — the
  // mirror of the removal that lets two items rejoin, so moving an item
  // out of a list and back is a no-op.
  if (
    quotePrefixDepth(landing) === 0 &&
    indentWidth(firstMoved) === 0 &&
    RE_LIST.test(firstMoved)
  ) {
    const blankRow = (n: number) =>
      n >= 1 && n <= doc.lines && RE_BLANK.test(doc.line(n).text) && !fenceAt(fences, n);
    const listRow = (n: number) =>
      n >= 1 && n <= doc.lines && (n < block.startLine || n > block.endLine)
        ? doc.line(n).text
        : null;
    // The insertion may not fall inside the text this move removes.
    const insertable = (n: number) => {
      const at = doc.line(n).from;
      return at <= from || at >= to;
    };
    const above = listRow(prev - 1);
    const below = listRow(targetLine + 1);
    if (blankRow(prev) && above != null && continuesList(above, firstMoved) && insertable(prev)) {
      targetLine = prev;
      prev -= 1;
    } else if (
      // Not when the row above already takes the item into its list.
      !blankRow(prev) &&
      prev >= 1 &&
      !RE_LIST.test(doc.line(prev).text) &&
      indentWidth(doc.line(prev).text) === 0 &&
      blankRow(targetLine) &&
      below != null &&
      // Only a sibling: an indented row after a blank still belongs to
      // the item above it, and the moved item would adopt it.
      indentWidth(below) === 0 &&
      continuesList(firstMoved, below) &&
      insertable(targetLine + 1)
    ) {
      prev = targetLine;
      targetLine += 1;
    }
  }
  const prevText = prev >= 1 && prev <= doc.lines ? doc.line(prev).text : "";
  const seamAbove = seamRowBetween(prevText, firstMoved, landing, "style");
  const sealAbove = seamAbove !== null;
  if (sealAbove) text = seamAbove + "\n" + text;
  const nextText = targetLine <= doc.lines ? doc.line(targetLine).text : "";
  const seamBelow = seamRowBetween(lastMoved, nextText, landing, "style");
  if (seamBelow !== null) text += "\n" + seamBelow;

  let insertPos: number;
  let insert: string;
  let blockOffset: number;
  // Character offset from the insertion point to the block's first row: a
  // seam sealed in above is a whole row (">" inside a Callout, not just
  // an empty line) plus its newline.
  const seamAboveChars = seamAbove !== null ? seamAbove.length + 1 : 0;
  if (targetLine > doc.lines) {
    insertPos = doc.length;
    insert = "\n" + text;
    blockOffset = 1 + seamAboveChars;
  } else {
    insertPos = doc.line(targetLine).from;
    insert = text + "\n";
    blockOffset = seamAboveChars;
  }

  view.dispatch({
    changes: [
      { from, to },
      { from: insertPos, insert },
    ],
    userEvent: "move.block",
  });
  // Changes use original-document coordinates. Account for a source removal
  // before a downward insertion, then return the actual first line so
  // keyboard moves can keep the cursor on the block rather than its seam.
  const mappedInsertPos = insertPos - (to <= insertPos ? to - from : 0);
  const startPos = Math.max(
    0,
    Math.min(view.state.doc.length, mappedInsertPos + blockOffset)
  );
  return view.state.doc.lineAt(startPos).number;
}



/** The change that puts a copy of `block` right below it, one seam apart
 *  (a blank row at the top level, except between items of one list; an
 *  empty quote row inside a Callout). Shared by every Duplicate path. */
function duplicateBlockChange(doc: Text, block: BlockRange): DuplicateBlockChange {
  const from = doc.line(block.endLine).to;
  const text = doc.sliceString(doc.line(block.startLine).from, from);
  const lines = text.split("\n");
  const last = lines[lines.length - 1];
  const container = block.quotePrefix ?? "";
  const seam = seamRowBetween(last, lines[0], container, "style");
  const nextText = block.endLine < doc.lines ? doc.line(block.endLine + 1).text : "";
  const trailing = seamRowBetween(last, nextText, container, "style");
  const lead = seam === null ? "\n" : `\n${seam}\n`;
  return {
    from,
    insert: lead + text + (trailing === null ? "" : `\n${trailing}`),
    seam,
    copyOffset: lead.length,
    copyLine: block.endLine + 1 + (seam === null ? 0 : 1),
  };
}

/** First line of the block preceding this one (for keyboard moves). */
function findPrevBlockStart(
  doc: Text,
  fences: BlockFence[],
  block: BlockRange
): number | null {
  const sibling = findSiblingBlock(doc, fences, block, -1);
  if (sibling) return sibling.startLine;
  if (block.quotePrefix) return null;
  for (let n = block.startLine - 1; n >= 1; n--) {
    if (RE_BLANK.test(doc.line(n).text) && !fenceAt(fences, n)) continue;
    const b = getBlockRange(doc, n, fences);
    return b ? b.startLine : n;
  }
  return null;
}

/** The block following this one (for keyboard moves). */
function findNextBlock(
  doc: Text,
  fences: BlockFence[],
  block: BlockRange
): BlockRange | null {
  const sibling = findSiblingBlock(doc, fences, block, 1);
  if (sibling) return sibling;
  if (block.quotePrefix) return null;
  for (let n = block.endLine + 1; n <= doc.lines; n++) {
    if (RE_BLANK.test(doc.line(n).text) && !fenceAt(fences, n)) continue;
    return getBlockRange(doc, n, fences);
  }
  return null;
}

/**
 * Neighbouring block at the same level inside the same quote container.
 * A row of a Callout moves within its Callout: its neighbours are the
 * other rows, never the Callout itself or whatever follows it. Null for
 * blocks that are not inside a container, and at a container's own ends.
 */
function findSiblingBlock(
  doc: Text,
  fences: BlockFence[],
  block: BlockRange,
  direction: -1 | 1
): BlockRange | null {
  const context = quoteContext(doc, block, fences);
  if (!context) return null;
  const step = direction;
  let n =
    (direction === -1 ? block.startLine : block.endLine) - context.offset + step;
  while (n >= 1 && n <= context.doc.lines) {
    if (RE_BLANK.test(context.doc.line(n).text) && !fenceAt(context.fences, n)) {
      n += step;
      continue;
    }
    // Row 1 is the container's own first row (a Callout title), never a
    // sibling of the rows it introduces.
    const inner = getBlockRange(context.doc, n, context.fences);
    if (!inner || inner.startLine === 1) return null;
    return {
      startLine: context.offset + inner.startLine,
      endLine: context.offset + inner.endLine,
      quotePrefix: block.quotePrefix,
    };
  }
  return null;
}

/** The projected body of the container that directly holds `block`, with
 *  the offset that maps its line numbers back to the real document. */
function quoteContext(
  doc: Text,
  block: BlockRange,
  fences: BlockFence[]
): { doc: Text; fences: BlockFence[]; offset: number } | null {
  const depth = quotePrefixDepth(block.quotePrefix);
  if (depth === 0) return null;
  let body = doc;
  let bodyFences = fences;
  let offset = 0;
  for (let level = 0; level < depth; level++) {
    const container = quoteContainerRange(
      body,
      block.startLine - offset,
      bodyFences
    );
    if (!container) return null;
    const projection = quoteProjection(body, container);
    offset += container.startLine - 1;
    body = projection.doc;
    bodyFences = projection.fences;
  }
  return { doc: body, fences: bodyFences, offset };
}

const RE_LINE_PREFIX = /^(#{1,6}\s|>\s?|(?:[-*+]|\d+[.)])\s(?:\[.\]\s)?)/;

/** Swap a line's block prefix (heading/list/quote/task) for a new one. */
function applyLinePrefix(lineText: string, prefix: string): string {
  const ws = lineText.match(/^\s*/)?.[0] ?? "";
  let rest = lineText.slice(ws.length);
  // Strip nested prefixes like "> [!note]" or "- [ ]" one layer at a time,
  // including the indentation between them — a list nested inside a quote
  // spells its depth as "> " plus spaces plus "- ", and stopping at the
  // marker would leave the old bullet stranded after the new prefix.
  for (let i = 0; i < 3; i++) {
    const gap = rest.match(RE_LEADING_WS)?.[0] ?? "";
    const m = rest.slice(gap.length).match(RE_LINE_PREFIX);
    if (!m) break;
    rest = rest.slice(gap.length + m[0].length);
    if (prefix.startsWith(m[0])) break;
  }
  return ws + prefix + rest;
}

/**
 * The next block above (`dir` -1) or below (`dir` 1) `block`, or null at
 * the ends of the document.
 *
 * Blank rows are stepped over. A seam is never selected — a marquee or a
 * Shift step skips it, and only span operations (copy, cut, delete, move
 * over first..last) carry the seams between selected blocks — and as a
 * DESTINATION it is never what the writer meant either: every gap would
 * cost an extra press. A row resolving back to `block` (its own later
 * lines, a caption it owns) is skipped for the same reason: one press
 * always lands somewhere new.
 */
function adjacentBlock(
  doc: Text,
  block: BlockRange,
  dir: 1 | -1,
  fences: BlockFence[] = cachedFences(doc)
): BlockRange | null {
  let lineNo = dir > 0 ? block.endLine + 1 : block.startLine - 1;
  while (lineNo >= 1 && lineNo <= doc.lines) {
    const next = getBlockRange(doc, lineNo, fences);
    if (next && !sameBlockRange(next, block) && isSelectableBlock(doc, next)) return next;
    lineNo += dir;
  }
  return null;
}

/** A block made of nothing but blank rows — a seam between real blocks. */
function isBlankBlock(doc: Text, block: BlockRange): boolean {
  for (let n = block.startLine; n <= block.endLine; n++) {
    if (!RE_BLANK.test(doc.line(n).text.replace(RE_QUOTE_PREFIX, ""))) return false;
  }
  return true;
}

/** Empty quote markers represent a selectable block; empty inner rows do not. */
function isSelectableBlock(doc: Text, block: BlockRange): boolean {
  const first = doc.line(block.startLine).text;
  const { rest } = splitQuoteMarkers(first, quotePrefixDepth(block.quotePrefix));
  return RE_QUOTE.test(rest) || !isBlankBlock(doc, block);
}

/** Logical, non-overlapping blocks touched by an inclusive line span.
 *  Blank separator rows are not blocks to select: they are skipped, so a
 *  span of nothing but blank rows is empty. Operations over the selection
 *  as a span (first..last) still carry the seams between its blocks. */
function blocksInLineSpan(
  doc: Text,
  startLine: number,
  endLine: number,
  fences: BlockFence[] = cachedFences(doc)
): BlockRange[] {
  const first = Math.max(1, Math.min(startLine, endLine));
  const last = Math.min(doc.lines, Math.max(startLine, endLine));
  const blocks: BlockRange[] = [];
  let lineNo = first;
  while (lineNo <= last) {
    const block = getBlockRange(doc, lineNo, fences);
    if (!block) {
      lineNo++;
      continue;
    }
    const previous = blocks[blocks.length - 1];
    if (isSelectableBlock(doc, block) && !sameBlockRange(previous, block)) blocks.push(block);
    lineNo = Math.max(lineNo + 1, block.endLine + 1);
  }
  return blocks;
}

/**
 * The blocks to select after a block has landed on `landed` and covers
 * `spanLines` rows. Outside a quote this is the marquee's own answer,
 * blocksInLineSpan. When the landing sits INSIDE a Callout or columns
 * container (`inside`), getBlockRange would resolve any ">" row to the
 * whole container, so the selection is built from the inner rows instead:
 * exactly the paragraph, list item, fence or nested Callout that landed,
 * with its quote prefix, so the flash and the next key act on it alone.
 * Seam rows (empty quote rows between blocks) are skipped.
 */
function landedBlocks(
  doc: Text,
  landed: number,
  spanLines: number,
  inside: boolean,
  fences: BlockFence[] = cachedFences(doc)
): BlockRange[] {
  const last = Math.min(doc.lines, landed + Math.max(1, spanLines) - 1);
  if (!inside) return blocksInLineSpan(doc, landed, last, fences);
  const blocks: BlockRange[] = [];
  let n = Math.max(1, landed);
  while (n <= last) {
    const block = innerBlockAt(doc, n, fences);
    if (!block || block.startLine < landed) {
      n++;
      continue;
    }
    if (!isBlankBlock(doc, block)) blocks.push(block);
    n = block.endLine + 1;
  }
  return blocks;
}

/**
 * Deletion span for a whole block selection.
 *
 * Selected blocks are contiguous apart from the blank lines between them,
 * and those are blocks in their own right, so removing first-to-last is
 * exactly what the marquee swept — and sidesteps the overlapping per-block
 * ranges that removing them one at a time would produce.
 */
function blockSelectionRemovalRange(
  doc: Text,
  blocks: readonly BlockRange[]
): { from: number; to: number } | null {
  if (blocks.length === 0) return null;
  return protectedBlockRemovalRange(doc, {
    startLine: blocks[0].startLine,
    endLine: blocks[blocks.length - 1].endLine,
  });
}

/**
 * Text that replaces a block selection on paste, with the seam rows that
 * keep it from fusing with the blocks it lands between.
 *
 * The selected span is deleted whole, so the clipboard's first row inherits
 * whatever sat above the selection and its last row inherits whatever sat
 * below — neighbours it was never written against. Without a seam, pasting
 * a table under a paragraph stops the table rendering, pasting a rule turns
 * the paragraph above into a setext heading, and pasting over the blank line
 * that separated two blocks silently merges them.
 */
function blockSelectionPasteInsert(
  doc: Text,
  blocks: readonly BlockRange[],
  clip: string
): string {
  const body = clip.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  if (blocks.length === 0 || body.length === 0) return body;
  const startLine = blocks[0].startLine;
  const endLine = blocks[blocks.length - 1].endLine;
  const rows = body.split("\n");
  const above = startLine > 1 ? doc.line(startLine - 1).text : "";
  const below = endLine < doc.lines ? doc.line(endLine + 1).text : "";
  // Rows of a Callout are replaced inside it, so their seams are empty
  // quote rows; a bare blank line there would close the box. Taken from the
  // block itself — the first line of a whole selected Callout also starts
  // with markers, but what replaces it is not inside anything.
  const container = blocks[0].quotePrefix ?? "";
  const head = seamRowBetween(above, rows[0], container);
  const tail = seamRowBetween(rows[rows.length - 1], below, container);
  return (
    (head !== null ? head + "\n" : "") +
    body +
    (tail !== null ? "\n" + tail : "")
  );
}

/** A block hotkey may only target the still-mounted, focused editor whose
 * line-based selection remains ordered and inside the current document. */
function blockSelectionScopeIsCurrent(
  doc: Text,
  blocks: readonly BlockRange[],
  viewHasFocus: boolean,
  viewConnected: boolean
): boolean {
  if (!viewHasFocus || !viewConnected || blocks.length === 0) return false;
  let previousEnd = 0;
  for (const block of blocks) {
    if (
      !Number.isInteger(block.startLine) ||
      !Number.isInteger(block.endLine) ||
      block.startLine < 1 ||
      block.endLine < block.startLine ||
      block.endLine > doc.lines ||
      block.startLine <= previousEnd
    ) return false;
    previousEnd = block.endLine;
  }
  return true;
}

/** "[!type]±" with its quote markers already gone, plus the space after it. */
const RE_CALLOUT_TOKEN = /^([ \t]*)\[![^\]|\r\n]+[^\]\r\n]*\][+-]?[ \t]?/;

/** Structural Callouts that are the plugin's own scaffolding rather than a
 *  block a user can retype. Columns have their own unwrap action. */
function isScaffoldCallout(type: string | undefined): boolean {
  return type === COLS_TYPE || type === COL_TYPE;
}

/**
 * Convert a whole multi-line quote or Callout to another block type.
 *
 * The single-line path cannot express this: rewriting only the first row
 * leaves every remaining "> " row behind, which splits the block in half —
 * which is why the menu used to hide the conversion entirely. The container
 * has to shed exactly one quote level across all of its rows at once, with
 * the "[!type]" token dropped and any title kept as ordinary text.
 *
 * "Text" is a pure unwrap: the rows inside keep their own syntax, so a list
 * or a nested quote survives being lifted out of the Callout. Every other
 * target retypes the rows it can describe and leaves the ones it cannot —
 * fenced code, table rows, a nested Callout header — merely unquoted, since
 * a heading marker in front of a "|" row would destroy the table.
 */
function turnQuoteBlockInto(
  doc: Text,
  block: BlockRange,
  prefix: string
): BlockTextChange | null {
  const first = doc.line(block.startLine);
  const containerDepth = quotePrefixDepth(block.quotePrefix ?? "");
  if (quoteDepth(first.text) <= containerDepth) return null;
  if (isScaffoldCallout(parseCalloutHeader(first.text)?.type)) return null;

  const kept: string[] = [];
  const contents: string[] = [];
  for (let n = block.startLine; n <= block.endLine; n++) {
    const outer = splitQuoteMarkers(doc.line(n).text, containerDepth);
    kept.push(outer.prefix);
    contents.push(removeFirstQuoteMarker(outer.rest));
  }

  // "[!note] Title" becomes "Title"; a title-less header leaves no row.
  if (parseCalloutHeader(first.text)) {
    contents[0] = contents[0].replace(RE_CALLOUT_TOKEN, "$1");
    if (!contents[0].trim()) {
      kept.shift();
      contents.shift();
    }
  }
  if (contents.length === 0) return null;

  // Fences are resolved against the unquoted body: one level down, the
  // rows are ordinary Markdown again.
  const bodyFences = scanFences(Text.of(contents));
  const rows = contents.map((content, index) => {
    const keep = kept[index];
    if (!content.trim()) return keep.trimEnd();
    // A row still carrying a ">" after the shed belongs to a container
    // nested inside this one — a quote, or a Callout and its body. Its
    // rows are not this block's to retype; unquoting it by one level is
    // the whole of the conversion for them.
    if (
      prefix === "" ||
      fenceAt(bodyFences, index + 1) ||
      isTableRow(content) ||
      RE_QUOTE.test(content) ||
      RE_CALLOUT_HEAD_CONTENT.test(content)
    ) {
      return keep + content;
    }
    return keep + applyLinePrefix(content, prefix);
  });

  const below = block.endLine < doc.lines ? doc.line(block.endLine + 1).text : "";
  return {
    from: first.from,
    to: doc.line(block.endLine).to,
    insert: stitchLiftedRows(rows, kept, below, block.quotePrefix ?? "").join("\n"),
  };
}

/**
 * Rows lifted one quote level out of a container, with the blank seams
 * they now need. `kept[i]` is row i's surviving container prefix, `below`
 * the row after the block and `outerPrefix` the block's own container.
 *
 * A container's walls double as block separators, and two constructs stop
 * parsing when they lose them: Obsidian will not begin a table or a rule on
 * the line after a paragraph or a fence, so an unwrapped Callout ends up
 * showing raw pipes where it used to show a table. Those get a blank row
 * back. Ordinary prose does NOT — consecutive rows inside a Callout are one
 * paragraph, and separating them would rewrite the text rather than unwrap
 * it. The row below the block needs the same care: it was shielded by the
 * container too, and is now sitting against plain text.
 */
function stitchLiftedRows(
  rows: readonly string[],
  kept: readonly string[],
  below: string,
  outerPrefix: string
): string[] {
  const unquoted = (row: string) =>
    splitQuoteMarkers(row, quoteDepth(row)).rest;
  const fusesWithoutSeam = (above: string, belowRow: string) => {
    if (!above.trim() || !belowRow.trim()) return false;
    const content = unquoted(belowRow);
    const aboveContent = unquoted(above);
    // Only where the construct BEGINS. Its own later rows continue it, and a
    // blank between them would break the very table the seam is protecting.
    if (RE_TABLE.test(content)) return !RE_TABLE.test(aboveContent);
    if (RE_HR.test(content)) return !RE_HR.test(aboveContent);
    return false;
  };
  const stitched: string[] = [];
  rows.forEach((row, index) => {
    const previous = stitched[stitched.length - 1];
    if (previous !== undefined && fusesWithoutSeam(previous, row)) {
      // The seam belongs to the same container as the row it precedes.
      stitched.push(kept[index].trimEnd());
    }
    stitched.push(row);
  });
  if (fusesWithoutSeam(stitched[stitched.length - 1], below)) {
    stitched.push(outerPrefix.trimEnd());
  }
  return stitched;
}

/** The targets that retype a container by its title: headings and lists.
 *  Text and Quote lift or relabel the whole container instead. */
const TITLE_TURN_PREFIXES: ReadonlySet<string> = new Set([
  "# ", "## ", "### ", "- ", "1. ", "- [ ] ",
]);

/**
 * Turn a Callout, a toggle or a multi-line quote into another type by its
 * TITLE.
 *
 * The container's first row names it; the rows below are its body, not
 * more titles. Retyping every row turned a three-line Callout into three
 * headings and flattened a toggle's children onto its own level. For a
 * heading or list target the title row takes the prefix and the body sheds
 * one quote level: after a heading it follows as ordinary rows (one blank
 * row apart), under a list item it is indented to the item's content
 * column so it stays that item's children. A title-less Callout is named
 * the way Obsidian renders it; a one-row Callout is just its title.
 *
 * Quote relabels a Callout or toggle — only the "[!type]" token goes, so a
 * list or a nested Callout in the body survives as it stands — and Text is
 * `turnQuoteBlockInto`'s plain unwrap. Null when the block is no such
 * container or the target is not one of these, which leaves the caller's
 * whole-block or one-row path in charge (a plain quote keeps it for Text
 * and Quote, so the Backspace unwrap and today's results stay put).
 */
function turnContainerInto(
  doc: Text,
  block: BlockRange,
  prefix: string
): BlockTextChange | null {
  const first = doc.line(block.startLine);
  const containerDepth = quotePrefixDepth(block.quotePrefix ?? "");
  const head = splitQuoteMarkers(first.text, containerDepth);
  if (!RE_QUOTE.test(head.rest)) return null;
  const callout = parseCalloutHeader(head.rest);
  if (callout && isScaffoldCallout(callout.type)) return null;
  const multiLine = block.endLine > block.startLine;
  const own = removeFirstQuoteMarker(head.rest);

  if (!callout) {
    // A plain quote has no title of its own: its first row stands in for
    // one only when it is prose. A fence, table, rule or nested quote up
    // there is structure, which the whole-block unwrap handles already.
    if (!multiLine || !TITLE_TURN_PREFIXES.has(prefix)) return null;
    if (
      RE_BLANK.test(own) ||
      RE_FENCE.test(own) ||
      isTableRow(own) ||
      RE_QUOTE.test(own) ||
      RE_HR.test(own)
    ) return null;
  }
  if (prefix === "") return callout ? turnQuoteBlockInto(doc, block, "") : null;

  const named = callout ? own.replace(RE_CALLOUT_TOKEN, "").trim() : own;
  if (prefix === "> ") {
    if (!callout) return null;
    // A title-less header leaves no row behind when a body follows, so the
    // quote does not open on an empty line.
    if (!named && multiLine) {
      return { from: first.from, to: doc.line(block.startLine + 1).from, insert: "" };
    }
    return {
      from: first.from,
      to: first.to,
      insert: head.prefix + (calloutToQuote(head.rest) ?? head.rest),
    };
  }
  if (!TITLE_TURN_PREFIXES.has(prefix)) return null;

  // A toggle without a title stays an empty row of the new type; a
  // Callout without one reads as the word Obsidian renders for it.
  const title = callout
    ? prefix + (named || (callout.type === TOGGLE_TYPE ? "" : defaultCalloutTitle(callout.type)))
    : applyLinePrefix(own, prefix);
  const list = !prefix.startsWith("#");
  const indent = list ? " ".repeat(listContentIndent(prefix) ?? 0) : "";
  const rows = [head.prefix + title];
  const kept = [head.prefix];
  const body: { keep: string; content: string }[] = [];
  for (let n = block.startLine + 1; n <= block.endLine; n++) {
    const outer = splitQuoteMarkers(doc.line(n).text, containerDepth);
    body.push({ keep: outer.prefix, content: removeFirstQuoteMarker(outer.rest) });
  }
  // A heading ends its own block, so any body starts a block of its own —
  // a blank row keeps it readable. Under a list item, prose or a table
  // right after the title would be swallowed into the title's paragraph
  // (and a rule would turn it into a setext heading); a list, quote or
  // fence starts a child block by itself.
  const lead = body[0]?.content;
  if (
    lead !== undefined &&
    !RE_BLANK.test(lead) &&
    (!list || lazyGrabbable(lead) || RE_HR.test(lead))
  ) {
    rows.push(head.prefix.trimEnd());
    kept.push(head.prefix);
  }
  for (const { keep, content } of body) {
    rows.push(RE_BLANK.test(content) ? keep.trimEnd() : keep + indent + content);
    kept.push(keep);
  }
  const below = block.endLine < doc.lines ? doc.line(block.endLine + 1).text : "";
  return {
    from: first.from,
    to: doc.line(block.endLine).to,
    insert: stitchLiftedRows(rows, kept, below, block.quotePrefix ?? "").join("\n"),
  };
}

/**
 * The single change behind "Turn into <type>" for one block, shared by the
 * handle menu, the chords and the block-selection batch so all three
 * retype a block identically. Null for a block `canTurnBlockInto` refuses.
 *
 * A container goes by its title (`turnContainerInto`), a multi-line quote
 * otherwise as a whole (`turnQuoteBlockInto`), and anything else rewrites
 * its first row — inside a Callout the "> " markers are the container,
 * not the block, so they stay standing in front of the new prefix.
 */
function turnBlockChange(
  doc: Text,
  block: BlockRange,
  prefix: string,
  fences: BlockFence[] = cachedFences(doc)
): BlockTextChange | null {
  const change = turnBlockChangeRaw(doc, block, prefix, fences);
  // A heading takes no background (block-color.ts): turning a coloured
  // block into one drops its marker in the same edit. Text, list, to-do
  // and quote targets only swap the row's prefix, so the marker stays.
  if (!change || !/^#{1,6} $/.test(prefix)) return change;
  const rows = change.insert.split("\n");
  rows[0] = setBlockBgMarker(rows[0], null) ?? rows[0];
  return { ...change, insert: rows.join("\n") };
}

function turnBlockChangeRaw(
  doc: Text,
  block: BlockRange,
  prefix: string,
  fences: BlockFence[]
): BlockTextChange | null {
  if (!canTurnBlockInto(doc, block, fences)) return null;
  const container = turnContainerInto(doc, block, prefix);
  if (container) return container;
  const whole = isMultiLineQuoteBlock(doc, block)
    ? turnQuoteBlockInto(doc, block, prefix)
    : null;
  if (whole) return whole;
  const line = doc.line(block.startLine);
  const markers = block.quotePrefix ? quoteMarkerPrefix(line.text) ?? "" : "";
  return {
    from: line.from,
    to: line.to,
    insert: markers + applyLinePrefix(line.text.slice(markers.length), prefix),
  };
}

/**
 * The distinct blocks a selection touches, in document order: every row
 * from the one holding `from` to the one holding `to` resolves through
 * `innerBlockAt` (the block a writer would point at — a Callout's row, a
 * list item with its children, the Callout itself from its title), blank
 * seams are skipped and a block is taken once. A selection ending at the
 * very start of a row does not reach into that row.
 */
function blocksTouchedBySelection(
  doc: Text,
  from: number,
  to: number,
  fences: BlockFence[] = cachedFences(doc)
): BlockRange[] {
  const lo = Math.max(0, Math.min(from, to, doc.length));
  const hi = Math.min(doc.length, Math.max(from, to));
  const firstLine = doc.lineAt(lo).number;
  let lastLine = doc.lineAt(hi).number;
  if (hi > lo && lastLine > firstLine && doc.line(lastLine).from === hi) lastLine--;
  const blocks: BlockRange[] = [];
  let n = firstLine;
  while (n <= lastLine) {
    const block = innerBlockAt(doc, n, fences);
    if (!block) {
      n++;
      continue;
    }
    const previous = blocks[blocks.length - 1];
    const inside = previous &&
      block.startLine >= previous.startLine &&
      block.endLine <= previous.endLine;
    if (!inside && !isBlankBlock(doc, block)) blocks.push(block);
    n = Math.max(n + 1, block.endLine + 1);
  }
  return blocks;
}

/** Build one transaction's changes for a multi-block type conversion.
 * Structural blocks that the single-block menu cannot safely convert are
 * reported as skipped and left byte-for-byte intact. */
function batchTurnIntoChanges(
  doc: Text,
  blocks: readonly BlockRange[],
  prefix: string,
  fences: BlockFence[] = cachedFences(doc)
): { changes: BlockTextChange[]; skipped: number } {
  const changes: BlockTextChange[] = [];
  let skipped = 0;
  // A seam between selected blocks is no block to retype: "- [ ] " on an
  // empty row is a stray to-do, not a conversion. It is not structural
  // either, so it is not counted. A lone empty block, selected on its own,
  // is the writer asking for a typed empty line, and still gets one.
  const seamsOnly = blocks.every((block) => isBlankBlock(doc, block));
  for (const block of blocks) {
    if (!seamsOnly && isBlankBlock(doc, block)) continue;
    const line = doc.line(block.startLine);
    const isFence = fenceAt(fences, block.startLine) != null;
    const isTable = !isFence && isTableRow(line.text);
    // A rule has no text to retype as anything else; giving it a prefix
    // just spells "---" inside a heading or list item. Inside a Callout
    // the rule sits behind the container's markers.
    const content = block.quotePrefix
      ? line.text.slice(quoteMarkerPrefix(line.text)?.length ?? 0)
      : line.text;
    if (isFence || isTable || RE_HR.test(content)) {
      skipped++;
      continue;
    }
    // The single-block change: a Callout row keeps its "> ", a container
    // goes by its title, a multi-line quote as a whole.
    const change = turnBlockChange(doc, block, prefix, fences);
    if (!change) {
      skipped++;
      continue;
    }
    if (change.insert !== doc.sliceString(change.from, change.to)) changes.push(change);
  }
  return { changes, skipped };
}

/** A task item's marker head: indentation, quote markers, list marker and
 * the box, with the box's state captured. */
const RE_TASK_HEAD = /^(\s*(?:>[ \t]*)*)([-*+]|\d+[.)])([ \t]+)\[([ xX])\](?=[ \t]|$)/;

/** Indentation plus quote markers: what precedes a row's own content. */
const RE_ROW_HEAD = /^\s*(?:>[ \t]*)*/;

/**
 * Mod+Enter over a block selection: flip every selected block's task box.
 *
 * A block whose first row has no box becomes a to-do when that row is a
 * plain paragraph or a bare list item (the box slips in after the list
 * marker, so "- one" and "1. one" become "- [ ] one" / "1. [ ] one");
 * anything with another prefix of its own (heading, quote, fence, table,
 * rule, Callout header) is left alone, since a box pushed into it would
 * corrupt the structure rather than tick it.
 */
function toggleTaskLines(
  doc: Text,
  blocks: readonly BlockRange[]
): BlockTextChange[] {
  const changes: BlockTextChange[] = [];
  for (const block of blocks) {
    if (block.startLine < 1 || block.startLine > doc.lines) continue;
    const line = doc.line(block.startLine);
    const task = line.text.match(RE_TASK_HEAD);
    if (task) {
      const [head, lead, marker, gap, state] = task;
      changes.push({
        from: line.from,
        to: line.from + head.length,
        insert: `${lead}${marker}${gap}[${state === " " ? "x" : " "}]`,
      });
      continue;
    }
    // Only a row INSIDE a Callout has quote markers to look past; a quote
    // block of its own is a quote, not a paragraph.
    const head = block.quotePrefix
      ? line.text.match(RE_ROW_HEAD)?.[0] ?? ""
      : line.text.match(/^\s*/)?.[0] ?? "";
    const content = line.text.slice(head.length);
    // A bare list item is the commonest candidate: the box lands right
    // after the marker gap, keeping the item's own marker.
    const list = content.match(RE_LIST);
    if (list && !content.slice(list[0].length).startsWith("[!")) {
      const at = line.from + head.length + list[0].length;
      changes.push({ from: at, to: at, insert: "[ ] " });
      continue;
    }
    if (
      RE_BLANK.test(content) ||
      RE_LINE_PREFIX.test(content) ||
      RE_FENCE.test(content) ||
      RE_TABLE.test(content) ||
      RE_HR.test(content) ||
      content.startsWith("[!")
    ) continue;
    const at = line.from + head.length;
    changes.push({ from: at, to: at, insert: "- [ ] " });
  }
  return changes;
}

/**
 * One transaction's changes for wrapping several blocks into Callouts,
 * toggles or code blocks — `wrapBlockInto` for a block selection. Blocks
 * that `canWrapBlockInto` refuses are counted as skipped and left intact.
 */
function batchWrapIntoChanges(
  doc: Text,
  blocks: readonly BlockRange[],
  kind: BlockWrapKind,
  fences: BlockFence[] = cachedFences(doc)
): { changes: BlockTextChange[]; skipped: number } {
  const changes: BlockTextChange[] = [];
  let skipped = 0;
  for (const block of blocks) {
    if (!canWrapBlockInto(doc, block, fences, kind)) {
      skipped++;
      continue;
    }
    const from = doc.line(block.startLine).from;
    const to = doc.line(block.endLine).to;
    const wrapped = buildBlockWrap(doc.sliceString(from, to).split("\n"), kind);
    const above = block.startLine > 1 ? doc.line(block.startLine - 1).text : "";
    const below = block.endLine < doc.lines ? doc.line(block.endLine + 1).text : "";
    let text = wrapped.join("\n");
    if (needsProtectedSeam(above, wrapped[0]) || (kind === "equation" && above && !RE_BLANK.test(above))) text = "\n" + text;
    if (needsProtectedSeam(wrapped[wrapped.length - 1], below) || (kind === "equation" && below && !RE_BLANK.test(below))) text += "\n";
    changes.push({ from, to, insert: text });
  }
  return { changes, skipped };
}

/** Inline-formattable span of a line: past leading whitespace and block
 * prefixes (heading/list/quote/task), trailing spaces excluded. Null for
 * blank lines and callout headers, whose syntax must stay intact. */
function lineContentSpan(
  lineText: string
): { from: number; to: number } | null {
  const ws = lineText.match(/^\s*/)?.[0] ?? "";
  let offset = ws.length;
  let rest = lineText.slice(offset);
  for (let i = 0; i < 3; i++) {
    // Indentation BETWEEN two prefixes is structure as well: a list nested
    // inside a Callout spells its depth as "> " plus spaces plus "- ".
    // Stopping at the quote marker would wrap the bullet itself, which
    // leaves the row rendering as literal asterisks instead of a list item.
    const gap = rest.match(RE_LEADING_WS)?.[0] ?? "";
    const m = rest.slice(gap.length).match(RE_LINE_PREFIX);
    if (!m) break;
    offset += gap.length + m[0].length;
    rest = rest.slice(gap.length + m[0].length);
  }
  const trimmed = rest.replace(/\s+$/, "");
  if (trimmed.length === 0 || trimmed.startsWith("[!")) return null;
  return { from: offset, to: offset + trimmed.length };
}

/** A row that is nothing but an embed: `![[pic.png]]` or `![alt](url)`,
 *  inside any quote markers. */
const RE_EMBED_ONLY_ROW = /^\s*(?:>\s*)*(?:!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]*\))\s*$/;
/** A row that is nothing but an Obsidian block id, inside any quote markers. */
const RE_BLOCK_ID_ONLY_ROW = /^\s*(?:>\s*)*\^[A-Za-z0-9-]+\s*$/;
/** A block id at the end of a row's text: ` ^abc123`. */
const RE_TRAILING_BLOCK_ID = /\s+\^[A-Za-z0-9-]+\s*$/;
/** A footnote definition's label: `[^1]: `. */
const RE_FOOTNOTE_LABEL = /^\[\^[^\]]+\]:\s*/;

/**
 * The part of a row an inline format wraps when it runs over several rows:
 * lineContentSpan, minus what is structure rather than text. A caption row
 * (`<small class="nf-caption" …>`) wrapped in `**` is no longer its block's
 * caption, a wrapped `^id` is no longer a block id (every link to the block
 * breaks), a wrapped embed row stops owning its caption, and a wrapped
 * `[^1]:` is no longer a footnote. Null when nothing on the row may be
 * wrapped. Kept out of lineContentSpan, which also maps rendered offsets
 * to source ones.
 */
function inlineFormatSpan(lineText: string): { from: number; to: number } | null {
  if (parseBlockCaption(lineText) || RE_EMBED_ONLY_ROW.test(lineText) || RE_BLOCK_ID_ONLY_ROW.test(lineText)) {
    return null;
  }
  const span = lineContentSpan(lineText);
  if (!span) return null;
  let { from, to } = span;
  const label = RE_FOOTNOTE_LABEL.exec(lineText.slice(from, to));
  if (label) from += label[0].length;
  const id = RE_TRAILING_BLOCK_ID.exec(lineText.slice(from, to));
  if (id) to = from + id.index;
  return to > from ? { from, to } : null;
}



function contentWrappedByMarkdown(
  text: string,
  marker: string,
  end: string
): boolean {
  if (!text.startsWith(marker) || !text.endsWith(end)) return false;
  if (text.length < marker.length + end.length) return false;
  if (marker.length === 1 && marker !== "`") {
    // A run of exactly two emphasis chars is BOLD, not italic.
    const ch = marker[0];
    let lead = 0;
    while (lead < text.length && text[lead] === ch) lead++;
    let tail = 0;
    while (tail < text.length - lead && text[text.length - 1 - tail] === ch) tail++;
    if (lead === 2 && tail === 2) return false;
  }
  return true;
}

/** Build one transaction's changes toggling an inline format across every
 * selected block's per-line content. Notion semantics: if every eligible
 * line already carries the format it comes off everywhere, otherwise the
 * unformatted lines gain it. Fences and tables are reported as skipped. */
function batchToggleFormatChanges(
  doc: Text,
  blocks: readonly BlockRange[],
  markers: BatchFormatMarkers,
  fences: BlockFence[] = cachedFences(doc)
): { changes: BlockTextChange[]; removed: boolean; skipped: number } {
  const md = markers.marker;
  const mdEnd = markers.endMarker ?? markers.marker ?? "";
  interface Entry {
    from: number;
    to: number;
    text: string;
    wrap: "md" | "html" | null;
  }
  const entries: Entry[] = [];
  let skipped = 0;
  const skippedStructures = new Set<string>();
  const reportSkipped = (kind: string, startLine: number, endLine: number) => {
    const key = `${kind}:${startLine}:${endLine}`;
    if (skippedStructures.has(key)) return;
    skippedStructures.add(key);
    skipped++;
  };
  for (const block of blocks) {
    if (isBlankBlock(doc, block)) continue;
    const first = doc.line(block.startLine);
    const firstFence = fenceAt(fences, block.startLine);
    const firstTable = !firstFence && isTableRow(first.text)
      ? getTableRange(doc, block.startLine, fences)
      : null;
    if (firstFence || firstTable || RE_HR.test(first.text)) {
      if (firstFence) {
        reportSkipped("fence", firstFence.startLine, firstFence.endLine);
      } else if (firstTable) {
        reportSkipped("table", firstTable.startLine, firstTable.endLine);
      } else {
        reportSkipped("rule", block.startLine, block.endLine);
      }
      continue;
    }
    for (let n = block.startLine; n <= block.endLine; n++) {
      const nestedFence = fenceAt(fences, n);
      if (nestedFence) {
        reportSkipped("fence", nestedFence.startLine, nestedFence.endLine);
        continue;
      }
      const line = doc.line(n);
      // A table inside a Callout: the block-level skip above only ever sees
      // the container, and wrapping a delimiter row in "**" stops the whole
      // table from rendering.
      if (isTableRow(line.text)) {
        const table = getTableRange(doc, n, fences);
        reportSkipped("table", table?.startLine ?? n, table?.endLine ?? n);
        continue;
      }
      const span = inlineFormatSpan(line.text);
      if (!span) continue;
      const text = line.text.slice(span.from, span.to);
      // A rule inside a Callout reaches this loop with its quote markers
      // already stripped; wrapping it stops it being a rule at all.
      if (RE_HR.test(text)) {
        reportSkipped("rule", n, n);
        continue;
      }
      let wrap: Entry["wrap"] = null;
      if (md && contentWrappedByMarkdown(text, md, mdEnd)) wrap = "md";
      else if (
        text.startsWith(markers.open) &&
        text.endsWith(markers.close) &&
        text.length >= markers.open.length + markers.close.length
      ) wrap = "html";
      entries.push({ from: line.from + span.from, to: line.from + span.to, text, wrap });
    }
  }
  if (entries.length === 0) return { changes: [], removed: false, skipped };
  const removed = entries.every((entry) => entry.wrap !== null);
  const changes: BlockTextChange[] = [];
  for (const entry of entries) {
    if (removed) {
      const head = entry.wrap === "md" ? md! : markers.open;
      const tail = entry.wrap === "md" ? mdEnd : markers.close;
      changes.push({ from: entry.from, to: entry.from + head.length, insert: "" });
      changes.push({ from: entry.to - tail.length, to: entry.to, insert: "" });
    } else if (entry.wrap === null) {
      const useHtml =
        !md || rangeTouchesHtmlPairIn(entry.text, 0, entry.text.length);
      const head = useHtml ? markers.open : md!;
      const tail = useHtml ? markers.close : mdEnd;
      changes.push({ from: entry.from, to: entry.from, insert: head });
      changes.push({ from: entry.to, to: entry.to, insert: tail });
    }
  }
  return { changes, removed, skipped };
}

/** The table block around lineNo: contiguous "|" rows outside fences. Rows
 *  must share a quote depth, so a table in a Callout never merges with one
 *  in a Callout nested inside it. */


  return {
    isScaffoldCallout,
    needsProtectedSeam,
    protectedBlockRemovalRange,
    isSelectableBlock,
    isBlankBlock,
    rewriteQuotePrefix,
    quotePrefixParts,
    RE_LINE_PREFIX,
    H1_HANDLE_LINE_GAP,
    DEFAULT_HANDLE_DISTANCE,
    headingHandleInset,
    hasHeadingLeftBorder,
    stripIndentColumns,
    reindentBlock,
    computeTargetIndent,
    seamRowBetween,
    computeDropIndents,
    pickIndent,
    pickIndentByDrag,
    quotePrefixLadder,
    computeDropLevels,
    pickDropLevel,
    dropLevelAnchor,
    canRehover,
    clampHandlePairLeft,
    placeHandleControls,
    isWidgetSourcePosition,
    reindentInPlaceChange,
    exactBlockDropChange,
    moveBlock,
    duplicateBlockChange,
    findPrevBlockStart,
    findNextBlock,
    findSiblingBlock,
    applyLinePrefix,
    adjacentBlock,
    blocksInLineSpan,
    landedBlocks,
    blockSelectionRemovalRange,
    blockSelectionPasteInsert,
    blockSelectionScopeIsCurrent,
    turnQuoteBlockInto,
    turnContainerInto,
    turnBlockChange,
    blocksTouchedBySelection,
    batchTurnIntoChanges,
    toggleTaskLines,
    batchWrapIntoChanges,
    lineContentSpan,
    inlineFormatSpan,
    batchToggleFormatChanges,
  };
}
