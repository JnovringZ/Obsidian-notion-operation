import { EditorView } from "@codemirror/view";
import type { Text } from "@codemirror/state";
import type { BlockRange } from "../blocks/model";
import type { ColumnInnerSource, ColumnsSourceLayout, QuoteKeyPlan } from "./types";
import { quoteDepth } from "../../shared/markdown/structure";

interface ColumnProjectionAtPosition {
  blockFrom: number;
  lines: string[];
  layout: ColumnsSourceLayout;
  inner: ColumnInnerSource;
  innerPos: number;
  innerLineIndex: number;
}

interface RenderedColumnsContext {
  view: EditorView;
  block: BlockRange;
  from: number;
  to: number;
  text: string;
  row: HTMLElement;
  content: HTMLElement;
  columns: HTMLElement[];
}

interface IndentUnit {
  width: number;
  useTab: boolean;
}

export function createColumnEditorTools(deps: Record<string, any>) {
  const {
    COLS_TYPE, COL_TYPE,
    columnContentQuoteDepth, parseCalloutHeader,
    parseColumnsSource, columnInnerSource, mapColumnInnerOffset,
    cachedFences, fenceEnterPlan, fenceBackspacePlan, defaultIndentUnit,
    columnHeaderWithWidth, columnPercentsFromWidths, resizedColumnPixels,
    columnResizeCommits, columnsAwareBlockRange,
  } = deps;

/** Column projection containing an outer-document position. This resolves
 * nested rows directly by quote depth rather than asking getBlockRange(),
 * whose quote semantics intentionally return the complete outer Callout. */
  function columnProjectionAtPosition(
    doc: Text,
    pos: number
  ): ColumnProjectionAtPosition | null {
    const line = doc.lineAt(pos);
    const directDepth = columnContentQuoteDepth(doc, line.number);
    if (directDepth == null) return null;
    let outerLine = -1;
    for (let lineNo = line.number; lineNo >= 1; lineNo--) {
      const source = doc.line(lineNo).text;
      const header = parseCalloutHeader(source);
      if (header?.type === COLS_TYPE && quoteDepth(source) === directDepth - 1) {
        outerLine = lineNo;
        break;
      }
      if (lineNo < line.number && quoteDepth(source) < directDepth - 1) return null;
    }
    if (outerLine < 1) return null;

    let endLine = outerLine;
    while (endLine < doc.lines) {
      const next = doc.line(endLine + 1).text;
      if (quoteDepth(next) < directDepth - 1) break;
      endLine++;
    }
    const blockFrom = doc.line(outerLine).from;
    const blockTo = doc.line(endLine).to;
    const lines = doc.sliceString(blockFrom, blockTo).split("\n");
    const layout = parseColumnsSource(lines);
    if (!layout) return null;
    const blockLineIndex = line.number - outerLine;
    const columnIndex = layout.columns.findIndex(
      (column: { headerIndex: number; endIndex: number }) =>
        blockLineIndex > column.headerIndex && blockLineIndex < column.endIndex
    );
    if (columnIndex < 0) return null;
    const inner = columnInnerSource(layout, columnIndex);
    if (!inner) return null;
    const innerLineIndex = inner.origins.findIndex(
      (origin: { blockLineIndex: number }) => origin.blockLineIndex === blockLineIndex
    );
    if (innerLineIndex < 0) return null;
    const origin = inner.origins[innerLineIndex];
    const ch = Math.max(0, Math.min(line.length - origin.sourceCh, pos - line.from - origin.sourceCh));
    const innerLine = inner.doc.line(innerLineIndex + 1);
    return {
      blockFrom,
      lines,
      layout,
      inner,
      innerPos: innerLine.from + ch,
      innerLineIndex,
    };
  }

  function mapColumnInnerPlan(
    projection: ColumnProjectionAtPosition,
    plan: QuoteKeyPlan | null
  ): QuoteKeyPlan | null {
    if (!plan) return null;
    const relativeFrom = mapColumnInnerOffset(projection.inner, plan.from);
    const relativeTo = mapColumnInnerOffset(projection.inner, plan.to);
    if (relativeFrom == null || relativeTo == null) return null;
    const origin = projection.inner.origins[projection.innerLineIndex];
    const sourceLine = projection.lines[origin.blockLineIndex];
    const prefix = sourceLine.slice(0, origin.sourceCh);
    const serialize = (text: string) => text.replace(/\n/g, "\n" + prefix);
    const insert = serialize(plan.insert);
    const cursorInInsert = Math.max(0, Math.min(plan.insert.length, plan.cursor - plan.from));
    return {
      from: projection.blockFrom + relativeFrom,
      to: projection.blockFrom + relativeTo,
      insert,
      cursor:
        projection.blockFrom + relativeFrom + serialize(plan.insert.slice(0, cursorInInsert)).length,
    };
  }

  /** Column-aware code plans reuse the ordinary fence model on projected
   * Markdown, then map the single edit back through structural quote prefixes. */
  function columnFenceEnterPlan(doc: Text, pos: number): QuoteKeyPlan | null {
    const projection = columnProjectionAtPosition(doc, pos);
    if (!projection) return null;
    return mapColumnInnerPlan(
      projection,
      fenceEnterPlan(projection.inner.doc, projection.innerPos)
    );
  }

  function columnFenceBackspacePlan(
    doc: Text,
    pos: number,
    unit: IndentUnit = defaultIndentUnit
  ): QuoteKeyPlan | null {
    const projection = columnProjectionAtPosition(doc, pos);
    if (!projection) return null;
    return mapColumnInnerPlan(
      projection,
      fenceBackspacePlan(
        projection.inner.doc,
        projection.innerPos,
        cachedFences(projection.inner.doc),
        unit
      )
    );
  }

  function quoteLevelSplit(
    rawDepth: number,
    calloutDepth: number,
    outermostHeaderDepth: number
  ): { outer: number; callouts: number; inner: number } {
    const outer = Math.max(0, outermostHeaderDepth - 1);
    const callouts = Math.max(0, calloutDepth);
    return {
      outer,
      callouts,
      inner: Math.max(0, rawDepth - outer - callouts),
    };
  }

  /** Quote-marker depth of a line ("> > x" → 2). */
  /** Width-only edits touch only direct nf-col header tokens. Keeping the
   * rest of the row outside the change set preserves rendered widget identity
   * and selection much better than replacing the complete callout block. */
  function dispatchColumnWidths(
    view: EditorView,
    block: BlockRange,
    widths: (number | null)[],
    userEvent = "input.columns"
  ): boolean {
    const doc = view.state.doc;
    const from = doc.line(block.startLine).from;
    const to = doc.line(block.endLine).to;
    const lines = doc.sliceString(from, to).split("\n");
    const layout = parseColumnsSource(lines);
    if (!layout) return false;
    const starts: number[] = [];
    let offset = 0;
    for (const line of lines) {
      starts.push(offset);
      offset += line.length + 1;
    }
    const changes = layout.columns.flatMap((column: { headerIndex: number }, index: number) => {
      if (index >= widths.length) return [];
      const oldHeader = lines[column.headerIndex];
      const nextHeader = columnHeaderWithWidth(oldHeader, widths[index]);
      if (nextHeader === oldHeader) return [];
      const headerFrom = from + starts[column.headerIndex];
      return [{ from: headerFrom, to: headerFrom + oldHeader.length, insert: nextHeader }];
    });
    if (changes.length === 0) return true;
    view.dispatch({ changes, userEvent });
    return true;
  }

  /** Resolve an injected column control back to its one source block. */
  function renderedColumnsContext(
    el: HTMLElement,
    knownView?: EditorView
  ): RenderedColumnsContext | null {
    const row = el.closest<HTMLElement>(`.callout[data-callout="${COLS_TYPE}"]`);
    const editorEl = row?.closest<HTMLElement>(".cm-editor");
    if (!row || !editorEl) return null;
    // Resolve from the outer rendered Callout widget, not from a descendant
    // nf-col element. posAtDOM(childColumn) may map to that child's header,
    // which makes getBlockRange return nf-col instead of the nf-cols row and
    // lets Obsidian's native whole-widget selection win on click.
    const widget = row.closest<HTMLElement>(".cm-embed-block.cm-callout");
    if (!widget) return null;
    const view = knownView ?? EditorView.findFromDOM(editorEl);
    if (!view) return null;
    const content = Array.from(row.children).find(
      (child) => child.classList.contains("callout-content")
    ) as HTMLElement | undefined;
    if (!content) return null;
    const columns = Array.from(content.children).filter(
      (child) => (child as HTMLElement).dataset.callout === COL_TYPE
    ) as HTMLElement[];
    if (columns.length < 2) return null;
    try {
      const doc = view.state.doc;
      const lineNo = doc.lineAt(view.posAtDOM(widget, 0)).number;
      const block = columnsAwareBlockRange(doc, lineNo, cachedFences(doc));
      if (!block) return null;
      if (parseCalloutHeader(doc.line(block.startLine).text)?.type !== COLS_TYPE) {
        return null;
      }
      const from = doc.line(block.startLine).from;
      const to = doc.line(block.endLine).to;
      return {
        view,
        block,
        from,
        to,
        text: doc.sliceString(from, to),
        row,
        content,
        columns,
      };
    } catch {
      return null;
    }
  }

  function replaceRenderedColumnWidths(
    el: HTMLElement,
    widths: (number | null)[],
    userEvent = "input.columns"
  ): boolean {
    const ctx = renderedColumnsContext(el);
    if (!ctx) return false;
    return dispatchColumnWidths(ctx.view, ctx.block, widths, userEvent);
  }

  /** Pointer-driven gutter resize. DOM receives a live pixel preview; the
   * Markdown width metadata changes once on pointerup, so one undo restores
   * the previous layout. A press that barely moves only focuses the gutter,
   * where the arrow keys take over. */
  function startColumnResizeFromDOM(handle: HTMLElement, evt: PointerEvent): boolean {
    if (evt.button !== 0) return false;
    const ctx = renderedColumnsContext(handle);
    const divider = Number(handle.dataset.nfColumnDivider);
    if (!ctx || !Number.isInteger(divider) || divider < 0) return false;
    const widths = ctx.columns.map((column) => column.getBoundingClientRect().width);
    if (widths.some((width) => width <= 0)) return false;

    evt.preventDefault();
    evt.stopPropagation();
    const ownerDocument = handle.ownerDocument;
    const ownerWindow = ownerDocument.defaultView ?? window;
    const startX = evt.clientX;
    const rtl = ownerWindow.getComputedStyle(ctx.content).direction === "rtl";
    let next = [...widths];
    let frame = 0;
    let pendingX = startX;
    let finished = false;

    const paint = () => {
      frame = 0;
      const delta = (pendingX - startX) * (rtl ? -1 : 1);
      next = resizedColumnPixels(widths, divider, delta);
      for (let i = 0; i < ctx.columns.length; i++) {
        ctx.columns[i].style.flex = `0 0 ${next[i]}px`;
      }
      const percents = columnPercentsFromWidths(next);
      handle.dataset.nfColumnValue =
        `${percents[divider]}% · ${percents[divider + 1]}%`;
      handle.setAttribute("aria-valuenow", String(percents[divider]));
    };
    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== evt.pointerId) return;
      move.preventDefault();
      pendingX = move.clientX;
      if (!frame) frame = ownerWindow.requestAnimationFrame(paint);
    };
    const cleanup = (commit: boolean) => {
      if (finished) return;
      finished = true;
      if (frame) ownerWindow.cancelAnimationFrame(frame);
      if (commit) paint();
      ownerDocument.removeEventListener("pointermove", onMove, true);
      ownerDocument.removeEventListener("pointerup", onUp, true);
      ownerDocument.removeEventListener("pointercancel", onCancel, true);
      ownerDocument.removeEventListener("keydown", onKey, true);
      ownerDocument.body.classList.remove("nf-resizing-columns");
      ctx.row.classList.remove("is-resizing");
      handle.classList.remove("is-resizing");
      handle.removeAttribute("data-nf-column-value");
      for (const column of ctx.columns) column.style.removeProperty("flex");
      try {
        if (handle.hasPointerCapture(evt.pointerId)) {
          handle.releasePointerCapture(evt.pointerId);
        }
      } catch {
        // Detached between pointerdown and pointerup.
      }
      if (
        commit &&
        ctx.view.state.doc.sliceString(ctx.from, ctx.to) === ctx.text
      ) {
        const percents = columnPercentsFromWidths(next);
        dispatchColumnWidths(
          ctx.view,
          ctx.block,
          percents,
          "input.columns.resize"
        );
      }
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== evt.pointerId) return;
      if (columnResizeCommits(startX, up.clientX)) {
        pendingX = up.clientX;
        cleanup(true);
        return;
      }
      cleanup(false);
      try {
        handle.focus({ preventScroll: true });
      } catch {
        // Detached between pointerdown and pointerup.
      }
    };
    const onCancel = (cancel: PointerEvent) => {
      if (cancel.pointerId === evt.pointerId) cleanup(false);
    };
    const onKey = (key: KeyboardEvent) => {
      if (key.key !== "Escape") return;
      key.preventDefault();
      key.stopPropagation();
      cleanup(false);
    };

    ctx.row.classList.add("is-resizing");
    handle.classList.add("is-resizing");
    ownerDocument.body.classList.add("nf-resizing-columns");
    ownerDocument.addEventListener("pointermove", onMove, true);
    ownerDocument.addEventListener("pointerup", onUp, true);
    ownerDocument.addEventListener("pointercancel", onCancel, true);
    ownerDocument.addEventListener("keydown", onKey, true);
    try {
      handle.setPointerCapture(evt.pointerId);
    } catch {
      // Pointer capture is optional; document listeners are the fallback.
    }
    paint();
    return true;
  }

  function resizeColumnsFromKeyboard(handle: HTMLElement, evt: KeyboardEvent): boolean {
    if (evt.key !== "ArrowLeft" && evt.key !== "ArrowRight") return false;
    const ctx = renderedColumnsContext(handle);
    const divider = Number(handle.dataset.nfColumnDivider);
    if (!ctx || !Number.isInteger(divider)) return false;
    const widths = ctx.columns.map((column) => column.getBoundingClientRect().width);
    if (widths.some((width) => width <= 0)) return false;
    const rtl = (handle.ownerDocument.defaultView ?? window)
      .getComputedStyle(ctx.content).direction === "rtl";
    const total = widths.reduce((sum, width) => sum + width, 0);
    const step = total * (evt.shiftKey ? 0.05 : 0.01);
    const visual = evt.key === "ArrowRight" ? 1 : -1;
    const next = resizedColumnPixels(widths, divider, step * visual * (rtl ? -1 : 1));
    evt.preventDefault();
    evt.stopPropagation();
    const changed = dispatchColumnWidths(
      ctx.view,
      ctx.block,
      columnPercentsFromWidths(next),
      "input.columns.resize"
    );
    // The new widths re-render the row, and the focused gutter goes with
    // it: hand focus to its successor so the next arrow keeps resizing.
    if (changed) refocusColumnResizer(ctx.view, ctx.block.startLine, divider);
    return changed;
  }

  /** Take a rendered columns row's controls out of the Tab order unless the
   * row turns out to live in Live Preview. The row is often still detached
   * when the post-processor runs, so this waits for it to be attached (a few
   * frames at most); one that never is stays unreachable. */
  function settleColumnControls(cols: HTMLElement, controls: HTMLElement[], tries = 0): void {
    if (controls.length === 0) return;
    const win = cols.ownerDocument.defaultView ?? window;
    win.requestAnimationFrame(() => {
      try {
        if (!cols.isConnected && tries < 4) {
          settleColumnControls(cols, controls, tries + 1);
          return;
        }
        const live = cols.isConnected && !!cols.closest(".markdown-source-view.is-live-preview");
        for (const control of controls) control.tabIndex = live ? 0 : -1;
      } catch {
        // Never let a detached row break rendering.
      }
    });
  }

  /** Focus gutter `divider` of the rendered columns row starting on `line`
   * once it has been rendered again (a few frames at most). */
  function refocusColumnResizer(view: EditorView, line: number, divider: number, tries = 0): void {
    const win = view.dom.ownerDocument.defaultView ?? window;
    win.requestAnimationFrame(() => {
      try {
        if (!view.dom.isConnected) return;
        for (const widget of Array.from(
          view.contentDOM.querySelectorAll<HTMLElement>(".cm-embed-block.cm-callout")
        )) {
          if (view.state.doc.lineAt(view.posAtDOM(widget, 0)).number !== line) continue;
          const handle = widget.querySelector<HTMLElement>(
            `.nf-col-resizer[data-nf-column-divider="${divider}"]`
          );
          if (handle && handle.tabIndex >= 0) {
            if (handle.ownerDocument.activeElement !== handle) {
              handle.focus({ preventScroll: true });
            }
            return;
          }
        }
        if (tries < 8) refocusColumnResizer(view, line, divider, tries + 1);
      } catch {
        // The row went away (undo, mode switch): nothing to focus.
      }
    });
  }



  return {
    columnProjectionAtPosition,
    mapColumnInnerPlan,
    columnFenceEnterPlan,
    columnFenceBackspacePlan,
    quoteLevelSplit,
    dispatchColumnWidths,
    renderedColumnsContext,
    replaceRenderedColumnWidths,
    startColumnResizeFromDOM,
    resizeColumnsFromKeyboard,
    settleColumnControls,
  };
}
