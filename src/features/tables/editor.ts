import { Prec, type Extension } from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import type { EditorState, Text } from "@codemirror/state";
import {
  emptyRow,
  isDelimRow,
  isTableRow,
  parseRow,
  tableNavigate,
  tableRowBelow,
  tableRowPrefix,
} from "./model";

interface TableRange {
  startLine: number;
  endLine: number;
}

export interface ColumnTableProjection {
  blockFrom: number;
  inner: { doc: Text };
  innerPos: number;
}

interface TableContext {
  doc: Text;
  range: TableRange;
  lines: string[];
  row: number;
  ch: number;
  indent: string;
  column: ColumnTableProjection | null;
}

export interface TableKeymapHost {
  settings: { tableEditing: boolean };
}

export interface TableKeymapDependencies {
  tableRange(doc: Text, lineNo: number): TableRange | null;
  captionRows(state: EditorState): boolean;
  columnAt(doc: Text, pos: number): ColumnTableProjection | null;
  applyColumnPlan(view: EditorView, column: ColumnTableProjection, plan: {
    from: number;
    to: number;
    insert: string;
    cursor: number;
  }): void;
  mapColumnOffset(column: ColumnTableProjection, pos: number): number | null;
}

/** Tab, Shift-Tab and Enter behavior for source and projected table editors. */
export function makeTableKeymap(
  plugin: TableKeymapHost,
  dependencies: TableKeymapDependencies
): Extension {
  const context = (view: EditorView): TableContext | null => {
    if (!plugin.settings.tableEditing) return null;
    const selection = view.state.selection.main;
    if (!selection.empty) return null;
    const doc = view.state.doc;
    const line = doc.lineAt(selection.head);
    let tableDoc = doc;
    let tableLine = line;
    let column: ColumnTableProjection | null = null;
    if (!isTableRow(line.text)) {
      column = dependencies.columnAt(doc, selection.head);
      if (!column) return null;
      tableDoc = column.inner.doc;
      tableLine = tableDoc.lineAt(column.innerPos);
      if (!isTableRow(tableLine.text)) return null;
    }
    const range = dependencies.tableRange(tableDoc, tableLine.number);
    if (!range) return null;
    const lines: string[] = [];
    for (let lineNo = range.startLine; lineNo <= range.endLine; lineNo++) {
      lines.push(tableDoc.line(lineNo).text);
    }
    return {
      doc: tableDoc,
      range,
      lines,
      row: tableLine.number - range.startLine,
      ch: column ? column.innerPos - tableLine.from : selection.head - line.from,
      indent: tableRowPrefix(lines[0]),
      column,
    };
  };

  const appendRow = (view: EditorView, ctx: TableContext) => {
    const { doc, range, lines, indent } = ctx;
    const columns = Math.max(1, ...lines.map((line) => parseRow(line).length));
    const end = doc.line(range.endLine).to;
    const delimiter = lines.some(isDelimRow)
      ? ""
      : "\n" + indent + "|" + Array(columns).fill(" --- ").join("|") + "|";
    const row = emptyRow(columns, indent);
    const insert = delimiter + "\n" + row;
    const cursor = end + delimiter.length + 1 + indent.length + 2;
    if (ctx.column) {
      dependencies.applyColumnPlan(view, ctx.column, { from: end, to: end, insert, cursor });
    } else {
      view.dispatch({
        changes: { from: end, insert },
        selection: { anchor: cursor },
        userEvent: "input",
      });
    }
  };

  const moveTo = (view: EditorView, ctx: TableContext, targetCell: { row: number; ch: number }) => {
    const line = ctx.doc.line(ctx.range.startLine + targetCell.row);
    const target = Math.min(line.from + targetCell.ch, line.to);
    const mapped = ctx.column ? dependencies.mapColumnOffset(ctx.column, target) : target;
    if (mapped == null) return;
    view.dispatch({
      selection: { anchor: ctx.column ? ctx.column.blockFrom + mapped : mapped },
    });
  };

  const navigate = (view: EditorView, direction: 1 | -1): boolean => {
    if (dependencies.captionRows(view.state)) return true;
    const ctx = context(view);
    if (!ctx) return false;
    const result = tableNavigate(ctx.lines, ctx.row, ctx.ch, direction);
    if (result === null) return direction === -1;
    if (result === "append") appendRow(view, ctx);
    else moveTo(view, ctx, result);
    return true;
  };

  const enter = (view: EditorView): boolean => {
    const ctx = context(view);
    if (!ctx) return false;
    const { doc, range, lines, row, ch } = ctx;
    if (isDelimRow(lines[row])) return false;
    if (row === lines.length - 1 && row > 0 && parseRow(lines[row]).every((cell) => cell === "")) {
      const line = doc.line(range.startLine + row);
      if (ctx.column) {
        dependencies.applyColumnPlan(view, ctx.column, {
          from: line.from,
          to: line.to,
          insert: "",
          cursor: line.from,
        });
      } else {
        view.dispatch({
          changes: { from: line.from, to: line.to },
          selection: { anchor: line.from },
          userEvent: "input",
        });
      }
      return true;
    }
    const target = tableRowBelow(lines, row, ch);
    if (target === "append") appendRow(view, ctx);
    else moveTo(view, ctx, target);
    return true;
  };

  return Prec.high(
    keymap.of([
      { key: "Tab", run: (view) => navigate(view, 1), shift: (view) => navigate(view, -1) },
      { key: "Enter", run: enter },
    ])
  );
}
