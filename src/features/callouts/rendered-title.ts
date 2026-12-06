import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { Text } from "@codemirror/state";
import { fixDefaultTldrTitles } from "../../app/markdown-postprocessor";

type Deps = {
  cachedFences(doc: Text): any[];
  fenceAt(fences: any[], line: number): unknown | null;
  calloutHeaderAt(doc: Text, line: number): { type: string; foldAt: number; fold: string } | null;
  quoteContainerRange(doc: Text, line: number, fences: any[]): { startLine: number; endLine: number } | null;
};

/** Live Preview replaces its rendered callout when the caret moves away. */
export function fixLiveTldrTitles(view: EditorView, deps: Deps): void {
  if (!view.contentDOM.querySelector('.callout[data-callout="tl;dr"]')) return;
  const doc = view.state.doc;
  const fences = deps.cachedFences(doc);
  for (const widget of Array.from(view.contentDOM.querySelectorAll<HTMLElement>(".cm-embed-block"))) {
    if (!widget.querySelector('.callout[data-callout="tl;dr"]')) continue;
    let pos: number;
    try { pos = view.posAtDOM(widget, 0); } catch { continue; }
    const line = doc.lineAt(Math.max(0, Math.min(pos, doc.length))).number;
    const range = deps.quoteContainerRange(doc, line, fences) ??
      (line > 1 ? deps.quoteContainerRange(doc, line - 1, fences) : null);
    if (!range) continue;
    fixDefaultTldrTitles(widget, {
      getSectionInfo: () => ({ text: doc.toString(), lineStart: range.startLine - 1, lineEnd: range.endLine - 1 }),
    } as any, deps);
  }
}

export function renderedTldrTitleExtension(deps: Deps) {
  return ViewPlugin.fromClass(class {
    private observer: MutationObserver;
    private frame: number | null = null;
    private win: Window;
    constructor(private view: EditorView) {
      this.win = view.dom.ownerDocument.defaultView ?? window;
      this.observer = new MutationObserver(() => this.schedule());
      this.observer.observe(view.contentDOM, { childList: true, subtree: true });
      this.schedule();
    }
    private schedule() {
      if (this.frame !== null) return;
      this.frame = this.win.requestAnimationFrame(() => {
        this.frame = null;
        fixLiveTldrTitles(this.view, deps);
      });
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || update.selectionSet) this.schedule();
    }
    destroy() {
      this.observer.disconnect();
      if (this.frame !== null) this.win.cancelAnimationFrame(this.frame);
    }
  });
}
