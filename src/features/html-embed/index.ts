import { MarkdownRenderChild, MarkdownView, Notice, TFile, type Editor, type MarkdownPostProcessorContext, type Plugin } from "obsidian";
import { htmlEmbedSourceEdit, parseHtmlEmbedBlock, type HtmlEmbedDimensions } from "./model";

interface HtmlEmbedHost extends Plugin {
  settings: { htmlEmbed: boolean };
}

type Section = { lineStart: number; lineEnd: number } | null;
interface Snapshot { text: string; editor: Editor | null; file: TFile; section: Section; }

function sourceEditors(plugin: HtmlEmbedHost, file: TFile): Editor[] {
  return [...new Set(plugin.app.workspace.getLeavesOfType("markdown")
    .map((leaf) => leaf.view)
    .filter((view): view is MarkdownView => view instanceof MarkdownView && view.file === file && view.getMode() === "source")
    .map((view) => view.editor))];
}

function positionAt(text: string, offset: number): { line: number; ch: number } {
  const before = text.slice(0, offset);
  return { line: (before.match(/\n/g) ?? []).length, ch: offset - before.lastIndexOf("\n") - 1 };
}

class HtmlEmbedRenderChild extends MarkdownRenderChild {
  private disposed = false;
  private cancelDrag: (() => void) | null = null;
  private webview: HTMLElement | null = null;

  constructor(private plugin: HtmlEmbedHost, element: HTMLElement, private context: MarkdownPostProcessorContext, private source: string, private children: Set<HtmlEmbedRenderChild>) {
    super(element);
  }

  onload(): void {
    this.children.add(this);
    this.refresh();
  }

  refresh(): void {
    this.cancelDrag?.();
    this.webview?.remove();
    this.webview = null;
    this.containerEl.replaceChildren();
    if (!this.plugin.settings.htmlEmbed) {
      this.containerEl.createEl("p", { text: "HTML Embed is disabled in Notion Operation settings." });
      return;
    }
    const block = parseHtmlEmbedBlock(this.source);
    if (!block) {
      this.containerEl.createEl("p", { text: "Invalid URL — enter an http:// or https:// address." });
      return;
    }
    const doc = this.containerEl.ownerDocument;
    const wrapper = doc.createElement("div");
    wrapper.className = "nf-html-embed";
    wrapper.style.width = block.width == null ? "100%" : `${block.width}px`;
    wrapper.style.height = `${block.height ?? 500}px`;
    const webview = doc.createElement("webview");
    this.webview = webview;
    webview.className = "nf-html-embed-webview";
    webview.setAttribute("src", block.url);
    const status = doc.createElement("div");
    status.className = "nf-html-embed-status";
    status.textContent = "Loading…";
    webview.addEventListener("did-finish-load", () => { status.hidden = true; });
    webview.addEventListener("did-fail-load", (event) => {
      const failure = event as Event & { isMainFrame?: boolean; errorCode?: number };
      if (failure.isMainFrame === false || failure.errorCode === -3) return;
      status.hidden = false;
      status.textContent = "Could not load page.";
    });
    wrapper.append(webview, status);
    for (const axis of ["width", "height", "both"] as const) {
      const handle = doc.createElement("div");
      handle.className = `nf-html-embed-resize nf-html-embed-resize-${axis}`;
      handle.setAttribute("aria-label", `Resize webpage ${axis}`);
      handle.addEventListener("pointerdown", (event) => this.startResize(event, wrapper, axis));
      wrapper.appendChild(handle);
    }
    this.containerEl.appendChild(wrapper);
  }

  private async snapshot(): Promise<Snapshot> {
    const file = this.plugin.app.vault.getAbstractFileByPath(this.context.sourcePath);
    if (!(file instanceof TFile)) throw new Error("The note could not be found.");
    const editors = sourceEditors(this.plugin, file);
    if (editors.length > 1) throw new Error("This note is open in multiple editors. Close the extra editor and retry.");
    let info: ReturnType<MarkdownPostProcessorContext["getSectionInfo"]> = null;
    try {
      info = this.context.getSectionInfo(this.containerEl);
    } catch { /* A unique source match can still identify the block. */ }
    const editor = editors[0] ?? null;
    const text = editor ? editor.getValue() : await this.plugin.app.vault.cachedRead(file);
    let section: Section = null;
    if (info && !this.containerEl.closest(".multitabs__panel, .nf-columns-editor")) {
      const normalize = (value: string) => value.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
      const sectionText = text.split(/\r?\n/).slice(info.lineStart, info.lineEnd + 1).join("\n");
      // MarkdownRenderer fragments can use local line numbers. Only trust a
      // section that describes this note or the corresponding note lines.
      if (normalize(info.text) === normalize(text) || normalize(info.text) === normalize(sectionText)) {
        section = { lineStart: info.lineStart, lineEnd: info.lineEnd };
      }
    }
    return { text, editor, file, section };
  }

  private async save(snapshot: Snapshot, dimensions: HtmlEmbedDimensions): Promise<void> {
    if (this.disposed || !this.plugin.settings.htmlEmbed || this.plugin.app.vault.getAbstractFileByPath(snapshot.file.path) !== snapshot.file) throw new Error("The note or webpage block is no longer available.");
    const edit = htmlEmbedSourceEdit(snapshot.text, this.source, snapshot.section, dimensions);
    if (!edit) throw new Error("The webpage block could not be identified safely. Reopen it and retry.");
    const editors = sourceEditors(this.plugin, snapshot.file);
    if (snapshot.editor) {
      if (editors.length !== 1 || editors[0] !== snapshot.editor || snapshot.editor.getValue() !== snapshot.text) throw new Error("The note changed while resizing. Retry the resize.");
      snapshot.editor.replaceRange(edit.replacement, positionAt(snapshot.text, edit.from), positionAt(snapshot.text, edit.to));
      return;
    }
    if (editors.length) throw new Error("The note was opened for editing. Retry the resize.");
    await this.plugin.app.vault.process(snapshot.file, (current) => {
      if (this.disposed || !this.plugin.settings.htmlEmbed || sourceEditors(this.plugin, snapshot.file).length || current !== snapshot.text) throw new Error("The note changed while resizing. Retry the resize.");
      return current.slice(0, edit.from) + edit.replacement + current.slice(edit.to);
    });
  }

  private startResize(event: PointerEvent, wrapper: HTMLElement, axis: "width" | "height" | "both"): void {
    if (event.button !== 0 || this.disposed) return;
    event.preventDefault();
    event.stopPropagation();
    this.cancelDrag?.();
    const snapshot = this.snapshot();
    // Attach a rejection handler immediately; a drag can remain active while a read fails.
    void snapshot.catch(() => {});
    const doc = wrapper.ownerDocument;
    const rect = wrapper.getBoundingClientRect();
    const maxWidth = Math.min(10000, Math.max(40, Math.floor(wrapper.parentElement?.clientWidth || rect.width)));
    const originalWidth = wrapper.style.width;
    const originalHeight = wrapper.style.height;
    let width = Math.round(rect.width);
    let height = Math.round(rect.height);
    const startWidth = width;
    const startHeight = height;
    const overlay = doc.createElement("div");
    overlay.className = "nf-html-embed-drag-overlay";
    const readout = doc.createElement("div");
    readout.className = "nf-html-embed-resize-readout";
    overlay.appendChild(readout);
    wrapper.appendChild(overlay);
    const show = () => { readout.textContent = `${width} × ${height} px`; };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      if (axis !== "height") width = Math.min(maxWidth, Math.max(40, Math.round(startWidth + e.clientX - event.clientX)));
      if (axis !== "width") height = Math.min(10000, Math.max(40, Math.round(startHeight + e.clientY - event.clientY)));
      wrapper.style.width = `${width}px`;
      wrapper.style.height = `${height}px`;
      show();
    };
    const finish = (commit: boolean) => {
      this.cancelDrag = null;
      doc.removeEventListener("pointermove", move, true);
      doc.removeEventListener("pointerup", up, true);
      doc.removeEventListener("pointercancel", cancel, true);
      doc.removeEventListener("keydown", key, true);
      doc.defaultView?.removeEventListener("blur", blur);
      overlay.remove();
      if (!commit || (width === startWidth && height === startHeight)) {
        wrapper.style.width = originalWidth;
        wrapper.style.height = originalHeight;
        return;
      }
      const dimensions: HtmlEmbedDimensions = {};
      if (axis !== "height" && width !== startWidth) dimensions.width = width;
      if (axis !== "width" && height !== startHeight) dimensions.height = height;
      void snapshot.then((state) => this.save(state, dimensions)).catch((error: unknown) => {
        wrapper.style.width = originalWidth;
        wrapper.style.height = originalHeight;
        new Notice(error instanceof Error ? error.message : "Could not save webpage size.");
      });
    };
    const up = (e: PointerEvent) => { if (e.pointerId === event.pointerId) finish(true); };
    const cancel = (e: PointerEvent) => { if (e.pointerId === event.pointerId) finish(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); } };
    const blur = () => finish(false);
    this.cancelDrag = () => finish(false);
    doc.addEventListener("pointermove", move, true);
    doc.addEventListener("pointerup", up, true);
    doc.addEventListener("pointercancel", cancel, true);
    doc.addEventListener("keydown", key, true);
    doc.defaultView?.addEventListener("blur", blur);
    show();
  }

  onunload(): void {
    this.cancelDrag?.();
    this.disposed = true;
    this.children.delete(this);
    this.webview?.remove();
    this.webview = null;
  }
}

export function registerHtmlEmbeds(plugin: HtmlEmbedHost): { refresh(): void } {
  const children = new Set<HtmlEmbedRenderChild>();
  plugin.addCommand({
    id: "insert-html-embed",
    name: "Insert HTML Embed",
    icon: "globe",
    editorCheckCallback: (checking, editor) => {
      if (!plugin.settings.htmlEmbed) return false;
      if (checking) return true;
      const cursor = editor.getCursor();
      editor.replaceRange("```html-embed\nhttps://\n```", cursor);
      editor.setCursor({ line: cursor.line + 1, ch: 8 });
      return true;
    },
  });
  plugin.registerMarkdownCodeBlockProcessor("html-embed", (source, element, context) => {
    context.addChild(new HtmlEmbedRenderChild(plugin, element, context, source, children));
  });
  return { refresh: () => { for (const child of children) child.refresh(); } };
}
