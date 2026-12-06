import { Editor } from "obsidian";
import { EditorView } from "@codemirror/view";

interface TablePasteHost {
  editorView(editor: Editor): EditorView | null;
}

export function createTablePluginPaste(deps: Record<string, any>) {
  const {
    blankPasteLine,
    buildQuotedPaste,
    cachedFences,
    fenceAt,
    isTableRow,
    quoteMarkerPrefix,
    tablePasteLanding,
  } = deps;

  function pasteTableAllowed(host: TablePasteHost, editor: Editor): boolean {
    if (editor.getSelection()) return false;
    const cursor = editor.getCursor();
    const lineText = editor.getLine(cursor.line);
    if (!blankPasteLine(lineText) || isTableRow(lineText)) return false;
    const view = host.editorView(editor);
    if (!view) return true;
    return !view.state.readOnly && !fenceAt(cachedFences(view.state.doc), cursor.line + 1);
  }

  function insertTableAtCaret(editor: Editor, markdown: string): void {
    const from = editor.getCursor("from");
    const to = editor.getCursor("to");
    const lineText = editor.getLine(from.line);
    if (from.line === to.line && blankPasteLine(lineText)) {
      const prefixLength = quoteMarkerPrefix(lineText)?.length ?? 0;
      const lineAt = (line: number) =>
        line >= 0 && line < editor.lineCount() ? editor.getLine(line) : null;
      const landing = tablePasteLanding(lineText, lineAt(from.line + 1), markdown, {
        previous: lineAt(from.line - 1),
        following: lineAt(from.line + 2),
      });
      editor.replaceRange(
        landing.insert,
        { line: from.line, ch: prefixLength },
        { line: from.line, ch: lineText.length }
      );
      editor.setCursor({ line: from.line + landing.caretLineOffset, ch: landing.caretCh });
      return;
    }
    const before = lineText.slice(0, from.ch).trim() !== "";
    const after = editor.getLine(to.line).slice(to.ch).trim() !== "";
    const insert = (before ? "\n" : "") + markdown + (after ? "\n" : "");
    editor.replaceSelection(buildQuotedPaste(lineText, from.ch, insert) ?? insert);
  }

  return { pasteTableAllowed, insertTableAtCaret };
}
