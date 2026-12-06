import { Menu, type MenuItem } from "obsidian";
import { EditorView, ViewPlugin } from "@codemirror/view";
import type { ViewUpdate } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import type { ColumnAlign, TableEditRecipe } from "../tables";
import type { SlashColor as PaletteColor } from "../slash-commands";

interface ToolbarAction {
  icon: string; tooltip: string; run: (view: EditorView) => void;
  marker?: string; endMarker?: string; isActive?: (state: EditorState) => boolean;
  disabledInCode?: boolean; requiresCommenting?: boolean;
  shortcut?: { id: string; fallback: string | null };
}
interface ToolbarHandle { show(): void; openPalette(mode: "color"|"bg"): boolean }
interface TableToolbarTarget { kind: "widget" | "source"; view: EditorView; from: number; to: number; text: string; row: number; col: number }
type OperationLikePlugin = any;

export function createFloatingToolbar(deps: Record<string, any>) {
  const { t, isDualFormatActive, toggleDualFormat, isUnderlineActive, toggleUnderline,
    toggleWrap, inFenceBody, ariaKeyshortcuts, BLOCK_MENU_OPEN_CLASS, BLOCK_MENU_OPEN_EVENT,
    RESHOW_TOOLBAR_AFTER_ESC, TOOLBAR_HANDLES, currentInlineColor, currentColorCss,
    paletteChoice, TEXT_COLORS, BG_COLORS, applyDefaultHighlight, applyTextColor,
    applyHighlightColor, removeHighlight, clearInlineFormatting, getWrapState,
    openLinkPopover, commandHotkey, commandShortcut, isBlockMenuTarget, guard,
    COLOR_LABELS, PALETTE_COLORS, paletteTint, TABLE_STRUCTURE_ROWS, TABLE_DELETE_ICONS,
    tableEditRecipe, tableStructureEditEnabled, getTableRange, cachedFences, isTableRow,
    isDelimRow, parseRow, formatTable, tableInsertRowIndex, tableInsertRow,
    tableDeleteRow, tableInsertColumn, tableDeleteColumn, tableSetAlignment,
    nearestTableDataRow, tableColumnAlignment, tableBgColor, cellBgColorAt,
    setCellBgAt, tableWithBg, tableCellAnchor, cellAt, tableCaptionMeta,
    editBlockCaption, toolbarPaneRect, tableToolbarTop, tableToolbarLeft,
    tableRenderedAsWidget, setIcon, trackMenu, isLivePreviewEditor,
    enclosingLinkOnLine, enclosingWikiLinkOnLine, segmentsActive, tagBlockMenu } = deps;
const dualFormatAction = (
  icon: string,
  tooltip: string,
  marker: string,
  codeOpen: string,
  codeClose: string
): ToolbarAction => ({
  icon,
  tooltip,
  marker,
  isActive: (state) => isDualFormatActive(state, marker, codeOpen, codeClose),
  run: (v) => toggleDualFormat(v, marker, codeOpen, codeClose),
});

const PRIMARY_TOOLBAR_ACTIONS: ToolbarAction[] = [
  { ...dualFormatAction("bold", t("Bold"), "**", "<b>", "</b>"), shortcut: { id: "editor:toggle-bold", fallback: "Mod+B" } },
  { ...dualFormatAction("italic", t("Italic"), "*", "<i>", "</i>"), shortcut: { id: "editor:toggle-italics", fallback: "Mod+I" } },
  {
    icon: "underline",
    tooltip: t("Underline"),
    marker: "<u>",
    endMarker: "</u>",
    isActive: isUnderlineActive,
    run: toggleUnderline,
    shortcut: { id: "notion-operation:toggle-underline", fallback: "Mod+U" },
  },
  // Obsidian ships its strikethrough command unbound: the tooltip names a
  // chord only once one is assigned.
  {
    ...dualFormatAction("strikethrough", t("Strikethrough"), "~~", "<s>", "</s>"),
    shortcut: { id: "editor:toggle-strikethrough", fallback: null },
  },
];

const SECONDARY_TOOLBAR_ACTIONS: ToolbarAction[] = [
  {
    icon: "code",
    tooltip: t("Inline code"),
    marker: "`",
    run: (v) => toggleWrap(v, "`"),
    disabledInCode: true,
    // Unbound in Obsidian by default (⌘E switches to Reading view).
    shortcut: { id: "editor:toggle-code", fallback: null },
  },
];

function makeToolbarPlugin(plugin: OperationLikePlugin) {
  return ViewPlugin.fromClass(
    class ToolbarView {
      view: EditorView;
      doc: Document;
      win: Window & typeof globalThis;
      toolbar: HTMLElement;
      buttons: { el: HTMLElement; action: ToolbarAction }[] = [];

      // Document-level: callout/table widgets swallow mouseup before it
      // reaches the editor DOM, but it still bubbles to the document.
      onMouseUp = (e: MouseEvent) => {
        // A right-click opens a context menu over the selection; the
        // toolbar would only sit under it (see onContextMenu).
        if (e.button !== 0) return;
        const target = e.target as HTMLElement | null;
        if ((target && this.toolbar.contains(target)) || isBlockMenuTarget(target)) return;
        // "Did this click land in my editor?" has to be answered NOW. The
        // wait below lets the selection settle, but a click that opens a
        // rendered block for editing — a Callout, a table — replaces the
        // very DOM it came from, and by the time the timer runs the event's
        // target is inside nothing at all. Asked late, the answer was no,
        // and selecting a word in a Callout title that was not already open
        // brought up no toolbar: the first click opened the box, the second
        // selected the word, and the check then threw the result away.
        const inside = !!target && this.view.dom.contains(target);
        this.win.setTimeout(() => {
          if (this.doc.body.classList.contains(BLOCK_MENU_OPEN_CLASS)) {
            this.hide();
            return;
          }
          if (this.view.hasFocus || inside) {
            this.maybeShow();
          }
        }, 0);
      };
      onKeyUp = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          // The link card closed on this Escape's keydown and handed the
          // selection back: the toolbar returns over it.
          if (RESHOW_TOOLBAR_AFTER_ESC.delete(this.view)) {
            this.scheduleShow(0);
            return;
          }
          return this.hide();
        }
        // Follow the real selection: covers Shift+arrows, Cmd+A, etc. A
        // selection still growing under held Shift+arrows waits until the
        // keys settle, so the toolbar does not chase every step; one that
        // has not moved since the last show (a toggled format, say)
        // refreshes at once.
        if (!this.view.state.selection.main.empty) {
          const sel = this.view.state.selection.main;
          const moved =
            !this.lastShown || this.lastShown.from !== sel.from || this.lastShown.to !== sel.to;
          return moved ? this.scheduleShow(150) : this.maybeShow();
        }
        const navigation = new Set([
          "Tab",
          "Enter",
          "ArrowLeft",
          "ArrowRight",
          "ArrowUp",
          "ArrowDown",
          "Home",
          "End",
        ]);
        if (navigation.has(e.key) && this.tableTarget()) this.maybeShow();
        else this.hide(); // typing should not leave chrome over the cell
      };
      // Hide instantly when a click starts anywhere outside the toolbar —
      // prevents a stale toolbar from lingering while the selection moves.
      onMouseDown = (e: MouseEvent) => {
        const target = e.target as HTMLElement | null;
        if (target && this.toolbar.contains(target)) return;
        // The overflow menu belongs to the toolbar: a click in it is not
        // a click elsewhere.
        if (isBlockMenuTarget(target)) return;
        this.hide();
      };
      onBlockMenuOpen = () => this.hide();
      // Capture phase: the editor's own contextmenu handlers stop
      // propagation before the document sees the bubbling event.
      onContextMenu = (e: MouseEvent) => {
        const target = e.target as Node | null;
        if (target && this.toolbar.contains(target)) return;
        this.hide();
      };
      hideIfFocusOutside = () => {
        const active = this.doc.activeElement;
        if (
          active &&
          (this.toolbar.contains(active) ||
            (this.view.dom.contains(active) && !this.focusInNestedEditor()))
        ) {
          return;
        }
        this.hide();
      };
      onBlur = () => this.win.setTimeout(this.hideIfFocusOutside, 0);
      onToolbarFocusOut = () => this.win.setTimeout(this.hideIfFocusOutside, 0);
      // A scroll used to hide the toolbar outright. But the editor scrolls
      // for reasons that have nothing to do with the selection — a block
      // opening for editing under the pointer shifts the text by a few
      // pixels, and CodeMirror scrolls the caret into view — so selecting a
      // word in a Callout that was not already open showed the toolbar and
      // took it away again five milliseconds later. The toolbar is anchored
      // to the selection: follow it, and let the handlers that watch the
      // selection decide when there is nothing left to show. Scrolled far
      // enough that the selection leaves the pane, it goes.
      onScroll = (e: Event) => {
        const t = e.target as Node | null;
        if (t && this.toolbar.contains(t)) return;
        if (this.toolbar.style.display === "none") return;
        const rect = this.selRect();
        const pane = this.view.dom
          .closest(".workspace-leaf-content")
          ?.getBoundingClientRect();
        if (
          rect &&
          pane &&
          (rect.bottom < pane.top || rect.top > pane.bottom)
        ) {
          this.hide();
          return;
        }
        this.schedulePosition();
      };
      positionFrame: number | null = null;
      schedulePosition = () => {
        if (this.positionFrame != null) this.win.cancelAnimationFrame(this.positionFrame);
        this.positionFrame = this.win.requestAnimationFrame(() => {
          this.positionFrame = null;
          if (this.toolbar.isConnected && this.toolbar.style.display !== "none") this.position();
        });
      };
      onResize = () => this.schedulePosition();
      /** The one pending re-show after a toolbar action; scheduling again
       *  replaces it, and hide()/destroy() drop it. */
      showTimer: number | null = null;
      scheduleShow = (delay = 0) => {
        if (this.showTimer != null) this.win.clearTimeout(this.showTimer);
        this.showTimer = this.win.setTimeout(() => {
          this.showTimer = null;
          this.maybeShow();
        }, delay);
      };
      /** The selection the toolbar was last shown for. */
      lastShown: { from: number; to: number } | null = null;
      /** Buttons whose tooltip names a hotkey; the plugin's own are
       *  re-read on every show so a rebind is reflected without a reload. */
      hinted: { el: HTMLElement; label: string; shortcut: { id: string; fallback: string | null } }[] = [];
      /** Tooltips name the chord Obsidian really has for each command, and
       *  aria-keyshortcuts announces that same chord — or neither does. */
      refreshHints(pluginOnly = false) {
        for (const { el, label, shortcut } of this.hinted) {
          if (pluginOnly && !shortcut.id.startsWith("notion-operation:")) continue;
          const bound = commandHotkey(plugin.app, shortcut.id, shortcut.fallback);
          const hint = commandShortcut(plugin.app, shortcut.id, shortcut.fallback);
          el.setAttribute("aria-label", hint ? `${label} · ${hint}` : label);
          if (bound?.key) {
            el.setAttribute("aria-keyshortcuts", ariaKeyshortcuts([...bound.modifiers, bound.key].join("+")));
          } else {
            el.removeAttribute("aria-keyshortcuts");
          }
        }
      }
      onToolbarKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          this.hide();
          this.view.focus();
          return;
        }
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        const current = e.target as HTMLButtonElement | null;
        const row = current?.closest(".nf-toolbar-row");
        if (!row || current?.tagName !== "BUTTON") return;
        const buttons = Array.from(
          row.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")
        ).filter((button) => button.style.display !== "none");
        const index = buttons.indexOf(current);
        if (index < 0 || buttons.length < 2) return;
        e.preventDefault();
        const delta = e.key === "ArrowRight" ? 1 : -1;
        buttons[(index + delta + buttons.length) % buttons.length].focus();
      };
      onEditorKeyDown = (e: KeyboardEvent) => {
        if (!e.altKey || e.key !== "F10") return;
        e.preventDefault();
        e.stopPropagation();
        this.maybeShow();
        const row =
          this.tableRow.style.display !== "none" ? this.tableRow : this.mainRow;
        row.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
      };

      mainRow!: HTMLElement;
      tableRow!: HTMLElement;
      palRow!: HTMLElement;
      palMode: "none" | "color" | "bg" | "cell" | "table" = "none";
      colorBtn!: HTMLButtonElement;
      bgBtn!: HTMLButtonElement;
      cellBtn!: HTMLButtonElement;
      tblBtn!: HTMLButtonElement;
      insertRowBtn!: HTMLButtonElement;
      insertColBtn!: HTMLButtonElement;
      deleteRowBtn!: HTMLButtonElement;
      deleteColBtn!: HTMLButtonElement;
      moreBtn!: HTMLButtonElement;
      alignBtns: Partial<Record<ColumnAlign, HTMLButtonElement>> = {};

      constructor(view: EditorView) {
        this.view = view;
        this.doc = view.dom.ownerDocument;
        this.win = (this.doc.defaultView ?? window) as Window & typeof globalThis;
        this.toolbar = this.doc.body.createDiv({ cls: "nf-toolbar" });
        this.toolbar.setAttribute("role", "toolbar");
        this.toolbar.setAttribute("aria-label", t("Formatting toolbar"));
        this.toolbar.setAttribute("aria-keyshortcuts", "Alt+F10");
        this.toolbar.style.display = "none";
        this.mainRow = this.toolbar.createDiv({ cls: "nf-toolbar-row nf-toolbar-main" });
        this.tableRow = this.toolbar.createDiv({ cls: "nf-toolbar-row nf-toolbar-table" });
        this.tableRow.setAttribute("role", "group");
        this.tableRow.setAttribute("aria-label", t("Table actions"));
        this.tableRow.style.display = "none";
        this.palRow = this.toolbar.createDiv({ cls: "nf-toolbar-row nf-toolbar-palette" });
        this.palRow.setAttribute("role", "group");
        this.palRow.style.display = "none";

        const mkBtn = (
          parent: HTMLElement,
          icon: string,
          label: string,
          shortcut?: { id: string; fallback: string | null }
        ) => {
          const btn = parent.createEl("button", {
            cls: "nf-toolbar-btn",
            attr: {
              "aria-label": label,
              "data-tooltip-position": "top",
              type: "button",
            },
          });
          setIcon(btn, icon);
          if (shortcut) this.hinted.push({ el: btn, label, shortcut });
          return btn;
        };
        const onPress = (btn: HTMLButtonElement, run: () => void) => {
          // Preventing mousedown keeps the editor selection intact; click
          // handles mouse, touch, and keyboard activation uniformly.
          btn.addEventListener("mousedown", (e) => e.preventDefault());
          btn.addEventListener("click", (e) => {
            e.preventDefault();
            if (!btn.disabled) run();
          });
        };
        const mkSep = (parent = this.mainRow) => parent.createDiv({ cls: "nf-toolbar-sep" });

        for (const action of PRIMARY_TOOLBAR_ACTIONS) {
          const btn = mkBtn(this.mainRow, action.icon, action.tooltip, action.shortcut);
          onPress(btn, () => {
            action.run(this.view);
            this.scheduleShow();
          });
          this.buttons.push({ el: btn, action });
        }
        mkSep(this.mainRow);

        // Text color + highlight color open palettes.
        this.colorBtn = mkBtn(this.mainRow, "baseline", t("Text and highlight color"));
        onPress(this.colorBtn, () => this.togglePalette("color"));
        this.bgBtn = mkBtn(this.mainRow, "highlighter", t("Highlight color"), {
          id: "notion-operation:apply-last-highlight-color",
          fallback: "Mod+Shift+H",
        });
        onPress(this.bgBtn, () => this.togglePalette("bg"));
        // Both kinds share the visible color button; keep the background
        // control for the existing command and shortcut plumbing.
        this.bgBtn.style.display = "none";
        // styles.css paints the run's colour as a bar under these two
        // icons (--nf-current-color), which sets them apart from a lit Bold.
        this.colorBtn.addClass("nf-color-btn");
        this.bgBtn.addClass("nf-color-btn");
        mkSep(this.mainRow);

        for (const action of SECONDARY_TOOLBAR_ACTIONS) {
          const btn = mkBtn(this.mainRow, action.icon, action.tooltip, action.shortcut);
          onPress(btn, () => {
            action.run(this.view);
            this.scheduleShow();
          });
          this.buttons.push({ el: btn, action });
        }

        // Link — plugin-bound (the popover needs the operation scope and
        // the workspace to open note links), so it lives here rather than
        // in the module-level action tables. Lit while the selection sits
        // in an inline link or a wikilink, whose card then edits it.
        const linkAction: ToolbarAction = {
          icon: "link",
          tooltip: t("Link"),
          isActive: (state) => enclosingLinkOnLine(state) != null || enclosingWikiLinkOnLine(state) != null,
          run: (v) => openLinkPopover(v, plugin),
          disabledInCode: true,
          shortcut: { id: "editor:insert-link", fallback: "Mod+K" },
        };
        const linkBtn = mkBtn(this.mainRow, linkAction.icon, linkAction.tooltip, linkAction.shortcut);
        onPress(linkBtn, () => {
          linkAction.run(this.view);
          this.scheduleShow();
        });
        this.buttons.push({ el: linkBtn, action: linkAction });

        // Comment on the selection — plugin-bound (the modal needs App),
        // so it lives outside the module-level action tables.
        const commentAction: ToolbarAction = {
          icon: "message-square-plus",
          tooltip: t("Add comment"),
          run: (v) => plugin.comments.add(v),
          disabledInCode: true,
          requiresCommenting: true,
          shortcut: { id: "notion-operation:add-comment", fallback: "Mod+Shift+M" },
        };
        const commentBtn = mkBtn(this.mainRow, commentAction.icon, commentAction.tooltip, commentAction.shortcut);
        onPress(commentBtn, () => commentAction.run(this.view));
        this.buttons.push({ el: commentBtn, action: commentAction });

        const clearBtn = mkBtn(this.mainRow, "remove-formatting", t("Clear formatting"), {
          id: "notion-operation:clear-formatting",
          fallback: "Mod+\\",
        });
        onPress(clearBtn, () => {
          clearInlineFormatting(this.view);
          this.scheduleShow();
        });

        // A dedicated table row stays compact and discoverable. It appears
        // on a simple cell click (no text selection required), while text
        // formatting remains in the row above when text is selected.
        const label = this.tableRow.createSpan({ cls: "nf-toolbar-label" });
        label.setText(t("Table"));
        const tableBtn = (icon: string, title: string, run: () => void) => {
          const btn = mkBtn(this.tableRow, icon, t(title));
          onPress(btn, run);
          return btn;
        };

        this.insertRowBtn = tableBtn("arrow-down-to-line", "Insert row below", () =>
          this.applyTableEdit(
            (text, row) => tableInsertRow(text, row, "below"),
            (row, col, oldText) => ({
              row: tableInsertRowIndex(oldText, row, "below"),
              col,
            })
          )
        );
        this.insertColBtn = tableBtn("arrow-right-to-line", "Insert column right", () =>
          this.applyTableEdit(
            (text, _row, col) => tableInsertColumn(text, col, "right"),
            (row, col) => ({ row, col: col + 1 })
          )
        );
        mkSep(this.tableRow);

        const align = (value: ColumnAlign, title: string, icon: string) => {
          const btn = tableBtn(icon, title, () =>
            this.applyTableEdit(
              (text, _row, col) => tableSetAlignment(text, col, value),
              (row, col) => ({ row, col })
            )
          );
          this.alignBtns[value] = btn;
        };
        align("none", "Default alignment", "align-justify");
        align("left", "Align left", "align-left");
        align("center", "Align center", "align-center");
        align("right", "Align right", "align-right");
        mkSep(this.tableRow);

        this.cellBtn = tableBtn("paint-bucket", "Cell background", () =>
          this.togglePalette("cell")
        );
        this.tblBtn = tableBtn("table", "Table background", () =>
          this.togglePalette("table")
        );
        tableBtn("wand-2", "Format table", () =>
          this.applyTableEdit(
            (text) => formatTable(text),
            (row, col, _oldText, newText) => ({
              row: nearestTableDataRow(newText, row),
              col,
            })
          )
        );
        mkSep(this.tableRow);

        // Two glyphs, not one trash can twice: which delete a button is
        // should show before its tooltip does.
        this.deleteRowBtn = tableBtn(TABLE_DELETE_ICONS.row, "Delete row", () =>
          this.applyTableEdit(
            (text, row) => tableDeleteRow(text, row),
            (row, col, _oldText, newText) => ({
              row: nearestTableDataRow(newText, row),
              col,
            })
          )
        );
        this.deleteRowBtn.classList.add("is-danger");
        this.deleteColBtn = tableBtn(TABLE_DELETE_ICONS.column, "Delete column", () =>
          this.applyTableEdit(
            (text, _row, col) => tableDeleteColumn(text, col),
            (row, col, _oldText, newText) => ({
              row,
              col: Math.min(
                col,
                Math.max(0, ...newText.split("\n").map((line) => parseRow(line).length - 1))
              ),
            })
          )
        );
        this.deleteColBtn.classList.add("is-danger");
        mkSep(this.tableRow);
        this.moreBtn = tableBtn("more-horizontal", "More table actions", () =>
          this.openTableOverflow()
        );
        this.moreBtn.setAttribute("aria-haspopup", "true");
        this.moreBtn.setAttribute("aria-expanded", "false");

        for (const btn of [this.colorBtn, this.bgBtn, this.cellBtn, this.tblBtn]) {
          btn.setAttribute("aria-expanded", "false");
          btn.setAttribute("aria-haspopup", "true");
        }

        this.refreshHints();
        TOOLBAR_HANDLES.set(view, this.handle);
        this.doc.addEventListener("mouseup", this.onMouseUp);
        this.doc.addEventListener("mousedown", this.onMouseDown);
        this.doc.addEventListener("contextmenu", this.onContextMenu, true);
        this.doc.addEventListener(BLOCK_MENU_OPEN_EVENT, this.onBlockMenuOpen);
        this.doc.addEventListener("scroll", this.onScroll, true);
        this.win.addEventListener("resize", this.onResize);
        this.toolbar.addEventListener("keydown", this.onToolbarKeyDown);
        this.toolbar.addEventListener("focusout", this.onToolbarFocusOut);
        view.dom.addEventListener("keydown", this.onEditorKeyDown);
        view.dom.addEventListener("keyup", this.onKeyUp);
        view.contentDOM.addEventListener("blur", this.onBlur);
        // A Live Preview table cell's editor is built by the click that
        // opens it, after that click's mouseup has fired, so onMouseUp never
        // ran for it and the table row showed only on a second click. Show
        // it once the cell has settled with focus. The cell test runs in
        // the frame: at construction the editor may not be in the cell yet.
        this.win.requestAnimationFrame(() =>
          guard("toolbar cell show", () => {}, () => {
            if (this.view.dom.closest("td, th") && this.view.hasFocus) this.scheduleShow(0);
          })
        );
      }

      /** Focus sits in an editor nested inside this one (a table cell, a
       *  column): that editor's own toolbar serves it, not this one. */
      focusInNestedEditor(): boolean {
        const content = this.doc.activeElement?.closest(".cm-content");
        return !!content && content !== this.view.contentDOM && this.view.dom.contains(content);
      }

      /** Current table and cell, for both raw Markdown and Live Preview's
       * embedded cell editor. All contextual actions share this one mapping
       * so color, structure, alignment, and deletion cannot drift apart. */
      tableTarget(): TableToolbarTarget | null {
        const td = this.view.dom.closest("td, th") as HTMLTableCellElement | null;
        if (td) {
          const widget = this.view.dom.closest(".cm-embed-block");
          const outerEl = widget?.parentElement?.closest(".cm-editor");
          const outer = outerEl ? EditorView.findFromDOM(outerEl as HTMLElement) : null;
          if (!widget || !outer) return null;
          let pos: number;
          try {
            pos = outer.posAtDOM(widget);
          } catch {
            return null;
          }
          const doc = outer.state.doc;
          const range = getTableRange(doc, doc.lineAt(pos).number, cachedFences(doc));
          if (!range) return null;
          const from = doc.line(range.startLine).from;
          const to = doc.line(range.endLine).to;
          const text = doc.sliceString(from, to);
          const lines = text.split("\n");
          const d = lines.findIndex(isDelimRow);
          const renderedRow = (td.parentElement as HTMLTableRowElement).rowIndex;
          // Rendered row → markdown line: the delimiter follows the header
          // but is not rendered, so body row indices skip over it.
          const row =
            renderedRow === 0 ? Math.max(0, d - 1) : d < 0 ? renderedRow : d + renderedRow;
          return {
            kind: "widget",
            view: outer,
            from,
            to,
            text,
            row,
            col: td.cellIndex,
          };
        }

        const state = this.view.state;
        const sel = state.selection.main;
        const doc = state.doc;
        const line = doc.lineAt(sel.head);
        if (!isTableRow(line.text)) return null;
        const range = getTableRange(doc, line.number, cachedFences(doc));
        if (!range) return null;
        const from = doc.line(range.startLine).from;
        const to = doc.line(range.endLine).to;
        // Live Preview renders the table as a widget whose cells have their
        // own editors; the outer caret on its source (right after /table,
        // before focus moves into the cell) is not a cell to act on. Raw
        // tables — Source mode, an open Callout — keep their target.
        if (isLivePreviewEditor(this.view) && tableRenderedAsWidget(this.view, from, to)) {
          return null;
        }
        return {
          kind: "source",
          view: this.view,
          from,
          to,
          text: doc.sliceString(from, to),
          row: line.number - range.startLine,
          col: cellAt(line.text, sel.head - line.from),
        };
      }

      tableKind(): "widget" | "source" | null {
        return this.tableTarget()?.kind ?? null;
      }

      /** Apply a cursor-relative table transformation. Source-mode edits
       * keep the cursor in the nearest editable cell; Live Preview edits
       * update the owning outer editor and let Obsidian rebuild its widget. */
      applyTableEdit(
        edit: (text: string, row: number, col: number) => string,
        target?: (
          row: number,
          col: number,
          oldText: string,
          newText: string
        ) => { row: number; col: number }
      ) {
        this.applyTableEditTo(this.tableTarget(), edit, target);
      }

      /** The same edit against a table captured earlier: the overflow
       *  menu snapshots its target when it opens, since by the time a row
       *  is clicked the toolbar may be hidden and the cell no longer the
       *  active one. */
      applyTableEditTo(
        ctx: TableToolbarTarget | null,
        edit: (text: string, row: number, col: number) => string,
        target?: (
          row: number,
          col: number,
          oldText: string,
          newText: string
        ) => { row: number; col: number }
      ) {
        if (!ctx) return;
        const out = edit(ctx.text, ctx.row, ctx.col);
        if (out === ctx.text) return;
        const requested = target?.(ctx.row, ctx.col, ctx.text, out) ?? {
          row: ctx.row,
          col: ctx.col,
        };
        const anchor = tableCellAnchor(ctx.from, out, requested.row, requested.col);
        // Mouse activation keeps focus in the editor via preventDefault;
        // keyboard activation focuses a toolbar button. Restore that latter
        // path after the edit so typing/navigation never gets stranded on a
        // button that has just been hidden or rebuilt.
        const restoreEditorFocus = this.toolbar.contains(this.doc.activeElement);
        this.hide();
        if (ctx.kind === "source") {
          ctx.view.dispatch({
            changes: { from: ctx.from, to: ctx.to, insert: out },
            selection: { anchor },
            userEvent: "input.table",
          });
          if (restoreEditorFocus) this.win.requestAnimationFrame(() => ctx.view.focus());
          return;
        }
        // Live Preview: the edit rebuilds the table widget, and with it the
        // cell editor this toolbar belongs to, so focus fell to <body> and
        // typing went nowhere. Once the new widget is in, put the outer
        // caret in the target cell: Obsidian opens that cell's editor, and
        // its own toolbar shows itself (see the constructor). `this` is
        // destroyed by then; only the outer view is touched.
        ctx.view.dispatch({
          changes: { from: ctx.from, to: ctx.to, insert: out },
          userEvent: "input.table",
        });
        const outer = ctx.view;
        this.win.requestAnimationFrame(() =>
          guard("table edit focus", () => {}, () => {
            if (!outer.dom.isConnected) return;
            if (outer.state.doc.sliceString(ctx.from, ctx.from + out.length) !== out) return;
            outer.dispatch({ selection: { anchor } });
            outer.focus();
          })
        );
      }

      /** The rest of the table actions, behind the "…" button: the ones
       *  the row has no room for. Built from a snapshot of the target so
       *  the rows keep working after the toolbar hides. */
      openTableOverflow() {
        const ctx = this.tableTarget();
        if (!ctx) return;
        const menuHost = this.doc.body.createDiv({ cls: "nf-block-menu-anchor" });
        const menu = trackMenu(
          tagBlockMenu(new Menu()).setUseNativeMenu(false).setParentElement(menuHost),
          () => {
            menuHost.remove();
            this.moreBtn.setAttribute("aria-expanded", "false");
          }
        );
        this.moreBtn.setAttribute("aria-expanded", "true");
        const startLine = ctx.view.state.doc.lineAt(ctx.from).number;
        const endLine = ctx.view.state.doc.lineAt(ctx.to).number;
        const lines = ctx.text.split("\n");
        const d = lines.findIndex(isDelimRow);
        const onBodyRow = !isDelimRow(lines[ctx.row] ?? "") && ctx.row > (d < 0 ? 0 : d);
        const nCols = Math.max(1, ...lines.map((line) => parseRow(line).length));
        const add = (
          title: string,
          icon: string,
          run: () => void,
          opts: { disabled?: boolean; warning?: boolean } = {}
        ) =>
          menu.addItem((item: MenuItem) => {
            item.setTitle(t(title)).setIcon(icon);
            if (opts.disabled) item.setDisabled(true);
            if (opts.warning) item.setWarning(true);
            if (!opts.disabled) item.onClick(run);
          });
        const addEdit = (
          title: string,
          icon: string,
          recipe: TableEditRecipe,
          opts: { disabled?: boolean; warning?: boolean } = {}
        ) => add(title, icon, () => this.applyTableEditTo(ctx, recipe.edit, recipe.target), opts);

        addEdit("Insert row above", "arrow-up-to-line", {
          edit: (text, row) => tableInsertRow(text, row, "above"),
          target: (row, col, oldText) => ({ row: tableInsertRowIndex(oldText, row, "above"), col }),
        });
        addEdit("Insert column left", "arrow-left-to-line", {
          edit: (text, _row, col) => tableInsertColumn(text, col, "left"),
          target: (row, col) => ({ row, col }),
        });
        const caption = tableCaptionMeta(ctx.view.state.doc, endLine);
        add(caption?.caption ? "Edit caption" : "Add caption", "captions", () => {
          this.hide();
          editBlockCaption(ctx.view, "table", startLine);
        });
        menu.addSeparator();
        for (const { kind, title, icon } of TABLE_STRUCTURE_ROWS) {
          if (kind === "sort-asc") menu.addSeparator();
          addEdit(title, icon, tableEditRecipe(kind), {
            disabled: !tableStructureEditEnabled(ctx.text, ctx.row, ctx.col, kind),
          });
        }
        menu.addSeparator();
        addEdit(
          "Delete row",
          TABLE_DELETE_ICONS.row,
          {
            edit: (text, row) => tableDeleteRow(text, row),
            target: (row, col, _oldText, newText) => ({ row: nearestTableDataRow(newText, row), col }),
          },
          { disabled: !onBodyRow, warning: onBodyRow }
        );
        addEdit(
          "Delete column",
          TABLE_DELETE_ICONS.column,
          {
            edit: (text, _row, col) => tableDeleteColumn(text, col),
            target: (row, col, _oldText, newText) => ({
              row,
              col: Math.min(
                col,
                Math.max(0, ...newText.split("\n").map((line) => parseRow(line).length - 1))
              ),
            }),
          },
          { disabled: nCols <= 1, warning: nCols > 1 }
        );
        const rect = this.moreBtn.getBoundingClientRect();
        menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 }, this.doc);
      }

      applyTableColor(scope: "cell" | "table", color: string | null) {
        this.applyTableEdit(
          (text, row, col) =>
            scope === "table" ? tableWithBg(text, color) : setCellBgAt(text, row, col, color),
          (row, col) => ({ row, col })
        );
      }

      togglePalette(mode: "color" | "bg" | "cell" | "table") {
        const inline = (value: typeof this.palMode) => value === "color" || value === "bg";
        this.palMode = this.palMode === mode || (inline(this.palMode) && inline(mode)) ? "none" : mode;
        this.colorBtn.classList.toggle("is-open", this.palMode === "color" || this.palMode === "bg");
        this.bgBtn.classList.toggle("is-open", this.palMode === "bg");
        this.cellBtn.classList.toggle("is-open", this.palMode === "cell");
        this.tblBtn.classList.toggle("is-open", this.palMode === "table");
        this.colorBtn.setAttribute("aria-expanded", String(this.palMode === "color" || this.palMode === "bg"));
        this.bgBtn.setAttribute("aria-expanded", String(this.palMode === "bg"));
        this.cellBtn.setAttribute("aria-expanded", String(this.palMode === "cell"));
        this.tblBtn.setAttribute("aria-expanded", String(this.palMode === "table"));
        this.buildPalette();
        this.position();
      }

      buildPalette() {
        this.palRow.empty();
        this.palRow.classList.toggle("nf-inline-color-palette", this.palMode === "color" || this.palMode === "bg");
        if (this.palMode === "none") {
          this.palRow.style.display = "none";
          this.palRow.removeAttribute("aria-label");
          return;
        }
        const paletteLabel: Record<Exclude<typeof this.palMode, "none">, string> = {
          color: "Text color",
          bg: "Highlight color",
          cell: "Cell background",
          table: "Table background",
        };
        this.palRow.setAttribute("aria-label", t(paletteLabel[this.palMode]));
        this.palRow.style.display = "flex";
        const press = (button: HTMLButtonElement, run: () => void) => {
          button.addEventListener("mousedown", (e) => e.preventDefault());
          button.addEventListener("click", (e) => {
            e.preventDefault();
            run();
          });
        };

        // Cell / table background palettes: theme tints + remove.
        if (this.palMode === "cell" || this.palMode === "table") {
          const scope = this.palMode;
          const target = this.tableTarget();
          const current = target
            ? scope === "table"
              ? tableBgColor(target.text)
              : cellBgColorAt(target.text, target.row, target.col)
            : null;
          for (const name of PALETTE_COLORS) {
            const sw = this.palRow.createEl("button", {
              cls: "nf-swatch",
              attr: {
                "aria-label": t(COLOR_LABELS[name]),
                "aria-pressed": String(current === name),
                "data-tooltip-position": "top",
                type: "button",
              },
            });
            sw.classList.toggle("is-active", current === name);
            sw.style.backgroundColor = paletteTint(name, 0.35);
            press(sw, () => this.applyTableColor(scope, name));
          }
          // Remove is an action, never a state: no ring when nothing is set.
          const off = this.palRow.createEl("button", {
            cls: "nf-swatch nf-swatch-off",
            attr: {
              "aria-label": t("Remove color"),
              "data-tooltip-position": "top",
              type: "button",
            },
          });
          setIcon(off, "ban");
          press(off, () => this.applyTableColor(scope, null));
          return;
        }

        const pressed = (sw: HTMLButtonElement, active: boolean) => {
          sw.classList.toggle("is-active", active);
          sw.setAttribute("aria-pressed", String(active));
        };
        for (const kind of ["color", "bg"] as const) {
          const isText = kind === "color";
          const section = this.palRow.createDiv({ cls: `nf-palette-section nf-palette-${kind}` });
          section.createDiv({ cls: "nf-palette-heading", text: t(isText ? "Text color" : "Highlight color") });
          const row = section.createDiv({ cls: "nf-palette-swatches" });
          const current = currentInlineColor(this.view.state, kind);
          const paintSwatch = (sw: HTMLButtonElement, name: PaletteColor) => {
            const index = PALETTE_COLORS.indexOf(name);
            if (isText) {
              sw.setText("A");
              sw.style.setProperty("--nf-swatch-color", TEXT_COLORS[index]);
            } else {
              sw.classList.add("nf-swatch-background");
              sw.style.setProperty("--nf-swatch-bg", BG_COLORS[index]);
            }
          };
          const last = paletteChoice(
            isText ? plugin.settings.lastTextColor : plugin.settings.lastHighlightColor, kind
          );
          if (last) {
            const label = last === "default" ? t("Default highlight (==)") : t(COLOR_LABELS[last]);
            const sw = row.createEl("button", {
              cls: "nf-swatch nf-swatch-last",
              attr: { "aria-label": t("Last used: {color}").replace("{color}", label), "data-tooltip-position": "top", type: "button" },
            });
            if (last === "default") sw.classList.add("nf-swatch-default");
            else paintSwatch(sw, last);
            press(sw, () => { plugin.applyLastColor(this.view, kind); this.scheduleShow(); });
            row.createDiv({ cls: "nf-toolbar-sep" });
          }
          if (!isText) {
            const def = row.createEl("button", {
              cls: "nf-swatch nf-swatch-default",
              attr: { "aria-label": t("Default highlight (==)"), "data-tooltip-position": "top", type: "button" },
            });
            pressed(def, current === "default");
            press(def, () => { applyDefaultHighlight(this.view); plugin.rememberColor("bg", "default"); this.scheduleShow(); });
          }
          const colors = isText ? TEXT_COLORS : BG_COLORS;
          for (const [index, color] of colors.entries()) {
            const name = PALETTE_COLORS[index];
            const sw = row.createEl("button", {
              cls: "nf-swatch",
              attr: { "aria-label": t(COLOR_LABELS[name]), "data-tooltip-position": "top", type: "button" },
            });
            paintSwatch(sw, name);
            pressed(sw, current === name);
            press(sw, () => {
              if (isText) applyTextColor(this.view, color);
              else applyHighlightColor(this.view, color);
              plugin.rememberColor(kind, name);
              this.scheduleShow();
            });
          }
          const off = row.createEl("button", {
            cls: "nf-swatch nf-swatch-off",
            attr: { "aria-label": t("Remove color"), "data-tooltip-position": "top", type: "button" },
          });
          pressed(off, false);
          setIcon(off, "ban");
          press(off, () => {
            if (isText) applyTextColor(this.view, null);
            else removeHighlight(this.view);
            this.scheduleShow();
          });
        }
      }

      /** Screen rect of the selection. Falls back to the DOM selection when
       *  the editor positions sit inside a rendered widget (callouts,
       *  tables), where coordsAtPos returns null. */
      selRect(): { left: number; right: number; top: number; bottom: number } | null {
        const sel = this.view.state.selection.main;
        const start = this.view.coordsAtPos(sel.from);
        const endC = this.view.coordsAtPos(sel.to);
        if (start && endC) {
          return { left: start.left, right: endC.right, top: start.top, bottom: endC.bottom };
        }
        const domSel = this.win.getSelection();
        if (domSel && domSel.rangeCount > 0 && !domSel.isCollapsed) {
          const r = domSel.getRangeAt(0).getBoundingClientRect();
          if (r && (r.width > 0 || r.height > 0)) {
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
          }
        }
        return null;
      }

      position() {
        const r = this.selRect();
        if (!r) return;
        // The note's own area: .view-content leaves out the view header
        // (back/forward, title), which a toolbar near the top covered when
        // it clamped to the whole leaf. Nested cell and column editors find
        // the same area; their own scrollers are far too small.
        const area =
          this.view.dom.closest(".view-content") ??
          this.view.dom.closest(".workspace-leaf-content");
        const pane = toolbarPaneRect(
          area?.getBoundingClientRect() ?? null,
          this.win.innerWidth,
          this.win.innerHeight
        );
        const paneLeft = pane.left + 8;
        const paneRight = pane.right - 8;
        const paneTop = pane.top + 8;
        const paneBottom = pane.bottom - 8;
        this.toolbar.style.maxWidth = `${Math.max(1, paneRight - paneLeft)}px`;
        this.toolbar.style.maxHeight = `${Math.max(1, paneBottom - paneTop)}px`;
        // A narrow pane has no room for the "Table" label beside the
        // buttons; styles.css hides it under this class.
        this.toolbar.classList.toggle("is-narrow", paneRight - paneLeft < 480);
        // Layout boxes, not client rects: the entrance animation scales
        // the toolbar for its first frames and would shrink a client rect.
        const width = this.toolbar.offsetWidth;
        const height = this.toolbar.offsetHeight;
        const centerX = (r.left + r.right) / 2;
        let left = centerX - width / 2;
        const maxLeft = Math.max(paneLeft, paneRight - width);
        left = Math.max(paneLeft, Math.min(left, maxLeft));
        const above = r.top - height - 8;
        const below = r.bottom + 8;
        const opensAbove = above >= paneTop;
        let top = opensAbove ? above : below;
        const maxTop = Math.max(paneTop, paneBottom - height);
        top = Math.max(paneTop, Math.min(top, maxTop));
        let placement: "above" | "below" = opensAbove ? "above" : "below";
        // A caret in a rendered table cell shows the table-only bar: it
        // floats above the whole table (or below it), aligned with the
        // table's left edge, never over the rows a next click aims at.
        // A table whose top is scrolled away and whose bottom is too keeps
        // the placement beside the caret.
        if (this.view.state.selection.main.empty && this.tableTarget()?.kind === "widget") {
          const tableEl = this.view.dom.closest("table");
          const table = tableEl?.getBoundingClientRect();
          if (tableEl && table && table.height > 0) {
            // Vertically the table's widget, which also holds Obsidian's
            // column grips above the table and its add-row bar below: the
            // bar must not cover those either.
            const box = tableEl.closest(".cm-table-widget")?.getBoundingClientRect();
            const spot = tableToolbarTop({
              tableTop: Math.min(table.top, box?.height ? box.top : table.top),
              tableBottom: Math.max(table.bottom, box?.height ? box.bottom : table.bottom),
              height,
              paneTop,
              paneBottom,
              fallback: { top, placement },
            });
            top = spot.top;
            placement = spot.placement;
            if (spot.atTable) {
              left = tableToolbarLeft({
                tableLeft: table.left,
                width,
                paneLeft: pane.left,
                paneRight: pane.right,
              });
            }
          }
        }
        // styles.css picks the entrance keyframe from this before the
        // first visible frame; only the exact value "below" flips it.
        this.toolbar.setAttribute("data-placement", placement);
        this.toolbar.style.left = `${left}px`;
        this.toolbar.style.top = `${top}px`;
      }

      /** In Live Preview a table cell is its own embedded editor nested in
       *  the document editor, and both track a selection — only the editor
       *  that owns the DOM selection may show its toolbar, or two toolbars
       *  appear (the outer one positioned far from the cell). */
      ownsSelection(): boolean {
        const domSel = this.win.getSelection();
        const node = domSel?.anchorNode ?? null;
        const el =
          node instanceof this.win.Element ? node : node?.parentElement ?? null;
        const content = el?.closest(".cm-content");
        return !content || content === this.view.contentDOM;
      }

      maybeShow() {
        if (!this.toolbar.isConnected) return;
        if (!plugin.settings.floatingToolbar) return this.hide();
        if (this.doc.body.classList.contains(BLOCK_MENU_OPEN_CLASS)) return this.hide();
        if (this.focusInNestedEditor()) return this.hide();
        const sel = this.view.state.selection.main;
        const target = this.tableTarget();
        if (sel.empty && !target) return this.hide();
        if (!this.ownsSelection()) return this.hide();
        if (!this.selRect()) return this.hide();
        this.mainRow.style.display = sel.empty ? "none" : "flex";
        this.tableRow.style.display = target ? "flex" : "none";
        // Light up buttons whose format is already applied. Inline code and
        // links make no sense inside a fenced code block — gray them out.
        const inCode = inFenceBody(this.view.state);
        for (const { el, action } of this.buttons) {
          if (action.requiresCommenting) {
            el.style.display = plugin.settings.commenting ? "" : "none";
          }
          (el as HTMLButtonElement).disabled = Boolean(action.disabledInCode) && inCode;
          if (!action.marker && !action.isActive) continue;
          // Across lines an inline format (the marker actions, which
          // format line by line) is lit when every line's piece has it, as
          // after formatting two paragraphs. The link card is not.
          const isActive =
            action.isActive ??
            ((s: EditorState) => getWrapState(s, action.marker!, action.endMarker) !== "none");
          const active =
            !(el as HTMLButtonElement).disabled &&
            (action.marker ? segmentsActive(this.view.state, isActive) : isActive(this.view.state));
          el.classList.toggle("is-active", active);
          el.setAttribute("aria-pressed", String(active));
        }
        // The colour buttons light up inside a colour run and carry the
        // run's colour for the bar styles.css paints under the icon.
        for (const kind of ["color", "bg"] as const) {
          const btn = kind === "color" ? this.colorBtn : this.bgBtn;
          const current = sel.empty ? null : currentInlineColor(this.view.state, kind);
          btn.classList.toggle("is-active", current != null);
          const css = currentColorCss(current, kind);
          if (css) btn.style.setProperty("--nf-current-color", css);
          else btn.style.removeProperty("--nf-current-color");
        }
        this.refreshHints(true);
        if (target) {
          const lines = target.text.split("\n");
          const delimiter = lines.findIndex(isDelimRow);
          const onBodyRow =
            !isDelimRow(lines[target.row] ?? "") &&
            target.row > (delimiter < 0 ? 0 : delimiter);
          const nCols = Math.max(1, ...lines.map((line) => parseRow(line).length));
          this.deleteRowBtn.disabled = !onBodyRow;
          this.deleteColBtn.disabled = nCols <= 1;
          this.cellBtn.disabled = isDelimRow(lines[target.row] ?? "");
          const alignment = tableColumnAlignment(target.text, target.col);
          for (const value of ["none", "left", "center", "right"] as const) {
            const btn = this.alignBtns[value];
            if (!btn) continue;
            const active = alignment === value;
            btn.classList.toggle("is-active", active);
            btn.setAttribute("aria-pressed", String(active));
          }
        }
        if (!target && (this.palMode === "cell" || this.palMode === "table")) {
          this.palMode = "none";
          this.buildPalette();
        }
        this.toolbar.style.display = "flex";
        this.lastShown = { from: sel.from, to: sel.to };
        this.position();
      }

      hide() {
        this.lastShown = null;
        if (this.showTimer != null) {
          this.win.clearTimeout(this.showTimer);
          this.showTimer = null;
        }
        this.toolbar.style.display = "none";
        this.palMode = "none";
        this.palRow.style.display = "none";
        this.palRow.empty();
        this.colorBtn?.classList.remove("is-open");
        this.bgBtn?.classList.remove("is-open");
        this.cellBtn?.classList.remove("is-open");
        this.tblBtn?.classList.remove("is-open");
        for (const btn of [this.colorBtn, this.bgBtn, this.cellBtn, this.tblBtn]) {
          btn?.setAttribute("aria-expanded", "false");
        }
      }

      update(update: ViewUpdate) {
        if (update.docChanged && this.view.state.selection.main.empty) this.hide();
        // coordsAtPos reads layout and is illegal synchronously inside a CM6
        // ViewPlugin.update. Defer geometry-driven repositioning a frame.
        else if (update.geometryChanged && this.toolbar.style.display !== "none") {
          this.schedulePosition();
        }
        // A text selection collapsed by anything other than a click or a
        // key (a command, a document replaced with setValue + setCursor)
        // leaves nothing to format: the bar would linger over the next line
        // and swallow a click. A table row stays; its own handlers decide.
        if (
          update.selectionSet &&
          this.view.state.selection.main.empty &&
          this.toolbar.style.display !== "none" &&
          this.tableRow.style.display === "none"
        ) {
          this.hide();
        }
        // A table cell's editor gaining focus (a click, a table action
        // moving the caret into its cell) brings the table row up.
        if (update.focusChanged && this.view.hasFocus && this.view.dom.closest("td, th")) {
          this.scheduleShow(0);
        }
      }

      /** What openLinkPopover and the colour commands reach this by. */
      handle: ToolbarHandle = {
        show: () => this.maybeShow(),
        openPalette: (mode) => this.openPalette(mode),
      };

      /** The toolbar over the selection with a colour row open and its
       *  first swatch focused, for the "Text color…" and "Highlight
       *  color…" commands. False when there is nothing to colour. */
      openPalette(mode: "color" | "bg"): boolean {
        if (this.view.state.selection.main.empty) return false;
        this.maybeShow();
        if (this.toolbar.style.display === "none" || this.mainRow.style.display === "none") return false;
        if (this.palMode !== "color" && this.palMode !== "bg") this.togglePalette(mode);
        const swatch = this.palRow.querySelector<HTMLButtonElement>(`.nf-palette-${mode} button:not(:disabled)`);
        swatch?.focus();
        return swatch != null;
      }

      destroy() {
        if (TOOLBAR_HANDLES.get(this.view) === this.handle) TOOLBAR_HANDLES.delete(this.view);
        this.doc.removeEventListener("mouseup", this.onMouseUp);
        this.doc.removeEventListener("mousedown", this.onMouseDown);
        this.doc.removeEventListener("contextmenu", this.onContextMenu, true);
        this.doc.removeEventListener(BLOCK_MENU_OPEN_EVENT, this.onBlockMenuOpen);
        this.doc.removeEventListener("scroll", this.onScroll, true);
        this.win.removeEventListener("resize", this.onResize);
        this.toolbar.removeEventListener("keydown", this.onToolbarKeyDown);
        this.toolbar.removeEventListener("focusout", this.onToolbarFocusOut);
        if (this.positionFrame != null) this.win.cancelAnimationFrame(this.positionFrame);
        if (this.showTimer != null) {
          this.win.clearTimeout(this.showTimer);
          this.showTimer = null;
        }
        this.view.dom.removeEventListener("keydown", this.onEditorKeyDown);
        this.view.dom.removeEventListener("keyup", this.onKeyUp);
        this.view.contentDOM.removeEventListener("blur", this.onBlur);
        this.toolbar.remove();
      }
    }
  );
}


  return { makeToolbarPlugin };
}
