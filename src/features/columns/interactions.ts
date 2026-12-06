import { EditorView } from "@codemirror/view";
import { ChangeSet, type Text } from "@codemirror/state";
import type { BlockRange } from "../blocks/model";
import type { ColumnsSourceLayout, FenceRange, ColumnInnerSource } from "./types";

interface RenderedColumnsContext {
  view: EditorView; block: BlockRange; from: number; to: number; text: string;
  row: HTMLElement; content: HTMLElement; columns: HTMLElement[];
}

export function createColumnInteractions(deps: Record<string, any>) {
  const {
    COLS_TYPE, COL_TYPE, renderedColumnsContext, parseColumnsSource, columnInnerSource,
    markdownCursorForRenderedOffset, setVisualColumnEffect, quoteDepth, parseCalloutHeader,
    quoteMarkerPrefix, columnsAwareBlockRange, cachedFences, fenceAt, codeOpenerAfter,
    RE_QUOTE, getBlockRange, innerBlockAt, isTableRow, isImageBlockLine,
    appendColumnLines, buildColumnsWrap, protectedBlockRemovalRange, needsProtectedSeam,
    columnProjectionAtPosition, isLivePreviewEditor, emptyToggleBodyPlan,
  } = deps;
function renderedColumnIndex(
  target: Element | null,
  knownView?: EditorView,
  point?: { x: number; y: number }
): {
  context: RenderedColumnsContext;
  index: number;
} | null {
  const column = target?.closest<HTMLElement>(`.callout[data-callout="${COL_TYPE}"]`);
  const row = target?.closest<HTMLElement>(`.callout[data-callout="${COLS_TYPE}"]`);
  const source = column ?? row ?? (target instanceof HTMLElement ? target : null);
  if (!source) return null;
  const context = renderedColumnsContext(source, knownView);
  if (!context) return null;
  const layout = parseColumnsSource(context.text.split("\n")) as ColumnsSourceLayout | null;
  if (
    !layout ||
    layout.columns.length !== context.columns.length ||
    layout.columns.some((_segment: unknown, index: number) => !columnInnerSource(layout, index))
  ) return null;
  let index = column?.parentElement === context.content
    ? context.columns.indexOf(column)
    : -1;
  // Obsidian can retarget a click on rendered callout text to the outer
  // embed block. Fall back to the actual pointer position so a column is
  // still independently addressable instead of selecting the whole row.
  if (index < 0 && point) {
    index = context.columns.findIndex((candidate: HTMLElement) => {
      const rect = candidate.getBoundingClientRect();
      return (
        point.x >= rect.left &&
        point.x <= rect.right &&
        point.y >= rect.top &&
        point.y <= rect.bottom
      );
    });
  }
  return index >= 0 ? { context, index } : null;
}

function renderedColumnCursorAtPoint(
  context: RenderedColumnsContext,
  columnIndex: number,
  target: Element | null,
  point: { x: number; y: number }
): number {
  const layout = parseColumnsSource(context.text.split("\n"));
  const projection = layout ? columnInnerSource(layout, columnIndex) as ColumnInnerSource | null : null;
  const column = context.columns[columnIndex];
  if (!projection || !column) return 0;
  const content =
    column.querySelector<HTMLElement>(":scope > .callout-content") ?? column;
  const leafSelector =
    "p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, td, th, figcaption";
  const candidate = target?.closest<HTMLElement>(leafSelector) ?? null;
  const leaf = candidate && content.contains(candidate) ? candidate : null;
  const renderedText = leaf?.textContent ?? "";
  let renderedOffset: number | null = null;

  if (leaf && renderedText) {
    type CaretDocument = Document & {
      caretPositionFromPoint?: (
        x: number,
        y: number
      ) => { offsetNode: Node; offset: number } | null;
      caretRangeFromPoint?: (
        x: number,
        y: number
      ) => { startContainer: Node; startOffset: number } | null;
    };
    const ownerDocument = column.ownerDocument as CaretDocument;
    const caret = ownerDocument.caretPositionFromPoint?.(point.x, point.y);
    const legacy = caret ? null : ownerDocument.caretRangeFromPoint?.(point.x, point.y);
    const node = caret?.offsetNode ?? legacy?.startContainer ?? null;
    const offset = caret?.offset ?? legacy?.startOffset ?? 0;
    if (node && (node === leaf || leaf.contains(node))) {
      try {
        const range = ownerDocument.createRange();
        range.selectNodeContents(leaf);
        range.setEnd(node, offset);
        renderedOffset = range.toString().length;
      } catch {
        renderedOffset = null;
      }
    }
    if (renderedOffset == null) {
      const rect = leaf.getBoundingClientRect();
      const ratio = rect.width > 0
        ? Math.max(0, Math.min(1, (point.x - rect.left) / rect.width))
        : 0;
      renderedOffset = Math.round(renderedText.length * ratio);
    }
  }

  if (renderedOffset != null) {
    for (let lineNo = 1; lineNo <= projection.doc.lines; lineNo++) {
      const line = projection.doc.line(lineNo);
      const offset = markdownCursorForRenderedOffset(
        line.text,
        renderedText,
        renderedOffset
      );
      if (offset != null) return line.from + offset;
    }
  }

  // Rendered blocks such as tables and nested lists may combine several
  // source rows. A geometry fallback still lands on the nearest row rather
  // than surprising the user by jumping to the very start of the column.
  const rect = content.getBoundingClientRect();
  const yRatio = rect.height > 0
    ? Math.max(0, Math.min(0.999999, (point.y - rect.top) / rect.height))
    : 0;
  const line = projection.doc.line(
    Math.min(projection.doc.lines, Math.floor(yRatio * projection.doc.lines) + 1)
  );
  const xRatio = rect.width > 0
    ? Math.max(0, Math.min(1, (point.x - rect.left) / rect.width))
    : 0;
  return line.from + Math.round(line.length * xRatio);
}

function activateRenderedColumn(
  target: Element | null,
  knownView?: EditorView,
  point?: { x: number; y: number }
): boolean {
  const hit = renderedColumnIndex(target, knownView, point);
  if (!hit) return false;
  const cursor = point
    ? renderedColumnCursorAtPoint(hit.context, hit.index, target, point)
    : 0;
  hit.context.view.dispatch({
    effects: setVisualColumnEffect.of({
      from: hit.context.from,
      to: hit.context.to,
      column: hit.index,
      cursor,
    }),
    selection: { anchor: hit.context.from },
  });
  return true;
}

/**
 * Open the visual column editor on column `column` of the columns row whose
 * header is on `headerLine` — the same effect a click on a rendered column
 * dispatches. Only in Live Preview with columns on; false (and nothing
 * dispatched) when the row is not a columns row. The field drops the effect
 * by itself when a column's source cannot be projected, so a row the editor
 * cannot show stays as it is.
 */
function openVisualColumnAt(
  plugin: { settings: { columnLayout: boolean } },
  view: EditorView,
  headerLine: number,
  column: number,
  cursor = 0
): boolean {
  if (!plugin.settings.columnLayout || !isLivePreviewEditor(view)) return false;
  const doc = view.state.doc;
  if (headerLine < 1 || headerLine > doc.lines) return false;
  const block = columnsAwareBlockRange(doc, headerLine, cachedFences(doc));
  if (!block) return false;
  const header = doc.line(block.startLine);
  if (parseCalloutHeader(header.text)?.type !== COLS_TYPE) return false;
  view.dispatch({
    effects: setVisualColumnEffect.of({
      from: header.from,
      to: doc.line(block.endLine).to,
      column: Math.max(0, column),
      cursor,
    }),
    selection: { anchor: header.from },
  });
  return true;
}

/**
 * A click on the "empty toggle" hint of a toggle inside a rendered column:
 * the body row emptyToggleBodyPlan writes, plus the column editor opened
 * on that column with its caret on the new row. Left to the outer editor,
 * the caret would land in the row's raw `> > >` source and turn the whole
 * columns row into raw rows. Null when the toggle is not in a top-level
 * columns row the column editor can show (the caller then writes the row
 * in place, as for any toggle).
 */
function columnToggleBodyPlan(
  doc: Text,
  toggleLine: number
): {
  changes: { from: number; to: number; insert: string }[];
  from: number;
  to: number;
  column: number;
  cursor: number;
} | null {
  const header = columnsHeaderAbove(doc, toggleLine);
  if (header == null || header === toggleLine) return null;
  const headerText = doc.line(header).text;
  if (quoteDepth(headerText) !== 1 || /^\s/.test(headerText)) return null;
  const plan = emptyToggleBodyPlan(doc, toggleLine);
  if (!plan) return null;
  const next = ChangeSet.of(plan.changes, doc.length).apply(doc);
  const target = columnProjectionAtPosition(next, plan.anchor);
  if (!target || next.lineAt(target.blockFrom).number !== header) return null;
  const row = columnsAwareBlockRange(next, header, cachedFences(next));
  if (!row || row.startLine !== header) return null;
  const layout = parseColumnsSource(
    next.sliceString(next.line(row.startLine).from, next.line(row.endLine).to).split("\n")
  ) as ColumnsSourceLayout | null;
  if (
    !layout ||
    layout.columns.length < 2 ||
    layout.columns.some((_column: unknown, index: number) => !columnInnerSource(layout, index))
  ) return null;
  return {
    changes: plan.changes,
    from: next.line(row.startLine).from,
    to: next.line(row.endLine).to,
    column: target.inner.columnIndex,
    cursor: target.innerPos,
  };
}

/** The `[!nf-cols]` header a row belongs to: `lineNo` itself or the first
 *  header met walking up through its quote rows. Null outside a columns
 *  row (a non-quote row ends the walk). */
function columnsHeaderAbove(doc: Text, lineNo: number): number | null {
  for (let n = Math.min(lineNo, doc.lines); n >= 1; n--) {
    const text = doc.line(n).text;
    if (parseCalloutHeader(text)?.type === COLS_TYPE) return n;
    if (!RE_QUOTE.test(text)) return null;
  }
  return null;
}

/**
 * What a caret move in the outer editor should do about a top-level
 * columns row it lands in. `from` is the head before the move, `to` after.
 *
 *  - Coming from OUTSIDE the row (an arrow, Page, a click past the widget):
 *    `open` the column holding the landing row in the visual editor — its
 *    start when moving forward, its end when moving back — instead of
 *    walking the raw `> >` rows, where the first character typed breaks
 *    the row. The Source button's own raw editing starts inside the row,
 *    so it is left alone.
 *  - Already inside (raw source): a landing on the closing ``` of a code
 *    block in a column goes `past` it — on past the block and the blank
 *    seam under it, or, moving up, to the code's last row — since text
 *    typed there turns the closer into code and swallows the rest of the
 *    row. With nothing below the seam, the column editor opens instead.
 *
 * Null when the move has nothing to do with a columns row, or when the row
 * cannot be shown in the column editor.
 */
function columnsEntryPlan(
  doc: Text,
  from: number,
  to: number,
  fences: FenceRange[] = cachedFences(doc)
):
  | { kind: "open"; from: number; to: number; column: number; cursor: number }
  | { kind: "past"; pos: number }
  | null {
  const line = doc.lineAt(Math.max(0, Math.min(to, doc.length)));
  const header = columnsHeaderAbove(doc, line.number);
  if (header == null) return null;
  const headerText = doc.line(header).text;
  if (quoteDepth(headerText) !== 1 || /^\s/.test(headerText)) return null;
  const row = columnsAwareBlockRange(doc, header, fences);
  if (!row || line.number > row.endLine) return null;
  const rowFrom = doc.line(row.startLine).from;
  const rowTo = doc.line(row.endLine).to;
  const forward = to >= from;
  const layout = parseColumnsSource(doc.sliceString(rowFrom, rowTo).split("\n")) as ColumnsSourceLayout | null;
  const inners = layout && layout.columns.length >= 2
    ? layout.columns.map((_column: unknown, index: number) => columnInnerSource(layout, index) as ColumnInnerSource | null)
    : null;
  const open = (lineNo: number) => {
    if (!layout || !inners || inners.some((inner: ColumnInnerSource | null) => !inner)) return null;
    const index = lineNo - row.startLine;
    let column = 0;
    layout.columns.forEach((segment: { headerIndex: number }, i: number) => {
      if (index >= segment.headerIndex) column = i;
    });
    const inner = inners[column]!;
    // The column editor is created with this caret, so its own filter never
    // carries it off a code block's fence rows: a column that opens with
    // code starts in the code (not in front of the opener chip, where the
    // first key breaks the fence), and one that ends with code ends on the
    // last code row rather than after the closing ```.
    const innerFences = cachedFences(inner.doc);
    let cursor = 0;
    if (forward) {
      const fence = fenceAt(innerFences, 1);
      if (fence?.startLine === 1) cursor = codeOpenerAfter(inner.doc, fence) ?? 0;
    } else {
      for (let n = inner.doc.lines; n >= 1; n--) {
        if (!inner.doc.line(n).text.trim()) continue;
        cursor = inner.doc.line(n).to;
        const fence = fenceAt(innerFences, n);
        if (fence?.closed && fence.endLine === n && fence.startLine < n) {
          if (fence.endLine - fence.startLine > 1) cursor = inner.doc.line(n - 1).to;
          else if (fence.startLine > 1) cursor = inner.doc.line(fence.startLine - 1).to;
        }
        break;
      }
    }
    return { kind: "open" as const, from: rowFrom, to: rowTo, column, cursor };
  };
  if (from < rowFrom || from > rowTo) return open(line.number);
  const fence = fenceAt(fences, line.number);
  if (
    !fence ||
    !fence.closed ||
    fence.endLine !== line.number ||
    fence.startLine === line.number ||
    fence.quoteDepth < 2
  ) return null;
  if (!forward) return { kind: "past", pos: doc.line(line.number - 1).to };
  // A closer inside the row: on to the next row text can be typed in — the
  // rest of this column, or, past the bare `>` separator and the next
  // column's header, that column's first row — so ArrowDown still reaches
  // them. A Callout header or another code opener is no such row (a key
  // typed after its markers breaks it): then on past the whole row.
  const rowDepth = quoteDepth(headerText);
  for (let n = line.number + 1; n <= row.endLine; n++) {
    const next = doc.line(n);
    if (quoteDepth(next.text) <= rowDepth) continue;
    const callout = parseCalloutHeader(next.text);
    if (callout?.type === COL_TYPE) continue;
    if (callout || fenceAt(fences, n)?.startLine === n) break;
    return { kind: "past", pos: next.from + (quoteMarkerPrefix(next.text)?.length ?? 0) };
  }
  // Not onto the blank seam right under the row: text typed there is lazy
  // continuation, pulled into the last column. The row after the seam is
  // safe ground.
  const seam = row.endLine + 1;
  if (seam <= doc.lines && doc.line(seam).text.trim() !== "") {
    return { kind: "past", pos: doc.line(seam).from };
  }
  if (seam + 1 <= doc.lines) return { kind: "past", pos: doc.line(seam + 1).from };
  return open(line.number);
}

/**
 * The block a landing must select WHOLE, because Live Preview draws it as
 * one widget: the caret cannot sit inside it without exposing its source.
 *
 *  - the top-level columns row the landed rows now sit in (`inside`), or
 *    that they are;
 *  - the landed block itself when it is a top-level Callout, a table or an
 *    embed line, and it covers everything that landed.
 *
 * Null otherwise — a row landed inside an ordinary Callout keeps its caret
 * (the Callout's in-place editor shows it styled), and a plain paragraph is
 * no widget at all.
 */
function widgetContainerFor(
  doc: Text,
  landed: number,
  spanLines: number,
  inside: boolean,
  fences: FenceRange[] = cachedFences(doc)
): BlockRange | null {
  if (landed < 1 || landed > doc.lines) return null;
  const last = Math.min(doc.lines, landed + Math.max(1, spanLines) - 1);
  const header = columnsHeaderAbove(doc, landed);
  if (header != null && (inside || header === landed)) {
    const headerText = doc.line(header).text;
    const row = quoteDepth(headerText) === 1 && !/^\s/.test(headerText)
      ? columnsAwareBlockRange(doc, header, fences)
      : null;
    if (row && row.startLine <= landed && row.endLine >= last) {
      return { startLine: row.startLine, endLine: row.endLine };
    }
  }
  if (inside) return null;
  const text = doc.line(landed).text;
  const topCallout = !!parseCalloutHeader(text) && quoteDepth(text) === 1 && !/^\s/.test(text);
  const table = !topCallout && isTableRow(text) && !RE_QUOTE.test(text) && !/^\s/.test(text);
  const embed = !topCallout && !table && isImageBlockLine(text);
  if (!topCallout && !table && !embed) return null;
  // A Callout is its whole quote box: getBlockRange ends a quote at a code
  // block inside it, which would leave a Callout holding code "not
  // covered" and tear it open at the landing. innerBlockAt answers a
  // header row with the box, code included, as the handle grabs it.
  const block = topCallout
    ? innerBlockAt(doc, landed, fences)
    : getBlockRange(doc, landed, fences);
  if (!block || block.startLine !== landed || block.endLine < last) return null;
  return { startLine: block.startLine, endLine: block.endLine };
}

/** Execute a right-edge drop: remove `dragged` from where it was and put
 * it beside `target` — a new columns row, or one more column when the
 * target already is one. One transaction, so a single undo restores both. */
function dropAsColumn(
  view: EditorView,
  dragged: BlockRange,
  target: BlockRange
): number | null {
  const doc = view.state.doc;
  // Seam rows stay: the neighbours read below are the original rows.
  const removal = protectedBlockRemovalRange(doc, dragged, false);
  const draggedLines = doc
    .sliceString(doc.line(dragged.startLine).from, doc.line(dragged.endLine).to)
    .split("\n");
  const tFrom = doc.line(target.startLine).from;
  const tTo = doc.line(target.endLine).to;
  const targetLines = doc.sliceString(tFrom, tTo).split("\n");
  // Either way the new column is the tail: a ">" seam, its own header,
  // then the dragged rows.
  const column = appendColumnLines(draggedLines);
  const wrapped =
    parseCalloutHeader(targetLines[0])?.type === COLS_TYPE
      ? [...targetLines, ...column]
      : buildColumnsWrap(targetLines, draggedLines);
  const contentRow = wrapped.length - column.length + 2;

  // Seam lines are read PAST the dragged block when it is the direct
  // neighbor — that neighbor is being removed by this same transaction.
  let prevNo = target.startLine - 1;
  if (prevNo >= dragged.startLine && prevNo <= dragged.endLine) {
    prevNo = dragged.startLine - 1;
  }
  let nextNo = target.endLine + 1;
  if (nextNo >= dragged.startLine && nextNo <= dragged.endLine) {
    nextNo = dragged.endLine + 1;
  }
  const above = prevNo >= 1 ? doc.line(prevNo).text : "";
  const below = nextNo <= doc.lines ? doc.line(nextNo).text : "";
  let text = wrapped.join("\n");
  let leadingRows = 0;
  if (needsProtectedSeam(above, wrapped[0])) {
    text = "\n" + text;
    leadingRows = 1;
  }
  if (needsProtectedSeam(wrapped[wrapped.length - 1], below)) text += "\n";

  // Caret on the new column's first content row. Changes are in original
  // coordinates; a removal above the target shifts the insertion up.
  const mappedFrom = tFrom - (removal.to <= tFrom ? removal.to - removal.from : 0);
  const rowOffset = text
    .split("\n")
    .slice(0, leadingRows + contentRow)
    .reduce((sum: number, row: string) => sum + row.length + 1, 0);
  const anchor = mappedFrom + rowOffset;
  view.dispatch({
    changes: [
      { from: removal.from, to: removal.to },
      { from: tFrom, to: tTo, insert: text },
    ],
    selection: { anchor },
    userEvent: "move.block",
  });
  const after = view.state.doc;
  return after.lineAt(Math.max(0, Math.min(after.length, anchor))).number;
}

/** Items that set (or assign) the Callout type of `lineNo`. */

  return { renderedColumnIndex, renderedColumnCursorAtPoint, activateRenderedColumn,
    openVisualColumnAt, columnToggleBodyPlan, columnsHeaderAbove, columnsEntryPlan,
    widgetContainerFor, dropAsColumn };
}
