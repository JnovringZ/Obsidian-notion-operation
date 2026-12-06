import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { TagPair } from "../../shared/markdown/inline-tags";

export function createDualFormatTools(deps: Record<string, any>) {
  const {
    inFenceBody,
    getWrapState,
    enclosingTagPair,
    formatAcrossLines,
    toggleWrap,
    removeTagPair,
    selectionTouchesHtmlPair,
  } = deps;

  function isDualFormatActive(
    state: EditorState,
    marker: string,
    codeOpen: string,
    codeClose: string
  ): boolean {
    return inFenceBody(state)
      ? getWrapState(state, codeOpen, codeClose) !== "none"
      : getWrapState(state, marker) !== "none" ||
        getWrapState(state, codeOpen, codeClose) !== "none" ||
        enclosingTagPair(state, codeOpen, codeClose) !== null;
  }

  function toggleDualFormat(
    view: EditorView,
    marker: string,
    codeOpen: string,
    codeClose: string
  ): void {
    const across = formatAcrossLines(
      view,
      (state: EditorState) => isDualFormatActive(state, marker, codeOpen, codeClose),
      (staged: EditorView) => toggleDualFormat(staged, marker, codeOpen, codeClose)
    );
    if (across) return;
    if (inFenceBody(view.state)) {
      toggleWrap(view, codeOpen, codeClose);
      return;
    }
    const state = view.state;
    if (getWrapState(state, marker) !== "none") {
      toggleWrap(view, marker);
      return;
    }
    if (getWrapState(state, codeOpen, codeClose) !== "none") {
      toggleWrap(view, codeOpen, codeClose);
      return;
    }
    const pair: TagPair | null = enclosingTagPair(state, codeOpen, codeClose);
    if (pair) {
      removeTagPair(view, pair);
      return;
    }
    if (selectionTouchesHtmlPair(state)) toggleWrap(view, codeOpen, codeClose);
    else toggleWrap(view, marker);
  }

  return { isDualFormatActive, toggleDualFormat };
}
