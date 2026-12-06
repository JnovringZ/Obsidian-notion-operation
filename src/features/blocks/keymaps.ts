import { Prec, Text } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import type { BlockRange } from "../blocks/model";
import type { InPlaceChange } from "../blocks/operations";
import type { FenceRange, QuoteKeyPlan } from "../columns/types";

interface IndentUnit {
  width: number;
  useTab: boolean;
}

export function createBlockKeymapTools(deps: Record<string, any>) {
  const {
    columnFenceEnterPlan, columnFenceBackspacePlan, quoteDepth,
    quoteMarkerPrefix, quotePrefixDepth, indentWidth, cachedFences, fenceAt,
    quoteContainerRange, parseCalloutHeader, COLS_TYPE, COL_TYPE,
    columnContentQuoteDepth, RE_QUOTE_ONLY, RE_QUOTE, RE_LIST, RE_BLANK,
    RE_CALLOUT_HEAD_CONTENT, calloutHeaderAt, isScaffoldCallout, isTableRow,
    calloutHeaderVisualRange, turnQuoteBlockInto, normalizeQuotePrefix,
    scanFences, splitQuoteMarkers, computeDropLevels, pickDropLevel,
    computeDropIndents, pickIndent, reindentInPlaceChange, defaultIndentUnit,
    innerBlockAt, tabOnCaptionRows, vaultIndentUnit, soloCaret,
    isLivePreviewEditor, calloutHeaderKeyPlan, applyKeyPlan,
  } = deps;

/* ------------------------------------------------------------------ */
/* Quote / Callout editing                                             */
/*                                                                     */
/* Notion-style block behavior for "> " lines: Enter continues the     */
/* marker or exits on an empty marker line, Backspace at the content   */
/* start unwraps one marker level, multi-line pastes stay inside the   */
/* block, and the rendered Callout icon opens a type menu.             */
/* ------------------------------------------------------------------ */

/**
 * The line with its innermost quote marker removed, plus the column where
 * the caret should land (the reduced content start). Null on non-quote
 * lines. A fully unwrapped, otherwise empty line collapses to "".
 */
  function dedentQuoteLine(
    text: string
  ): { text: string; cursor: number } | null {
    const prefix = quoteMarkerPrefix(text);
    if (prefix == null) return null;
    let rest = text.slice(prefix.length);
    if (!rest.trim()) rest = "";
    let reduced = prefix.replace(/>[ \t]?$/, "");
    if (!rest && !reduced.includes(">")) reduced = "";
  return { text: reduced + rest, cursor: reduced.length };
}

/** A single-cursor document edit produced by the quote key handlers. */
/**
 * Whether a quote row is the last one at its OWN nesting depth.
 *
 * Shedding a quote level is the Notion idiom for leaving a block, but it is
 * only ever meant as an exit. Applied to a row that still has siblings below
 * it, the same edit splits the container in two: the Callout loses its tail,
 * a columns row loses the columns below the caret, a nested toggle is torn
 * out of its parent. So the level has to actually end here.
 *
 * Depth, not container, is what matters — a row two levels deep ends its own
 * inner quote as soon as the next row is shallower, even though the outer
 * Callout carries on for another twenty rows.
 */
  function quoteRowEndsItsLevel(doc: Text, lineNo: number): boolean {
    const depth = quoteDepth(doc.line(lineNo).text);
    if (depth === 0) return true;
    for (let n = lineNo + 1; n <= doc.lines; n++) {
      const below = quoteDepth(doc.line(n).text);
      if (below === 0) return true;
      return below < depth;
    }
    return true;
  }

  /** First row of the run of lines that sit at `lineNo`'s quote depth — the
   *  header of the container the caret is directly inside. */
  function quoteLevelStart(doc: Text, lineNo: number): number {
    const depth = quoteDepth(doc.line(lineNo).text);
    let start = lineNo;
    while (start > 1 && quoteDepth(doc.line(start - 1).text) >= depth) start--;
    return start;
  }

  /** The whole run of rows at `lineNo`'s depth, as a block whose quotePrefix
   *  names the levels that belong to its container and must survive. */
  function quoteLevelBlock(doc: Text, lineNo: number): BlockRange {
    const depth = quoteDepth(doc.line(lineNo).text);
    const startLine = quoteLevelStart(doc, lineNo);
    let endLine = lineNo;
    while (endLine < doc.lines && quoteDepth(doc.line(endLine + 1).text) >= depth) endLine++;
    return { startLine, endLine, quotePrefix: "> ".repeat(Math.max(0, depth - 1)) };
  }

  /**
   * A marker-only row that separates two columns of an [!nf-cols] block. It
   * carries no content and belongs to no column, but removing it lets the two
   * [!nf-col] headers become adjacent, which Live Preview then renders as one
   * column holding a nested Callout. Structure, not text: Backspace consumes
   * it without changing the document.
   */
  function isColumnSeparatorRow(
    doc: Text,
    lineNo: number,
    fences: FenceRange[]
  ): boolean {
    const container = quoteContainerRange(doc, lineNo, fences);
    if (!container || container.startLine === lineNo) return false;
    const header = parseCalloutHeader(doc.line(container.startLine).text);
    return (
      header?.type === COLS_TYPE &&
      quoteDepth(doc.line(lineNo).text) === quoteDepth(doc.line(container.startLine).text)
    );
  }

  /**
   * Enter inside a quote/Callout: continue the "> " marker on the new line,
   * or exit one level when the line holds nothing but markers — so a second
   * Enter at the end of a Callout leaves it, Notion-style. Null falls back
   * to the default Enter (including list continuation inside quotes, which
   * Obsidian already handles with the full "> - " prefix).
   */
  function quoteEnterPlan(
    doc: Text,
    pos: number,
    fences?: FenceRange[]
  ): QuoteKeyPlan | null {
    const columnFence = columnFenceEnterPlan(doc, pos);
    if (columnFence) return columnFence;
    const resolved = fences ?? cachedFences(doc);
    const line = doc.lineAt(pos);
    const prefix = quoteMarkerPrefix(line.text);
    if (prefix == null) return null;
    const lineFence = fenceAt(resolved, line.number);
    if (lineFence) {
      // Code rows belong to the code keymap — except the closing "```",
      // which is the block's last row INSIDE the container. Enter at its end
      // means "a new line after the code block", and the default writes that
      // line without the "> " markers, dropping it out of the Callout and
      // sealing the block one row early. Only from the row's very end: the
      // marker itself is still the editor's to edit.
      if (
        !lineFence.closed ||
        line.number !== lineFence.endLine ||
        pos !== line.to
      )
        return null;
    }
    if (RE_QUOTE_ONLY.test(line.text)) {
      const columnDepth = columnContentQuoteDepth(doc, line.number);
      // The two quote markers of an nf-col are structure, not a quote level
      // the user can leave with Enter. Keep a fresh empty block in the same
      // column instead of silently turning "> >" into ">" and splitting the
      // columns row. Deeper, user-authored nested quotes can still dedent.
      //
      // The same holds for any marker-only row with more of its own container
      // below it: there is nothing to exit from mid-block, so Enter means
      // "another row here".
      if (
        (columnDepth != null && quoteDepth(line.text) <= columnDepth) ||
        !quoteRowEndsItsLevel(doc, line.number)
      ) {
        // Anchored at the end of the row, not at the caret. The row is nothing
        // but markers, and a widget stands in for them — so Home leaves the
        // caret at offset 0, where inserting would split the marker itself and
        // write ">>" onto the next line.
        pos = line.to;
        return {
          from: pos,
          to: pos,
          insert: "\n" + prefix,
          cursor: pos + 1 + prefix.length,
        };
      }
      const d = dedentQuoteLine(line.text)!;
      // Fully exiting drops the caret onto the line directly below the
      // block, where anything typed would rejoin it as a lazy continuation.
      // Leave a real blank line between the quote and the caret.
      const sealed =
        !d.text.includes(">") &&
        line.number > 1 &&
        RE_QUOTE.test(doc.line(line.number - 1).text);
      const insert = sealed ? d.text + "\n" : d.text;
      return {
        from: line.from,
        to: line.to,
        insert,
        cursor: line.from + (sealed ? insert.length : d.cursor),
      };
    }
    if (pos - line.from < prefix.length) return null;
    if (RE_LIST.test(line.text.slice(prefix.length))) return null;
    // Enter at the end of a Callout title whose empty body row already waits
    // right below (the /toggle and /callout templates and a fresh toggle wrap
    // all write one) moves into that row. Adding a second empty row above it
    // would leave a stray marker row at the bottom of the box, and no row
    // typed above that one would ever end its level, so Enter-Enter could no
    // longer leave the box.
    if (pos === line.to && line.number < doc.lines) {
      const header = calloutHeaderAt(doc, line.number);
      const nx = doc.line(line.number + 1);
      if (
        header &&
        !isScaffoldCallout(header.type) &&
        // A collapsed box hides that row; the caret must not vanish into it.
        header.fold !== "-" &&
        RE_QUOTE_ONLY.test(nx.text) &&
        quoteDepth(nx.text) === quoteDepth(line.text) &&
        quoteRowEndsItsLevel(doc, nx.number)
      ) {
        return { from: pos, to: pos, insert: "", cursor: nx.to };
      }
    }
    return { from: pos, to: pos, insert: "\n" + prefix, cursor: pos + 1 + prefix.length };
  }

  /**
   * Backspace with the caret exactly at a quote line's content start removes
   * one whole marker level instead of eating "> " character by character.
   */
  function quoteBackspacePlan(
    doc: Text,
    pos: number,
    fences?: FenceRange[]
  ): QuoteKeyPlan | null {
    const columnFence = columnFenceBackspacePlan(doc, pos);
    if (columnFence) return columnFence;
    const resolved = fences ?? cachedFences(doc);
    const line = doc.lineAt(pos);
    const prefix = quoteMarkerPrefix(line.text);
    if (prefix == null) return null;
    if (fenceAt(resolved, line.number)) return null;
    const offset = pos - line.from;
    const columnDepth = columnContentQuoteDepth(doc, line.number);
    // "[!nf-cols]" and "[!nf-col]" are scaffolding the plugin writes, not
    // prose the user typed: shedding their quote level leaves the literal
    // token behind as text and orphans every column under it. Unwrapping a
    // columns row is a deliberate action with its own menu item.
    const scaffoldType = parseCalloutHeader(line.text)?.type;
    if (
      (columnDepth != null && quoteDepth(line.text) <= columnDepth) ||
      scaffoldType === COLS_TYPE ||
      scaffoldType === COL_TYPE ||
      (RE_QUOTE_ONLY.test(line.text) &&
        isColumnSeparatorRow(doc, line.number, resolved))
    ) {
      // Anywhere in the markers, not just at their end. A widget stands in for
      // them, so Home puts the caret BEFORE them rather than after — and from
      // there CodeMirror's own Backspace would swallow the newline and fold the
      // row into the one above, which is exactly the structural damage this
      // branch exists to prevent. Past the markers the row is ordinary text
      // again and the key belongs to the editor.
      if (offset > prefix.length) return null;
      return { from: pos, to: pos, insert: "", cursor: pos };
    }
    if (offset !== prefix.length) return null;
    // An empty row in the middle of a container has no text to unquote, and
    // dedenting it would split the container. Remove the row instead, which
    // is what Backspace on an empty block means everywhere else.
    if (
      RE_QUOTE_ONLY.test(line.text) &&
      line.number > 1 &&
      !quoteRowEndsItsLevel(doc, line.number)
    ) {
      const previous = doc.line(line.number - 1);
      return { from: previous.to, to: line.to, insert: "", cursor: previous.to };
    }
    // Shedding one level is an EXIT, and a row with siblings below it has
    // nothing to exit from — doing it there tore the container in half, which
    // is the whole reason this branch exists. What the caret is actually
    // sitting in decides the answer:
    //
    //   - on the container's own first row, "remove this block's type" means
    //     the whole container, so unwrap every row of it at once;
    //   - anywhere further down, Backspace at a line start means what it means
    //     in every editor: join this row onto the one above.
    if (!quoteRowEndsItsLevel(doc, line.number)) {
      const block = quoteLevelBlock(doc, line.number);
      if (block.startLine === line.number) {
        const unwrapped = turnQuoteBlockInto(doc, block, "");
        if (unwrapped) {
          const outer = splitQuoteMarkers(
            line.text,
            quotePrefixDepth(block.quotePrefix ?? "")
          ).prefix;
          return { ...unwrapped, cursor: unwrapped.from + outer.length };
        }
      } else if (line.number > 1) {
        const previous = doc.line(line.number - 1);
        // Joining onto a fence marker or a table row would break the block
        // above rather than edit the one the caret is in.
        if (fenceAt(resolved, line.number - 1) || isTableRow(previous.text)) {
          return { from: pos, to: pos, insert: "", cursor: pos };
        }
        // The first body row of a Callout or toggle with more rows below:
        // the row above is its title, and joining would fold body text into
        // the header ("> [!note] Tone"). Step onto the end of the title's
        // text instead and change nothing; a second press edits the title.
        if (
          calloutHeaderAt(doc, previous.number) &&
          quoteDepth(previous.text) === quoteDepth(line.text)
        ) {
          const titleStart = calloutHeaderVisualRange(previous.text)?.to ?? 0;
          return {
            from: pos,
            to: pos,
            insert: "",
            cursor: previous.from + Math.max(previous.text.trimEnd().length, titleStart),
          };
        }
        return {
          from: previous.to,
          to: line.from + prefix.length,
          insert: "",
          cursor: previous.to,
        };
      }
    }
    const d = dedentQuoteLine(line.text)!;
    // The last row of a level leaves it. Unwrapped in place it would sit right
    // under a deeper row and join that row's paragraph as a lazy continuation,
    // still drawn inside the box (or in the inner Callout, one level up). A
    // seam row at the new depth really closes the level above.
    const newDepth = quoteDepth(d.text);
    if (line.number > 1 && quoteDepth(doc.line(line.number - 1).text) > newDepth) {
      const sep = newDepth === 0 ? "" : (quoteMarkerPrefix(d.text) ?? "").trimEnd();
      return {
        from: line.from,
        to: line.to,
        insert: sep + "\n" + d.text,
        cursor: line.from + sep.length + 1 + d.cursor,
      };
    }
    return {
      from: line.from,
      to: line.to,
      insert: d.text,
      cursor: line.from + d.cursor,
    };
  }

  /**
   * Rewrite of a multi-line paste landing inside a quote/Callout so every
   * inserted line keeps the block's marker prefix. Null pastes unchanged.
   */
  function buildQuotedPaste(
    lineText: string,
    cursorCh: number,
    clip: string
  ): string | null {
    if (!clip.includes("\n")) return null;
    const prefix = quoteMarkerPrefix(lineText);
    if (prefix == null || cursorCh < prefix.length) return null;
    return clip
      .replace(/\r\n?/g, "\n")
      // Terminal/editor copies often end with a newline — pasting it would
      // leave a dangling bare-marker line under the block.
      .replace(/\n$/, "")
      .split("\n")
      .map((pasted, index) => (index === 0 ? pasted : prefix + pasted))
      .join("\n");
  }

  /**
   * Structural quote paste for a real selection. A selection that crosses a
   * Callout boundary, quote depth, lazy continuation, or fenced-code edge must
   * fall back to Obsidian's normal paste instead of silently pulling unrelated
   * rows into the starting Callout.
   */
  function buildQuotedPasteForSelection(
    doc: Text,
    from: number,
    to: number,
    clip: string,
    fences: FenceRange[] = scanFences(doc)
  ): string | null {
    if (!clip.includes("\n")) return null;
    const start = doc.lineAt(from);
    const end = doc.lineAt(to);
    const startPrefix = quoteMarkerPrefix(start.text);
    if (
      startPrefix == null ||
      from - start.from < startPrefix.length ||
      fenceAt(fences, start.number) ||
      fenceAt(fences, end.number)
    ) return null;

    if (end.number !== start.number) {
      const expected = normalizeQuotePrefix(startPrefix);
      const expectedDepth = quotePrefixDepth(startPrefix);
      const endPrefix = quoteMarkerPrefix(end.text);
      if (
        endPrefix == null ||
        normalizeQuotePrefix(endPrefix) !== expected ||
        to - end.from < endPrefix.length
      ) return null;
      for (let lineNo = start.number + 1; lineNo < end.number; lineNo++) {
        if (normalizeQuotePrefix(quoteMarkerPrefix(doc.line(lineNo).text) ?? "") !== expected) {
          return null;
        }
      }
      const startContainer = quoteContainerRange(doc, start.number, fences);
      const endContainer = quoteContainerRange(doc, end.number, fences);
      if (
        !startContainer ||
        !endContainer ||
        startContainer.startLine !== endContainer.startLine ||
        startContainer.endLine !== endContainer.endLine
      ) return null;

      // A contiguous quote may contain more than one Callout separated only
      // by a quoted blank row. Track the nearest same-depth Callout header so
      // a selection cannot rewrite the second card as part of the first.
      const ownerHeader = (lineNo: number): number | null => {
        for (let n = lineNo; n >= startContainer.startLine; n--) {
          const row = doc.line(n).text;
          const prefix = quoteMarkerPrefix(row);
          if (quotePrefixDepth(prefix ?? "") !== expectedDepth) continue;
          if (RE_CALLOUT_HEAD_CONTENT.test(splitQuoteMarkers(row, expectedDepth).rest)) {
            return n;
          }
        }
        return null;
      };
      if (ownerHeader(start.number) !== ownerHeader(end.number)) return null;
    }

    return buildQuotedPaste(start.text, from - start.from, clip);
  }

  /** A single-caret check shared by the quote and code block keymaps. */
  function indentBlockChange(
    doc: Text,
    block: BlockRange,
    dir: -1 | 1,
    fences: FenceRange[] = cachedFences(doc),
    unit: IndentUnit = defaultIndentUnit
  ): InPlaceChange | null {
    const levels = computeDropLevels(doc, fences, block.startLine, block);
    if (levels.length < 2) return null;
    const STEP = 24;
    const current = block.quotePrefix ?? "";
    const indent = indentWidth(doc.line(block.startLine).text);
    const here = pickDropLevel(levels, current, indent, 0, STEP);
    const next = pickDropLevel(levels, current, indent, dir * STEP, STEP);
    if (next.indent === here.indent && next.quotePrefix === here.quotePrefix) {
      return null;
    }
    // The same rung the drag would snap to for this level.
    const targetIndent = pickIndent(
      computeDropIndents(doc, fences, block.startLine, block),
      next.indent
    );
    return reindentInPlaceChange(
      doc,
      block,
      targetIndent,
      unit,
      next.quotePrefix,
      fences
    );
  }

  function indentBlockStep(
    view: EditorView,
    block: BlockRange,
    dir: -1 | 1,
    fences: FenceRange[],
    unit: IndentUnit
  ): boolean {
    const change = indentBlockChange(view.state.doc, block, dir, fences, unit);
    if (!change) return false;
    // The entire block is replaced, so CodeMirror's default mapping would
    // move a caret inside it to the end of the replacement. Preserve its
    // position in the unchanged text of the corresponding source line.
    const head = view.state.selection.main.head;
    let anchor: number | undefined;
    if (head >= change.from && head <= change.to) {
      const before = view.state.doc.sliceString(change.from, change.to);
      const offset = head - change.from;
      const rowIndex = before.slice(0, offset).split("\n").length - 1;
      const oldRows = before.split("\n");
      const newRows = change.insert.split("\n");
      const oldRow = oldRows[rowIndex];
      const newRow = newRows[Math.min(rowIndex, newRows.length - 1)];
      const oldRowStart = oldRows.slice(0, rowIndex).reduce((n, row) => n + row.length + 1, 0);
      const newRowStart = newRows.slice(0, rowIndex).reduce((n, row) => n + row.length + 1, 0);
      let suffix = 0;
      while (suffix < oldRow.length && suffix < newRow.length &&
        oldRow[oldRow.length - suffix - 1] === newRow[newRow.length - suffix - 1]) suffix++;
      const oldPos = offset - oldRowStart;
      const newPos = oldPos >= oldRow.length - suffix
        ? newRow.length - (oldRow.length - oldPos)
        : Math.min(oldPos, newRow.length - suffix);
      anchor = change.from + newRowStart + newPos;
    }
    view.dispatch({
      changes: { from: change.from, to: change.to, insert: change.insert },
      ...(anchor == null ? {} : { selection: { anchor } }),
      userEvent: "move.block",
    });
    return true;
  }

  /**
   * Tab / Shift+Tab as a block-level action, the way Notion's Tab works.
   *
   * It claims the key only where Tab has no better meaning already: a list
   * item is Obsidian's own (it renumbers and re-marks siblings, which this
   * does not), a table cell belongs to the table keymap, and inside a fence
   * Tab is code indentation. Everything left — a paragraph, a heading, a
   * quote, a Callout — had no block meaning for Tab at all, and typing a
   * literal tab into one is what the fall-through still does when the block
   * has no level to step to.
   */
  function blockIndentTarget(
    doc: Text,
    lineNo: number,
    fences: FenceRange[]
  ): BlockRange | null {
    if (fenceAt(fences, lineNo)) return null;
    if (isTableRow(doc.line(lineNo).text)) return null;
    const block = innerBlockAt(doc, lineNo, fences);
    if (!block) return null;
    // The block's FIRST row decides, not the caret's. A line trailing a list
    // item is that item's lazy continuation — already its content, with no
    // indent of its own to give — and the item itself is Obsidian's to
    // indent, since it renumbers and re-marks siblings and this does not.
    const first = doc.line(block.startLine).text;
    const content = block.quotePrefix
      ? first.slice(quoteMarkerPrefix(first)?.length ?? 0)
      : first;
    if (RE_LIST.test(content)) return null;
    if (RE_BLANK.test(content)) return null;
    return block;
  }


  function makeBlockIndentKeymap(plugin: any) {
    const step = (view: EditorView, dir: -1 | 1): boolean => {
      if (tabOnCaptionRows(view.state)) return true;
      if (!plugin.settings.blockIndent) return false;
      const sel = view.state.selection.main;
      // A real selection means "indent this text", which is not this key's
      // question. One caret is the only shape a block step describes.
      if (!sel.empty || view.state.selection.ranges.length !== 1) return false;
      const doc = view.state.doc;
      const fences = cachedFences(doc);
      const block = blockIndentTarget(doc, doc.lineAt(sel.head).number, fences);
      if (!block) return false;
      return indentBlockStep(view, block, dir, fences, vaultIndentUnit(plugin.app));
    };
    return Prec.high(
      keymap.of([{ key: "Tab", run: (v) => step(v, 1), shift: (v) => step(v, -1) }])
    );
  }

  function makeQuoteKeymap(plugin: any) {
    const caret = (view: EditorView): number | null =>
      plugin.settings.calloutEditing ? soloCaret(view) : null;
    const headerPlan = (
      view: EditorView,
      pos: number,
      key: "Home" | "Backspace" | "Delete"
    ) =>
      isLivePreviewEditor(view)
        ? calloutHeaderKeyPlan(view.state.doc, pos, key)
        : null;
    const apply = applyKeyPlan;
    return Prec.high(
      keymap.of([
        {
          key: "Enter",
          run: (view) => {
            const pos = caret(view);
            if (pos == null) return false;
            return apply(view, quoteEnterPlan(view.state.doc, pos), "input");
          },
        },
        {
          key: "Backspace",
          run: (view) => {
            const pos = caret(view);
            if (pos == null) return false;
            return apply(
              view,
              headerPlan(view, pos, "Backspace") ??
                quoteBackspacePlan(view.state.doc, pos),
              "delete.dequote"
            );
          },
        },
        {
          key: "Delete",
          run: (view) => {
            const pos = caret(view);
            if (pos == null) return false;
            return apply(
              view,
              headerPlan(view, pos, "Delete"),
              "delete.callout-header"
            );
          },
        },
        // Both spellings of "go to the start of this line". CodeMirror's own
        // answer is the line start — a position hidden behind the header
        // widget, where the caret looks like it is at the title but no longer
        // behaves like it. The title IS the start of this row as drawn.
        // Two bindings, not one with `mac:`: a binding's `mac` REPLACES its
        // `key` on macOS, which would take the Home key away there.
        {
          key: "Home",
          run: (view) => {
            const pos = caret(view);
            if (pos == null) return false;
            return apply(
              view,
              headerPlan(view, pos, "Home"),
              "select.callout-title"
            );
          },
        },
        {
          mac: "Mod-ArrowLeft",
          run: (view) => {
            const pos = caret(view);
            if (pos == null) return false;
            return apply(
              view,
              headerPlan(view, pos, "Home"),
              "select.callout-title"
            );
          },
        },
      ])
    );
  }


  return {
    dedentQuoteLine,
    quoteEnterPlan,
    quoteBackspacePlan,
    buildQuotedPaste,
    buildQuotedPasteForSelection,
    indentBlockChange,
    indentBlockStep,
    blockIndentTarget,
    makeBlockIndentKeymap,
    makeQuoteKeymap,
  };
}
