import { Prec, type Extension, type Text } from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";

export interface CodeBlockIndentUnit {
  width: number;
  useTab: boolean;
}

export interface CodeBlockPlan {
  from: number;
  to: number;
  insert: string;
  cursor: number;
}

export interface CodeFenceAtCaret {
  endLine: number;
  closed: boolean;
}

export interface CodeBlockKeymapHost {
  settings: { codeBlockEditing: boolean };
}

export interface CodeBlockKeymapDependencies {
  caret(view: EditorView): number | null;
  indentTransaction(view: EditorView, direction: -1 | 1): unknown | null;
  isFenceBody(doc: Text, from: number, to: number): boolean;
  toggleWrap(view: EditorView, open: string, close: string): void;
  isLivePreview(view: EditorView): boolean;
  fenceAtCaret(doc: Text, pos: number): CodeFenceAtCaret | null;
  fences(doc: Text): unknown;
  indentUnit(): CodeBlockIndentUnit;
  enterPlan(doc: Text, pos: number, fences: unknown, unit: CodeBlockIndentUnit): CodeBlockPlan | null;
  backspacePlan(doc: Text, pos: number, fences: unknown, unit: CodeBlockIndentUnit): CodeBlockPlan | null;
  exitPlan(doc: Text, pos: number): CodeBlockPlan | null;
  downPlan(doc: Text, pos: number, fences: unknown): CodeBlockPlan | null;
  upPlan(doc: Text, pos: number, fences: unknown, key: "up" | "left"): CodeBlockPlan | null;
  applyPlan(view: EditorView, plan: CodeBlockPlan | null, userEvent: string): boolean;
}

const hasSuggestion = (view: EditorView) =>
  !!view.dom.ownerDocument.querySelector(".suggestion-container, .cm-tooltip-autocomplete");

/** Code block keyboard behavior shared by the note and projected editors. */
export function createCodeBlockKeymap(
  plugin: CodeBlockKeymapHost,
  dependencies: CodeBlockKeymapDependencies
): Extension[] {
  const caret = (view: EditorView) =>
    plugin.settings.codeBlockEditing ? dependencies.caret(view) : null;

  const indentCode = (view: EditorView, direction: -1 | 1): boolean => {
    if (!plugin.settings.codeBlockEditing || view.composing || hasSuggestion(view)) return false;
    const spec = dependencies.indentTransaction(view, direction);
    if (!spec) return false;
    view.dispatch(spec as Parameters<EditorView["dispatch"]>[0]);
    return true;
  };

  const htmlToggle = (view: EditorView, open: string, close: string): boolean => {
    if (!plugin.settings.codeBlockEditing || view.composing) return false;
    const selection = view.state.selection.main;
    if (!dependencies.isFenceBody(view.state.doc, selection.from, selection.to)) return false;
    if (selection.empty) {
      view.dispatch({
        changes: { from: selection.from, insert: open + close },
        selection: { anchor: selection.from + open.length },
        userEvent: "input",
      });
      return true;
    }
    dependencies.toggleWrap(view, open, close);
    return true;
  };

  const leaveTrailingCode = (view: EditorView, key: "down" | "right" | "end"): boolean => {
    const pos = caret(view);
    if (pos == null || !dependencies.isLivePreview(view)) return false;
    const doc = view.state.doc;
    const fences = dependencies.fences(doc);
    const line = doc.lineAt(pos);
    const fence = dependencies.fenceAtCaret(doc, pos);
    if (!fence || !fence.closed) return false;
    const onCloser = line.number === fence.endLine;
    if (key === "right" && !(onCloser && pos === line.to)) return false;
    if (key === "end" && !onCloser) return false;
    if (key === "down" && hasSuggestion(view)) return false;
    if (key === "down" && !onCloser) {
      try {
        const moved = view.moveVertically(view.state.selection.main, true);
        if (doc.lineAt(moved.head).number === line.number) return false;
      } catch {
        return false;
      }
    }
    return dependencies.applyPlan(view, dependencies.downPlan(doc, pos, fences), "input");
  };

  const enterAboveLeadingCode = (view: EditorView, key: "up" | "left"): boolean => {
    const pos = caret(view);
    if (pos == null || !dependencies.isLivePreview(view)) return false;
    const doc = view.state.doc;
    if (doc.lineAt(pos).number !== 2) return false;
    if (key === "up") {
      if (hasSuggestion(view)) return false;
      try {
        const moved = view.moveVertically(view.state.selection.main, false);
        if (doc.lineAt(moved.head).number === 2) return false;
      } catch {
        return false;
      }
    }
    return dependencies.applyPlan(
      view,
      dependencies.upPlan(doc, pos, dependencies.fences(doc), key),
      "input"
    );
  };

  return [
    Prec.highest(
      keymap.of([
        { key: "Tab", run: (view) => indentCode(view, 1), shift: (view) => indentCode(view, -1) },
        { key: "ArrowDown", run: (view) => leaveTrailingCode(view, "down") },
        { key: "ArrowUp", run: (view) => enterAboveLeadingCode(view, "up") },
      ])
    ),
    Prec.high(
      keymap.of([
        { key: "Mod-b", run: (view) => htmlToggle(view, "<b>", "</b>") },
        { key: "Mod-i", run: (view) => htmlToggle(view, "<i>", "</i>") },
        {
          key: "Enter",
          run: (view) => {
            const pos = caret(view);
            return pos == null
              ? false
              : dependencies.applyPlan(
                  view,
                  dependencies.enterPlan(view.state.doc, pos, dependencies.fences(view.state.doc), dependencies.indentUnit()),
                  "input"
                );
          },
        },
        {
          key: "Backspace",
          run: (view) => {
            const pos = caret(view);
            return pos == null
              ? false
              : dependencies.applyPlan(
                  view,
                  dependencies.backspacePlan(view.state.doc, pos, dependencies.fences(view.state.doc), dependencies.indentUnit()),
                  "delete.dedent"
                );
          },
        },
        {
          key: "Mod-Shift-Enter",
          run: (view) => {
            const pos = caret(view);
            return pos == null
              ? false
              : dependencies.applyPlan(view, dependencies.exitPlan(view.state.doc, pos), "input");
          },
        },
        { key: "ArrowRight", run: (view) => leaveTrailingCode(view, "right") },
        { key: "ArrowLeft", run: (view) => enterAboveLeadingCode(view, "left") },
        { key: "End", run: (view) => leaveTrailingCode(view, "end") },
      ])
    ),
  ];
}
