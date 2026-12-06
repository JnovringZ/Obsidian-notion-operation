import { Text } from "@codemirror/state";

export interface BlockRange {
  startLine: number;
  endLine: number;
  quotePrefix?: string;
  kind?: "span";
}

export interface BlockFence {
  startLine: number;
  endLine: number;
  indent: number;
  closed: boolean;
  marker: string;
  bodyPrefix: string;
  quotePrefix: string;
  quoteDepth: number;
  markerOpener: boolean;
}

export interface BlockCaptionLike {
  kind: "code" | "image" | "table";
  lineNo?: number;
}

export interface BlockModelDependencies {
  cachedFences(doc: Text): BlockFence[];
  fenceAt(fences: BlockFence[], line: number): BlockFence | null;
  parseBlockCaption(text: string): BlockCaptionLike | null;
  codeCaptionMeta(doc: Text, fence: BlockFence): { lineNo?: number } | null;
  imageCaptionMeta(doc: Text, line: number): { lineNo?: number } | null;
  tableCaptionMeta(doc: Text, line: number): { lineNo?: number } | null;
  isImageBlockLine(text: string): boolean;
  isTableRow(text: string): boolean;
  getTableRange(doc: Text, line: number, fences: BlockFence[]): BlockRange | null;
  listContentIndent(text: string): number | null;
  indentWidth(text: string): number;
  quotePrefixDepth(prefix: string | undefined): number;
  frontmatterEndLine(doc: Text): number;
  cachedMathBlockLines(doc: Text): [number, number][];
  parseCalloutHeader(text: string): { type: string } | null;
  calloutColumnsType: string;
  scanFences(doc: Text): BlockFence[];
}

/** The block model is isolated behind adapters for Markdown features owned
 * by other modules. This keeps recursive range/projection rules cohesive. */
export function createBlockModel(host: BlockModelDependencies) {
  const {
    cachedFences, fenceAt, parseBlockCaption, codeCaptionMeta, imageCaptionMeta,
    tableCaptionMeta, isImageBlockLine, isTableRow, getTableRange,
    listContentIndent, indentWidth, quotePrefixDepth,
    frontmatterEndLine, cachedMathBlockLines, parseCalloutHeader,
    calloutColumnsType, scanFences,
  } = host;
  const RE_LIST = /^(\s*)(?:[-*+] |\d+[.)][ \t]+)/;
  const RE_HEADING = /^#{1,6}\s/;
  const RE_BLOCK_ID_ROW = /^\^([A-Za-z0-9-]+)[ \t]*$/;
  const RE_HR = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
  const RE_QUOTE = /^\s*>/;
  const RE_BLANK = /^\s*$/;
  const RE_CALLOUT_HEAD_CONTENT = /^\s*\[![^\]|\r\n]+[^\]\r\n]*\]/;
  const lazyGrabbable = (text: string) => !RE_BLANK.test(text) && !RE_HEADING.test(text) && !RE_LIST.test(text) && !RE_HR.test(text) && !/^\s*(?:```|~~~)/.test(text) && !RE_QUOTE.test(text);

/** Whether a source line is ordinary prose rather than a structural block. */
function isPlainBlockLine(text: string): boolean {
  return !parseBlockCaption(text) && !RE_BLOCK_ID_ROW.test(text) &&
    !isImageBlockLine(text) && !RE_BLANK.test(text) && !RE_HEADING.test(text) &&
    !RE_HR.test(text) && !RE_QUOTE.test(text) && !RE_LIST.test(text) && !isTableRow(text);
}

/** Compute the logical block containing the given line. */
function getBlockRange(
  doc: Text,
  lineNo: number,
  fences: BlockFence[] = cachedFences(doc)
): BlockRange | null {
  if (lineNo < 1 || lineNo > doc.lines) return null;

  // A caption row belongs to the media/code directly above it. Resolving
  // from either row must return the same block so drag, duplicate, copy,
  // and delete never strand the caption or folding state.
  // A line inside a fenced block is code, whatever it spells — including a
  // row that happens to look like a caption.
  const ownCaption = fenceAt(fences, lineNo)
    ? null
    : parseBlockCaption(doc.line(lineNo).text);
  if (ownCaption && lineNo > 1) {
    // Only a block that actually ENDS on the row above can adopt the
    // caption. When that row is itself absorbed by something larger — an
    // image taken as a quote's lazy continuation, say — adopting it would
    // put the same line in two different blocks.
    const above = getBlockRange(doc, lineNo - 1, fences);
    const previousText = doc.line(lineNo - 1).text;
    const previousFence = fenceAt(fences, lineNo - 1);
    const ownerStart =
      ownCaption.kind === "code"
        ? previousFence?.closed && previousFence.endLine === lineNo - 1
          ? previousFence.startLine
          : null
        : ownCaption.kind === "table"
          ? isTableRow(previousText)
            ? getTableRange(doc, lineNo - 1, fences)?.startLine ?? null
            : null
          : isImageBlockLine(previousText)
            ? lineNo - 1
            : null;
    // The owner must be exactly the block the row above starts — it either
    // ends there or already reaches this caption. If that row belongs to
    // something larger, the caption stays on its own.
    // A `^id` row may trail the caption; the owner then reaches past
    // the caption to it.
    const tailEnd = blockIdTailEnd(doc, lineNo, fences);
    if (
      ownerStart !== null &&
      above?.startLine === ownerStart &&
      above.endLine >= lineNo - 1 &&
      above.endLine <= tailEnd
    ) {
      return { startLine: ownerStart, endLine: tailEnd };
    }
  }
  // A caption row whose owner is gone (deleted, or moved away) is its own
  // block. Falling through would send it to the paragraph branch, which
  // walks BACKWARD into the prose above — while that prose, scanning
  // forward, deliberately stops at a caption row. Two rows would then
  // report different ranges for the same block, so a marquee counted the
  // paragraph twice and dragging the orphan carried the paragraph with it.
  if (ownCaption) return { startLine: lineNo, endLine: lineNo };

  // A `^id` row on its own line is the Obsidian block id of the block
  // above — written under a blank seam for tables, fences and quotes,
  // which cannot end a row with one. It travels with that block the way
  // a caption does, seam included, so a move or a delete never strands
  // the id (and with it every link to the block). An id with nothing
  // above it to own it is its own block.
  if (!fenceAt(fences, lineNo) && RE_BLOCK_ID_ROW.test(doc.line(lineNo).text)) {
    let ownerLine = lineNo - 1;
    if (
      ownerLine >= 1 &&
      !fenceAt(fences, ownerLine) &&
      RE_BLANK.test(doc.line(ownerLine).text)
    ) ownerLine--;
    const owner = ownerLine >= 1 ? getBlockRange(doc, ownerLine, fences) : null;
    if (owner && owner.endLine === lineNo) return owner;
    return { startLine: lineNo, endLine: lineNo };
  }
  if (
    lineNo > 1 &&
    lineNo < doc.lines &&
    !fenceAt(fences, lineNo) &&
    RE_BLANK.test(doc.line(lineNo).text) &&
    !fenceAt(fences, lineNo + 1) &&
    RE_BLOCK_ID_ROW.test(doc.line(lineNo + 1).text)
  ) {
    const owner = getBlockRange(doc, lineNo - 1, fences);
    if (owner && owner.endLine > lineNo) return owner;
  }

  // Any line inside a fenced code block (markers, code, blank lines, and
  // lines that merely LOOK like lists/headings) → the whole fence.
  const fence = fenceAt(fences, lineNo);
  if (fence) {
    return {
      startLine: fence.startLine,
      endLine: blockIdTailEnd(
        doc,
        codeCaptionMeta(doc, fence)?.lineNo ?? fence.endLine,
        fences
      ),
    };
  }

  const line = doc.line(lineNo);
  const text = line.text;
  const frontmatterEnd = frontmatterEndLine(doc);
  if (lineNo <= frontmatterEnd) return { startLine: 1, endLine: frontmatterEnd };
  const math = cachedMathBlockLines(doc).find(([start, end]) => start <= lineNo && lineNo <= end);
  if (math) return { startLine: math[0], endLine: blockIdTailEnd(doc, math[1], fences) };
  const setext = /^[ \t]*(?:=+|-+)[ \t]*$/;
  if (setext.test(text) && lineNo > frontmatterEnd + 1 && !fenceAt(fences, lineNo - 1) &&
      isPlainBlockLine(doc.line(lineNo - 1).text) && !setext.test(doc.line(lineNo - 1).text)) {
    return { startLine: lineNo - 1, endLine: blockIdTailEnd(doc, lineNo, fences) };
  }

  // Hovering a lazy continuation should resolve back to the owning quote or
  // list paragraph, not produce a second independently draggable block.
  //
  // Asked before the per-type branches below, because the owner's answer is
  // what decides: a quote or list item extends over the rows it absorbs, and
  // an image or table row that lands inside that reach used to answer with
  // itself — the same line in two blocks, which double-counted a marquee
  // selection and let a drag take a row its owner still claimed. The
  // `endLine >= lineNo` guard keeps this to rows genuinely absorbed.
  if (lazyGrabbable(text)) {
    let ownerLine = lineNo - 1;
    while (
      ownerLine >= 1 &&
      !fenceAt(fences, ownerLine) &&
      lazyGrabbable(doc.line(ownerLine).text)
    ) ownerLine--;
    if (
      ownerLine >= 1 &&
      (RE_QUOTE.test(doc.line(ownerLine).text) || RE_LIST.test(doc.line(ownerLine).text))
    ) {
      const owner = getBlockRange(doc, ownerLine, fences);
      if (owner && owner.endLine >= lineNo) return owner;
    }
  }

  // A blank line is its own single-line block, so it can be hovered,
  // dragged out of the way, or deleted from the handle menu like any
  // other block (Notion treats empty blocks the same way).
  if (RE_BLANK.test(text)) return { startLine: lineNo, endLine: lineNo };

  // Heading: single line.
  if (RE_HEADING.test(text)) return { startLine: lineNo, endLine: lineNo };

  // Horizontal rule: single line. Treating it as a paragraph would make a
  // drag/delete carry the following paragraph and may create a setext H2.
  if (RE_HR.test(text)) return { startLine: lineNo, endLine: lineNo };

  if (isImageBlockLine(text)) {
    return {
      startLine: lineNo,
      endLine: blockIdTailEnd(doc, imageCaptionMeta(doc, lineNo)?.lineNo ?? lineNo, fences),
    };
  }

  // Quote / callout: contiguous ">" lines (never crossing a fence).
  if (RE_QUOTE.test(text)) {
    const indent = indentWidth(text);
    let start = lineNo;
    let end = lineNo;
    while (
      start > 1 &&
      !fenceAt(fences, start - 1) &&
      RE_QUOTE.test(doc.line(start - 1).text) &&
      indentWidth(doc.line(start - 1).text) === indent
    )
      start--;
    while (
      end < doc.lines &&
      !fenceAt(fences, end + 1) &&
      RE_QUOTE.test(doc.line(end + 1).text) &&
      indentWidth(doc.line(end + 1).text) === indent
    )
      end++;
    // CommonMark permits an unmarked lazy continuation of the paragraph at
    // the end of a blockquote (`> foo\nbar`). Keep that text in the same
    // draggable/editable block, but never cross a structural block start.
    const quoteTail = doc.line(end).text.replace(/^\s*>[ \t]?/, "");
    if (lazyGrabbable(quoteTail)) {
      while (
        end < doc.lines &&
        !fenceAt(fences, end + 1) &&
        lazyGrabbable(doc.line(end + 1).text) &&
        // A caption belongs to the block it labels, never to a quote above
        // it. Absorbing one here would contradict the caption row's own
        // answer and put the same line in two blocks. A `^id` row is the
        // quote's own id and attaches below, not as prose.
        !parseBlockCaption(doc.line(end + 1).text) &&
        !RE_BLOCK_ID_ROW.test(doc.line(end + 1).text)
      ) end++;
    }
    return { startLine: start, endLine: blockIdTailEnd(doc, end, fences) };
  }

  // Table: contiguous "|" rows (header, delimiter, body) are one block —
  // dragging, highlighting, or deleting a table always takes all of it.
  if (isTableRow(text)) {
    const table = getTableRange(doc, lineNo, fences);
    if (!table) return null;
    return {
      startLine: table.startLine,
      endLine: blockIdTailEnd(
        doc,
        tableCaptionMeta(doc, table.endLine)?.lineNo ?? table.endLine,
        fences
      ),
    };
  }

  // List item: this line plus its nested content — deeper-indented lines,
  // nested code fences (which may contain blank or oddly indented lines),
  // and blank separators of a loose list when deeper content follows.
  const listMatch = text.match(RE_LIST);
  if (listMatch) {
    const indent = indentWidth(listMatch[1]);
    const contentIndent = listContentIndent(text) ?? indent + 2;
    let lazyParagraphOpen = lazyGrabbable(text.slice(listMatch[0].length));
    let end = lineNo;
    let i = lineNo + 1;
    while (i <= doc.lines) {
      // A nested fence swallows everything up to its closing marker.
      const f = fenceAt(fences, i);
      if (f) {
        if (f.indent >= contentIndent) {
          end = f.endLine;
          i = f.endLine + 1;
          lazyParagraphOpen = false;
          continue;
        }
        // A shallower fence is outside this item. Letting its opener fall
        // through as a lazy paragraph continuation makes a top-level fence
        // look nested again after an in-place outdent.
        break;
      }
      const t = doc.line(i).text;
      // The item's own `^id` row ends its content; it attaches below.
      if (RE_BLOCK_ID_ROW.test(t)) break;
      // Match Obsidian Reading View's lazy list attachment: an immediately
      // adjacent quote/callout at the item's marker column belongs to this
      // item. This also makes the parent handle carry the whole callout.
      if (i === lineNo + 1 && RE_QUOTE.test(t) && indentWidth(t) === indent) {
        const attached = getBlockRange(doc, i, fences);
        end = attached?.endLine ?? i;
        i = end + 1;
        lazyParagraphOpen = false;
        continue;
      }
      if (RE_BLANK.test(t)) {
        // Loose list: keep going only if the next non-blank line is still
        // part of this item (deeper indent or a deeper nested fence).
        let j = i + 1;
        while (j <= doc.lines && RE_BLANK.test(doc.line(j).text)) j++;
        if (j > doc.lines) break;
        const nf = fenceAt(fences, j);
        const nextText = doc.line(j).text;
        const nextIndent = indentWidth(nextText);
        const structural =
          !!nf || RE_QUOTE.test(nextText) || RE_LIST.test(nextText) ||
          isTableRow(nextText) || RE_HEADING.test(nextText) || RE_HR.test(nextText);
        const deeper = nf
          ? nf.indent >= contentIndent
          : structural
            ? nextIndent >= contentIndent
            : nextIndent > indent;
        if (!deeper) break;
        i = j; // skip the blanks; the next iteration includes line j
        lazyParagraphOpen = false;
        continue;
      }
      const lineIndent = indentWidth(t);
      const structural =
        RE_QUOTE.test(t) || RE_LIST.test(t) || isTableRow(t) ||
        RE_HEADING.test(t) || RE_HR.test(t) ||
        // A caption row resolves to the block it labels, so it can never be
        // this item's lazy paragraph continuation.
        parseBlockCaption(t) !== null;
      const lazyContinuation = !structural && lazyParagraphOpen;
      if (
        structural ? lineIndent >= contentIndent : lineIndent > indent || lazyContinuation
      ) {
        // A nested list/quote/table can itself own lazy continuation lines.
        // Consume that semantic child as a whole so dragging the outer list
        // never strands part of the child's paragraph behind.
        const child = structural ? getBlockRange(doc, i, fences) : null;
        end = child?.endLine ?? i;
        i = end + 1;
        lazyParagraphOpen = !structural;
        continue;
      }
      break;
    }
    return { startLine: lineNo, endLine: blockIdTailEnd(doc, end, fences) };
  }

  // Each physical prose line is a block; visual wrapping stays on the same line.
  const end = lineNo < doc.lines && isPlainBlockLine(text) && !setext.test(text) &&
    setext.test(doc.line(lineNo + 1).text) ? lineNo + 1 : lineNo;
  return { startLine: lineNo, endLine: blockIdTailEnd(doc, end, fences) };
}

/**
 * The last row of a block that ends at `endLine` once its trailing `^id`
 * row is counted: the row directly below, or the one below a single
 * blank seam (Obsidian's spelling for tables, fences and quotes); else
 * `endLine` itself.
 */
function blockIdTailEnd(doc: Text, endLine: number, fences: BlockFence[]): number {
  const idRow = (n: number) =>
    n <= doc.lines && !fenceAt(fences, n) && RE_BLOCK_ID_ROW.test(doc.line(n).text);
  if (idRow(endLine + 1)) return endLine + 1;
  const seam = endLine + 1;
  if (
    seam < doc.lines &&
    !fenceAt(fences, seam) &&
    RE_BLANK.test(doc.line(seam).text) &&
    idRow(endLine + 2)
  ) return endLine + 2;
  return endLine;
}

function splitQuoteMarkers(
  text: string,
  depth: number
): { prefix: string; rest: string } {
  let i = 0;
  let found = 0;
  for (let level = 0; level < depth; level++) {
    // Whitespace between quote markers is meaningful: it may be the content
    // column of an intervening list item (`>   >`).  It belongs to the
    // structural prefix and must survive projections and block rewrites.
    let marker = i;
    while (text[marker] === " " || text[marker] === "\t") marker++;
    if (text[marker] !== ">") break;
    i = marker + 1;
    if (text[i] === " " || text[i] === "\t") i++;
    found++;
  }
  if (found === 0) return { prefix: "", rest: text };
  return { prefix: text.slice(0, i), rest: text.slice(i) };
}

/** One canonical spelling per depth, so prefixes compare as levels. Source
 *  rows spell the same depth as ">", "> ", ">  " or ">\t". */
function normalizeQuotePrefix(prefix: string | undefined): string {
  return "> ".repeat(quotePrefixDepth(prefix));
}

/**
 * The contiguous quote container holding `lineNo`, or null outside one.
 * Unlike the quote branch of getBlockRange() this crosses a fenced code
 * block that lives inside the quote: from the container's point of view a
 * fence is one of its rows, not the end of it.
 */
function quoteContainerRange(
  doc: Text,
  lineNo: number,
  fences: BlockFence[]
): BlockRange | null {
  const inside = (n: number): boolean => {
    const fence = fenceAt(fences, n);
    if (fence) return fence.quotePrefix !== "";
    return RE_QUOTE.test(doc.line(n).text);
  };
  if (!inside(lineNo)) return null;
  const indentOf = (n: number) => {
    const fence = fenceAt(fences, n);
    return indentWidth(doc.line(fence ? fence.startLine : n).text);
  };
  const indent = indentOf(lineNo);
  let start = lineNo;
  let end = lineNo;
  while (start > 1 && inside(start - 1) && indentOf(start - 1) === indent) start--;
  while (end < doc.lines && inside(end + 1) && indentOf(end + 1) === indent) end++;
  // CommonMark's lazy continuation: unmarked text right after a quote's
  // last paragraph still belongs to it, and getBlockRange() keeps it.
  const tail = getBlockRange(doc, end, fences);
  if (tail && tail.endLine > end && !fenceAt(fences, end)) end = tail.endLine;
  return { startLine: start, endLine: end };
}

/**
 * `getBlockRange`, carried across fenced code when the block is a columns
 * row. getBlockRange ends a quote at a fence inside it, so a row whose
 * column holds code came back cut short at the fence: the column editor
 * refused the partial row (a click on it dropped the caret into the raw
 * rows instead) and the rest of the row was left out of every operation
 * addressed through it. The quote container crosses the fence.
 */
function columnsAwareBlockRange(
  doc: Text,
  lineNo: number,
  fences: BlockFence[] = cachedFences(doc)
): BlockRange | null {
  const block = getBlockRange(doc, lineNo, fences);
  if (!block) return null;
  if (parseCalloutHeader(doc.line(block.startLine).text)?.type !== calloutColumnsType) return block;
  const container = quoteContainerRange(doc, block.startLine, fences);
  if (
    !container ||
    container.startLine !== block.startLine ||
    container.endLine <= block.endLine
  ) return block;
  return { ...block, endLine: container.endLine };
}

/** A quote container's body seen as an ordinary document: every row with
 *  one marker level removed, so lists, fences, tables, nested Callouts and
 *  lazy paragraphs inside it keep their normal Markdown meaning. */
interface QuoteProjection {
  startLine: number;
  /** Markers removed from each row; index 0 is `startLine`. */
  prefixes: string[];
  doc: Text;
  fences: BlockFence[];
}

// Hover recomputes this on every mouse move; documents are immutable, so a
// projection stays valid for as long as anything still holds its document.
const projectionCache = new WeakMap<Text, Map<string, QuoteProjection>>();

function quoteProjection(doc: Text, group: BlockRange): QuoteProjection {
  let perDoc = projectionCache.get(doc);
  if (!perDoc) {
    perDoc = new Map();
    projectionCache.set(doc, perDoc);
  }
  const key = `${group.startLine}:${group.endLine}`;
  const cached = perDoc.get(key);
  if (cached) return cached;
  const prefixes: string[] = [];
  const lines: string[] = [];
  for (let n = group.startLine; n <= group.endLine; n++) {
    const split = splitQuoteMarkers(doc.line(n).text, 1);
    prefixes.push(split.prefix);
    lines.push(split.rest);
  }
  // "[!note] Title" is a title, not the first line of a paragraph that the
  // next row continues. Projecting it as a seam keeps the body's first
  // block separate — which is how Obsidian renders it.
  if (RE_CALLOUT_HEAD_CONTENT.test(lines[0])) lines[0] = "";
  const projected = Text.of(lines);
  const value: QuoteProjection = {
    startLine: group.startLine,
    prefixes,
    doc: projected,
    fences: scanFences(projected),
  };
  perDoc.set(key, value);
  return value;
}

/**
 * The smallest block that owns `lineNo`. Outside a quote this is exactly
 * getBlockRange(). Inside one it descends: the container's own first row
 * still grabs the whole Callout — that row is its title, and Notion grabs
 * a Callout by its title too — while every row below resolves to the
 * paragraph, list item, fence, table or nested Callout that holds it.
 * Nesting comes for free: the body of a Callout is a document, so the same
 * question asked of that document answers for a Callout inside a Callout.
 */
function innerBlockAt(
  doc: Text,
  lineNo: number,
  fences: BlockFence[] = cachedFences(doc)
): BlockRange | null {
  const outer = getBlockRange(doc, lineNo, fences);
  if (!outer) return null;
  const container = quoteContainerRange(doc, lineNo, fences);
  if (!container) return outer;
  if (lineNo <= container.startLine) {
    // Grabbing a Callout by its title has to hand back the whole box. Only
    // the container range spans it: getBlockRange() deliberately ends a
    // quote at a fenced code block inside it, so a Callout holding a code
    // block would otherwise drag away as its first few rows and leave the
    // remainder behind.
    return parseCalloutHeader(doc.line(container.startLine).text)
      ? container
      : outer;
  }
  const projection = quoteProjection(doc, container);
  const inner = innerBlockAt(
    projection.doc,
    lineNo - container.startLine + 1,
    projection.fences
  );
  if (!inner) return outer;
  const mapped: BlockRange = {
    startLine: container.startLine + inner.startLine - 1,
    endLine: container.startLine + inner.endLine - 1,
    quotePrefix:
      normalizeQuotePrefix(projection.prefixes[inner.startLine - 1]) +
      (inner.quotePrefix ?? ""),
  };
  // One block fills the whole container: there is nothing finer to grab,
  // so the container itself stays the answer.
  return mapped.startLine === container.startLine &&
    mapped.endLine === container.endLine
    ? container
    : mapped;
}

/** Every block a quote container holds directly, in document order. Blank
 *  rows are skipped: they are seams between blocks, not blocks to move. */
function quoteInnerBlocks(
  doc: Text,
  group: BlockRange,
  fences: BlockFence[] = cachedFences(doc)
): BlockRange[] {
  const container = quoteContainerRange(doc, group.startLine, fences);
  if (!container) return [];
  const projection = quoteProjection(doc, container);
  const blocks: BlockRange[] = [];
  let n = 2; // row 1 is the container's own header/first row
  while (n <= projection.doc.lines) {
    const inner = getBlockRange(projection.doc, n, projection.fences);
    if (!inner) break;
    if (
      inner.startLine >= 2 &&
      !RE_BLANK.test(projection.doc.line(inner.startLine).text)
    ) {
      blocks.push({
        startLine: container.startLine + inner.startLine - 1,
        endLine: container.startLine + inner.endLine - 1,
        quotePrefix: normalizeQuotePrefix(projection.prefixes[inner.startLine - 1]),
      });
    }
    n = inner.endLine + 1;
  }
  return blocks;
}


  return {
    getBlockRange,
    blockIdTailEnd,
    isPlainBlockLine,
    quoteContainerRange,
    quoteProjection,
    splitQuoteMarkers,
    columnsAwareBlockRange,
    innerBlockAt,
    quoteInnerBlocks,
  };
}
