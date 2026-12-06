import { App, Component } from "obsidian";
import { StateEffect } from "@codemirror/state";
import { EditorView, WidgetType } from "@codemirror/view";
import { blockCaretAwayEffect } from "../blocks/editor-helpers";

export interface ActiveVisualColumn {
  from: number;
  to: number;
  column: number;
  cursor?: number;
}

export const setVisualColumnEffect = StateEffect.define<ActiveVisualColumn | null>();

export interface ColumnPreviewRuntime {
  text: string;
  sourcePath: string;
  container: HTMLElement;
  component: Component;
}

export interface ColumnPreviewRequest extends ColumnPreviewRuntime {}

export interface VisualColumnRuntime {
  root: HTMLElement;
  model: WidgetType & {
    from: number;
    to: number;
    column: number;
    cursor: number;
    text: string;
    plugin: any;
  };
  outerView: EditorView;
  activeEditor: EditorView | null;
  activeColumn: number;
  previews: Map<number, ColumnPreviewRuntime>;
  previewRequests: Map<number, ColumnPreviewRequest>;
  syncing: boolean;
  observer: ResizeObserver | null;
  animationFrame: number | null;
  disposed: boolean;
}

export const visualColumnRuntimes = new WeakMap<HTMLElement, VisualColumnRuntime>();

export function sourcePathForEditorView(
  workspace: Pick<App["workspace"], "getLeavesOfType">,
  editorView: EditorView
): string {
  let candidate: EditorView | null = editorView;
  const seen = new Set<EditorView>();
  while (candidate && !seen.has(candidate)) {
    seen.add(candidate);
    for (const leaf of workspace.getLeavesOfType("markdown")) {
      const markdownView = leaf.view as unknown as {
        editor?: { cm?: EditorView };
        file?: { path?: string } | null;
      };
      if (markdownView.editor?.cm === candidate) return markdownView.file?.path ?? "";
    }
    const root: HTMLElement | null = candidate.dom?.closest?.(".nf-columns-editor") ?? null;
    candidate = root ? visualColumnRuntimes.get(root)?.outerView ?? null : null;
  }
  return "";
}

export async function commitStagedRender(
  container: HTMLElement,
  render: (staging: HTMLElement) => Promise<void>,
  options: {
    stagingClass?: string;
    shouldCommit?: () => boolean;
    validate?: (staging: HTMLElement) => boolean;
  } = {}
): Promise<boolean> {
  const staging = container.ownerDocument.createElement("div");
  if (options.stagingClass) staging.className = options.stagingClass;
  try {
    await render(staging);
    if (options.shouldCommit && !options.shouldCommit()) return false;
    if (options.validate && !options.validate(staging)) return false;
    container.replaceChildren(...Array.from(staging.childNodes));
    return true;
  } catch {
    return false;
  }
}

export function cleanupVisualColumnRuntime(root: HTMLElement): void {
  const runtime = visualColumnRuntimes.get(root);
  if (!runtime) return;
  runtime.disposed = true;
  const ownerWindow = root.ownerDocument.defaultView;
  if (runtime.animationFrame != null) {
    ownerWindow?.cancelAnimationFrame(runtime.animationFrame);
    runtime.animationFrame = null;
  }
  runtime.observer?.disconnect();
  runtime.activeEditor?.destroy();
  for (const preview of runtime.previews.values()) preview.component.unload();
  for (const request of runtime.previewRequests.values()) request.component.unload();
  runtime.previews.clear();
  runtime.previewRequests.clear();
  visualColumnRuntimes.delete(root);
}

export function visualColumnRuntimeIsCurrent(runtime: VisualColumnRuntime): boolean {
  return !runtime.disposed && visualColumnRuntimes.get(runtime.root) === runtime;
}

export function createCloseVisualColumnEditor(deps: Record<string, any>) {
  const { columnExitPlan, columnsAwareBlockRange, cachedFences, quoteDepth } = deps;

  return function closeVisualColumnEditor(
    runtime: VisualColumnRuntime,
    placement: "source" | "after",
    plugin: any
  ): void {
    const outer = runtime.outerView;
    const doc = outer.state.doc;
    const docLength = doc.length;
    const header = doc.lineAt(Math.min(docLength, runtime.model.from));
    if (placement === "source" || quoteDepth(header.text) !== 1) {
      const anchor = placement === "source"
        ? Math.min(docLength, runtime.model.from + 1)
        : Math.min(docLength, runtime.model.to + (runtime.model.to < docLength ? 1 : 0));
      outer.dispatch({
        effects: setVisualColumnEffect.of(null),
        selection: { anchor },
        scrollIntoView: true,
      });
      outer.focus();
      return;
    }

    const plan = columnExitPlan(doc, doc.lineAt(Math.min(docLength, runtime.model.to)).number);
    const changes = plan.from === plan.to && !plan.insert
      ? undefined
      : { from: plan.from, to: plan.to, insert: plan.insert };
    const selectsRow = plugin.settings.dragHandles && plugin.settings.blockSelectKey &&
      !!plugin.blockSelectionFor(outer);
    outer.dispatch({
      effects: [setVisualColumnEffect.of(null), blockCaretAwayEffect.of(selectsRow)],
      changes,
      selection: { anchor: plan.cursor },
      scrollIntoView: true,
      userEvent: "input",
    });
    outer.focus();
    if (plugin.settings.dragHandles && plugin.settings.blockSelectKey) {
      const next = outer.state.doc;
      const block = columnsAwareBlockRange(
        next,
        next.lineAt(runtime.model.from).number,
        cachedFences(next)
      );
      const blocks = plugin.blockSelectionFor(outer);
      if (block) blocks?.setBlockSelection([block]);
      if (selectsRow && !blocks?.selectedBlocks.length) {
        outer.dispatch({ effects: blockCaretAwayEffect.of(false) });
      }
    }
  };
}
