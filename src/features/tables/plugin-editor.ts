import { Editor } from "obsidian";
import { EditorView } from "@codemirror/view";
import type { Menu } from "obsidian";

export interface PluginTableContext {
  view: EditorView;
  from: number;
  to: number;
  text: string;
  lines: string[];
  row: number;
  col: number;
}

interface TablePluginHost {
  editorView(editor: Editor): EditorView | null;
}

export function createTablePluginEditor(deps: Record<string, any>) {
  const {
    cachedFences,
    cellAt,
    cellBgColorAt,
    cellStart,
    COLOR_LABELS,
    formatTable,
    getTableRange,
    isDelimRow,
    nearestTableDataRow,
    PALETTE_COLORS,
    parseRow,
    setCellBgAt,
    t,
    TABLE_DELETE_ICONS,
    TABLE_STRUCTURE_ROWS,
    tableBgColor,
    tableColumnAlignment,
    tableDeleteColumn,
    tableDeleteRow,
    tableEditRecipe,
    tableInsertColumn,
    tableInsertRow,
    tableInsertRowIndex,
    tableSetAlignment,
    tableStructureEditEnabled,
    tableWithBg,
  } = deps;

  function tableCtx(host: TablePluginHost, editor: Editor): PluginTableContext | null {
    const view = host.editorView(editor);
    if (!view) return null;
    const doc = view.state.doc;
    const cursor = editor.getCursor();
    const range = getTableRange(doc, cursor.line + 1, cachedFences(doc));
    if (!range) return null;
    const from = doc.line(range.startLine).from;
    const to = doc.line(range.endLine).to;
    const text = doc.sliceString(from, to);
    const lines = text.split("\n");
    const row = cursor.line + 1 - range.startLine;
    return { view, from, to, text, lines, row, col: cellAt(lines[row] ?? "", cursor.ch) };
  }

  function editTable(
    host: TablePluginHost,
    editor: Editor,
    fn: (text: string, row: number, col: number) => string,
    target?: (
      row: number,
      col: number,
      oldText: string,
      newText: string
    ) => { row: number; col: number }
  ): void {
    const context = tableCtx(host, editor);
    if (!context) return;
    const newText = fn(context.text, context.row, context.col);
    if (newText === context.text) return;
    const newLines = newText.split("\n");
    let selection: { anchor: number } | undefined;
    if (target) {
      const next = target(context.row, context.col, context.text, newText);
      const row = nearestTableDataRow(
        newText,
        Math.max(0, Math.min(next.row, newLines.length - 1))
      );
      const column = Math.max(0, Math.min(next.col, Math.max(0, parseRow(newLines[row]).length - 1)));
      const before = newLines.slice(0, row).reduce((sum, line) => sum + line.length + 1, 0);
      selection = { anchor: context.from + before + cellStart(newLines[row], column) };
    }
    context.view.dispatch({
      changes: { from: context.from, to: context.to, insert: newText },
      selection,
      userEvent: "input",
    });
  }

  function withTable(host: TablePluginHost, editor: Editor, fn: (text: string) => string): void {
    editTable(host, editor, fn, (row, col, _oldText, newText) => ({
      row: nearestTableDataRow(newText, row),
      col,
    }));
  }

  function addTableMenu(host: TablePluginHost, menu: Menu, editor: Editor): void {
    const context = tableCtx(host, editor);
    if (!context) return;
    menu.addSeparator();
    let submenu: Menu | null = null;
    menu.addItem((top) => {
      top.setTitle(t("Table")).setIcon("table");
      const withSubmenu = top as unknown as { setSubmenu?: () => Menu };
      if (typeof withSubmenu.setSubmenu === "function") submenu = withSubmenu.setSubmenu();
      else top.setIsLabel(true);
    });
    fillTableMenu(host, (submenu as Menu | null) ?? menu, editor, context);
  }

  function fillTableMenu(
    host: TablePluginHost,
    menu: Menu,
    editor: Editor,
    context: PluginTableContext
  ): void {
    const delimiter = context.lines.findIndex(isDelimRow);
    const onBodyRow = !isDelimRow(context.lines[context.row]) &&
      context.row > (delimiter < 0 ? 0 : delimiter);
    const columnCount = Math.max(1, ...context.lines.map((line: string) => parseRow(line).length));
    const add = (
      title: string,
      icon: string,
      fn: (text: string, row: number, col: number) => string,
      target?: (
        row: number,
        col: number,
        oldText: string,
        newText: string
      ) => { row: number; col: number },
      options: { disabled?: boolean; warning?: boolean; checked?: boolean } = {}
    ) => menu.addItem((item) => {
      item.setTitle(t(title)).setIcon(icon);
      if (options.disabled) item.setDisabled(true);
      if (options.warning) item.setWarning(true);
      if (options.checked != null) item.setChecked(options.checked);
      if (!options.disabled) item.onClick(() => editTable(host, editor, fn, target));
    });

    add("Insert row above", "arrow-up-to-line", (text, row) => tableInsertRow(text, row, "above"),
      (row, col, oldText) => ({ row: tableInsertRowIndex(oldText, row, "above"), col }));
    add("Insert row below", "arrow-down-to-line", (text, row) => tableInsertRow(text, row, "below"),
      (row, col, oldText) => ({ row: tableInsertRowIndex(oldText, row, "below"), col }));
    add("Insert column left", "arrow-left-to-line", (text, _row, col) => tableInsertColumn(text, col, "left"),
      (row, col) => ({ row, col }));
    add("Insert column right", "arrow-right-to-line", (text, _row, col) => tableInsertColumn(text, col, "right"),
      (row, col) => ({ row, col: col + 1 }));
    menu.addSeparator();
    for (const { kind, title, icon } of TABLE_STRUCTURE_ROWS) {
      if (kind === "sort-asc") menu.addSeparator();
      const recipe = tableEditRecipe(kind);
      add(title, icon, recipe.edit, recipe.target, {
        disabled: !tableStructureEditEnabled(context.text, context.row, context.col, kind),
      });
    }
    menu.addSeparator();
    const currentAlignment = tableColumnAlignment(context.text, context.col);
    const align = (alignment: "none" | "left" | "center" | "right", title: string, icon: string) =>
      add(title, icon, (text, _row, col) => tableSetAlignment(text, col, alignment),
        (row, col) => ({ row, col }), { checked: currentAlignment === alignment });
    align("none", "Default alignment", "align-justify");
    align("left", "Align left", "align-left");
    align("center", "Align center", "align-center");
    align("right", "Align right", "align-right");
    menu.addSeparator();

    const addColorMenu = (
      title: string,
      icon: string,
      current: string | null,
      apply: (color: string | null) => void
    ) => menu.addItem((item) => {
      item.setTitle(t(title)).setIcon(icon);
      const withSubmenu = item as unknown as { setSubmenu?: () => Menu };
      if (typeof withSubmenu.setSubmenu !== "function") return;
      const submenu = withSubmenu.setSubmenu();
      for (const name of PALETTE_COLORS) {
        submenu.addItem((swatch) => {
          swatch
            .setTitle(t(COLOR_LABELS[name]))
            .setIcon("square")
            .setChecked(current === name)
            .onClick(() => apply(name));
          const iconElement = (swatch as unknown as { iconEl?: HTMLElement }).iconEl;
          if (iconElement) {
            iconElement.style.color = `rgb(var(--nf-${name}-rgb))`;
            iconElement.classList.add("nf-menu-swatch", "is-bg");
          }
        });
      }
      submenu.addItem((item) => item
        .setTitle(t("Remove color"))
        .setIcon("ban")
        .setChecked(current == null)
        .onClick(() => apply(null)));
    });

    addColorMenu("Cell background", "paint-bucket",
      cellBgColorAt(context.text, context.row, context.col),
      (color) => editTable(host, editor,
        (text, row, col) => setCellBgAt(text, row, col, color),
        (row, col) => ({ row, col })));
    addColorMenu("Table background", "table", tableBgColor(context.text),
      (color) => withTable(host, editor, (text) => tableWithBg(text, color)));
    menu.addItem((item) => item
      .setTitle(t("Format table"))
      .setIcon("wand-2")
      .onClick(() => withTable(host, editor, formatTable)));
    menu.addSeparator();
    add("Delete row", TABLE_DELETE_ICONS.row, (text, row) => tableDeleteRow(text, row),
      (row, col, _oldText, newText) => ({ row: nearestTableDataRow(newText, row), col }),
      { disabled: !onBodyRow, warning: onBodyRow });
    add("Delete column", TABLE_DELETE_ICONS.column, (text, _row, col) => tableDeleteColumn(text, col),
      (row, col, _oldText, newText) => ({
        row,
        col: Math.min(col, Math.max(0, ...newText.split("\n").map((line: string) => parseRow(line).length - 1))),
      }),
      { disabled: columnCount <= 1, warning: columnCount > 1 });
  }

  return { tableCtx, editTable, withTable, addTableMenu, fillTableMenu };
}
