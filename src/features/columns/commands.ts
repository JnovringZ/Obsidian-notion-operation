import type { Command, Editor } from "obsidian";
import { EditorView } from "@codemirror/view";
import type { EditorState } from "@codemirror/state";

export function inColumnEditor(view: EditorView | null | undefined): boolean {
  return !!view?.dom.closest?.(".nf-column-editor-host");
}

export function columnEditorOpen(outer: EditorView): boolean {
  return !!outer.contentDOM?.querySelector?.(".nf-column-editor-host .cm-editor");
}

export function openColumnEditorView(
  outer: EditorView,
  find: (el: HTMLElement) => EditorView | null = (el) => EditorView.findFromDOM(el)
): EditorView | null {
  const el = outer.contentDOM?.querySelector?.<HTMLElement>(".nf-column-editor-host .cm-editor");
  if (!el) return null;
  const view = find(el);
  return view && view !== outer ? view : null;
}

export function focusInPluginPopover(doc: Document): boolean {
  const active = doc.activeElement as Element | null;
  return !!active?.closest?.(".nf-link-pop, .nf-cmt-pop, .nf-pop");
}

export function guardPopoverCommand(command: Command, cardFocused: (editor: Editor) => boolean): Command {
  const { editorCallback, editorCheckCallback } = command;
  let guarded = command;
  if (editorCallback) {
    guarded = {
      ...guarded,
      editorCallback: (editor, ctx) => (cardFocused(editor) ? undefined : editorCallback(editor, ctx)),
    };
  }
  if (editorCheckCallback) {
    guarded = {
      ...guarded,
      editorCheckCallback: (checking, editor, ctx) => cardFocused(editor) ? false : editorCheckCallback(checking, editor, ctx),
    };
  }
  return guarded;
}

export function nestedEditorFor(
  outer: EditorView,
  opts: { cells?: boolean } = {},
  find: (el: HTMLElement) => EditorView | null = (el) => EditorView.findFromDOM(el)
): EditorView | null {
  const active = outer.dom.ownerDocument.activeElement;
  const el = active?.closest?.(".cm-editor") as HTMLElement | null | undefined;
  if (el && el !== outer.dom && outer.dom.contains(el)) {
    const view = find(el);
    if (view && view !== outer) {
      if (inColumnEditor(view)) return view;
      if (opts.cells && view.dom.closest("td, th")) return view;
    }
  }
  if (el && el !== outer.dom && outer.dom.contains(el)) return null;
  return openColumnEditorView(outer, find);
}

export function toggleInlineFormatIn(
  view: EditorView,
  marker: string,
  codeOpen: string,
  codeClose: string,
  toggleDualFormat: (view: EditorView, marker: string, codeOpen: string, codeClose: string) => void,
  inFenceBody: (state: EditorState) => boolean
): boolean {
  if (view.composing) return false;
  const sel = view.state.selection.main;
  if (!sel.empty) {
    toggleDualFormat(view, marker, codeOpen, codeClose);
    return true;
  }
  const word = view.state.wordAt(sel.head);
  if (word && word.from < sel.head && sel.head < word.to) {
    view.dispatch({ selection: { anchor: word.from, head: word.to } });
    toggleDualFormat(view, marker, codeOpen, codeClose);
    return true;
  }
  const inCode = inFenceBody(view.state);
  const open = inCode ? codeOpen : marker;
  const close = inCode ? codeClose : marker;
  view.dispatch({
    changes: { from: sel.from, insert: open + close },
    selection: { anchor: sel.from + open.length },
    userEvent: "input",
  });
  return true;
}
