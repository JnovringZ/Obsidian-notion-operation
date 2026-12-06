import { Component, MarkdownRenderer, type App } from "obsidian";
import type { EditorView } from "@codemirror/view";

export interface ColumnPreviewState {
  text: string;
  sourcePath: string;
  container: HTMLElement;
  component: Component;
}

export interface ColumnPreviewRuntime {
  disposed: boolean;
  outerView: EditorView;
  previews: Map<number, ColumnPreviewState>;
  previewRequests: Map<number, ColumnPreviewState>;
}

export interface ColumnPreviewDependencies {
  isCurrent(runtime: ColumnPreviewRuntime): boolean;
  sourcePath(view: EditorView, plugin: { app: App }): string;
  app(plugin: { app: App }): App;
}

async function commitStagedRender(
  container: HTMLElement,
  render: (staging: HTMLElement) => Promise<void>,
  shouldCommit: () => boolean
): Promise<boolean> {
  const staging = container.ownerDocument.createElement("div");
  try {
    await render(staging);
    if (!shouldCommit()) return false;
    container.replaceChildren(...Array.from(staging.childNodes));
    return true;
  } catch {
    return false;
  }
}

export function createColumnPreviewRenderer(deps: ColumnPreviewDependencies) {
  function renderVisualColumnPreview(
    runtime: ColumnPreviewRuntime,
    index: number,
    text: string,
    container: HTMLElement,
    plugin: { app: App }
  ): void {
    const sourcePath = deps.sourcePath(runtime.outerView, plugin);
    const current = runtime.previews.get(index);
    const pending = runtime.previewRequests.get(index);
    if (pending?.text === text && pending.sourcePath === sourcePath && pending.container === container) return;
    if (pending) {
      runtime.previewRequests.delete(index);
      pending.component.unload();
    }
    if (current?.container !== container) {
      runtime.previews.delete(index);
      current?.component.unload();
    } else if (current.text === text && current.sourcePath === sourcePath) {
      container.removeAttribute("aria-busy");
      return;
    }
    container.setAttribute("aria-busy", "true");
    const component = new Component();
    component.load();
    const request = { text, sourcePath, container, component };
    runtime.previewRequests.set(index, request);
    void commitStagedRender(
      container,
      (staging) => MarkdownRenderer.render(deps.app(plugin), text || " ", staging, sourcePath, component),
      () => deps.isCurrent(runtime) && runtime.previewRequests.get(index) === request
    ).then((committed) => {
      if (runtime.previewRequests.get(index) !== request) return;
      runtime.previewRequests.delete(index);
      if (!committed) {
        component.unload();
        container.removeAttribute("aria-busy");
        return;
      }
      runtime.previews.get(index)?.component.unload();
      runtime.previews.set(index, request);
      container.removeAttribute("aria-busy");
      runtime.outerView.requestMeasure();
    });
  }
  return { renderVisualColumnPreview };
}
