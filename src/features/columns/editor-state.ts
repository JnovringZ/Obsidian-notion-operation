import { EditorView } from "@codemirror/view";
import type { Text } from "@codemirror/state";
import type { QuoteKeyPlan } from "./types";
import type { ColumnInnerSource, ColumnsSourceLayout } from "./types";

export interface VisualColumnStateRuntime {
  model: { from: number; to: number; text: string };
  outerView: EditorView;
  activeEditor: EditorView | null;
  syncing: boolean;
}

export interface VisualColumnStateDependencies {
  isCurrent(runtime: VisualColumnStateRuntime): boolean;
  parseColumnsSource(lines: string[]): ColumnsSourceLayout | null;
  columnInnerSource(layout: ColumnsSourceLayout, index: number): ColumnInnerSource | null;
}

export function createVisualColumnStateTools(deps: VisualColumnStateDependencies) {
  function columnExitPlan(doc: Text, rowEndLine: number): QuoteKeyPlan {
    const blank = (n: number) => n <= doc.lines && doc.line(n).text.trim() === "";
    const row = doc.line(Math.max(1, Math.min(rowEndLine, doc.lines)));
    const at = (pos: number, insert: string, cursor: number): QuoteKeyPlan =>
      ({ from: pos, to: pos, insert, cursor });
    if (row.number >= doc.lines) return at(row.to, "\n\n", row.to + 2);
    const seam = doc.line(row.number + 1);
    if (!blank(seam.number)) return at(row.to, "\n\n\n", row.to + 2);
    if (seam.number >= doc.lines) return at(seam.to, "\n", seam.to + 1);
    const next = doc.line(seam.number + 1);
    if (!blank(next.number)) return at(seam.to, "\n\n", seam.to + 1);
    if (next.number >= doc.lines || blank(next.number + 1)) return at(next.from, "", next.from);
    return at(next.to, "\n", next.from);
  }

  function syncVisualColumnChild(runtime: VisualColumnStateRuntime, target: EditorView, text: string): void {
    if (!deps.isCurrent(runtime) || runtime.activeEditor !== target || target.state.doc.toString() === text) return;
    runtime.syncing = true;
    try {
      target.dispatch({ changes: { from: 0, to: target.state.doc.length, insert: text } });
    } finally {
      runtime.syncing = false;
    }
  }

  function authoritativeVisualColumnText(runtime: VisualColumnStateRuntime, columnIndex: number): string | null {
    if (!deps.isCurrent(runtime)) return null;
    const model = runtime.model;
    const outer = runtime.outerView.state.doc;
    if (model.from < 0 || model.to > outer.length || model.from >= model.to) return null;
    const blockText = outer.sliceString(model.from, model.to);
    const layout = deps.parseColumnsSource(blockText.split("\n"));
    return layout ? deps.columnInnerSource(layout, columnIndex)?.doc.toString() ?? null : null;
  }

  return { columnExitPlan, syncVisualColumnChild, authoritativeVisualColumnText };
}
