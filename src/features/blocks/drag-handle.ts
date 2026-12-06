import { Menu, Notice, Scope, setIcon, type App, type EventRef } from "obsidian";
import { EditorSelection, type Text } from "@codemirror/state";
import { EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";
import { BlockClipboard } from "./clipboard";
import type { BlockRange } from "./model";
import type { BatchFormatMarkers, BlockWrapKind, DropLevel, InPlaceChange } from "./operations";

export interface DragFenceRange {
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

export interface CalloutDomRow<E extends HTMLElement> {
  block: BlockRange;
  element: E;
  textOffsets?: { from: number; to: number };
}

export interface DragHandleHost {
  app: App;
  settings: any;
  operations: any;
}

export type DragHandleDependencies = Record<string, any>;

export function createDragHandleExtension(plugin: DragHandleHost, dependencies: DragHandleDependencies) {
  const {
    CARET_KEYS, COLS_TYPE, MODIFIER_KEYS, RE_BLANK, RE_HEADING, RE_QUOTE,
    RE_QUOTE_PREFIX, addPageActionItems, blockCaretAwayEffect, blockCaretAwayField,
    cachedFences, calloutRowsFromDom, clearInlineFormatting, codeCaptionMeta, columnExitPlan,
    columnInnerSource, columnsAwareBlockRange, columnsHeaderAbove, contiguousBlockSpan,
    dropAsColumn, fenceAt, getBlockRange, guard, inColumnEditor, indentBlockChange,
    indentWidth, innerBlockAt, insertBlockAbove, insertBlockBelow, isImageBlockLine,
    isTableRow, mergeSelectionRects, openBlockMenu, openVisualColumnAt,
    parseCalloutHeader, parseColumnsSource, quoteDepth, quotePrefixDepth, renderedCalloutRoot,
    sourcePathForEditorView, sourceTextRows, splitQuoteMarkers, structuralContentPrefix,
    t, turnIntoPagePlan, vaultIndentUnit, vimModeEnabled, widgetContainerFor,
    canRehover, commandChord, blockActionChord, blockMenuAnchor, chordText, copyBlockLink,
    blocksInLineSpan, isSelectableBlock, blockLinkable, adjacentBlock,
    blockSelectionRemovalRange, batchToggleFormatChanges, blockColorTarget,
    blockColorValues, trackMenu, tagBlockMenu, addBlockColorItems, blockColorChanges,
    noteComposerEnabled, TURN_INTO, TURN_INTO_MODIFIERS, WRAP_INTO,
    BLOCK_MODE_INSERT_CHORDS, blockSelectionScopeIsCurrent, blockSelectionPasteInsert,
    duplicateBlockChange, needsProtectedSeam, findPrevBlockStart, findNextBlock, moveBlock,
    landedBlocks, batchTurnIntoChanges, batchWrapIntoChanges, toggleTaskLines,
    isBlankBlock, blockTypeAt, addTurnIntoSection, isWidgetSourcePosition,
    listNestingDepth, DEFAULT_HANDLE_DISTANCE, hasHeadingLeftBorder,
    headingHandleInset, H1_HANDLE_LINE_GAP, effectiveBlockIndent, rewriteQuotePrefix,
    quotePrefixParts, computeDropLevels, pickDropLevel, dropLevelAnchor,
  } = dependencies;
  return ViewPlugin.fromClass(
    class DragHandleView {
      view: EditorView;
      ownerDocument: Document;
      ownerWindow: Window;
      controls: HTMLElement;
      handle: HTMLElement;
      plus: HTMLElement;
      indicator: HTMLElement;
      /** Vertical bar marking a "drop beside this block as a column" target. */
      colIndicator: HTMLElement;
      highlight: HTMLElement;
      ghost: HTMLElement;
      marquee: HTMLElement;
      selectionLayer: HTMLElement;
      selectionToolbar: HTMLElement;
      selectionCount: HTMLElement;
      /** "More" on the selection toolbar: the block menu, shown for a
       *  single selected block only. */
      selectionMore: HTMLElement;
      selectionLink: HTMLElement;
      selectedBlocks: BlockRange[] = [];
      clipboard: BlockClipboard;
      /** The row a keyboard extension grows FROM: the marquee's start row,
       *  or the block Escape selected. Null when nothing is selected. */
      selectionAnchorLine: number | null = null;
      pendingSelect: {
        x: number;
        y: number;
        line: number;
        fromText: boolean;
      } | null = null;
      selecting = false;
      /** Non-zero while the selection toolbar runs one of its own edits.
       *  Every other document change invalidates the line numbers a block
       *  selection is made of and clears it; these deliberately do not,
       *  which is what lets formats chain on the same selection. */
      selfEdit = 0;
      /** Pushed while blocks are selected. Obsidian's app hotkey scope runs
       * before document-level capture listeners, so Mod+D ("Delete
       * paragraph") and Mod+A must be claimed through the keymap itself. */
      keyScope: Scope | null = null;
      activeLeafChangeRef: EventRef | null = null;
      focusCleanupTimer: number | null = null;
      hoverBlock: BlockRange | null = null;
      /** The real block under the pointer, even while `hoverBlock` is the
       *  span of a block selection the pointer is inside. */
      hoverInnerBlock: BlockRange | null = null;
      pendingDrag: {
        x: number;
        y: number;
        block: BlockRange;
        /** The block a handle click (no drag) opens the menu for. */
        clickBlock: BlockRange;
        /** The handle's box at mousedown: the menu opens beside it, and by
         *  mouseup the controls may already be hidden. */
        handle: { left: number; top: number } | null;
      } | null = null;
      /** The block whose menu is open. It stays highlighted until the menu
       *  closes, so the menu's target stays visible while the pointer is
       *  away over the menu. */
      menuBlock: BlockRange | null = null;
      menuHighlightFrame: number | null = null;
      /** A landed selection (drop, menu move, Duplicate) is quiet: marks
       *  and the landing flash, but no selection toolbar over the text
       *  until the pointer comes onto the blocks or a block-mode key is
       *  pressed. Kept as state, because scrolls re-render the marks. */
      quietSelection = false;
      /** The pointer when the selection went quiet, and whether it has
       *  been outside the marks since: a pointer resting where the block
       *  was dropped (or a synthetic move after the re-layout) is not a
       *  hover onto the landed block. */
      quietFrom: { x: number; y: number } | null = null;
      quietArmed = false;
      /** The newest pointer position seen by the editor. */
      pointer: { x: number; y: number } | null = null;
      /** The hover pointer while it is over the editor (cleared when it
       *  leaves), with the document it last moved over: a settled scroll
       *  re-runs the hover there (rehoverAfterScroll). */
      lastPointer: { x: number; y: number; doc: Text } | null = null;
      scrollSettleTimer: number | null = null;
      /** The blocks travelling together when a block selection is dragged. */
      dragSpanBlocks: BlockRange[] | null = null;
      /** While in the future, the first selection mark wears `is-landed`
       *  (the landing flash of a drop or keyboard move). Re-renders inside
       *  the window keep the class so a frame-later re-render does not
       *  cut the animation short. */
      landedUntil = 0;
      dragging = false;
      dragBlock: BlockRange | null = null;
      dropColumnsTarget: BlockRange | null = null;
      dropLine = -1;
      dropIndent: number | undefined = undefined;
      dropQuotePrefix: string | undefined = undefined;
      dropCandidatesLine = -1;
      dropCandidates: DropLevel[] = [];
      /** Per drop candidate, its indicator offset from the content's left
       *  edge (where a block dropped at that level shows its words);
       *  cached with dropCandidates. */
      dropCandidateX: number[] = [];
      fences: DragFenceRange[] = [];
      /** Row geometry of rendered Callout widgets, rebuilt per document. */
      calloutRowCache = new WeakMap<
        HTMLElement,
        { doc: Text; root: HTMLElement; collapsed: boolean; rows: CalloutDomRow<HTMLElement>[] }
      >();
      dragStartX = 0;
      dragBaseIndent = 0;
      dragBaseQuotePrefix = "";
      visualIndentStep = 32;
      listIndentCache: number | null = null;
      handleDistanceCache: number | null = null;
      handleThemeChangeRef: EventRef | null = null;
      handleHoverGap: { right: number; anchorX: number; aboveBlock: boolean } | null = null;
      lastX = 0;
      lastY = 0;
      scrollTimer: number | null = null;
      scrollSpeed = 0;
      handleKind: "block" | "table" = "block";
      /** Set once destroy() has run: a frame or timer that outlived the
       *  view must not touch its DOM again. */
      destroyed = false;
      /** The one pending selection re-render; scheduling again replaces
       *  it, so a burst of edits paints the marks once. */
      selectionFrame: number | null = null;
      /** Pointer moves are coalesced per frame: the newest event wins and
       *  the geometry is measured once, in `moveFrame`. */
      lastMove: MouseEvent | null = null;
      moveFrame: number | null = null;
      /** Each hover / drag / drop-target pass gets a fresh id; the widget
       *  scan below is reused inside one pass and rebuilt for the next. */
      passId = 0;
      /** One scan of the top-level widgets per pass. Rects are viewport
       *  relative, so a scroll, an edit or a geometry change discards it. */
      widgetScan: {
        doc: Text;
        scrollTop: number;
        passId: number;
        entries: Array<{
          element: HTMLElement;
          info: ReturnType<DragHandleView["widgetInfo"]> | undefined;
        }>;
      } | null = null;
      onMouseMove = (e: MouseEvent) => this.queueMove(e);
      onScroll = () => {
        if (this.menuBlock) this.controls.style.display = "none";
        this.hideHover();
        if (this.selectedBlocks.length > 0) this.scheduleSelectionRender();
        // A wheel scroll under a resting pointer sends no mousemove, so the
        // controls would stay hidden: bring them back once it settles.
        if (this.scrollSettleTimer != null) this.ownerWindow.clearTimeout(this.scrollSettleTimer);
        this.scrollSettleTimer = this.ownerWindow.setTimeout(() => {
          this.scrollSettleTimer = null;
          this.rehoverAfterScroll();
        }, 120);
      };
      /** Hover again where the pointer rests, as a real move would. */
      rehoverAfterScroll() {
        const p = this.lastPointer;
        if (
          !canRehover({
            destroyed: this.destroyed,
            dragging: this.dragging,
            pendingDrag: !!this.pendingDrag,
            selecting: this.selecting,
            pendingSelect: !!this.pendingSelect,
            hasPointer: !!p,
            enabled: plugin.settings.dragHandles,
            editedSincePointer: !!p && p.doc !== this.view.state.doc,
          }) ||
          !p
        ) return;
        const r = this.view.scrollDOM.getBoundingClientRect();
        if (p.x < r.left || p.x > r.right || p.y < r.top || p.y > r.bottom) return;
        // A menu, modal or popover over the editor owns the pointer.
        const target = this.view.dom.ownerDocument.elementFromPoint(p.x, p.y);
        if (!target || !this.view.dom.contains(target)) return;
        this.handleMouseMove({ clientX: p.x, clientY: p.y, target } as unknown as MouseEvent);
      }
      onHandleGapMove = (e: MouseEvent) => {
        const target = e.target as Element | null;
        const editor = target?.closest?.(".cm-editor");
        if (target && (this.controls.contains(target) || this.view.scrollDOM.contains(target))) this.stopWatchingHandleGap();
        else if ((editor && editor !== this.view.dom) || !this.inHandleGap(e)) {
          this.stopWatchingHandleGap();
          this.lastPointer = null;
          this.hideHover();
        }
      };
      onLeave = (e: MouseEvent) => {
        if (this.dragging || this.selecting) return;
        const next = e.relatedTarget as Element | null;
        this.lastMove = null;
        if (next && this.controls.contains(next)) return;
        const nextEditor = next?.closest?.(".cm-editor");
        if (next && (!nextEditor || nextEditor === this.view.dom) && this.inHandleGap(e)) {
          this.ownerDocument.addEventListener("mousemove", this.onHandleGapMove, true);
          return;
        }
        this.lastPointer = null;
        this.hideHover();
      };
      onDocMove = (e: MouseEvent) => this.queueMove(e);
      onDocUp = (e: MouseEvent) => this.handleDrop(e);
      /** Both mousemove listeners feed one frame: the hover pass and the
       *  drag pass each read layout, and a pointer reports far more moves
       *  than the screen can paint. */
      queueMove(e: MouseEvent) {
        this.lastMove = e;
        this.pointer = { x: e.clientX, y: e.clientY };
        this.lastPointer = { x: e.clientX, y: e.clientY, doc: this.view.state.doc };
        if (this.moveFrame != null) return;
        this.moveFrame = this.ownerWindow.requestAnimationFrame(() => {
          this.moveFrame = null;
          this.flushMove();
        });
      }
      /** Run the newest queued move now — the frame callback, and a drop
       *  that must land where the pointer actually is, not a frame back. */
      flushMove() {
        const move = this.lastMove;
        this.lastMove = null;
        if (this.moveFrame != null) {
          this.ownerWindow.cancelAnimationFrame(this.moveFrame);
          this.moveFrame = null;
        }
        if (!move || this.destroyed) return;
        if (this.dragging || this.pendingDrag) this.handleDragMove(move);
        else this.handleMouseMove(move);
      }
      /** One selection render per frame, whatever asked for it. */
      scheduleSelectionRender() {
        if (this.destroyed) return;
        if (this.selectionFrame != null) {
          this.ownerWindow.cancelAnimationFrame(this.selectionFrame);
        }
        this.selectionFrame = this.ownerWindow.requestAnimationFrame(() => {
          this.selectionFrame = null;
          this.renderBlockSelection();
        });
      }
      onEditorMouseDown = (e: MouseEvent) => this.handleSelectionStart(e);
      onSelectMove = (e: MouseEvent) => this.handleSelectionMove(e);
      onSelectUp = (e: MouseEvent) => this.handleSelectionEnd(e);
      onKeyDown = (e: KeyboardEvent) => {
        if (this.checkNested()) return;
        // The document listener is deliberately capture-phase, so guard the
        // brief blur → timer window too: a key meant for search/another pane
        // must never reach the old editor's block selection.
        if (
          this.selectedBlocks.length > 0 &&
          !this.selectionScopeIsCurrent()
        ) {
          this.clearBlockSelection();
          this.releaseCaretAway();
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          if (this.dragging || this.pendingDrag) this.endDrag();
          else {
            this.clearBlockSelection();
            this.releaseCaretAway();
          }
          return;
        }
        if (
          this.selectedBlocks.length === 0 ||
          this.dragging || this.pendingDrag || this.selecting
        ) return;
        // A key aimed at the blocks is the interaction a quiet landing
        // waits for; a bare modifier press is not one yet.
        if (!MODIFIER_KEYS.has(e.key)) this.leaveQuiet();
        const plainKey = !e.metaKey && !e.ctrlKey && !e.altKey;
        // Up/Down walk the selection block by block, Shift grows it — the
        // arrows keep meaning "move", they just move a block instead of a
        // caret while one is selected.
        if (plainKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          e.preventDefault();
          e.stopPropagation();
          this.stepBlockSelection(e.key === "ArrowDown" ? 1 : -1, e.shiftKey);
          return;
        }
        // Enter puts the caret back where the selection ended, which is the
        // way out of block mode that does not lose your place.
        if (plainKey && !e.shiftKey && e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          this.editSelectedBlock();
          return;
        }
        // Tab steps every selected block one level, the way it steps the
        // caret's block outside block mode.
        if (plainKey && e.key === "Tab") {
          e.preventDefault();
          e.stopPropagation();
          this.indentSelectedBlocks(e.shiftKey ? -1 : 1, e.repeat);
          return;
        }
        // Moving the caret abandons the block selection. Leaving it painted
        // would show a highlight over blocks that the next keystroke has
        // stopped being about; the key itself still reaches the editor. An
        // arrow the selection Scope already claimed (Alt+Arrow moves the
        // blocks) arrives defaultPrevented and is not a caret move.
        if (CARET_KEYS.has(e.key) && !e.defaultPrevented) {
          this.clearBlockSelection();
          return;
        }
        if (
          (e.key === "Backspace" || e.key === "Delete") &&
          !e.metaKey && !e.ctrlKey && !e.altKey
        ) {
          e.preventDefault();
          e.stopPropagation();
          this.deleteSelectedBlocks();
          return;
        }
        // Notion-style clipboard actions while blocks are selected. Keys
        // already claimed by the selection Scope arrive defaultPrevented —
        // running them here again would double the edit.
        if (
          !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey ||
          e.defaultPrevented
        ) return;
        const key = e.key.toLowerCase();
        if (!["c", "x", "v", "d", "a"].includes(key)) return;
        e.preventDefault();
        e.stopPropagation();
        if (key === "c") void this.copySelectedBlocks(false);
        else if (key === "x") void this.copySelectedBlocks(true);
        else if (key === "v") void this.pasteOverSelectedBlocks();
        else if (key === "d") this.duplicateSelectedBlocks();
        else this.selectAllBlocks();
      };
      /** Open the column a right-edge drop just made (the row's last) in
       *  the visual column editor. `line` is a row inside that column.
       *  Without the editor (columns off, Source mode) the row is selected
       *  whole instead, like any other widget landing. */
      openDroppedColumn(line: number) {
        const doc = this.view.state.doc;
        const header = columnsHeaderAbove(doc, line);
        if (header == null) return;
        const block = columnsAwareBlockRange(doc, header, cachedFences(doc));
        const layout = block
          ? parseColumnsSource(
              doc.sliceString(doc.line(block.startLine).from, doc.line(block.endLine).to).split("\n")
            )
          : null;
        const last = layout ? layout.columns.length - 1 : 0;
        // The caret waits after the dropped text, where writing continues.
        const inner = layout ? columnInnerSource(layout, last) : null;
        let cursor = 0;
        if (inner) {
          for (let n = inner.doc.lines; n >= 1; n--) {
            const row = inner.doc.line(n);
            if (row.text.trim()) {
              cursor = row.to;
              break;
            }
          }
        }
        this.view.focus();
        if (!openVisualColumnAt(plugin, this.view, header, last, cursor)) {
          this.landSelection(header, 1, false);
        }
      }

      /** Show the text caret again after a selection that kept it away
       *  (see blockCaretAwayField) ended without an edit or a caret move.
       *  Dispatches, so only from an event handler. */
      releaseCaretAway() {
        if (this.view.state.field(blockCaretAwayField, false)) {
          this.view.dispatch({ effects: blockCaretAwayEffect.of(false) });
        }
      }
      /** Escape with nothing selected yet: select the block the caret is in.
       *  Notion's own way into block mode, and the only entry point this
       *  plugin had that was not a mouse gesture. Run from a Prec.lowest
       *  keymap (see onload), after every Escape binding of Obsidian's has
       *  declined the key; Obsidian's own markdown binding marks the key
       *  handled, so a plain keydown listener never saw it. Returns whether
       *  it took the key; false leaves Escape to the rest (collapse a text
       *  selection or extra cursors). */
      selectCaretBlock(): boolean {
        const view = this.view;
        if (view.composing) return false;
        if (!plugin.settings.blockSelectKey || !plugin.settings.dragHandles) return false;
        if (this.checkNested()) return false;
        if (this.selectedBlocks.length > 0) return false;
        if (this.dragging || this.pendingDrag || this.selecting) return false;
        if (!view.hasFocus) return false;
        // Vim's own Escape leaves insert mode, and a popover or menu that
        // did not consume the key still owns it.
        if (vimModeEnabled(plugin.app)) return false;
        // An editable embed (a hover preview, a footnote or note embed):
        // Escape there leaves the embed's editor. Its own binding normally
        // takes the key first; this is the backstop.
        if (view.dom.closest(".hover-popover, .markdown-embed")) return false;
        // A nested editor — a column, or one of Obsidian's table cell
        // editors, which get registered extensions too: Escape there
        // belongs to that editor.
        if (view.dom.parentElement?.closest(".cm-editor") || view.dom.closest("td, th")) return false;
        // Rendered, not merely present: a hidden popup left in the DOM
        // would silently disable the key for the whole session.
        const popups = this.ownerDocument.querySelectorAll<HTMLElement>(
          ".modal-container, .suggestion-container, .menu, .nf-cmt-pop"
        );
        for (const popup of Array.from(popups)) {
          if (popup.getClientRects().length > 0) return false;
        }
        const sel = view.state.selection;
        if (sel.ranges.length > 1 || !sel.main.empty) return false;
        const doc = view.state.doc;
        const fences = cachedFences(doc);
        const line = doc.lineAt(sel.main.head).number;
        const block = getBlockRange(doc, line, fences);
        if (!block) return false;
        this.selectionAnchorLine = block.startLine;
        this.setBlockSelection([block]);
        return true;
      }
      onEditorBlur = () => {
        if (this.focusCleanupTimer != null) {
          this.ownerWindow.clearTimeout(this.focusCleanupTimer);
        }
        // Let focus finish moving. A transient blur followed by CodeMirror
        // immediately restoring its own contentDOM should keep the selection.
        this.focusCleanupTimer = this.ownerWindow.setTimeout(() => {
          this.focusCleanupTimer = null;
          if (
            this.selectedBlocks.length > 0 &&
            !this.selectionScopeIsCurrent()
          ) {
            this.clearBlockSelection();
            // Focus may come back (a cancelled command palette) with no
            // selection transaction to end the caret-away state.
            this.releaseCaretAway();
          }
        }, 0);
      };
      // Every way out of a selection that is not an edit or a caret move
      // shows the caret again (releaseCaretAway): nothing else would end a
      // landing's caret-away state, and the editor would take keys with no
      // caret, no tint and no hint on screen.
      onWindowBlur = () => {
        this.hideHover();
        if (this.selectedBlocks.length > 0 || this.pendingSelect) {
          this.clearBlockSelection();
          this.releaseCaretAway();
        }
      };
      onActiveLeafChange = () => {
        if (this.selectedBlocks.length > 0 || this.pendingSelect) {
          this.clearBlockSelection();
          this.releaseCaretAway();
        }
      };

      /** True for embedded editors (Live Preview table cells, canvas …):
       *  block UI belongs to the outer document editor only. */
      nested: boolean;

      constructor(view: EditorView) {
        this.view = view;
        this.ownerDocument = view.dom.ownerDocument;
        this.ownerWindow = this.ownerDocument.defaultView ?? window;
        this.nested = !!view.dom.parentElement?.closest(".cm-editor");
        this.clipboard = new BlockClipboard({
          view, operations: plugin.operations,
          identity: () => sourcePathForEditorView(plugin.app.workspace, view),
          selection: () => this.selectedBlocks,
          available: () => plugin.settings.dragHandles && this.selectionScopeIsCurrent(),
          clipboard: (this.ownerWindow as Window & typeof globalThis).navigator.clipboard,
          failed: () => new Notice(t("Could not access the clipboard.")),
        });
        this.fences = cachedFences(view.state.doc);

        this.controls = this.ownerDocument.body.createDiv({
          cls: "nf-block-controls",
        });
        this.controls.style.display = "none";

        this.plus = this.controls.createEl("button", {
          cls: "clickable-icon nf-plus-btn",
          attr: {
            type: "button",
            "aria-label": [
              t("Insert block below"),
              commandChord(plugin.app, "insert-block-below", blockActionChord("insert-block-below")),
              t("Alt-click adds above"),
            ].filter(Boolean).join(" · "),
          },
        });
        setIcon(this.plus, "plus");
        this.plus.addEventListener("mousedown", (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
        });
        this.plus.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!this.hoverBlock) return;
          if (e.altKey) this.insertAbove(this.hoverBlock);
          else this.insertBelow(this.hoverBlock);
        });

        this.handle = this.controls.createEl("button", {
          cls: "clickable-icon nf-drag-handle",
          attr: {
            type: "button",
            "aria-label": t("Drag to move · Click for menu"),
            "data-tooltip-position": "top",
          },
        });
        setIcon(this.handle, "grip-vertical");
        this.handle.addEventListener("mousedown", (e) => this.startDrag(e));
        this.handle.addEventListener("click", (e) => {
          // Pointer clicks are completed by the document-level mouseup
          // handler. A keyboard-generated button click has detail === 0.
          if (e.detail !== 0 || !this.hoverBlock) return;
          e.preventDefault();
          e.stopPropagation();
          this.openMenuFor(
            this.hoverBlock,
            blockMenuAnchor(this.handle.getBoundingClientRect())
          );
        });

        // Notion-style: hovering the text only shows the buttons; the
        // block highlight appears when the pointer reaches the atomic
        // controls group, previewing exactly what a drag/menu will act on.
        this.controls.addEventListener("mouseenter", () => {
          if (this.hoverBlock && !this.dragging) this.showHighlight(this.hoverBlock);
        });
        this.controls.addEventListener("mouseleave", () => this.hideHover());

        this.indicator = this.ownerDocument.body.createDiv({ cls: "nf-drop-indicator" });
        this.indicator.style.display = "none";

        this.colIndicator = this.ownerDocument.body.createDiv({ cls: "nf-col-indicator" });
        this.colIndicator.style.display = "none";

        this.highlight = this.ownerDocument.body.createDiv({ cls: "nf-block-highlight" });
        this.highlight.style.display = "none";

        this.ghost = this.ownerDocument.body.createDiv({ cls: "nf-drag-ghost" });
        this.ghost.style.display = "none";

        this.marquee = this.ownerDocument.body.createDiv({ cls: "nf-block-marquee" });
        this.marquee.style.display = "none";

        this.selectionLayer = this.ownerDocument.body.createDiv({
          cls: "nf-block-selection-layer",
        });

        this.selectionToolbar = this.ownerDocument.body.createDiv({
          cls: "nf-block-selection-toolbar",
          attr: { role: "toolbar", "aria-label": t("Block selection") },
        });
        this.selectionToolbar.style.display = "none";
        this.selectionCount = this.selectionToolbar.createSpan({
          cls: "nf-block-selection-count",
        });
        const formatButton = (icon: string, label: string, run: () => void) => {
          const btn = this.selectionToolbar.createEl("button", {
            cls: "clickable-icon nf-block-selection-format",
            attr: { type: "button", "aria-label": label },
          });
          setIcon(btn, icon);
          btn.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            run();
          });
        };
        // The Scope chords of armSelectionScope, named in the tooltips.
        const withChord = (label: string, key: string) => `${label} · ${chordText(["Mod"], key)}`;
        formatButton("bold", withChord(t("Bold"), "B"), () =>
          this.formatSelectedBlocks({ marker: "**", open: "<b>", close: "</b>" })
        );
        formatButton("italic", withChord(t("Italic"), "I"), () =>
          this.formatSelectedBlocks({ marker: "*", open: "<i>", close: "</i>" })
        );
        formatButton("underline", withChord(t("Underline"), "U"), () =>
          this.formatSelectedBlocks({ open: "<u>", close: "</u>" })
        );
        formatButton("strikethrough", t("Strikethrough"), () =>
          this.formatSelectedBlocks({ marker: "~~", open: "<s>", close: "</s>" })
        );
        formatButton("remove-formatting", t("Clear formatting"), () =>
          this.clearFormattingOnSelectedBlocks()
        );
        // Block color for every selected block that takes one, in one edit.
        const colorButton = this.selectionToolbar.createEl("button", {
          cls: "clickable-icon nf-block-selection-format nf-block-selection-color",
          attr: { type: "button", "aria-label": t("Block color") },
        });
        setIcon(colorButton, "palette");
        colorButton.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.openSelectionColorMenu(colorButton);
        });
        this.selectionToolbar.createSpan({ cls: "nf-block-selection-divider" });
        const turnInto = this.selectionToolbar.createEl("button", {
          cls: "clickable-icon nf-block-selection-action",
          attr: { type: "button", "aria-label": t("Turn into") },
        });
        setIcon(turnInto, "replace");
        turnInto.createSpan({ text: t("Turn into") });
        turnInto.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.openBatchTurnIntoMenu(event as MouseEvent);
        });
        const copySelection = this.selectionToolbar.createEl("button", {
          cls: "clickable-icon nf-block-selection-action",
          attr: { type: "button", "aria-label": t("Copy text") },
        });
        setIcon(copySelection, "clipboard-copy");
        copySelection.createSpan({ text: t("Copy") });
        copySelection.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          void this.copySelectedBlocks(false);
        });
        const deleteSelection = this.selectionToolbar.createEl("button", {
          cls: "clickable-icon nf-block-selection-action nf-block-selection-delete",
          attr: { type: "button", "aria-label": t("Delete block") },
        });
        setIcon(deleteSelection, "trash-2");
        deleteSelection.createSpan({ text: t("Delete") });
        deleteSelection.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.deleteSelectedBlocks();
        });
        // A link to the one selected block, without leaving block mode.
        this.selectionLink = this.selectionToolbar.createEl("button", {
          cls: "clickable-icon nf-block-selection-action nf-block-selection-link",
          attr: { type: "button", "aria-label": t("Copy link") },
        });
        setIcon(this.selectionLink, "link");
        this.selectionLink.style.display = "none";
        this.selectionLink.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (this.selectedBlocks.length !== 1) return;
          copyBlockLink(plugin.app, this.view, this.selectedBlocks[0], this.fences, false);
        });
        // The full block menu, for the one block a selection can be. It
        // ends block mode first, exactly like a click on the handle: the
        // menu's Escape and the selection's Escape must not compete.
        this.selectionMore = this.selectionToolbar.createEl("button", {
          cls: "clickable-icon nf-block-selection-action nf-block-selection-more",
          attr: { type: "button", "aria-label": t("More") },
        });
        setIcon(this.selectionMore, "ellipsis");
        this.selectionMore.style.display = "none";
        this.selectionMore.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          const rect = this.selectionMore.getBoundingClientRect();
          if (this.selectedBlocks.length > 1) {
            this.openSelectionPageMenu({ x: rect.left, y: rect.bottom + 2 });
            return;
          }
          if (this.selectedBlocks.length !== 1) return;
          const block = this.selectedBlocks[0];
          this.clearBlockSelection();
          this.releaseCaretAway();
          this.openMenuFor(block, { x: rect.left, y: rect.bottom + 2 });
        });
        const closeSelection = this.selectionToolbar.createEl("button", {
          cls: "clickable-icon nf-block-selection-close",
          attr: { type: "button", "aria-label": t("Clear block selection") },
        });
        setIcon(closeSelection, "x");
        closeSelection.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.clearBlockSelection();
          this.releaseCaretAway();
        });
        this.selectionToolbar.addEventListener("mousedown", (event) => {
          event.preventDefault();
          event.stopPropagation();
        });

        if (!this.nested) {
          // Capture phase: Obsidian's table widget stops mouse events from
          // bubbling (it runs its own hover controls), so a bubble-phase
          // listener never fires over a rendered table.
          view.scrollDOM.addEventListener("mousemove", this.onMouseMove, true);
          view.scrollDOM.addEventListener("mousedown", this.onEditorMouseDown, true);
          view.scrollDOM.addEventListener("scroll", this.onScroll);
          view.scrollDOM.addEventListener("mouseleave", this.onLeave);
          view.contentDOM.addEventListener("blur", this.onEditorBlur, true);
          this.ownerWindow.addEventListener("blur", this.onWindowBlur);
          this.activeLeafChangeRef = plugin.app.workspace.on(
            "active-leaf-change",
            this.onActiveLeafChange
          );
          this.handleThemeChangeRef = plugin.app.workspace.on("css-change", () => {
            this.handleDistanceCache = null;
            this.hideHover();
          });
        }
      }

      /** Whether this editor turned out to be nested. Obsidian builds a
       *  table cell's editor on a detached element, so the constructor's
       *  check cannot see the table yet; the first event after the editor
       *  is attached can, and retires the block UI for good. */
      checkNested(): boolean {
        if (
          !this.nested &&
          this.view.dom.isConnected &&
          (this.view.dom.parentElement?.closest(".cm-editor") ||
            this.view.dom.closest("td, th, .cm-table-widget"))
        ) {
          this.retireAsNested();
        }
        return this.nested;
      }

      /** Undo what the constructor set up for a top-level editor: the
       *  listeners and every element it added to the body. */
      retireAsNested() {
        this.nested = true;
        // Only its own selection: clearing also drops a body class that
        // the outer editor's selection may be using.
        if (this.selectedBlocks.length > 0 || this.pendingSelect || this.selecting) {
          this.clearBlockSelection();
        }
        this.hideHover();
        if (this.moveFrame != null) {
          this.ownerWindow.cancelAnimationFrame(this.moveFrame);
          this.moveFrame = null;
        }
        if (this.scrollSettleTimer != null) {
          this.ownerWindow.clearTimeout(this.scrollSettleTimer);
          this.scrollSettleTimer = null;
        }
        this.lastMove = null;
        this.lastPointer = null;
        this.view.scrollDOM.removeEventListener("mousemove", this.onMouseMove, true);
        this.view.scrollDOM.removeEventListener("mousedown", this.onEditorMouseDown, true);
        this.view.scrollDOM.removeEventListener("scroll", this.onScroll);
        this.view.scrollDOM.removeEventListener("mouseleave", this.onLeave);
        this.view.contentDOM.removeEventListener("blur", this.onEditorBlur, true);
        this.ownerWindow.removeEventListener("blur", this.onWindowBlur);
        if (this.activeLeafChangeRef) {
          plugin.app.workspace.offref(this.activeLeafChangeRef);
          this.activeLeafChangeRef = null;
        }
        if (this.handleThemeChangeRef) {
          plugin.app.workspace.offref(this.handleThemeChangeRef);
          this.handleThemeChangeRef = null;
        }
        this.ownerDocument.removeEventListener("keydown", this.onKeyDown, true);
        this.disarmSelectionScope();
        this.controls.remove();
        this.indicator.remove();
        this.colIndicator.remove();
        this.highlight.remove();
        this.ghost.remove();
        this.marquee.remove();
        this.selectionLayer.remove();
        this.selectionToolbar.remove();
      }

      /** Empty editor space starts a Notion-style marquee. Holding Alt/Option
       * deliberately opts into it even when the pointer starts over text.
       * "background" starts (empty rows, space below the document, Alt) own
       * the gesture outright; "text" starts (the margins of a row that has
       * text) stay pending until the drag proves vertical intent, so ordinary
       * text selections that begin just past a line's edge remain native. */
      marqueeStartKind(e: MouseEvent): "background" | "text" | null {
        if (e.button !== 0 || !plugin.settings.dragHandles) return null;
        const target = e.target as Element | null;
        if (
          !target ||
          target.closest(
            ".nf-block-controls,.nf-block-selection-toolbar,.nf-block-menu-anchor," +
            "button,input,textarea,select,a,.cm-table-widget,.cm-embed-block"
          )
        ) return null;
        // Code blocks need uninterrupted native text dragging, including
        // selections that begin in indentation or after the last character.
        // A whole code block can still be marquee-selected by starting the
        // gesture outside it and sweeping across its vertical range.
        if (
          target.closest(
            "pre,code,.HyperMD-codeblock,.cm-preview-code-block,.code-block-flair"
          )
        ) return null;
        const editorPos = this.view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (
          editorPos != null &&
          fenceAt(
            this.fences,
            this.view.state.doc.lineAt(editorPos).number
          )
        ) return null;
        if (e.altKey) return "background";
        const line = target.closest<HTMLElement>(".cm-line");
        if (!line) {
          return target === this.view.contentDOM || target === this.view.scrollDOM
            ? "background"
            : null;
        }
        const range = this.ownerDocument.createRange();
        range.selectNodeContents(line);
        const ink = Array.from(range.getClientRects()).filter(
          (rect) => rect.width > 0 && rect.height > 0
        );
        if (ink.length === 0) return "background";
        // Only rects on the pointer's visual row matter: a wrapped line's
        // other rows shouldn't turn its side margins into text.
        const row = ink.filter(
          (rect) => e.clientY >= rect.top - 2 && e.clientY <= rect.bottom + 2
        );
        // The vertical gap between rows (paragraph spacing, wrap leading) is
        // where text selections often begin a hair off-glyph — keep native.
        if (row.length === 0) return null;
        const onInk = row.some(
          (rect) => e.clientX >= rect.left - 3 && e.clientX <= rect.right + 8
        );
        return onInk ? null : "text";
      }

      lineAtSelectionY(y: number, x: number): number {
        const doc = this.view.state.doc;
        const direct = this.posAt(x, y);
        if (direct != null) return doc.lineAt(direct).number;
        const content = this.view.contentDOM.getBoundingClientRect();
        if (y <= content.top) return 1;
        if (y >= content.bottom) return doc.lines;
        try {
          const block = this.view.lineBlockAtHeight(y - this.view.documentTop);
          return doc.lineAt(Math.max(0, Math.min(doc.length, block.from))).number;
        } catch {
          return y < (content.top + content.bottom) / 2 ? 1 : doc.lines;
        }
      }

      handleSelectionStart(e: MouseEvent) {
        if (this.checkNested()) return;
        if (this.dragging || this.pendingDrag) return;
        // Shift+click grows the selection from its anchor to the clicked
        // row, the way it grows a text selection. Capture phase on
        // scrollDOM, so CodeMirror's own shift-extend never sees the click.
        if (
          e.shiftKey &&
          e.button === 0 &&
          this.selectedBlocks.length > 0 &&
          !(e.target as Element | null)?.closest?.(
            ".nf-block-controls, .nf-block-selection-toolbar, .nf-block-menu-anchor, button, input"
          )
        ) {
          const line = this.lineAtSelectionY(e.clientY, e.clientX);
          const anchor = this.selectionAnchorLine ?? this.selectedBlocks[0].startLine;
          this.setBlockSelection(
            blocksInLineSpan(
              this.view.state.doc,
              Math.min(anchor, line),
              Math.max(anchor, line),
              this.fences
            )
          );
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const kind = this.marqueeStartKind(e);
        if (!kind) {
          // A right/middle click opens a menu rather than moving the caret,
          // so the selection it lands on is still what the menu is about.
          if (
            e.button === 0 &&
            this.selectedBlocks.length > 0 &&
            !(e.target as Element | null)?.closest?.(".nf-block-selection-toolbar")
          ) this.clearBlockSelection();
          return;
        }
        // Do not consume mousedown yet. A simple click in the whitespace at
        // the end of a line must still let CodeMirror place its text caret.
        // We only take ownership once pointer movement crosses the marquee
        // threshold in handleSelectionMove.
        this.clearBlockSelection();
        this.pendingSelect = {
          x: e.clientX,
          y: e.clientY,
          line: this.lineAtSelectionY(e.clientY, e.clientX),
          fromText: kind === "text",
        };
        this.ownerDocument.addEventListener("mousemove", this.onSelectMove, true);
        this.ownerDocument.addEventListener("mouseup", this.onSelectUp, true);
        this.ownerDocument.addEventListener("keydown", this.onKeyDown, true);
      }

      handleSelectionMove(e: MouseEvent) {
        const start = this.pendingSelect;
        if (!start) return;
        if (!this.selecting) {
          const dx = e.clientX - start.x;
          const dy = e.clientY - start.y;
          if (start.fromText) {
            // Starting beside text is ambiguous: only a clearly vertical
            // sweep becomes a marquee. A horizontal pull is a text
            // selection — hand the gesture back to CodeMirror for good.
            if (Math.abs(dx) >= Math.abs(dy) && dx * dx + dy * dy >= 64) {
              this.clearBlockSelection();
              return;
            }
            if (Math.abs(dy) < 8 || Math.abs(dy) <= Math.abs(dx)) return;
          } else if (dx * dx + dy * dy < 16) return;
          this.selecting = true;
          this.ownerDocument.body.classList.add("nf-selecting-blocks");
          this.controls.style.display = "none";
          // CodeMirror saw the original mousedown so a native text selection
          // may have started. Once this becomes a block marquee, discard that
          // DOM selection and intercept subsequent movement in capture phase.
          this.ownerDocument.getSelection()?.removeAllRanges();
        }
        e.preventDefault();
        e.stopPropagation();
        const scroll = this.view.scrollDOM.getBoundingClientRect();
        const x = Math.max(scroll.left, Math.min(scroll.right, e.clientX));
        const y = Math.max(scroll.top, Math.min(scroll.bottom, e.clientY));
        const left = Math.min(start.x, x);
        const top = Math.min(start.y, y);
        this.marquee.style.display = "block";
        this.marquee.style.left = `${left}px`;
        this.marquee.style.top = `${top}px`;
        this.marquee.style.width = `${Math.abs(x - start.x)}px`;
        this.marquee.style.height = `${Math.abs(y - start.y)}px`;

        const endLine = this.lineAtSelectionY(y, x);
        this.selectionAnchorLine = start.line;
        this.selectedBlocks = blocksInLineSpan(
          this.view.state.doc,
          start.line,
          endLine,
          this.fences
        );
        this.renderBlockSelection();
      }

      handleSelectionEnd(e: MouseEvent) {
        const didSelect = this.selecting;
        this.ownerDocument.removeEventListener("mousemove", this.onSelectMove, true);
        this.ownerDocument.removeEventListener("mouseup", this.onSelectUp, true);
        this.pendingSelect = null;
        this.selecting = false;
        this.ownerDocument.body.classList.remove("nf-selecting-blocks");
        this.marquee.style.display = "none";
        if (!didSelect || this.selectedBlocks.length === 0) {
          this.clearBlockSelection();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        // A marquee can begin in scroll padding outside contentDOM. Give the
        // resulting block selection a single, unambiguous owning editor.
        this.view.focus();
        this.armSelectionScope();
        this.renderBlockSelection();
      }

      /** Cheap vertical span of a whole block from the height map, used to
       *  discard blocks nowhere near the screen before paying for a rect. */
      blockSpanEstimate(block: BlockRange): { top: number; bottom: number } | null {
        const doc = this.view.state.doc;
        if (block.startLine > doc.lines || block.endLine > doc.lines) return null;
        const first = this.heightMapSpan(doc.line(block.startLine).from);
        if (!first) return null;
        const last = block.endLine === block.startLine
          ? first
          : this.heightMapSpan(doc.line(block.endLine).from);
        return { top: first.top, bottom: last ? last.bottom : first.bottom };
      }

      renderBlockSelection(landed = false) {
        guard(
          "block selection",
          () => this.clearBlockSelection(),
          () => this.renderBlockSelectionUnguarded(landed)
        );
      }

      renderBlockSelectionUnguarded(landed: boolean) {
        if (this.destroyed) return;
        this.passId++;
        this.selectionLayer.empty();
        if (this.selectedBlocks.length === 0) {
          this.selectionToolbar.style.display = "none";
          return;
        }
        if (landed) this.landedUntil = Date.now() + 400;
        let flash = Date.now() < this.landedUntil;
        const content = this.view.contentDOM.getBoundingClientRect();
        // Marks are position:fixed, so nothing keeps them inside the editor
        // on its own — an unclipped one paints over the tab header, the
        // status bar, or the pane next door. Clipping also means a
        // select-all over a long note builds a handful of marks instead of
        // one per block in the whole document.
        const pane = this.view.scrollDOM.getBoundingClientRect();
        let resolved = false;
        let visibleTop = Infinity;
        let visibleBottom = -Infinity;
        const doc0 = this.view.state.doc;
        const lines = doc0.lines;
        const painted: Array<{ block: BlockRange; top: number; bottom: number }> = [];
        for (const block of this.selectedBlocks) {
          // A render deferred to the next frame can land on a document the
          // selection no longer fits; measuring past its end would throw.
          if (block.startLine < 1 || block.endLine > lines) continue;
          const estimate = this.blockSpanEstimate(block);
          const offscreen = estimate &&
            (estimate.bottom < pane.top || estimate.top > pane.bottom);
          const rect = offscreen ? estimate : this.blockRect(block) ?? estimate;
          if (!rect) continue;
          resolved = true;
          const markTop = Math.max(rect.top, pane.top);
          const markBottom = Math.min(rect.bottom, pane.bottom);
          if (markBottom - markTop <= 0) continue;
          visibleTop = Math.min(visibleTop, markTop);
          visibleBottom = Math.max(visibleBottom, markBottom);
          painted.push({ block, top: markTop, bottom: markBottom });
        }
        // One mark per contiguous run of blocks: blocks separated only by
        // blank seam rows read as one selection, with one ring, not a
        // ladder of boxes.
        const blankBetween = painted.slice(1).map((next, i) => {
          for (let n = painted[i].block.endLine + 1; n < next.block.startLine; n++) {
            if (!RE_BLANK.test(doc0.line(n).text.replace(RE_QUOTE_PREFIX, ""))) return false;
          }
          return true;
        });
        for (const group of mergeSelectionRects(painted, blankBetween)) {
          const mark = this.selectionLayer.createDiv({ cls: "nf-multi-block-highlight" });
          if (flash) {
            mark.classList.add("is-landed");
            flash = false;
          }
          mark.style.left = `${content.left - 6}px`;
          mark.style.top = `${group.top + 1}px`;
          mark.style.width = `${content.width + 12}px`;
          // Separate runs are inset by a hair rather than grown: grown ones
          // would overlap where two runs meet and draw that edge twice.
          mark.style.height = `${Math.max(1, group.bottom - group.top - 2)}px`;
        }
        if (!resolved) {
          this.selectionToolbar.style.display = "none";
          return;
        }
        // Seam rows are never selected now, but a selection restored from
        // elsewhere may still hold one; it is not a block to count.
        const doc = this.view.state.doc;
        const n =
          this.selectedBlocks.filter((block) => block.endLine > doc.lines || isSelectableBlock(doc, block)).length ||
          this.selectedBlocks.length;
        this.selectionCount.textContent =
          n === 1 ? t("1 block selected") : t("{n} blocks selected").replace("{n}", String(n));
        this.selectionMore.style.display =
          this.selectedBlocks.length === 1 || this.selectionPageSpan() ? "" : "none";
        this.selectionLink.style.display =
          this.selectedBlocks.length === 1 &&
          blockLinkable(this.view.state.doc, this.selectedBlocks[0], this.fences)
            ? ""
            : "none";
        // A quiet landing and a drag in flight show the marks only.
        if (this.quietSelection || this.dragging) {
          this.selectionToolbar.style.display = "none";
          return;
        }
        this.selectionToolbar.style.display = "flex";
        const toolbarWidth = this.selectionToolbar.offsetWidth || 220;
        const viewportWidth = this.ownerWindow.innerWidth;
        this.selectionToolbar.style.left = `${Math.max(
          8,
          Math.min(viewportWidth - toolbarWidth - 8, content.left + 8)
        )}px`;
        const toolbarHeight = this.selectionToolbar.offsetHeight || 36;
        // Anchor on the part of the selection that is actually on screen:
        // measured from the true first block, a selection running off the
        // top of a long note would park its toolbar above the window.
        const anchorTop = Number.isFinite(visibleTop) ? visibleTop : pane.top;
        const anchorBottom = Number.isFinite(visibleBottom)
          ? visibleBottom
          : pane.top;
        const above = anchorTop - toolbarHeight - 8;
        const placed = above >= pane.top + 4 ? above : anchorBottom + 8;
        this.selectionToolbar.style.top = `${Math.max(
          Math.min(pane.top + 4, this.ownerWindow.innerHeight - toolbarHeight - 4),
          Math.min(placed, pane.bottom - toolbarHeight - 4)
        )}px`;
      }

      clearBlockSelection() {
        if (this.focusCleanupTimer != null) {
          this.ownerWindow.clearTimeout(this.focusCleanupTimer);
          this.focusCleanupTimer = null;
        }
        this.ownerDocument.removeEventListener("mousemove", this.onSelectMove, true);
        this.ownerDocument.removeEventListener("mouseup", this.onSelectUp, true);
        if (!this.dragging && !this.pendingDrag) {
          this.ownerDocument.removeEventListener("keydown", this.onKeyDown, true);
        }
        this.disarmSelectionScope();
        this.pendingSelect = null;
        this.selecting = false;
        this.selectedBlocks = [];
        this.quietSelection = false;
        this.quietFrom = null;
        this.selectionAnchorLine = null;
        this.ownerDocument.body.classList.remove("nf-selecting-blocks");
        this.marquee.style.display = "none";
        this.selectionLayer.empty();
        this.selectionToolbar.style.display = "none";
      }

      /**
       * Walk the block selection one block up or down; `extend` grows it
       * from the anchor instead of moving it.
       *
       * The head is whichever end is not the anchor, so a selection grown
       * downwards shrinks from the bottom when the arrow reverses — the
       * same shape Shift+Arrow has over text.
       */
      stepBlockSelection(dir: 1 | -1, extend: boolean) {
        const doc = this.view.state.doc;
        const fences = cachedFences(doc);
        const first = this.selectedBlocks[0];
        const last = this.selectedBlocks[this.selectedBlocks.length - 1];
        if (!first || !last) return;
        const anchor = this.selectionAnchorLine ?? first.startLine;
        const head = anchor <= first.startLine ? last : first;
        const next = adjacentBlock(doc, head, dir, fences);
        if (!next) return;
        const blocks = extend
          ? blocksInLineSpan(doc, anchor, next.startLine, fences)
          : [next];
        if (blocks.length === 0) return;
        if (!extend) this.selectionAnchorLine = next.startLine;
        this.setBlockSelection(blocks);
        this.scrollBlockIntoView(dir > 0 ? next.endLine : next.startLine);
      }

      /** Keep the block a keyboard step landed on visible without moving
       *  the text caret, which would end the selection. */
      scrollBlockIntoView(lineNo: number) {
        const doc = this.view.state.doc;
        if (lineNo < 1 || lineNo > doc.lines) return;
        this.view.dispatch({
          effects: EditorView.scrollIntoView(doc.line(lineNo).from, {
            y: "nearest",
          }),
        });
      }

      /** Enter: leave block mode with the caret at the end of the selection. */
      editSelectedBlock() {
        const doc = this.view.state.doc;
        const last = this.selectedBlocks[this.selectedBlocks.length - 1];
        if (!last) return;
        // A columns row is rendered whole: its last line's end sits inside
        // the widget, where typing would append to the last column. Resume
        // on a line of its own below the row instead.
        const head = doc.line(Math.min(last.startLine, doc.lines)).text;
        if (
          !last.quotePrefix &&
          quoteDepth(head) === 1 &&
          parseCalloutHeader(head)?.type === COLS_TYPE
        ) {
          const plan = columnExitPlan(doc, Math.min(last.endLine, doc.lines));
          this.clearBlockSelection();
          this.view.dispatch({
            changes: plan.from === plan.to && !plan.insert
              ? undefined
              : { from: plan.from, to: plan.to, insert: plan.insert },
            selection: { anchor: plan.cursor },
            scrollIntoView: true,
            userEvent: "input",
          });
          this.view.focus();
          return;
        }
        const pos = doc.line(Math.min(last.endLine, doc.lines)).to;
        this.clearBlockSelection();
        this.view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
        this.view.focus();
      }

      /** Backspace/Delete with a block selection removes the whole swept
       * span in one edit. */
      deleteSelectedBlocks() {
        const range = blockSelectionRemovalRange(
          this.view.state.doc,
          this.selectedBlocks
        );
        if (!range) return;
        const { from, to } = range;
        this.view.dispatch({
          changes: { from, to },
          selection: { anchor: from },
          userEvent: "delete.block",
        });
        this.clearBlockSelection();
        this.view.focus();
      }

      /** Run an edit that rewrites the selected blocks in place, keeping the
       * selection alive across the transaction it dispatches. */
      asSelfEdit(run: () => void) {
        this.selfEdit++;
        try {
          run();
        } finally {
          this.selfEdit--;
        }
      }

      /** Toolbar formatting: toggle an inline format across every selected
       * block's text content. The selection survives so formats chain. */
      formatSelectedBlocks(markers: BatchFormatMarkers) {
        if (this.selectedBlocks.length === 0) return;
        const result = batchToggleFormatChanges(
          this.view.state.doc,
          this.selectedBlocks,
          markers,
          this.fences
        );
        if (result.changes.length > 0) {
          this.asSelfEdit(() =>
            this.view.dispatch({
              changes: result.changes,
              userEvent: result.removed ? "delete.format.batch" : "input.format.batch",
            })
          );
        }
        if (result.skipped > 0) {
          new Notice(
            result.skipped === 1
              ? t("Skipped 1 structural block.")
              : t("Skipped {n} structural blocks.").replace("{n}", String(result.skipped))
          );
        }
        // Inline wrapping never adds or removes lines, so the line-number
        // based selection stays valid; only the on-screen rects moved.
        this.scheduleSelectionRender();
      }

      /** The Color button's menu: Text color and Background color for
       *  every selected block that takes that kind (headings, code, tables
       *  and containers are skipped), a value checked only when all of
       *  them share it; one edit colours them all. */
      openSelectionColorMenu(button: HTMLElement) {
        const doc = this.view.state.doc;
        const targets = this.selectedBlocks
          .map((block) => ({ block, target: blockColorTarget(doc, block, this.fences) }))
          .filter(({ target }) => target.text || target.background);
        if (targets.length === 0) {
          new Notice(t("Nothing to color in this block"));
          return;
        }
        const shared = (kind: "text" | "bg") => {
          const values = targets
            .filter(({ target }) => (kind === "text" ? target.text : target.background))
            .map(({ block }) => blockColorValues(doc, block)[kind]);
          return values.length > 0 && values.every((value) => value === values[0]) ? values[0] : null;
        };
        const menu = trackMenu(tagBlockMenu(new Menu()).setUseNativeMenu(false));
        addBlockColorItems(
          menu,
          { text: shared("text"), bg: shared("bg") },
          {
            text: targets.some(({ target }) => target.text),
            background: targets.some(({ target }) => target.background),
          },
          (kind: "text" | "bg", color: import("./color").BlockHue) => {
            const now = this.view.state.doc;
            const fences = cachedFences(now);
            const changes: { from: number; to: number; insert: string }[] = [];
            for (const { block } of targets) changes.push(...(blockColorChanges(now, block, fences, kind, color) ?? []));
            // Blocks never share a row, but a nested pick could: keep the
            // first edit of any overlap, in document order.
            changes.sort((a, b) => a.from - b.from || a.to - b.to);
            const kept = changes.filter((change, i) => i === 0 || change.from >= changes[i - 1].to);
            if (kept.length === 0) return;
            this.asSelfEdit(() => this.view.dispatch({ changes: kept, userEvent: "input.block-color" }));
            this.scheduleSelectionRender();
          },
          plugin.settings.marathonFactionColors
        );
        const rect = button.getBoundingClientRect();
        menu.showAtPosition({ x: rect.left, y: rect.bottom + 2 }, this.ownerDocument);
      }

      /** Several selected blocks in one run (blank rows between them at
       *  most), as the span Move to… and Turn into page act on; null
       *  when the selection is scattered or offers neither. */
      selectionPageSpan(): BlockRange | null {
        if (this.selectedBlocks.length < 2) return null;
        const span = contiguousBlockSpan(this.view.state.doc, this.selectedBlocks);
        if (!span || inColumnEditor(this.view)) return null;
        const doc = this.view.state.doc;
        return noteComposerEnabled(plugin.app) && !span.quotePrefix
          ? span
          : turnIntoPagePlan(doc, span, this.fences)
            ? span
            : null;
      }

      /** More, for a run of blocks: Move to… and Turn into page for the
       *  whole run (the page is named after its first block). */
      openSelectionPageMenu(at: { x: number; y: number }) {
        const span = this.selectionPageSpan();
        if (!span) return;
        const menu = trackMenu(tagBlockMenu(new Menu()).setUseNativeMenu(false));
        // Both act on the note itself: block mode ends first, as the one-
        // block More does.
        this.clearBlockSelection();
        if (!addPageActionItems(menu, plugin.app, this.view, span, this.fences, plugin.operations)) return;
        menu.showAtPosition(at, this.ownerDocument);
      }

      /** Clear-formatting reuses the selection-driven stripper: point the
       * editor selection at each block's span, strip, then park the caret. */
      clearFormattingOnSelectedBlocks() {
        if (this.selectedBlocks.length === 0) return;
        const doc = this.view.state.doc;
        const home = doc.line(this.selectedBlocks[0].startLine).from;
        this.view.dispatch({
          selection: EditorSelection.create(
            this.selectedBlocks.map((block) =>
              EditorSelection.range(
                doc.line(block.startLine).from,
                doc.line(block.endLine).to
              )
            )
          ),
        });
        this.asSelfEdit(() => clearInlineFormatting(this.view));
        this.view.dispatch({ selection: { anchor: home } });
        this.scheduleSelectionRender();
      }

      armSelectionScope() {
        if (this.keyScope || !this.selectionScopeIsCurrent()) return;
        const scope = new Scope(plugin.app.scope);
        scope.register(["Mod"], "D", () => {
          return this.runSelectionScopeCommand(() => this.duplicateSelectedBlocks());
        });
        scope.register(["Mod"], "A", () => {
          return this.runSelectionScopeCommand(() => this.selectAllBlocks());
        });
        scope.register(["Mod"], "B", () => {
          return this.runSelectionScopeCommand(() => {
            this.formatSelectedBlocks({ marker: "**", open: "<b>", close: "</b>" });
          });
        });
        scope.register(["Mod"], "I", () => {
          return this.runSelectionScopeCommand(() => {
            this.formatSelectedBlocks({ marker: "*", open: "<i>", close: "</i>" });
          });
        });
        scope.register(["Mod"], "U", () => {
          return this.runSelectionScopeCommand(() =>
            this.formatSelectedBlocks({ open: "<u>", close: "</u>" })
          );
        });
        // The block-mode twins of the editor's own block chords: the same
        // keys, acting on the whole selection instead of the caret's block.
        scope.register(["Alt"], "ArrowUp", () => {
          return this.runSelectionScopeCommand(() => this.moveSelectedBlocks(-1));
        });
        scope.register(["Alt"], "ArrowDown", () => {
          return this.runSelectionScopeCommand(() => this.moveSelectedBlocks(1));
        });
        for (const entry of TURN_INTO) {
          if (!entry.digit) continue;
          scope.register(TURN_INTO_MODIFIERS, entry.digit, () => {
            return this.runSelectionScopeCommand(() =>
              this.turnSelectedBlocksInto(entry.prefix, true)
            );
          });
        }
        for (const entry of WRAP_INTO) {
          if (!entry.key) continue;
          scope.register(TURN_INTO_MODIFIERS, entry.key, () => {
            return this.runSelectionScopeCommand(() =>
              this.wrapSelectedBlocksInto(entry.kind)
            );
          });
        }
        scope.register(["Mod"], "Enter", () => {
          return this.runSelectionScopeCommand(() => this.toggleSelectedTasks());
        });
        const { below, above } = BLOCK_MODE_INSERT_CHORDS;
        scope.register(below.modifiers, below.key, () => {
          return this.runSelectionScopeCommand(() => {
            const last = this.selectedBlocks[this.selectedBlocks.length - 1];
            if (last) insertBlockBelow(this.view, last, plugin.settings.slashCommands);
          });
        });
        scope.register(above.modifiers, above.key, () => {
          return this.runSelectionScopeCommand(() => {
            const first = this.selectedBlocks[0];
            if (first) insertBlockAbove(this.view, first, plugin.settings.slashCommands);
          });
        });
        this.keyScope = scope;
        plugin.app.keymap.pushScope(scope);
      }

      selectionScopeIsCurrent(): boolean {
        return blockSelectionScopeIsCurrent(
          this.view.state.doc,
          this.selectedBlocks,
          this.view.hasFocus,
          this.view.dom.isConnected
        );
      }

      /** Return false only when this scope legitimately owns the shortcut;
       * inactive stale scopes stand down so the newly focused UI can handle it. */
      runSelectionScopeCommand(run: () => void): boolean {
        if (!this.selectionScopeIsCurrent()) {
          this.clearBlockSelection();
          return true;
        }
        if (this.selecting || this.dragging || this.pendingDrag) return false;
        this.leaveQuiet();
        run();
        return false;
      }

      disarmSelectionScope() {
        if (!this.keyScope) return;
        plugin.app.keymap.popScope(this.keyScope);
        this.keyScope = null;
      }

      /** Document span of the selection: first block's first line through
       * the last block's last line (blank lines between blocks included,
       * matching what the marquee visibly swept). */
      selectedSpan(): { from: number; to: number; text: string } | null {
        if (this.selectedBlocks.length === 0) return null;
        const doc = this.view.state.doc;
        const from = doc.line(this.selectedBlocks[0].startLine).from;
        const to = doc.line(
          this.selectedBlocks[this.selectedBlocks.length - 1].endLine
        ).to;
        return { from, to, text: doc.sliceString(from, to) };
      }

      /** Programmatic selection (duplicate result, select-all) re-arms the
       * key handler that a marquee gesture normally attaches. `quiet`: a
       * landing, shown without the selection toolbar (see quietSelection). */
      setBlockSelection(blocks: BlockRange[], opts?: { quiet?: boolean }) {
        if (blocks.length === 0) {
          this.clearBlockSelection();
          return;
        }
        this.selectedBlocks = blocks;
        this.quietSelection = !!opts?.quiet;
        this.quietFrom = this.quietSelection && this.pointer ? { ...this.pointer } : null;
        this.quietArmed = false;
        if (!this.selectionScopeIsCurrent()) {
          this.clearBlockSelection();
          return;
        }
        this.ownerDocument.addEventListener("keydown", this.onKeyDown, true);
        this.armSelectionScope();
        this.scheduleSelectionRender();
      }

      /** Cmd/Ctrl+C and +X. The selection survives a plain copy so a
       * follow-up paste can still replace it, Notion-style. */
      async copySelectedBlocks(cut: boolean) {
        const span = this.selectedSpan();
        if (!span) return;
        const count = this.selectedBlocks.length;
        await this.clipboard.copy(span.text, () => {
          if (cut) this.deleteSelectedBlocks();
          else {
            new Notice(
              count === 1 ? t("Copied 1 block.") : t("Copied {n} blocks.").replace("{n}", String(count))
            );
          }
        });
      }

      /** Paste commits only to the selection that requested the clipboard. */
      async pasteOverSelectedBlocks() {
        await this.clipboard.paste((clip) => {
          const span = this.selectedSpan();
          if (!span) return;
          const insert = blockSelectionPasteInsert(this.view.state.doc, this.selectedBlocks, clip);
          this.view.dispatch({
            changes: { from: span.from, to: span.to, insert },
            selection: { anchor: span.from + insert.length },
            userEvent: "input.paste",
          });
          this.clearBlockSelection();
          this.view.focus();
        });
      }

      /** Cmd/Ctrl+D inserts a copy below and selects it, ready to move. */
      duplicateSelectedBlocks() {
        const span = this.selectedSpan();
        if (!span) return;
        const doc = this.view.state.doc;
        const first = this.selectedBlocks[0];
        const lastLine =
          this.selectedBlocks[this.selectedBlocks.length - 1].endLine;
        const lines = span.text.split("\n");
        // Blocks of one level: the copy lands one seam below, the way the
        // menu's Duplicate places it.
        if (this.selectedBlocks.every((b) => b.quotePrefix === first.quotePrefix)) {
          const copy = duplicateBlockChange(doc, {
            startLine: first.startLine,
            endLine: lastLine,
            quotePrefix: first.quotePrefix,
          });
          this.view.dispatch({
            changes: { from: copy.from, insert: copy.insert },
            userEvent: "input.duplicate",
          });
          this.setBlockSelection(
            blocksInLineSpan(
              this.view.state.doc,
              copy.copyLine,
              copy.copyLine + lines.length - 1,
              this.fences
            )
          );
          return;
        }
        const separator = needsProtectedSeam(lines[lines.length - 1], lines[0])
          ? "\n\n"
          : "\n";
        const nextText =
          lastLine < doc.lines ? doc.line(lastLine + 1).text : "";
        const suffix = needsProtectedSeam(lines[lines.length - 1], nextText)
          ? "\n"
          : "";
        this.view.dispatch({
          changes: { from: span.to, insert: separator + span.text + suffix },
          userEvent: "input.duplicate",
        });
        const startLine = lastLine + (separator === "\n\n" ? 2 : 1);
        this.setBlockSelection(
          blocksInLineSpan(
            this.view.state.doc,
            startLine,
            startLine + lines.length - 1,
            this.fences
          )
        );
      }

      /** Cmd/Ctrl+A grows an existing block selection to the whole note. */
      selectAllBlocks() {
        const doc = this.view.state.doc;
        this.setBlockSelection(
          blocksInLineSpan(doc, 1, doc.lines, this.fences)
        );
      }

      /** Alt+Up/Down: move the whole selection past its neighbour as one
       *  unit, in one transaction, and keep it selected where it lands. */
      moveSelectedBlocks(dir: -1 | 1) {
        const blocks = this.selectedBlocks;
        const first = blocks[0];
        const last = blocks[blocks.length - 1];
        if (!first || !last) return;
        if (!blocks.every((block) => block.quotePrefix === first.quotePrefix)) {
          new Notice(t("Select blocks at the same level to move them"));
          return;
        }
        const doc = this.view.state.doc;
        const fences = cachedFences(doc);
        const outer: BlockRange = {
          startLine: first.startLine,
          endLine: last.endLine,
          quotePrefix: first.quotePrefix,
        };
        let target: number | null;
        if (dir < 0) {
          target = findPrevBlockStart(doc, fences, outer);
        } else {
          const next = findNextBlock(doc, fences, outer);
          target = next ? next.endLine + 1 : null;
        }
        if (target == null) return;
        const spanLines = outer.endLine - outer.startLine + 1;
        let landed: number | null = null;
        this.asSelfEdit(() => {
          landed = moveBlock(
            this.view,
            outer,
            target,
            fences,
            undefined,
            vaultIndentUnit(plugin.app),
            outer.quotePrefix
          );
        });
        if (landed == null) return;
        this.landSelection(landed, spanLines, Boolean(outer.quotePrefix));
      }

      /** Select the block(s) that just landed after a drop, duplicate or
       *  keyboard move: caret on the first row, kept on screen, with a
       *  landing flash so the eye finds where the block went. */
      landSelection(landed: number, spanLines: number, inside = false) {
        const doc = this.view.state.doc;
        if (landed < 1 || landed > doc.lines) return;
        // setBlockSelection stands down without focus; a drop ends on the
        // document, a keyboard move may have left it on a widget.
        this.view.focus();
        // A block Live Preview draws as one widget (a columns row, a
        // Callout, a table, an embed) is selected whole, and the caret stays
        // OUT of it: a caret inside would tear the widget open into raw
        // source, and the tint would cover rows the editor no longer shows.
        // The caret waits right beside the box (the end of the row above,
        // else the start of the row below) wherever it was: left elsewhere,
        // hidden while the box is selected, a letter typed at once would
        // land at that invisible spot, far from the block just moved.
        const container = widgetContainerFor(doc, landed, spanLines, inside, cachedFences(doc));
        if (container) {
          const cFrom = doc.line(container.startLine).from;
          const cTo = doc.line(container.endLine).to;
          const head = this.view.state.selection.main.head;
          const anchor = container.startLine > 1
            ? doc.line(container.startLine - 1).to
            : container.endLine < doc.lines
              ? doc.line(container.endLine + 1).from
              : head;
          this.view.dispatch({
            selection: { anchor },
            effects: [
              EditorView.scrollIntoView(cFrom, { y: "nearest" }),
              blockCaretAwayEffect.of(anchor < cFrom || anchor > cTo),
            ],
          });
          this.selectionAnchorLine = container.startLine;
          this.setBlockSelection([container], { quiet: true });
          if (this.selectedBlocks.length === 0) this.releaseCaretAway();
          else this.renderBlockSelection(true);
          return;
        }
        const from = doc.line(landed).from;
        this.view.dispatch({
          selection: { anchor: from },
          effects: EditorView.scrollIntoView(from, { y: "nearest" }),
        });
        this.selectionAnchorLine = landed;
        // A landing inside a Callout or columns container must select the
        // row that landed, not the whole box the ">" markers belong to.
        this.setBlockSelection(
          landedBlocks(doc, landed, spanLines, inside, cachedFences(doc)),
          { quiet: true }
        );
        this.renderBlockSelection(true);
      }

      /** End a quiet landing: the toolbar comes back with the next render. */
      leaveQuiet() {
        if (!this.quietSelection) return;
        this.quietSelection = false;
        this.quietFrom = null;
        this.scheduleSelectionRender();
      }

      /** Pointer moves during a quiet landing: coming onto the selected
       *  blocks (by height, so the handle's column counts too) ends it. */
      quietPointerMove(e: MouseEvent) {
        let inside = false;
        for (const mark of Array.from(this.selectionLayer.children)) {
          const rect = mark.getBoundingClientRect();
          if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
            inside = true;
            break;
          }
        }
        if (!inside) {
          this.quietArmed = true;
          return;
        }
        const from = this.quietFrom;
        const moved = !from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 16;
        if (this.quietArmed || moved) this.leaveQuiet();
      }

      /** Retype every selected block in one transaction. The chords keep
       *  the selection (a prefix swap never adds rows); the toolbar menu
       *  ends block mode the way it always has. */
      turnSelectedBlocksInto(prefix: string, keepSelection: boolean) {
        if (this.selectedBlocks.length === 0) return;
        const result = batchTurnIntoChanges(
          this.view.state.doc,
          this.selectedBlocks,
          prefix,
          this.fences
        );
        if (result.changes.length > 0) {
          const dispatch = () =>
            this.view.dispatch({
              changes: result.changes,
              userEvent: "input.turninto.batch",
            });
          if (keepSelection) this.asSelfEdit(dispatch);
          else dispatch();
        }
        if (result.skipped > 0) {
          new Notice(
            result.skipped === 1
              ? t("Skipped 1 structural block.")
              : t("Skipped {n} structural blocks.").replace("{n}", String(result.skipped))
          );
        }
        if (!keepSelection) this.clearBlockSelection();
      }

      /** Wrap every selected block into a Callout / toggle / code block in
       *  one transaction, then re-select the wrapped result. */
      wrapSelectedBlocksInto(kind: BlockWrapKind) {
        if (kind === "toggle" && !plugin.settings.toggleBlocks) return;
        const blocks = this.selectedBlocks;
        if (blocks.length === 0) return;
        const doc = this.view.state.doc;
        const result = batchWrapIntoChanges(doc, blocks, kind, this.fences);
        if (result.skipped > 0) {
          new Notice(
            result.skipped === 1
              ? t("Skipped 1 structural block.")
              : t("Skipped {n} structural blocks.").replace("{n}", String(result.skipped))
          );
        }
        if (result.changes.length === 0) return;
        const firstFrom = doc.line(blocks[0].startLine).from;
        const lastTo = doc.line(blocks[blocks.length - 1].endLine).to;
        const tr = this.view.state.update({
          changes: result.changes,
          userEvent: `input.${kind}.batch`,
        });
        this.view.dispatch(tr);
        // The wrappers added rows, so the selection was cleared; find the
        // span again through the change map, minus the seam rows a wrap
        // may have sealed in around it.
        const after = this.view.state.doc;
        let startLine = after.lineAt(tr.changes.mapPos(firstFrom, -1)).number;
        let endLine = after.lineAt(tr.changes.mapPos(lastTo, 1)).number;
        if (startLine < endLine && RE_BLANK.test(after.line(startLine).text)) startLine++;
        if (endLine > startLine && RE_BLANK.test(after.line(endLine).text)) endLine--;
        this.selectionAnchorLine = startLine;
        this.setBlockSelection(
          blocksInLineSpan(after, startLine, endLine, cachedFences(after))
        );
      }

      /** Mod+Enter: tick or untick every selected block. */
      toggleSelectedTasks() {
        const changes = toggleTaskLines(this.view.state.doc, this.selectedBlocks);
        if (changes.length === 0) {
          // The chord is swallowed by the Scope either way; say why.
          new Notice(t("No block in the selection can take a to-do box"));
          return;
        }
        // Boxes never add rows, so the selection survives the edit.
        this.asSelfEdit(() =>
          this.view.dispatch({ changes, userEvent: "input.task.batch" })
        );
      }

      /** Tab / Shift+Tab: step every selected block one level. Bottom-up,
       *  so a seam row sealed in beside a lower block never shifts the
       *  rows of the blocks still to be stepped. */
      indentSelectedBlocks(dir: -1 | 1, repeat = false) {
        const blocks = this.selectedBlocks.slice();
        const first = blocks[0];
        const last = blocks[blocks.length - 1];
        if (!first || !last) return;
        const before = this.view.state.doc;
        const fences = cachedFences(before);
        const unit = vaultIndentUnit(plugin.app);
        const firstBlank = RE_BLANK.test(before.line(first.startLine).text);
        const lastBlank = RE_BLANK.test(before.line(last.endLine).text);
        // Every block's change is built against the same starting
        // document: the blocks are disjoint and each step reads only its
        // own rows and neighbours, so the answers match what stepping them
        // one at a time bottom-up would give — but they land as ONE
        // transaction, so one Cmd+Z restores the whole selection.
        const changes: InPlaceChange[] = [];
        let skipped = 0;
        for (const block of blocks) {
          if (isBlankBlock(before, block)) continue;
          const change = indentBlockChange(before, block, dir, fences, unit);
          if (change) changes.push(change);
          else skipped++;
        }
        const moved = changes.length;
        // A selection with nowhere to go stays silent, like the caret's
        // Tab does; a held key would otherwise stack a notice per repeat.
        if (skipped > 0 && moved > 0 && !repeat) {
          new Notice(
            skipped === 1
              ? t("Skipped 1 block with no level to move to.")
              : t("Skipped {n} blocks with no level to move to.").replace("{n}", String(skipped))
          );
        }
        if (moved === 0) return;
        const tr = this.view.state.update({
          changes: changes.map(({ from, to, insert }) => ({ from, to, insert })),
          userEvent: "move.block.batch",
        });
        this.asSelfEdit(() => this.view.dispatch(tr));
        // Re-select through the change set: the span's ends map to where
        // the stepped rows now sit, minus a seam a step sealed in at
        // either end.
        const doc = this.view.state.doc;
        let startLine = doc.lineAt(
          tr.changes.mapPos(before.line(first.startLine).from)
        ).number;
        let endLine = Math.max(
          startLine,
          doc.lineAt(tr.changes.mapPos(before.line(last.endLine).to, 1)).number
        );
        if (
          !firstBlank && startLine < endLine && RE_BLANK.test(doc.line(startLine).text)
        ) startLine++;
        if (
          !lastBlank && endLine > startLine && RE_BLANK.test(doc.line(endLine).text)
        ) endLine--;
        this.selectionAnchorLine = startLine;
        this.setBlockSelection(
          blocksInLineSpan(doc, startLine, endLine, cachedFences(doc))
        );
      }

      openBatchTurnIntoMenu(evt: MouseEvent) {
        if (this.selectedBlocks.length === 0) return;
        const menuHost = this.ownerDocument.body.createDiv({ cls: "nf-block-menu-anchor" });
        const menu = trackMenu(
          tagBlockMenu(new Menu()).setUseNativeMenu(false).setParentElement(menuHost),
          () => menuHost.remove()
        );
        // The type is checked only when every selected block shares it;
        // a mixed selection has no current type to show.
        const doc = this.view.state.doc;
        const types = new Set(this.selectedBlocks.map((block) => {
          const type = blockTypeAt(doc, block);
          return type === "toggle" && !plugin.settings.toggleBlocks ? "callout" : type;
        }));
        const current = types.size === 1 ? [...types][0] : null;
        addTurnIntoSection(menu, this.ownerDocument, plugin.app, {
          current,
          turnable: true,
          wraps: WRAP_INTO.map((entry: { kind: BlockWrapKind }) => entry.kind).filter(
            (kind: BlockWrapKind) => kind !== "toggle" || plugin.settings.toggleBlocks
          ),
          inline: true,
          onTurn: (entry: { prefix: string }) => this.turnSelectedBlocksInto(entry.prefix, false),
          onWrap: (kind: BlockWrapKind) => this.wrapSelectedBlocksInto(kind),
        });
        menu.showAtMouseEvent(evt);
      }

      /** The whole block selection as one range when `lineNo` is inside
       *  it and its blocks share one level; null otherwise. Hovering or
       *  grabbing any selected row then means the selection as a unit. */
      selectedSpanAt(lineNo: number): BlockRange | null {
        const blocks = this.selectedBlocks;
        if (blocks.length < 2) return null;
        const first = blocks[0];
        const last = blocks[blocks.length - 1];
        if (lineNo < first.startLine || lineNo > last.endLine) return null;
        if (!blocks.every((block) => block.quotePrefix === first.quotePrefix)) {
          return null;
        }
        return {
          startLine: first.startLine,
          endLine: last.endLine,
          quotePrefix: first.quotePrefix,
          kind: "span",
        };
      }

      /** Real visual rows for source text inside a pre-wrap widget. A source
       * line can wrap to several screen rows, so dividing total height by
       * line count sends hover/drag to the wrong Markdown line. */
      sourceRows(
        source: HTMLElement,
        count: number
      ): Array<{ top: number; bottom: number; firstVisual?: { top: number; bottom: number } }> | null {
        return sourceTextRows(source, count, this.view.defaultLineHeight);
      }

      /** Source span and row geometry represented by an embed widget. */
      widgetInfo(widget: HTMLElement): {
        from: number;
        to: number;
        startLine: number;
        endLine: number;
        rect: DOMRect;
        sourceRows: Array<{ top: number; bottom: number; firstVisual?: { top: number; bottom: number } }> | null;
      } | null {
        try {
          const mapped = this.view.posAtDOM(widget, 0);
          const block = this.view.lineBlockAt(mapped);
          const doc = this.view.state.doc;
          const from = block.from;
          const to = Math.max(from, Math.min(doc.length, block.to));
          const startLine = doc.lineAt(from).number;
          const endLine = doc.lineAt(Math.max(from, to > from ? to - 1 : to)).number;
          // Only an unrendered Callout widget exposes source rows matching
          // its full Markdown span. A rendered code widget also contains
          // <pre><code>, but omits its fence rows, so it must use the widget
          // geometry rather than being mistaken for a source editor.
          const renderedWidget = !!widget.querySelector(".callout") ||
            widget.classList.contains("cm-preview-code-block");
          const source = renderedWidget
            ? null
            : widget.querySelector<HTMLElement>("pre code") ??
              widget.querySelector<HTMLElement>("pre");
          const rows = Math.max(1, endLine - startLine + 1);
          return {
            from,
            to,
            startLine,
            endLine,
            rect: widget.getBoundingClientRect(),
            sourceRows: source ? this.sourceRows(source, rows) : null,
          };
        } catch {
          return null;
        }
      }

      /** The top-level widgets of the current pass. Their geometry is
       *  measured lazily and remembered for the rest of the pass, so the
       *  several lookups one hover or drop-target pass makes (source row,
       *  whole widget, Callout row, block rect) walk the DOM once. */
      widgetEntries(): NonNullable<DragHandleView["widgetScan"]>["entries"] {
        const doc = this.view.state.doc;
        const scrollTop = this.view.scrollDOM.scrollTop;
        const scan = this.widgetScan;
        if (
          scan &&
          scan.doc === doc &&
          scan.scrollTop === scrollTop &&
          scan.passId === this.passId
        ) return scan.entries;
        const entries = Array.from(
          this.view.contentDOM.querySelectorAll<HTMLElement>(":scope > .cm-embed-block"),
          (element) => ({ element, info: undefined })
        );
        this.widgetScan = { doc, scrollTop, passId: this.passId, entries };
        return entries;
      }

      widgetForPos(pos: number): { element: HTMLElement; info: NonNullable<ReturnType<DragHandleView["widgetInfo"]>> } | null {
        const doc = this.view.state.doc;
        for (const entry of this.widgetEntries()) {
          if (entry.info === undefined) entry.info = this.widgetInfo(entry.element);
          const info = entry.info;
          const sourceEnd = info ? doc.line(info.endLine).to : -1;
          if (
            info &&
            isWidgetSourcePosition(pos, info.from, sourceEnd)
          ) return { element: entry.element, info };
        }
        return null;
      }

      /**
       * Match a rendered Callout's DOM back onto the source rows it came
       * from, so a paragraph or list item inside the rendered box can be
       * pointed at, highlighted and dragged exactly like a bare source row.
       * The two orders are the same order — Markdown renders in document
       * order — so a straight zip is enough, with one wrinkle: a run of
       * list items renders as ONE <ul>, whose <li> children are the items.
       * Anything the zip cannot account for (a columns row with its
       * resizers, a plugin that injects markup) returns null and leaves the
       * whole Callout as the grabbable block.
       */
      calloutRows(widget: HTMLElement, info: { startLine: number; endLine: number }): CalloutDomRow<HTMLElement>[] | null {
        const doc = this.view.state.doc;
        const root = renderedCalloutRoot(widget);
        if (!root || info.endLine > doc.lines) return null;
        const collapsed = root.classList.contains("is-collapsed");
        const cached = this.calloutRowCache.get(widget);
        if (cached?.doc === doc && cached.root === root && cached.collapsed === collapsed &&
            cached.rows.every(({ element }) => root.contains(element))) return cached.rows;
        const rows = calloutRowsFromDom(root, info, doc, this.fences);
        if (rows) this.calloutRowCache.set(widget, { doc, root, collapsed, rows });
        else this.calloutRowCache.delete(widget);
        return rows;
      }

      calloutRowRects(row: CalloutDomRow<HTMLElement>): DOMRect[] {
        if (!row.textOffsets) return [row.element.getBoundingClientRect()];
        const { from, to } = row.textOffsets;
        const owner = row.element.ownerDocument;
        const walker = owner.createTreeWalker(row.element, 4 /* SHOW_TEXT */);
        const range = owner.createRange();
        let offset = 0;
        let started = false;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const end = offset + (node.textContent?.length ?? 0);
          if (!started && from < end) { range.setStart(node, from - offset); started = true; }
          if (started && to <= end) {
            range.setEnd(node, to - offset);
            return Array.from(range.getClientRects()).filter((rect) => rect.height > 0 && rect.width > 0);
          }
          offset = end;
        }
        return [];
      }

      /** Rendered Callout row covering `lineNo`, smallest block first. */
      calloutRowFor(
        lineNo: number
      ): CalloutDomRow<HTMLElement> | null {
        const doc = this.view.state.doc;
        if (lineNo < 1 || lineNo > doc.lines) return null;
        // Only a quote can be inside a rendered Callout; skipping the rest
        // keeps this off the hot path of every hover and drag frame.
        if (!RE_QUOTE.test(doc.line(lineNo).text)) return null;
        const found = this.widgetForPos(doc.line(lineNo).from);
        if (!found) return null;
        const rows = this.calloutRows(found.element, found.info);
        if (!rows) return null;
        let best: CalloutDomRow<HTMLElement> | null = null;
        for (const row of rows) {
          if (lineNo < row.block.startLine || lineNo > row.block.endLine) continue;
          const span = row.block.endLine - row.block.startLine;
          if (!best || span < best.block.endLine - best.block.startLine) best = row;
        }
        return best;
      }

      sourceRowRect(pos: number): { top: number; bottom: number; firstVisual?: { top: number; bottom: number } } | null {
        const found = this.widgetForPos(pos);
        if (!found?.info.sourceRows) return null;
        const doc = this.view.state.doc;
        const line = doc.lineAt(Math.min(pos, doc.length)).number;
        const row = Math.max(
          0,
          Math.min(found.info.endLine - found.info.startLine, line - found.info.startLine)
        );
        return found.info.sourceRows[row] ?? null;
      }

      /** Resolve the theme's visual list step to real pixels. */
      listIndentPx(): number {
        if (this.listIndentCache != null) return this.listIndentCache;
        const probe = this.view.dom.ownerDocument.createElement("span");
        probe.style.cssText =
          "position:absolute;display:block;visibility:hidden;pointer-events:none;" +
          "box-sizing:content-box;margin:0;padding:0;border:0;height:0;" +
          "width:var(--list-indent);";
        this.view.contentDOM.appendChild(probe);
        const width = probe.getBoundingClientRect().width;
        probe.remove();
        this.listIndentCache =
          width > 0 ? width : Math.max(24, this.view.defaultCharacterWidth * 4);
        return this.listIndentCache;
      }

      blockVisualOffset(block: BlockRange): number {
        return (
          listNestingDepth(this.view.state.doc, block.startLine, this.fences) *
          this.listIndentPx()
        );
      }

      blockImageRect(line: { text: string; number: number }, block: BlockRange, root: Element | null | undefined): DOMRect | null {
        const text = splitQuoteMarkers(line.text, quotePrefixDepth(block.quotePrefix)).rest;
        if (!root || fenceAt(this.fences, line.number) || !isImageBlockLine(text)) return null;
        const images = root.matches("img") ? [root] : Array.from(root.querySelectorAll("img:not(.cm-widgetBuffer)"));
        for (const image of images) {
          if (image.closest(".markdown-embed")) continue;
          const rect = image.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) return rect;
        }
        return null;
      }

      /** Position at (x, y). Over a rendered widget (table, callout) the
       *  caret-based lookup does NOT fail — it snaps to the nearest text
       *  line, i.e. the line ABOVE the widget (contenteditable=false), so
       *  the hover would target the wrong block. Whenever the pointer is
       *  actually over an embed block, resolve through layout geometry
       *  instead; the caret lookup only serves real text. */
      posAt(x: number, y: number, el: Element | null = this.view.dom.ownerDocument.elementFromPoint(x, y)): number | null {
        const { contentDOM, state: { doc } } = this.view;
        const imageRow = el?.closest<HTMLElement>(".cm-line");
        // Caret hit testing may snap past the hidden fence to a different
        // row. Resolve its visible stand-in directly, including the gutter
        // beside it where the pointer travels towards the handle.
        const foldedCaption = imageRow?.classList.contains("nf-caption-line-collapsed")
          ? imageRow
          : !imageRow && x < contentDOM.getBoundingClientRect().left
            ? Array.from(contentDOM.querySelectorAll<HTMLElement>(":scope > .cm-line.nf-caption-line-collapsed"))
              .find((row) => { const rect = row.getBoundingClientRect(); return rect.height > 0 && y >= rect.top && y <= rect.bottom; }) ?? null
            : null;
        if (foldedCaption?.parentElement === contentDOM) {
          try { return doc.lineAt(this.view.posAtDOM(foldedCaption, 0)).from; } catch { /* DOM changed */ }
        }
        if (imageRow?.parentElement === contentDOM && el?.closest("img, .image-embed, .external-embed, .image-resize-corner")) {
          try {
            const line = doc.lineAt(this.view.posAtDOM(imageRow, 0));
            if (isImageBlockLine(line.text.slice(structuralContentPrefix(line.text).length)) && !fenceAt(this.fences, line.number)) return line.from;
          } catch { /* DOM changed */ }
        }
        let widget = el?.closest<HTMLElement>(".cm-embed-block") ?? null;
        while (widget && widget.parentElement !== contentDOM) widget = widget.parentElement?.closest<HTMLElement>(".cm-embed-block") ?? null;
        const gutterEntry = !widget && !imageRow && x < contentDOM.getBoundingClientRect().left
          ? this.widgetEntries().find(({ element }) => {
              if (!element.classList.contains("cm-callout")) return false;
              const rect = element.getBoundingClientRect();
              return x < rect.left && y >= rect.top && y < rect.bottom;
            }) : null;
        const targetWidget = widget ?? gutterEntry?.element;
        if (targetWidget) {
          const info = this.widgetInfo(targetWidget);
          if (info) {
            if (info.sourceRows) {
              let row = 0;
              let nearest = Infinity;
              for (let i = 0; i < info.sourceRows.length; i++) {
                const rect = info.sourceRows[i];
                const distance =
                  y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
                if (distance < nearest) {
                  nearest = distance;
                  row = i;
                }
              }
              return this.view.state.doc.line(info.startLine + row).from;
            }
            // A rendered Callout: aim at the row of the box the pointer is
            // actually over, so its paragraphs and list items are reachable
            // without opening the source first.
            const rows = this.calloutRows(targetWidget, info);
            if (rows) {
              const hits = rows.filter((row) => el != null && row.element.contains(el));
              let best: BlockRange | null = null;
              let nearest = Infinity;
              for (const row of hits.length ? hits : rows) {
                for (const rect of this.calloutRowRects(row)) {
                  if (rect.height <= 0) continue;
                  const dy = Math.max(rect.top - y, y - rect.bottom, 0);
                  const dx = row.textOffsets ? Math.max(rect.left - x, x - rect.right, 0) : 0;
                  const distance = dy * dy + dx * dx;
                  if (distance < nearest) { nearest = distance; best = row.block; }
                }
              }
              if (best) return doc.line(best.startLine).from;
            }
            return info.from;
          }
        }
        const overWidget = !!widget;
        if (!overWidget) {
          const pos = this.view.posAtCoords({ x, y });
          // The caret lookup snaps to the nearest text line, which is the
          // line ABOVE when y is level with a widget but x is outside it —
          // hovering the left margin beside a callout would re-target the
          // previous block and yank the handle away just as the pointer
          // reaches it. Only trust the caret when its line really spans y.
          if (pos != null) {
            try {
              const lb = this.view.lineBlockAt(pos);
              const top = this.view.documentTop + lb.top;
              if (y >= top && y <= top + lb.height) return pos;
            } catch {
              return pos;
            }
          }
        }
        try {
          const lb = this.view.lineBlockAtHeight(y - this.view.documentTop);
          const top = this.view.documentTop + lb.top;
          return y >= top && y <= top + lb.height ? lb.from : null;
        } catch {
          return null;
        }
      }

      /** Vertical span of the ROW a position sits on — the `.cm-line` box,
       *  padding included.
       *
       *  coordsAtPos measures a caret, not a row, and the two differ twice
       *  over. It leaves out the padding Obsidian spells block spacing
       *  with; and asked about a line END — which is equally the start of
       *  the next line — CodeMirror resolves the position forward, so the
       *  bottom edge came from the row BELOW the block. Every highlight
       *  therefore reached a row too far and overlapped its neighbour,
       *  drawing its edges across the text in between. */
      lineRowElement(pos: number): HTMLElement | null {
        const { contentDOM, state: { doc } } = this.view;
        const line = doc.lineAt(pos);
        for (const at of line.length ? [pos, pos + 1] : [pos]) {
          try {
            const { node, offset } = this.view.domAtPos(at);
            const mapped = node === contentDOM ? node.childNodes[offset] : node;
            const element = mapped?.nodeType === 1 ? mapped as Element : mapped?.parentElement;
            const row = element?.closest<HTMLElement>(".cm-line");
            if (row?.parentElement === contentDOM && this.view.posAtDOM(row, 0) === line.from) return row;
          } catch { /* DOM changed */ }
        }
        return null;
      }

      lineRowRect(pos: number): { top: number; bottom: number } | null {
        const doc = this.view.state.doc;
        const line = doc.lineAt(Math.max(0, Math.min(doc.length, pos)));
        const rect = this.lineRowElement(line.from)?.getBoundingClientRect();
        return rect && rect.height > 0 ? rect : this.heightMapSpan(line.from);
      }

      handleFirstRow(rect: { top: number; bottom: number } | null, element: HTMLElement | null = null): { top: number; bottom: number } | null {
        if (!rect || rect.bottom <= rect.top) return null;
        const style = element ? this.ownerWindow.getComputedStyle(element) : null;
        const numeric = (value: string | undefined) => Number.parseFloat(value ?? "") || 0;
        const top = rect.top + numeric(style?.borderTopWidth) + numeric(style?.paddingTop);
        const maxBottom = rect.bottom - numeric(style?.borderBottomWidth) - numeric(style?.paddingBottom);
        const lineHeight = numeric(style?.lineHeight) || this.view.defaultLineHeight;
        return maxBottom > top ? { top, bottom: Math.min(maxBottom, top + lineHeight) } : null;
      }

      /** Row span straight from CodeMirror's height map: no DOM lookup and
       *  no forced layout, and it answers for rows that are scrolled out of
       *  the rendered viewport entirely. */
      heightMapSpan(pos: number): { top: number; bottom: number } | null {
        try {
          const lb = this.view.lineBlockAt(pos);
          return {
            top: this.view.documentTop + lb.top,
            bottom: this.view.documentTop + lb.bottom,
          };
        } catch {
          return null;
        }
      }

      /** Screen Y of a position's line edge; layout geometry covers lines
       *  hidden inside rendered widgets, where coordsAtPos returns null. */
      posY(pos: number, edge: "top" | "bottom"): number | null {
        const sourceRow = this.sourceRowRect(pos);
        if (sourceRow) return edge === "top" ? sourceRow.top : sourceRow.bottom;
        const doc = this.view.state.doc;
        const calloutRow = this.calloutRowFor(
          doc.lineAt(Math.min(pos, doc.length)).number
        );
        if (calloutRow) {
          const rects = this.calloutRowRects(calloutRow).filter((rect) => rect.height > 0);
          if (rects.length) return edge === "top" ? Math.min(...rects.map((rect) => rect.top)) : Math.max(...rects.map((rect) => rect.bottom));
        }
        const row = this.lineRowRect(pos);
        if (row) return edge === "top" ? row.top : row.bottom;
        const c = this.view.coordsAtPos(pos);
        if (c) return edge === "top" ? c.top : c.bottom;
        return null;
      }

      /** A folded fence is represented by its visible caption, not its
       * hidden opening row. Only use it while the opener is actually hidden:
       * a caret inside the fence temporarily reveals a saved folded block. */
      foldedCodeRow(block: BlockRange): HTMLElement | null {
        const doc = this.view.state.doc;
        const fence = fenceAt(this.fences, block.startLine);
        if (!fence || fence.startLine !== block.startLine) return null;
        const meta = codeCaptionMeta(doc, fence);
        if (!meta?.collapsed || meta.lineNo > block.endLine) return null;
        const opener = this.lineRowElement(doc.line(fence.startLine).from);
        if (!opener || opener.getBoundingClientRect().height > 0) return null;
        const caption = this.lineRowElement(doc.line(meta.lineNo).from);
        return caption && caption.getBoundingClientRect().height > 0 ? caption : null;
      }

      /** Screen rect of a block (top of first line → bottom of last line). */
      blockRect(block: BlockRange): { top: number; bottom: number } | null {
        const doc = this.view.state.doc;
        const folded = this.foldedCodeRow(block)?.getBoundingClientRect();
        if (folded) return { top: folded.top, bottom: folded.bottom };
        // A whole rendered widget keeps its own box, padding included; the
        // per-row lookup below would trim it to its text.
        const widget = this.widgetForPos(doc.line(block.startLine).from);
        if (
          widget &&
          widget.info.startLine === block.startLine &&
          widget.info.endLine === block.endLine
        ) {
          const rect = widget.element.getBoundingClientRect();
          if (rect.height > 0) return { top: rect.top, bottom: rect.bottom };
        }
        const top = this.posY(doc.line(block.startLine).from, "top");
        const bottom = this.posY(doc.line(block.endLine).to, "bottom");
        if (top == null || bottom == null) return null;
        return { top, bottom };
      }

      showHighlight(block: BlockRange) {
        const rect = this.blockRect(block);
        if (!rect) {
          this.highlight.style.display = "none";
          return;
        }
        const contentRect = this.view.contentDOM.getBoundingClientRect();
        const doc = this.view.state.doc;
        const firstLine = doc.line(block.startLine);
        // A fence/quote block already paints its own layer; the depth
        // estimate can land inside the first characters, so align the
        // hover tint with the real painted edge instead. A row INSIDE a
        // Callout aligns with the row, not with the box around it.
        const structural =
          !!fenceAt(this.fences, block.startLine) ||
          (!block.quotePrefix && RE_QUOTE.test(firstLine.text));
        const insideCallout = block.quotePrefix
          ? this.calloutRowFor(block.startLine)?.element.getBoundingClientRect()
          : undefined;
        const painted = insideCallout?.width
          ? insideCallout.left
          : structural
            ? this.structuralPaintLeft(firstLine.from)
            : block.quotePrefix
              // Source rows of a Callout: start at the row's own text, not
              // at the editor edge outside the box.
              ? this.view.coordsAtPos(firstLine.from)?.left
              : undefined;
        const xOff = Math.min(this.blockVisualOffset(block), contentRect.width / 2);
        const left = painted != null && painted >= contentRect.left - 20
          ? painted - 2
          : contentRect.left + xOff - 6;
        const right = insideCallout?.width
          ? Math.min(insideCallout.right + 2, contentRect.right + 6)
          : contentRect.right + 6;
        this.highlight.style.display = "block";
        this.highlight.style.left = `${left}px`;
        this.highlight.style.width = `${Math.max(0, right - left)}px`;
        this.highlight.style.top = `${rect.top - 2}px`;
        this.highlight.style.height = `${rect.bottom - rect.top + 4}px`;
      }

      setHandleKind(kind: "block" | "table") {
        if (kind === this.handleKind) return;
        this.handleKind = kind;
        const table = kind === "table";
        this.handle.classList.toggle("is-table-block", table);
        this.handle.setAttribute(
          "aria-label",
          t(table ? "Drag to move table · Click for menu" : "Drag to move · Click for menu")
        );
        setIcon(this.handle, table ? "table" : "grip-vertical");
      }

      /** Left edge of the structural layer actually painted for `pos`.
       *  `--list-indent` is em-based in Obsidian, so a fenced code row can
       *  resolve it against a smaller monospace font than ordinary editor
       *  text. Measuring the pseudo-element keeps controls beside the real
       *  background/rule instead of recomputing that offset in another
       *  font context. */
      structuralPaintLeft(pos: number): number | undefined {
        try {
          const mapped = this.view.domAtPos(pos).node;
          const element = mapped.nodeType === 1
            ? mapped as Element
            : mapped.parentElement;
          const line = element?.closest<HTMLElement>(".cm-line");
          if (!line) return undefined;
          const rect = line.getBoundingClientRect();
          const inset = Number.parseFloat(
            this.ownerWindow.getComputedStyle(line, "::before").left
          );
          return Number.isFinite(rect.left) && Number.isFinite(inset)
            ? rect.left + inset
            : undefined;
        } catch {
          return undefined;
        }
      }

      handleDistance(): number {
        if (this.handleDistanceCache != null) return this.handleDistanceCache;
        const { dom, scrollDOM, contentDOM } = this.view;
        if (!dom.isConnected) return DEFAULT_HANDLE_DISTANCE;
        const probe = scrollDOM.cloneNode(false) as HTMLElement;
        const content = contentDOM.cloneNode(false) as HTMLElement;
        const heading = this.ownerDocument.createElement("div");
        heading.className = "cm-line HyperMD-header HyperMD-header-1";
        heading.textContent = "H1";
        probe.removeAttribute("id"); content.removeAttribute("id");
        probe.setAttribute("aria-hidden", "true"); probe.inert = true;
        probe.style.cssText = `position:absolute!important;inset:0 auto auto 0!important;width:${scrollDOM.clientWidth}px!important;height:0!important;visibility:hidden!important;pointer-events:none!important;overflow:hidden!important;`;
        content.appendChild(heading); probe.appendChild(content); dom.appendChild(probe);
        try {
          const style = this.ownerWindow.getComputedStyle(heading);
          this.handleDistanceCache = hasHeadingLeftBorder(style) ? headingHandleInset(style) + H1_HANDLE_LINE_GAP : DEFAULT_HANDLE_DISTANCE;
          return this.handleDistanceCache!;
        } finally { probe.remove(); }
      }
      headingHandleAnchor(line: HTMLElement | null, rect: DOMRect | null | undefined, gutter: number): { left: number; right: number | null } {
        if (!line || !rect?.width || !rect.height) return { left: gutter, right: null };
        const style = this.ownerWindow.getComputedStyle(line);
        const lineRight = line.classList.contains("HyperMD-header-1") && hasHeadingLeftBorder(style) ? rect.left - H1_HANDLE_LINE_GAP : null;
        return { left: rect.left + headingHandleInset(style), right: lineRight };
      }

      handleMouseMove(e: MouseEvent) {
        guard(
          "drag handle hover",
          () => this.hideHover(),
          () => this.handleMouseMoveUnguarded(e)
        );
      }

      handleMouseMoveUnguarded(e: MouseEvent) {
        if (this.checkNested()) return;
        if (this.destroyed || this.dragging || this.pendingDrag) return;
        if (this.quietSelection) this.quietPointerMove(e);
        if (this.menuBlock) return;
        this.passId++;
        const eventTarget = e.target as Element | null;
        if (eventTarget?.closest?.(".nf-columns-editor") || !plugin.settings.dragHandles) { this.hideHover(); return; }
        const pointed = this.view.dom.ownerDocument.elementFromPoint(e.clientX, e.clientY);
        if ((pointed && this.controls.contains(pointed)) || this.inHandleGap(e)) return;
        const pos = this.posAt(e.clientX, e.clientY, pointed);
        if (pos == null) { this.hideHover(); return; }
        const doc = this.view.state.doc;
        const line = doc.lineAt(pos);
        const inner = innerBlockAt(doc, line.number, this.fences);
        if (!inner) { this.hideHover(); return; }
        const block = this.selectedSpanAt(line.number) ?? inner;
        this.hoverBlock = block;
        this.hoverInnerBlock = inner;
        const tableWidget = pointed?.closest(".cm-table-widget");
        const renderedTable = isTableRow(doc.line(block.startLine).text) && tableWidget ? tableWidget.querySelector("table") : null;
        if (renderedTable) {
          const rect = renderedTable.getBoundingClientRect();
          this.showBlockControls("table", rect.left - this.handleDistance(), rect.top - 18, rect.left);
          return;
        }
        const firstLine = doc.line(block.startLine);
        const startPos = firstLine.from;
        const pointedRow = pointed?.closest<HTMLElement>(".cm-line");
        const lineElement = this.lineRowElement(startPos) ?? (line.from === startPos && pointedRow?.parentElement === this.view.contentDOM ? pointedRow : null);
        const wholeWidget = this.widgetForPos(startPos);
        const inside = !!block.quotePrefix;
        const calloutRow = inside && wholeWidget ? this.calloutRowFor(block.startLine) : null;
        const widgetAtStart = wholeWidget?.info.startLine === block.startLine ? wholeWidget : null;
        const image = this.blockImageRect(firstLine, block, calloutRow?.element ?? lineElement ?? widgetAtStart?.element);
        const sourceRow = this.sourceRowRect(startPos);
        const foldedRow = this.foldedCodeRow(block);
        const row = foldedRow ?? calloutRow?.element ?? lineElement;
        const stable = inside || RE_BLANK.test(firstLine.text);
        const structuralSource = !inside && !widgetAtStart && (!!fenceAt(this.fences, block.startLine) || RE_QUOTE.test(firstLine.text));
        const visualPos = startPos + structuralContentPrefix(firstLine.text).length;
        const coords = !image && !sourceRow && !widgetAtStart && !stable && !structuralSource ? this.view.coordsAtPos(visualPos) : null;
        const visualRect = calloutRow?.textOffsets ? this.calloutRowRects(calloutRow)[0] : null;
        const rowRect = visualRect ?? row?.getBoundingClientRect();
        const handleRow = (foldedRow ? this.handleFirstRow(foldedRow.getBoundingClientRect(), foldedRow) : null) ?? image ?? (sourceRow ? sourceRow.firstVisual ?? this.handleFirstRow(sourceRow) : null) ??
          (stable ? this.handleFirstRow(rowRect ?? null, visualRect ? null : row) : null) ??
          (!inside ? this.handleFirstRow(widgetAtStart?.info.rect ?? null) : null) ?? coords ??
          this.handleFirstRow(rowRect ?? this.heightMapSpan(startPos));
        if (!handleRow) { this.hideHover(); return; }
        const rowTop = image ? image.top : handleRow.top + (handleRow.bottom - handleRow.top) / 2 - 11;
        const contentRect = this.view.contentDOM.getBoundingClientRect();
        const gutter = contentRect.left + Math.min(this.blockVisualOffset(block), contentRect.width / 2);
        const structuralLeft = structuralSource ? (foldedRow ? foldedRow.getBoundingClientRect().left : this.structuralPaintLeft(startPos)) ?? gutter - 16 : undefined;
        const heading = !stable && !widgetAtStart && !fenceAt(this.fences, block.startLine) &&
          (RE_HEADING.test(firstLine.text.replace(/^ {0,3}/, "")) || lineElement?.classList.contains("HyperMD-header"));
        const headingAnchor = heading ? this.headingHandleAnchor(lineElement, rowRect, gutter) : null;
        const anchorX = image?.left ?? headingAnchor?.left ?? (stable ? gutter : widgetAtStart?.info.rect.left ?? structuralLeft ?? coords?.left ?? gutter);
        const right = headingAnchor?.right ?? anchorX - this.handleDistance();
        this.showBlockControls("block", right, rowTop, anchorX);
      }
      showBlockControls(kind: "block" | "table", right: number, top: number, anchorX: number) {
        this.setHandleKind(kind);
        this.controls.style.left = `${right}px`;
        this.controls.style.top = `${top}px`;
        this.handle.style.display = "flex";
        this.plus.style.display = kind === "table" ? "none" : "flex";
        this.controls.style.display = "flex";
        this.handleHoverGap = { right, anchorX, aboveBlock: kind === "table" };
      }
      inHandleGap(e: MouseEvent): boolean {
        const gap = this.handleHoverGap;
        if (!gap || this.controls.style.display !== "flex" || e.clientX < gap.right || e.clientX >= gap.anchorX) return false;
        const { top, bottom, height } = this.controls.getBoundingClientRect();
        return e.clientY >= top && e.clientY < bottom + (gap.aboveBlock ? height : 0);
      }
      stopWatchingHandleGap() { this.ownerDocument.removeEventListener("mousemove", this.onHandleGapMove, true); }
      hideHover() {
        this.stopWatchingHandleGap();
        this.handleHoverGap = null;
        if (this.dragging || this.pendingDrag || this.selecting || this.pendingSelect) return;
        if (this.menuBlock) { this.refreshMenuHighlight(); return; }
        this.controls.style.display = "none";
        this.highlight.style.display = "none";
        this.hoverBlock = null;
        this.hoverInnerBlock = null;
      }

      /** Open the block menu for `block` beside `anchor`, keeping the block
       *  highlighted until the menu closes. */
      openMenuFor(
        block: BlockRange,
        anchor: MouseEvent | { x: number; y: number; left?: boolean }
      ) {
        this.menuBlock = block;
        guard(
          "block menu highlight",
          () => {
            this.highlight.style.display = "none";
          },
          () => this.showHighlight(block)
        );
        try {
          openBlockMenu(
            plugin.app,
            this.view,
            block,
            this.fences,
            anchor,
            plugin.settings.slashCommands,
            plugin.settings.columnLayout,
            plugin.settings.toggleBlocks,
            (landed: number, span: number, inside: boolean) => this.landSelection(landed, span, inside),
            () => this.releaseMenuBlock(block),
            plugin.operations,
            plugin.settings.marathonFactionColors
          );
        } catch (err) {
          // No menu will ever close to release it: hovering must not stay
          // switched off.
          this.releaseMenuBlock(block);
          throw err;
        }
      }

      /** The menu for `block` closed (a later menu may already own the
       *  highlight; then this one has nothing to release). */
      releaseMenuBlock(block: BlockRange) {
        if (this.menuBlock !== block) return;
        this.dropMenuHighlight();
        this.hideHover();
      }

      dropMenuHighlight() {
        this.menuBlock = null;
        if (this.menuHighlightFrame != null) {
          this.ownerWindow.cancelAnimationFrame(this.menuHighlightFrame);
          this.menuHighlightFrame = null;
        }
        if (!this.destroyed && !this.dragging && !this.pendingDrag) {
          this.highlight.style.display = "none";
        }
      }

      /** Re-measure the open menu's highlight a frame later: the callers
       *  include ViewPlugin.update, where reading layout is not allowed. */
      refreshMenuHighlight() {
        if (this.menuHighlightFrame != null || this.destroyed) return;
        this.menuHighlightFrame = this.ownerWindow.requestAnimationFrame(() => {
          this.menuHighlightFrame = null;
          guard(
            "block menu highlight",
            () => {
              this.highlight.style.display = "none";
            },
            () => {
              const block = this.menuBlock;
              if (!block || this.destroyed || this.dragging || this.pendingDrag) return;
              if (block.endLine > this.view.state.doc.lines) {
                this.highlight.style.display = "none";
                return;
              }
              this.showHighlight(block);
            }
          );
        });
      }

      /** "+" button: open a fresh line below the block and pop the slash
       *  menu, ready to pick a block type. */
      insertBelow(block: BlockRange) {
        insertBlockBelow(this.view, block, plugin.settings.slashCommands);
        this.controls.style.display = "none";
        this.highlight.style.display = "none";
      }

      /** Alt-click on "+": the same, above the block. */
      insertAbove(block: BlockRange) {
        insertBlockAbove(this.view, block, plugin.settings.slashCommands);
        this.controls.style.display = "none";
        this.highlight.style.display = "none";
      }

      /** Mousedown arms a *pending* drag; movement > 4px turns it into a
       *  real drag, a clean mouseup opens the block menu instead. */
      startDrag(e: MouseEvent) {
        if (e.button !== 0 || !this.hoverBlock) return;
        e.preventDefault();
        e.stopPropagation();
        const hover = this.hoverBlock;
        const clickBlock = this.hoverInnerBlock ?? hover;
        // Grabbing a selected block takes the whole selection along, as one
        // span; it stays painted so the drag shows what is moving.
        const span = this.selectedSpanAt(hover.startLine);
        const box = this.handle.getBoundingClientRect();
        const handle = box.width > 0 ? { left: box.left, top: box.top } : null;
        if (span) {
          this.dragSpanBlocks = this.selectedBlocks.slice();
          this.pendingDrag = { x: e.clientX, y: e.clientY, block: span, clickBlock, handle };
        } else {
          this.clearBlockSelection();
          this.dragSpanBlocks = null;
          this.pendingDrag = { x: e.clientX, y: e.clientY, block: hover, clickBlock, handle };
        }
        // Capture phase: keep tracking even while the pointer crosses a
        // table widget that swallows bubbled mouse events.
        this.ownerDocument.addEventListener("mousemove", this.onDocMove, true);
        this.ownerDocument.addEventListener("mouseup", this.onDocUp, true);
        this.ownerDocument.addEventListener("keydown", this.onKeyDown, true);
      }

      beginRealDrag() {
        if (!this.pendingDrag) return;
        const pending = this.pendingDrag;
        this.dragBlock = pending.block;
        this.dragStartX = pending.x;
        this.dragBaseIndent = effectiveBlockIndent(
          this.view.state.doc,
          pending.block.startLine
        );
        this.dragBaseQuotePrefix = pending.block.quotePrefix ?? "";
        this.visualIndentStep = this.listIndentPx();
        this.pendingDrag = null;
        this.dragging = true;
        this.dropLine = -1;
        this.dropIndent = undefined;
        this.dropCandidatesLine = -1;
        this.dropCandidates = [];
        this.dropCandidateX = [];
        this.ownerDocument.body.classList.add("nf-dragging");
        this.handle.classList.add("is-dragging");
        this.highlight.classList.add("is-dragging");
        // A dragged selection keeps its marks; its toolbar would sit over
        // the rows the pointer is aiming between.
        this.selectionToolbar.style.display = "none";
        this.showGhost(this.dragBlock, this.dragSpanBlocks?.length ?? 1);
      }

      /** `count` > 1: the ghost of a block selection — its first rows plus
       *  a badge with the block count. */
      showGhost(block: BlockRange, count = 1) {
        const doc = this.view.state.doc;
        const depth = quotePrefixDepth(block.quotePrefix);
        const source = doc.sliceString(
          doc.line(block.startLine).from,
          doc.line(Math.min(block.endLine, block.startLine + (count > 1 ? 11 : 5))).to
        );
        // The ghost previews the block, not the container it is riding in.
        const raw = depth > 0 ? rewriteQuotePrefix(source, depth, "") : source;
        const lines = block.endLine - block.startLine + 1;
        this.ghost.empty();
        if (count > 1) {
          const rows = raw.split("\n").filter((row: string) => row.trim() !== "");
          const preview = rows.slice(0, 3).join("\n");
          this.ghost.createDiv({
            cls: "nf-drag-ghost-text",
            text:
              (preview === "" ? t("Empty line") : preview.slice(0, 240)) +
              (rows.length > 3 || lines > 12 || preview.length > 240 ? "\n…" : ""),
          });
          this.ghost.createDiv({
            cls: "nf-drag-ghost-count",
            text: t("{n} blocks").replace("{n}", String(count)),
          });
          this.ghost.style.display = "block";
          return;
        }
        this.ghost.createDiv({
          cls: "nf-drag-ghost-text",
          text: raw.trim() === "" ? t("Empty line") : raw.slice(0, 240),
        });
        if (lines > 6 || raw.length > 240) {
          this.ghost.createDiv({
            cls: "nf-drag-ghost-more",
            text: lines > 6 ? t("{n} lines").replace("{n}", String(lines)) : "…",
          });
        }
        this.ghost.style.display = "block";
      }

      handleDragMove(e: MouseEvent) {
        if (this.destroyed) return;
        this.passId++;
        if (this.pendingDrag) {
          const dx = e.clientX - this.pendingDrag.x;
          const dy = e.clientY - this.pendingDrag.y;
          if (dx * dx + dy * dy < 16) return;
          this.beginRealDrag();
        }
        if (!this.dragging || !this.dragBlock) return;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.ghost.style.left = `${e.clientX + 14}px`;
        this.ghost.style.top = `${e.clientY + 10}px`;
        this.updateAutoScroll(e.clientY);
        this.updateDropTarget(e.clientX, e.clientY);
      }

      /** Keep scrolling while the pointer parks near an edge, retargeting
       *  the drop as content slides under the stationary mouse. */
      updateAutoScroll(clientY: number) {
        const rect = this.view.scrollDOM.getBoundingClientRect();
        const zone = 56;
        let speed = 0;
        if (clientY < rect.top + zone) {
          speed = -Math.min(24, Math.ceil((rect.top + zone - clientY) / 3));
        } else if (clientY > rect.bottom - zone) {
          speed = Math.min(24, Math.ceil((clientY - (rect.bottom - zone)) / 3));
        }
        this.scrollSpeed = speed;
        if (speed !== 0 && this.scrollTimer == null) {
          this.scrollTimer = this.ownerWindow.setInterval(() => {
            if (!this.dragging || this.scrollSpeed === 0) return;
            this.view.scrollDOM.scrollTop += this.scrollSpeed;
            this.updateDropTarget(this.lastX, this.lastY);
          }, 16);
        } else if (speed === 0) {
          this.stopAutoScroll();
        }
      }

      stopAutoScroll() {
        if (this.scrollTimer != null) {
          this.ownerWindow.clearInterval(this.scrollTimer);
          this.scrollTimer = null;
        }
        this.scrollSpeed = 0;
      }

      /** Notion's create-a-column gesture: the pointer parked at the right
       * edge of a top-level block targets "beside it", not "between rows". */
      columnDropTarget(x: number, y: number): BlockRange | null {
        const drag = this.dragBlock;
        if (!drag || !plugin.settings.columnLayout) return null;
        // A columns row is built out of quote markers, so a block that is
        // already riding inside a Callout has to leave it first.
        if (drag.quotePrefix) return null;
        const contentRect = this.view.contentDOM.getBoundingClientRect();
        const zone = Math.min(96, contentRect.width * 0.15);
        if (x < contentRect.right - zone) return null;
        const pos = this.posAt(x, y);
        if (pos == null) return null;
        const doc = this.view.state.doc;
        const target = getBlockRange(doc, doc.lineAt(pos).number, this.fences);
        if (!target) return null;
        // Never beside itself; only top-level, non-blank targets.
        if (target.startLine <= drag.endLine && target.endLine >= drag.startLine) {
          return null;
        }
        const first = doc.line(target.startLine).text;
        if (RE_BLANK.test(first) || indentWidth(first) !== 0) return null;
        return target;
      }

      updateDropTarget(x: number, y: number) {
        if (!this.dragBlock) return;
        this.passId++;

        const colTarget = this.columnDropTarget(x, y);
        const colRect = colTarget ? this.blockRect(colTarget) : null;
        // Only a target the bar can actually mark counts — state and
        // visuals must never disagree about what a drop will do.
        this.dropColumnsTarget = colRect ? colTarget : null;
        if (colTarget && colRect) {
          const contentRect = this.view.contentDOM.getBoundingClientRect();
          this.indicator.style.display = "none";
          this.colIndicator.style.display = "block";
          this.colIndicator.style.left = `${contentRect.right - 10}px`;
          this.colIndicator.style.top = `${colRect.top}px`;
          this.colIndicator.style.height = `${colRect.bottom - colRect.top}px`;
          this.showHighlight(this.dragBlock);
          return;
        }
        this.colIndicator.style.display = "none";

        const doc = this.view.state.doc;
        const contentBox = this.view.contentDOM.getBoundingClientRect();
        let pos = this.posAt(x, y);
        if (pos == null && y >= contentBox.top && y <= contentBox.bottom) {
          pos = this.view.lineBlockAtHeight(y - this.view.documentTop).from;
        }
        // An ordinary row means "outside any quote". This explicit empty
        // prefix also lets a previously quoted block be dragged back out.
        let pointedQuotePrefix = "";
        let target: number;
        if (pos == null) {
          target = y < contentBox.top ? 1 : doc.lines + 1;
        } else {
          const line = doc.lineAt(pos);
          const hoveredFence = fenceAt(this.fences, line.number);
          pointedQuotePrefix = hoveredFence?.quotePrefix ??
            quotePrefixParts(line.text)?.quotePrefix ?? "";
          const top = this.posY(line.from, "top");
          const bottom = this.posY(line.to, "bottom");
          const mid = top != null && bottom != null ? (top + bottom) / 2 : y;
          target = y < mid ? line.number : line.number + 1;
        }

        // Snap to block boundaries: never allow a drop that would split a
        // block. Inside a Callout the boundaries are the rows of the
        // Callout, not the Callout — that is what makes the gaps between
        // them droppable.
        if (target >= 1 && target <= doc.lines) {
          const tb = innerBlockAt(doc, target, this.fences);
          if (tb && tb.startLine < target && target <= tb.endLine) {
            const rect = this.blockRect(tb);
            const mid = rect ? (rect.top + rect.bottom) / 2 : y;
            target = y < mid ? tb.startLine : tb.endLine + 1;
          }
        }
        this.dropLine = target;

        // Horizontal distance from the grab point chooses the level: list
        // nesting outside a quote, quote depth inside one, on one ladder.
        const contentRect = this.view.contentDOM.getBoundingClientRect();
        const cands = this.dropCandidatesLine === target
          ? this.dropCandidates
          : computeDropLevels(doc, this.fences, target, this.dragBlock);
        if (this.dropCandidatesLine !== target) {
          this.dropCandidatesLine = target;
          this.dropCandidates = cands;
          this.dropCandidateX = cands.map((lvl: DropLevel, i: number) =>
            this.dropLevelX(doc, target, lvl, i, contentRect.left)
          );
        }
        const level = pickDropLevel(
          cands,
          pointedQuotePrefix,
          this.dragBaseIndent,
          x - this.dragStartX,
          this.visualIndentStep
        );
        this.dropIndent = level.indent;
        this.dropQuotePrefix = level.quotePrefix;

        const visualLevel = Math.max(0, cands.indexOf(level));
        const xOff = Math.min(
          this.dropCandidateX[visualLevel] ?? visualLevel * this.visualIndentStep,
          contentRect.width / 2
        );
        let indicatorY: number;
        if (target > doc.lines) {
          indicatorY = this.posY(doc.length, "bottom") ?? contentRect.bottom;
        } else {
          indicatorY = this.posY(doc.line(target).from, "top") ?? contentRect.top;
        }
        this.indicator.style.display = "block";
        this.indicator.style.left = `${contentRect.left + xOff}px`;
        this.indicator.style.width = `${contentRect.width - xOff}px`;
        this.indicator.style.top = `${indicatorY - 2}px`;
        // The dashed outline marking the source block scrolls with content.
        this.showHighlight(this.dragBlock);
      }

      /** The indicator's offset for drop level `lvl` (index `index` of
       *  the candidates): where the dropped block's words will start, read
       *  off the list item it nests into (dropLevelAnchor). A quote level,
       *  or a level no item on screen matches, keeps the step formula. */
      dropLevelX(doc: Text, target: number, lvl: DropLevel, index: number, contentLeft: number): number {
        const fallback = index * this.visualIndentStep;
        if (lvl.quotePrefix !== "") return fallback;
        if (lvl.indent === 0) return 0;
        const anchor = dropLevelAnchor(doc, target, lvl.indent, this.fences, this.dragBlock);
        if (!anchor) return fallback;
        const coords = this.view.coordsAtPos(doc.line(anchor.line).from + anchor.offset);
        return coords ? Math.max(0, coords.left - contentLeft) : fallback;
      }

      /** Tear down every drag affordance (shared by drop, Esc, destroy). */
      endDrag(keepControls = false) {
        this.ownerDocument.removeEventListener("mousemove", this.onDocMove, true);
        this.ownerDocument.removeEventListener("mouseup", this.onDocUp, true);
        // A span drag keeps its selection painted; a drag that ends without
        // a move (Escape, released in place or outside the editor) must
        // leave the key handler armed for it, or Escape/Backspace/arrows
        // would stop reaching the blocks still shown selected.
        if (this.selectedBlocks.length === 0) {
          this.ownerDocument.removeEventListener("keydown", this.onKeyDown, true);
        }
        this.stopAutoScroll();
        this.pendingDrag = null;
        this.dragSpanBlocks = null;
        this.dragging = false;
        this.dragBlock = null;
        this.dropColumnsTarget = null;
        this.dropLine = -1;
        this.dropIndent = undefined;
        this.dropQuotePrefix = undefined;
        this.dropCandidatesLine = -1;
        this.dropCandidates = [];
        this.dropCandidateX = [];
        this.dragStartX = 0;
        this.dragBaseIndent = 0;
        this.dragBaseQuotePrefix = "";
        this.ownerDocument.body.classList.remove("nf-dragging");
        this.handle.classList.remove("is-dragging");
        this.highlight.classList.remove("is-dragging");
        this.indicator.style.display = "none";
        this.colIndicator.style.display = "none";
        this.ghost.style.display = "none";
        if (!keepControls) {
          this.controls.style.display = "none";
          this.hoverBlock = null;
          this.hoverInnerBlock = null;
        }
        this.highlight.style.display = "none";
        // A selection that survived (Escape, a release in place) gets its
        // toolbar back, unless it is a quiet landing.
        if (this.selectedBlocks.length > 0) this.scheduleSelectionRender();
      }

      handleDrop(e: MouseEvent) {
        // A move still waiting for its frame decides where this lands.
        this.flushMove();
        if (this.dragging) this.updateDropTarget(e.clientX, e.clientY);
        this.pointer = { x: e.clientX, y: e.clientY };
        const pending = this.pendingDrag;
        const wasDragging = this.dragging;
        const block = this.dragBlock;
        const dropLine = this.dropLine;
        const dropIndent = this.dropIndent;
        const dropQuotePrefix = this.dropQuotePrefix;
        const colTarget = this.dropColumnsTarget;
        this.endDrag(Boolean(pending));
        let landed: number | null = null;
        if (pending) {
          // Click without drag → block menu, for the block under the
          // pointer; a selection grabbed and released is just released.
          if (pending.block.kind === "span") this.clearBlockSelection();
          this.openMenuFor(
            pending.clickBlock,
            pending.handle ? blockMenuAnchor(pending.handle) : e
          );
        } else if (wasDragging && block && colTarget) {
          // The new column opens in the visual column editor, ready to
          // type: its ring is the landing feedback, and no caret or
          // selection is left on the raw `> >` scaffolding.
          const column = dropAsColumn(this.view, block, colTarget);
          if (column != null) this.openDroppedColumn(column);
          return;
        } else if (wasDragging && block && dropLine > 0) {
          landed = moveBlock(
            this.view,
            block,
            dropLine,
            this.fences,
            dropIndent,
            vaultIndentUnit(plugin.app),
            dropQuotePrefix,
            true
          );
        }
        // The move cleared any selection; select what landed, where it
        // landed, so the next key or drag already has it. A row that
        // landed inside a Callout (or as a column) is selected as that row,
        // not as the container its ">" markers now belong to.
        if (landed != null && block) {
          this.landSelection(
            landed,
            block.endLine - block.startLine + 1,
            Boolean(dropQuotePrefix || block.quotePrefix) || colTarget != null
          );
        }
      }

      update(update: ViewUpdate) {
        // A throw here would have CodeMirror retire the whole plugin —
        // handles, block selection and drag alike — for the editor's life.
        // Dropping the (possibly stale) selection is the safe recovery.
        guard(
          "drag handles",
          () => this.clearBlockSelection(),
          () => this.updateUnguarded(update)
        );
      }

      updateUnguarded(update: ViewUpdate) {
        if (update.geometryChanged) { this.listIndentCache = null; this.handleDistanceCache = null; }
        if (update.geometryChanged || update.viewportChanged || update.docChanged) {
          this.widgetScan = null;
        }
        if (update.geometryChanged || update.viewportChanged) {
          this.hideHover();
          if (this.selectedBlocks.length > 0) {
            this.scheduleSelectionRender();
          }
        }
        if (update.docChanged) {
          this.fences = cachedFences(update.state.doc);
          // An inline-format pass rewrites characters, never rows, so the
          // selection's line numbers still describe the same blocks. Any
          // other edit — typing, undo, a sync from disk — can move them, and
          // acting on stale numbers would edit whatever moved into place.
          if (
            this.selfEdit > 0 &&
            update.startState.doc.lines === update.state.doc.lines &&
            this.selectedBlocks.length > 0 &&
            this.selectedBlocks[this.selectedBlocks.length - 1].endLine <=
              update.state.doc.lines
          ) {
            this.scheduleSelectionRender();
          } else {
            this.clearBlockSelection();
          }
          this.dropCandidatesLine = -1;
          this.dropCandidates = [];
          this.dropCandidateX = [];
          // An edit (a menu action, a sync) makes the open menu's line
          // numbers stale: stop painting them.
          if (this.menuBlock) this.dropMenuHighlight();
          // Hover geometry is stale after an edit; next mousemove re-shows.
          this.hideHover();
        }
      }

      destroy() {
        this.destroyed = true;
        this.stopWatchingHandleGap();
        if (this.moveFrame != null) {
          this.ownerWindow.cancelAnimationFrame(this.moveFrame);
          this.moveFrame = null;
        }
        if (this.scrollSettleTimer != null) {
          this.ownerWindow.clearTimeout(this.scrollSettleTimer);
          this.scrollSettleTimer = null;
        }
        this.lastMove = null;
        this.lastPointer = null;
        if (this.selectionFrame != null) {
          this.ownerWindow.cancelAnimationFrame(this.selectionFrame);
          this.selectionFrame = null;
        }
        if (this.menuHighlightFrame != null) {
          this.ownerWindow.cancelAnimationFrame(this.menuHighlightFrame);
          this.menuHighlightFrame = null;
        }
        this.menuBlock = null;
        this.widgetScan = null;
        this.clipboard.destroy();
        this.view.scrollDOM.removeEventListener("mousemove", this.onMouseMove, true);
        this.view.scrollDOM.removeEventListener("mousedown", this.onEditorMouseDown, true);
        this.view.scrollDOM.removeEventListener("scroll", this.onScroll);
        this.view.scrollDOM.removeEventListener("mouseleave", this.onLeave);
        this.view.contentDOM.removeEventListener("blur", this.onEditorBlur, true);
        this.ownerWindow.removeEventListener("blur", this.onWindowBlur);
        if (this.activeLeafChangeRef) {
          plugin.app.workspace.offref(this.activeLeafChangeRef);
          this.activeLeafChangeRef = null;
        }
        if (this.handleThemeChangeRef) {
          plugin.app.workspace.offref(this.handleThemeChangeRef);
          this.handleThemeChangeRef = null;
        }
        if (this.focusCleanupTimer != null) {
          this.ownerWindow.clearTimeout(this.focusCleanupTimer);
          this.focusCleanupTimer = null;
        }
        this.ownerDocument.removeEventListener("mousemove", this.onDocMove, true);
        this.ownerDocument.removeEventListener("mouseup", this.onDocUp, true);
        this.ownerDocument.removeEventListener("mousemove", this.onSelectMove, true);
        this.ownerDocument.removeEventListener("mouseup", this.onSelectUp, true);
        this.ownerDocument.removeEventListener("keydown", this.onKeyDown, true);
        this.disarmSelectionScope();
        this.stopAutoScroll();
        if (this.dragging) this.ownerDocument.body.classList.remove("nf-dragging");
        this.controls.remove();
        this.indicator.remove();
        this.colIndicator.remove();
        this.highlight.remove();
        this.ghost.remove();
        this.marquee.remove();
        this.selectionLayer.remove();
        this.selectionToolbar.remove();
      }
    }
  );
}

