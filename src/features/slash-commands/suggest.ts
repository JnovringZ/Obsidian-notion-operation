import {
  EditorSuggest,
  Notice,
  setIcon,
  type App,
  type Editor,
  type EditorPosition,
  type EditorSuggestContext,
  type EditorSuggestTriggerInfo,
  type TFile,
} from "obsidian";
import type { EditorView } from "@codemirror/view";
import { EditorOperationScope } from "../../shared/editor/operation-scope";
import { indentWidth } from "../../shared/markdown/indentation";
import { quoteMarkerPrefix, structuralContentPrefix } from "../../shared/markdown/structure";
import { bareListMarkerRow, listContentIndent } from "../lists";
import { buildTableTemplate } from "../tables";
import { t } from "../../shared/i18n";
import {
  DEFAULT_SLASH_FORMATS,
  parseSlashTableSize,
  RE_SLASH_TRIGGER,
  slashEntries,
  slashMenuLayout,
  slashQuoteSeams,
  type SlashCommand,
  type SlashCommandCatalog,
  type SlashDateFormats,
  type SlashTableSize,
} from "./commands";
import { slashCommandEnabled, searchSlashCommands } from "./search";
import { runTemplateEntry } from "./templates";
import type { SlashSettings } from "./column-completion";

const RE_QUOTE = /^\s*>/;
const RE_QUOTE_PREFIX = /^(?:[ \t]*>)+[ \t]?/;

type TablePickerAnchor = { doc: Document; rect: DOMRect | null; x: number; y: number };

export interface SlashSuggestHost {
  app: App;
  settings: SlashSettings;
  operations: EditorOperationScope;
}

export interface SlashSuggestRuntime {
  catalog: SlashCommandCatalog;
  isInsideFence(doc: import("@codemirror/state").Text, line: number): boolean;
  caretOffDrawnOverRow(editor: Editor, pos: EditorPosition): EditorPosition;
  sourcePath(view: EditorView): string;
  suppressSlashHint(editor: Editor): void;
  tocSnippet(view: EditorView): string | null;
  applyBlockColor(editor: Editor, start: EditorPosition, end: EditorPosition, command: SlashCommand): void;
  openColumns(editor: Editor): void;
  applyLinePrefix(lineText: string, prefix: string): string;
}

function clampToLine(editor: Editor, pos: EditorPosition): EditorPosition {
  let length = pos.ch;
  try {
    length = (editor.getLine(pos.line) ?? "").length;
  } catch {
    // Keep the supplied position for minimal editor adapters.
  }
  return { line: pos.line, ch: Math.min(pos.ch, length) };
}

export class SlashSuggest extends EditorSuggest<SlashCommand> {
  plugin: SlashSuggestHost;
  private readonly runtime: SlashSuggestRuntime;
  tablePickerClose: (() => void) | null = null;
  /** The "4x6" typed after "/table", if any: choosing Table then inserts
   *  that size straight away instead of opening the picker. */
  tableSize: SlashTableSize | null = null;
  /** The list Obsidian is showing (the last getSuggestions answer): its
   *  top item is the one Enter takes without anyone having chosen it. */
  lastList: SlashCommand[] | null = null;

  constructor(plugin: SlashSuggestHost, runtime: SlashSuggestRuntime) {
    super(plugin.app);
    this.plugin = plugin;
    this.runtime = runtime;
    this.setInstructions([]);
  }

  onTrigger(
    cursor: EditorPosition,
    editor: Editor,
    _file: TFile | null
  ): EditorSuggestTriggerInfo | null {
    if (!this.plugin.settings.slashCommands) return null;
    const before = editor.getLine(cursor.line).slice(0, cursor.ch);
    // "/" opens the menu at line start, after whitespace/">", or after CJK
    // text/punctuation — CJK prose has no spaces before the slash. The
    // fullwidth "／" (what a CJK keyboard layout produces) triggers too.
    // The query also accepts CJK so Chinese keywords ("/表格") are typable.
    // Ranges: CJK punctuation+kana, unified ideographs, fullwidth forms.
    const m = before.match(RE_SLASH_TRIGGER);
    if (!m) return null;
    // Inside a code fence "/" is code, not a command.
    const view = (editor as unknown as { cm?: EditorView }).cm;
    const doc = view?.state?.doc;
    if (doc && this.runtime.isInsideFence(doc, cursor.line + 1)) return null;
    const start = before.length - m[1].length - 1; // include the "/"
    return {
      start: { line: cursor.line, ch: start },
      end: cursor,
      query: m[1],
    };
  }

  getSuggestions(ctx: EditorSuggestContext): SlashCommand[] {
    const { query, size } = parseSlashTableSize(ctx.query);
    this.tableSize = size;
    const entries = slashEntries(this.plugin, ctx.editor, this.runtime.catalog);
    const { commands } = slashMenuLayout(searchSlashCommands(entries, query, this.plugin.settings), query);
    this.lastList = commands;
    return commands;
  }

  renderSuggestion(cmd: SlashCommand, el: HTMLElement) {
    el.addClass("nf-slash-item");
    const group = cmd.group ?? "advanced";
    el.dataset.nfGroup = group;
    const iconEl = el.createDiv({ cls: "nf-slash-icon" });
    iconEl.dataset.nfGroup = group;
    setIcon(iconEl, cmd.icon);
    const main = el.createDiv({ cls: "nf-slash-main" });
    main.createDiv({ cls: "nf-slash-name", text: cmd.name });
    if (cmd.hint) el.createDiv({ cls: "nf-slash-hint", text: cmd.hint });
  }

  insertSnippet(
    editor: Editor,
    start: EditorPosition,
    end: EditorPosition,
    cmd: SlashCommand,
    template?: string
  ) {
    SlashSuggest.insertSnippetInto(editor, start, end, cmd, template, this.plugin.settings, this.runtime);
  }

  /** Shared by Obsidian's EditorSuggest and the visual column CodeMirror.
   * Keeping one serializer means `/callout`, `/code`, tables, list nesting,
   * and quote seams produce byte-for-byte identical Markdown in both. */
  static insertSnippetInto(
    editor: Editor,
    start: EditorPosition,
    end: EditorPosition,
    cmd: SlashCommand,
    /** Overrides the command's own text (a picked table size). */
    explicitTemplate?: string,
    formats: SlashDateFormats = DEFAULT_SLASH_FORMATS,
    caretRuntime?: Pick<SlashSuggestRuntime, "caretOffDrawnOverRow">
  ) {
    const template = explicitTemplate ?? cmd.resolve?.(formats) ?? cmd.insert;
    if (!template) return;
    if (cmd.id === "divider" && start.line === end.line) {
      const line = editor.getLine(start.line);
      const prefix = structuralContentPrefix(line);
      const separator = prefix.endsWith(">") ? " " : "";
      SlashSuggest.commitSnippet(editor, prefix + separator + template + "‸",
        { line: start.line, ch: 0 }, { line: start.line, ch: line.length }, caretRuntime);
      return;
    }
    if (cmd.block) {
      const bare = SlashSuggest.clearBareListMarker(editor, start, end, cmd);
      if (bare) start = end = bare;
    }
    let insert = template;
    let replaceStart = start;
    const lineAt = (n: number) => {
      try {
        return editor.getLine(n) ?? "";
      } catch {
        return "";
      }
    };
    if (cmd.block) {
      // Tables and dividers need the blank line everywhere; quote-family
      // blocks need it only where a paragraph would swallow them.
      const blankAbove = cmd.needsBlank || cmd.blankAbove;
      const lineText = lineAt(start.line);
      const before = lineText.slice(0, start.ch);
      const leading = before.match(/^\s*/)?.[0] ?? "";
      const lineIndent = indentWidth(leading);
      const prefixLines = (value: string, indent: number) => {
        const prefix = " ".repeat(indent);
        const rows = value.split("\n");
        // An empty row between the first and the last (the code template's
        // body) keeps the indent too: a truly blank row there would end the
        // list item, and the unclosed fence would swallow the rest of the note.
        return rows
          .map((line, i) =>
            line.length > 0 ? prefix + line : i > 0 && i < rows.length - 1 ? prefix : ""
          )
          .join("\n");
      };
      const qp = quoteMarkerPrefix(lineText);
      if (qp) {
        // Triggered inside a quote/Callout/column: the block must stay in
        // the block. Every template line keeps the "> " marker prefix, and
        // seams use marker-only lines — a truly blank line would split
        // the surrounding quote (and a column row) in two.
        const sep = qp.replace(/[ \t]+$/, "");
        const beyond = before.slice(Math.min(qp.length, before.length));
        // A list item inside the Callout owns the new block just as one
        // outside a quote does: the template lands on that item's content
        // column, so "/code" in "> - item" nests under the bullet instead
        // of becoming its sibling. Seam rows stay at the container's own
        // column — they belong to the box, not to the item.
        const quotedListIndent = listContentIndent(beyond);
        // An indented empty row (a bare list marker just cleared) keeps its
        // column on every template row, not only on the first.
        const rowPrefix =
          qp + (quotedListIndent != null ? " ".repeat(quotedListIndent) : /\S/.test(beyond) ? "" : beyond);
        const body = template.split("\n").join("\n" + rowPrefix);
        if (/\S/.test(beyond)) {
          insert = (blankAbove ? "\n" + sep : "") + "\n" + rowPrefix + body;
        } else {
          insert = body;
          if (
            blankAbove &&
            start.line > 0 &&
            /\S/.test(lineAt(start.line - 1).replace(RE_QUOTE_PREFIX, ""))
          ) {
            replaceStart = { line: start.line, ch: 0 };
            insert = sep + "\n" + rowPrefix + body;
          }
        }
        if (
          (cmd.sealBelow || blankAbove) &&
          /\S/.test(lineAt(start.line + 1).replace(RE_QUOTE_PREFIX, ""))
        ) {
          insert += "\n" + sep;
        }
        SlashSuggest.commitSnippet(editor, insert, replaceStart, end, caretRuntime);
        return;
      }
      const listIndent = listContentIndent(before);
      if (listIndent != null) {
        // "/callout" or "/code" typed in a list item becomes a child
        // block of that item. Every template line receives the exact safe
        // content-column indent; closing fences/body lines cannot escape.
        insert = (cmd.needsBlank ? "\n\n" : "\n") +
          prefixLines(template, listIndent);
      } else if (/\S/.test(before)) {
        // Mid-line trigger (common after CJK text): the block starts on
        // its own fresh line. Tables and dividers additionally need a
        // blank line, or they merge into the paragraph above / turn it
        // into a setext heading.
        insert = (blankAbove ? "\n\n" : "\n") +
          prefixLines(template, lineIndent);
      } else if (
        blankAbove &&
        start.line > 0 &&
        lineAt(start.line - 1).trim() !== ""
      ) {
        // Replace the raw whitespace too, normalizing mixed tab/space
        // prefixes before a structural block reaches Live Preview.
        replaceStart = { line: start.line, ch: 0 };
        insert = "\n" + prefixLines(template, lineIndent);
      } else {
        replaceStart = { line: start.line, ch: 0 };
        insert = prefixLines(template, lineIndent);
        // A quote-shaped block (the columns row) written straight under a
        // quote row would BE that quote's next row: under a Callout, the
        // Callout would show "[!nf-cols]" as text and swallow the columns.
        // Only there does it need the blank seam /callout always takes.
        if (!blankAbove && start.line > 0 && template.startsWith(">") && RE_QUOTE.test(lineAt(start.line - 1))) {
          insert = "\n" + insert;
        }
      }
    }
    // Callout-style blocks absorb the following line as lazy quote
    // continuation — keep a blank line between the block and the text.
    if (cmd.sealBelow) {
      const hasNext = typeof editor.lineCount === "function" ? start.line + 1 < editor.lineCount() : lineAt(start.line + 1) !== "";
      const suffix = lineAt(end.line).slice(end.ch);
      insert += hasNext && suffix.trim() === "" ? "\n" : "\n\n";
    }
    SlashSuggest.commitSnippet(editor, insert, replaceStart, end, caretRuntime);
  }

  /**
   * "/" typed on a bare list marker ("- /", "> 1. /") and a block picked
   * that is not a list: the marker goes and the row becomes an empty row of
   * the same container, kept apart from its neighbours by blank seam rows
   * (marker rows inside a quote). Otherwise the new block would nest under
   * an empty bullet, or Reading view would merge the text into the item
   * above. Returns the position the block goes to, or null (nothing done)
   * when the row is not a bare marker or the pick is a list or inline item.
   */
  static clearBareListMarker(
    editor: Editor,
    start: EditorPosition,
    end: EditorPosition,
    cmd: SlashCommand
  ): EditorPosition | null {
    if (cmd.id === "bullet" || cmd.id === "number" || cmd.id === "todo") return null;
    if (cmd.linePrefix === undefined && !cmd.block) return null;
    if (end.line !== start.line) return null;
    const rowAt = (n: number): string | null => {
      if (n < 0) return null;
      try {
        return editor.getLine(n) ?? null;
      } catch {
        return null;
      }
    };
    const lineText = rowAt(start.line);
    if (lineText == null) return null;
    const bare = bareListMarkerRow(lineText.slice(0, start.ch) + lineText.slice(end.ch));
    if (!bare) return null;
    const count = typeof editor.lineCount === "function" ? editor.lineCount() : Infinity;
    const filled = (n: number) => {
      const text = n < count ? rowAt(n) : null;
      return text != null && text.replace(RE_QUOTE_PREFIX, "").trim() !== "";
    };
    const above = filled(start.line - 1);
    const below = filled(start.line + 1);
    const base = bare.containerPrefix + bare.indent;
    const seam = bare.containerPrefix.trimEnd();
    editor.replaceRange(
      (above ? seam + "\n" : "") + base + (below ? "\n" + seam : ""),
      { line: start.line, ch: 0 },
      { line: start.line, ch: lineText.length }
    );
    const at = { line: start.line + (above ? 1 : 0), ch: base.length };
    editor.setCursor(at);
    return at;
  }

  /** Write the final snippet text and land the caret on its "‸" marker —
   *  or, where the editor draws that row as a chip (the code block's opener
   *  in Live Preview, whose language is set from the chip), on the block's
   *  first code row, so what is typed next is the code. */
  private static commitSnippet(
    editor: Editor,
    insert: string,
    replaceStart: EditorPosition,
    end: EditorPosition,
    caretRuntime?: Pick<SlashSuggestRuntime, "caretOffDrawnOverRow">
  ) {
    const cursorIdx = insert.indexOf("‸");
    const text = insert.replace("‸", "");
    editor.replaceRange(text, replaceStart, end);
    if (cursorIdx >= 0) {
      const beforeCursor = text.slice(0, cursorIdx);
      const lines = beforeCursor.split("\n");
      const line = replaceStart.line + lines.length - 1;
      const ch =
        lines.length === 1
          ? replaceStart.ch + lines[0].length
          : lines[lines.length - 1].length;
      const target = { line, ch };
      editor.setCursor(caretRuntime?.caretOffDrawnOverRow(editor, target) ?? target);
    }
  }

  /** Where the table picker opens: beside the clicked menu row (`rect`),
   *  or at a point — the caret's for a keyboard pick. */
  static pickerAnchor(
    editor: Editor,
    evt: MouseEvent | KeyboardEvent | undefined
  ): TablePickerAnchor | null {
    const pointer = evt as Partial<MouseEvent> | undefined;
    if (pointer && typeof pointer.clientX === "number" && typeof pointer.clientY === "number") {
      const target = pointer.target as Node | null;
      const el = target as Element | null;
      const rect =
        typeof el?.closest === "function"
          ? el.closest(".suggestion-item")?.getBoundingClientRect() ?? null
          : null;
      return { doc: target?.ownerDocument ?? document, rect, x: pointer.clientX, y: pointer.clientY };
    }
    const view = (editor as unknown as { cm?: EditorView }).cm;
    if (!view) return null;
    const c = view.coordsAtPos(view.state.selection.main.head);
    const editorRect = view.dom.getBoundingClientRect();
    return {
      doc: view.dom.ownerDocument,
      rect: null,
      x: c?.left ?? editorRect.left,
      y: (c?.bottom ?? editorRect.top) + 4,
    };
  }

  openTablePicker(
    editor: Editor,
    start: EditorPosition,
    end: EditorPosition,
    cmd: SlashCommand,
    anchor: TablePickerAnchor
  ) {
    this.tablePickerClose?.();
    const view = (editor as unknown as { cm?: EditorView }).cm;
    if (!view) return;
    const operation = this.plugin.operations.capture(view,
      () => this.runtime.sourcePath(view), {
        valid: () => this.plugin.settings.slashCommands && (editor as unknown as { cm?: EditorView }).cm === view,
        onCancel: () => close(),
      });
    const ownerDoc = anchor.doc;
    const win = (ownerDoc.defaultView ?? window) as Window & typeof globalThis;
    const anchorRect = anchor.rect;
    const picker = ownerDoc.body.createDiv({
      cls: "nf-table-picker",
      attr: {
        role: "dialog",
        "aria-label": t("Choose table size"),
        tabindex: "-1",
      },
    });
    const heading = picker.createDiv({ cls: "nf-table-picker-heading" });
    heading.createSpan({ text: t("Table size") });
    const sizeLabel = heading.createSpan({ cls: "nf-table-picker-size" });
    const grid = picker.createDiv({
      cls: "nf-table-picker-grid",
      attr: { role: "grid", "aria-label": t("Columns × rows") },
    });
    picker.createDiv({
      cls: "nf-table-picker-hint",
      text: t("Arrows or digits pick a size · Enter inserts"),
    });
    const maxRows = 10;
    const maxCols = 10;
    let rows = 3;
    let cols = 3;
    let dragging = false;
    let done = false;
    const cells: HTMLButtonElement[] = [];

    for (let row = 1; row <= maxRows; row++) {
      for (let col = 1; col <= maxCols; col++) {
        const cell = grid.createEl("button", {
          cls: "nf-table-picker-cell",
          attr: {
            type: "button",
            role: "gridcell",
            tabindex: "-1",
            "aria-label": `${col} × ${row}`,
          },
        });
        cell.dataset.row = String(row);
        cell.dataset.col = String(col);
        cells.push(cell);
      }
    }

    const update = (nextRows: number, nextCols: number) => {
      rows = Math.max(1, Math.min(maxRows, nextRows));
      cols = Math.max(1, Math.min(maxCols, nextCols));
      sizeLabel.setText(`${cols} × ${rows}`);
      for (const cell of cells) {
        const active = Number(cell.dataset.row) <= rows && Number(cell.dataset.col) <= cols;
        cell.classList.toggle("is-active", active);
        cell.setAttribute("aria-selected", String(active));
      }
    };
    const updateFromPoint = (x: number, y: number, fallback: EventTarget | null) => {
      const atPoint = ownerDoc.elementFromPoint(x, y) as Element | null;
      const raw = atPoint?.closest?.(".nf-table-picker-cell") ??
        (fallback as Element | null)?.closest?.(".nf-table-picker-cell");
      if (!(raw instanceof win.HTMLElement) || !grid.contains(raw)) return;
      update(Number((raw as HTMLElement).dataset.row), Number((raw as HTMLElement).dataset.col));
    };
    const onOutside = (e: PointerEvent) => {
      if (!picker.contains(e.target as Node)) close(true);
    };
    const onViewportChange = () => close(true);
    const close = (restoreFocus = false) => {
      if (done) return;
      done = true;
      operation.finish();
      ownerDoc.removeEventListener("pointerdown", onOutside, true);
      ownerDoc.removeEventListener("scroll", onViewportChange, true);
      win.removeEventListener("resize", onViewportChange);
      picker.remove();
      if (this.tablePickerClose === close) this.tablePickerClose = null;
      if (restoreFocus) editor.focus();
    };
    const confirm = () => {
      if (done) return;
      if (!operation.isCurrent()) { close(); return; }
      // Mark complete before inserting so editor updates cannot cause an
      // outside-click cleanup to steal focus from the new first cell.
      done = true;
      operation.finish();
      ownerDoc.removeEventListener("pointerdown", onOutside, true);
      ownerDoc.removeEventListener("scroll", onViewportChange, true);
      win.removeEventListener("resize", onViewportChange);
      picker.remove();
      if (this.tablePickerClose === close) this.tablePickerClose = null;
      this.insertSnippet(editor, start, end, cmd, buildTableTemplate(rows, cols));
      this.runtime.suppressSlashHint(editor);
      editor.focus();
    };

    grid.addEventListener("pointermove", (e) => {
      updateFromPoint(e.clientX, e.clientY, e.target);
    });
    grid.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      dragging = true;
      updateFromPoint(e.clientX, e.clientY, e.target);
      try {
        grid.setPointerCapture(e.pointerId);
      } catch {
        // Pointer capture is optional (older Electron/mobile webviews).
      }
    });
    grid.addEventListener("pointerup", (e) => {
      if (!dragging || e.button !== 0) return;
      e.preventDefault();
      dragging = false;
      updateFromPoint(e.clientX, e.clientY, e.target);
      confirm();
    });
    grid.addEventListener("pointercancel", () => {
      dragging = false;
    });
    picker.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(true);
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        confirm();
        return;
      }
      // A digit sets the columns (0 = 10), Shift+digit the rows: "4",
      // Shift+"6", Enter is a 4 × 6 table without leaving the keyboard.
      // Shift changes e.key ("!" for 1), so the digit is read from the
      // physical key first.
      const digit = /^Digit(\d)$/.exec(e.code)?.[1] ?? (/^\d$/.test(e.key) ? e.key : null);
      if (digit != null && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const n = digit === "0" ? 10 : Number(digit);
        if (e.shiftKey) update(n, cols);
        else update(rows, n);
        return;
      }
      const next = {
        ArrowLeft: [rows, cols - 1],
        ArrowRight: [rows, cols + 1],
        ArrowUp: [rows - 1, cols],
        ArrowDown: [rows + 1, cols],
      }[e.key];
      if (!next) return;
      e.preventDefault();
      update(next[0], next[1]);
    });

    update(rows, cols);
    const rect = picker.getBoundingClientRect();
    const gap = 8;
    let left = anchorRect ? anchorRect.right + gap : anchor.x + gap;
    if (left + rect.width > win.innerWidth - gap) {
      left = anchorRect ? anchorRect.left - rect.width - gap : anchor.x - rect.width - gap;
    }
    let top = anchorRect?.top ?? anchor.y;
    left = Math.max(gap, Math.min(left, win.innerWidth - rect.width - gap));
    top = Math.max(gap, Math.min(top, win.innerHeight - rect.height - gap));
    picker.style.left = `${left}px`;
    picker.style.top = `${top}px`;
    if (!operation.isCurrent()) { close(); return; }
    this.tablePickerClose = close;
    ownerDoc.addEventListener("pointerdown", onOutside, true);
    ownerDoc.addEventListener("scroll", onViewportChange, true);
    win.addEventListener("resize", onViewportChange);
    win.requestAnimationFrame(() => {
      if (!done) picker.focus({ preventScroll: true });
    });
  }

  selectSuggestion(cmd: SlashCommand, _evt: MouseEvent | KeyboardEvent) {
    const ctx = this.context;
    if (!ctx || !this.plugin.settings.slashCommands || !slashCommandEnabled(cmd, this.plugin.settings)) return;
    const { editor } = ctx;
    // Obsidian re-runs onTrigger through a 50 ms debounce, so an Enter
    // right after an edit (an IME commit, fast Backspaces) arrives with the
    // PREVIOUS context: its `end` can reach past the line break and its
    // top item belongs to the old query. Re-read the trigger as the
    // document stands now and act on that — or on nothing.
    const cursor = typeof editor.getCursor === "function" ? editor.getCursor() : ctx.end;
    const fresh = this.onTrigger(cursor, editor, ctx.file ?? null);
    if (!fresh || fresh.start.line !== ctx.start.line) {
      if (typeof this.close === "function") this.close();
      return;
    }
    if (fresh.query !== ctx.query) {
      // Enter on the stale list's top item took the default highlight,
      // which nobody chose: the fresh query's own top answers it. A click,
      // or an item arrowed to, is a real choice and stands while the
      // fresh query still lists it. (Read before getSuggestions below
      // replaces the list.)
      const shownTop = this.lastList?.[0]?.id;
      const byKey = typeof (_evt as KeyboardEvent | null)?.key === "string";
      const list = this.getSuggestions({ ...ctx, ...fresh } as EditorSuggestContext);
      const current =
        byKey && cmd.id === shownTop
          ? list[0]
          : list.find((command) => command.id === cmd.id) ?? list[0];
      if (!current) {
        if (typeof this.close === "function") this.close();
        return;
      }
      cmd = current;
    }
    const start = fresh.start;
    const end = clampToLine(editor, fresh.end);
    this.close?.();
    this.runtime.suppressSlashHint(editor);
    try {
      this.applySlashCommand(cmd, editor, start, end, _evt);
    } finally {
      this.close?.();
      this.runtime.suppressSlashHint(editor);
    }
  }

  private applySlashCommand(cmd: SlashCommand, editor: Editor, start: EditorPosition, end: EditorPosition, _evt: MouseEvent | KeyboardEvent) {
    if (cmd.kind === "toc") {
      // Headings from the editor's own text, not metadataCache: the cache
      // lags an edit by Obsidian's save debounce.
      const view = (editor as unknown as { cm?: EditorView }).cm;
      if (!view?.state) return;
      const snippet = this.runtime.tocSnippet(view);
      if (!snippet) {
        editor.replaceRange("", start, end);
        new Notice(t("No headings in this note"));
        return;
      }
      this.insertSnippet(editor, start, end, cmd, snippet);
      return;
    }

    if (cmd.kind === "text-color" || cmd.kind === "bg-color") {
      this.runtime.applyBlockColor(editor, start, end, cmd);
      return;
    }

    if (cmd.kind === "template") {
      // The module removes the query (and a bare list marker) itself. A
      // template deleted since the menu listed it rejects after that.
      runTemplateEntry(this.plugin.app, editor, start, end, cmd.templateFile ?? null).catch(
        (error) => console.error("Notion Operation: template insert failed", error)
      );
      return;
    }

    if (cmd.id === "table") {
      // "/table4x6" already says the size; otherwise the picker opens
      // beside the clicked row or, from Enter, under the caret. A host
      // without a CodeMirror view (headless tests) gets the default size.
      const size = this.tableSize;
      this.tableSize = null;
      const anchor = size ? null : SlashSuggest.pickerAnchor(editor, _evt);
      if (anchor) {
        this.openTablePicker(editor, start, end, cmd, anchor);
        return;
      }
      this.insertSnippet(editor, start, end, cmd, size ? buildTableTemplate(size.rows, size.cols) : undefined);
      return;
    }

    if (cmd.linePrefix !== undefined) {
      // Remove the trigger text, then swap the line's block prefix. On a
      // bare list marker the row first becomes a row of its own.
      const bare = SlashSuggest.clearBareListMarker(editor, start, end, cmd);
      if (!bare) editor.replaceRange("", start, end);
      const row = bare?.line ?? start.line;
      const lineText = editor.getLine(row);
      // Inside a quote/Callout/column, the "> " markers are the block's
      // structure — a heading or list prefix applies to the CONTENT and
      // must not strip the markers (which would rip the line out of the
      // block). "/quote" itself keeps whole-line semantics (nesting).
      const qp = cmd.linePrefix.startsWith(">")
        ? null
        : quoteMarkerPrefix(lineText);
      const newLine = qp
        ? qp + this.runtime.applyLinePrefix(lineText.slice(qp.length), cmd.linePrefix)
        : this.runtime.applyLinePrefix(lineText, cmd.linePrefix);
      const seams = cmd.id === "quote" ? slashQuoteSeams(lineText,
        row > 0 ? editor.getLine(row - 1) : null,
        row + 1 < editor.lineCount() ? editor.getLine(row + 1) : null) : { before: "", after: "" };
      if (seams.before || seams.after) {
        editor.replaceRange(seams.before + newLine + seams.after, { line: row, ch: 0 }, { line: row, ch: lineText.length });
      } else {
        editor.setLine(row, newLine);
      }
      editor.setCursor({ line: row + seams.before.length, ch: newLine.length });
      return;
    }

    this.insertSnippet(editor, start, end, cmd);
    if (cmd.id === "cols2" || cmd.id === "cols3") this.runtime.openColumns(editor);
  }

}

