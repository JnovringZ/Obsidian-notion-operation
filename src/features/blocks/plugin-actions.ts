import { Editor } from "obsidian";
import { EditorView } from "@codemirror/view";
import type { BlockWrapKind } from "./operations";

export function createBlockPluginActions(deps: Record<string, any>) {
  const {
    cachedFences,
    blocksTouchedBySelection,
    batchTurnIntoChanges,
    turnBlockInto,
    innerBlockAt,
    wrapBlockInto,
    insertBlockAbove,
    insertBlockBelow,
    openBlockMenu,
    moveBlock,
    duplicateBlockChange,
    findPrevBlockStart,
    findNextBlock,
    vaultIndentUnit,
  } = deps;

  function turnBlockAtCaret(plugin: any, editor: Editor, prefix: string): void {
    const view = plugin.focusedNestedView(editor) ?? plugin.editorView(editor);
    if (!view) return;
    const doc = view.state.doc;
    const fences = cachedFences(doc);
    const selection = view.state.selection.main;
    const blocks = selection.empty
      ? []
      : blocksTouchedBySelection(doc, selection.from, selection.to, fences);
    if (blocks.length > 1) {
      const result = batchTurnIntoChanges(doc, blocks, prefix, fences);
      if (result.changes.length > 0) {
        view.dispatch({ changes: result.changes, userEvent: "input.turninto.batch" });
      }
      if (result.skipped > 0) {
        new deps.Notice(result.skipped === 1
          ? deps.t("Skipped 1 structural block.")
          : deps.t("Skipped {n} structural blocks.").replace("{n}", String(result.skipped)));
      }
      return;
    }
    const block = blocks[0] ?? innerBlockAt(doc, doc.lineAt(selection.head).number, fences);
    if (block) turnBlockInto(view, block, prefix, fences);
  }

  function openBlockMenuAtCaret(plugin: any, editor: Editor): void {
    const view = plugin.editorView(editor);
    if (!view) return;
    const handle = plugin.dragHandlePlugin ? view.plugin(plugin.dragHandlePlugin) : null;
    const doc = view.state.doc;
    const fences = cachedFences(doc);
    const selected = handle?.selectedBlocks.length === 1 ? handle.selectedBlocks[0] : null;
    const block = selected ?? innerBlockAt(doc, doc.lineAt(view.state.selection.main.head).number, fences);
    if (!block || block.startLine < 1 || block.endLine > doc.lines) return;
    const from = doc.line(block.startLine).from;
    const show = (coords: { left: number; bottom: number } | null) => {
      const rect = view.contentDOM.getBoundingClientRect();
      if (selected) handle?.clearBlockSelection();
      if (handle) {
        handle.menuBlock = block;
        handle.refreshMenuHighlight();
      }
      try {
        openBlockMenu(
          plugin.app,
          view,
          block,
          fences,
          { x: coords?.left ?? rect.left, y: (coords?.bottom ?? rect.top) + 2 },
          plugin.settings.slashCommands,
          plugin.settings.columnLayout,
          plugin.settings.toggleBlocks,
          handle ? (landed: number, span: number, inside: boolean) => handle.landSelection(landed, span, inside) : undefined,
          handle ? () => handle.releaseMenuBlock(block) : undefined,
          plugin.operations,
          plugin.settings.marathonFactionColors
        );
      } catch (error) {
        handle?.releaseMenuBlock(block);
        throw error;
      }
    };
    const coords = view.coordsAtPos(from);
    if (coords) {
      show(coords);
      return;
    }
    view.dispatch({ effects: EditorView.scrollIntoView(from, { y: "center" }) });
    view.requestMeasure({
      read: (currentView: EditorView) => currentView.coordsAtPos(from),
      write: (nextCoords: { left: number; bottom: number } | null) => show(nextCoords),
    });
  }

  function wrapBlockAtCaret(plugin: any, editor: Editor, kind: BlockWrapKind): void {
    const view = plugin.editorView(editor);
    if (!view) return;
    const doc = view.state.doc;
    const fences = cachedFences(doc);
    const block = innerBlockAt(doc, editor.getCursor().line + 1, fences);
    if (!block || (kind === "toggle" && !plugin.settings.toggleBlocks)) return;
    wrapBlockInto(view, block, kind, fences);
  }

  function insertBlockAtCaret(plugin: any, editor: Editor, dir: 1 | -1): void {
    const view = plugin.editorView(editor);
    if (!view) return;
    const doc = view.state.doc;
    const fences = cachedFences(doc);
    const block = innerBlockAt(doc, editor.getCursor().line + 1, fences);
    if (!block) return;
    if (dir > 0) insertBlockBelow(view, block, plugin.settings.slashCommands);
    else insertBlockAbove(view, block, plugin.settings.slashCommands);
  }

  function moveBlockVert(plugin: any, editor: Editor, dir: -1 | 1): void {
    const view = plugin.editorView(editor);
    if (!view) return;
    const doc = view.state.doc;
    const fences = cachedFences(doc);
    const cursor = editor.getCursor();
    const block = innerBlockAt(doc, cursor.line + 1, fences);
    if (!block) return;
    const offset = cursor.line + 1 - block.startLine;
    const keepPrefix = block.quotePrefix;
    let newStart: number;
    if (dir === -1) {
      const previous = findPrevBlockStart(doc, fences, block);
      if (previous == null) return;
      const movedStart = moveBlock(
        view,
        block,
        previous,
        fences,
        undefined,
        vaultIndentUnit(plugin.app),
        keepPrefix
      );
      if (movedStart == null) return;
      newStart = movedStart;
    } else {
      const next = findNextBlock(doc, fences, block);
      if (!next) return;
      const movedStart = moveBlock(
        view,
        block,
        next.endLine + 1,
        fences,
        undefined,
        vaultIndentUnit(plugin.app),
        keepPrefix
      );
      if (movedStart == null) return;
      newStart = movedStart;
    }
    const line = newStart - 1 + offset;
    const ch = Math.min(cursor.ch, editor.getLine(line)?.length ?? 0);
    editor.setCursor({ line, ch });
  }

  function duplicateBlock(plugin: any, editor: Editor): void {
    const view = plugin.editorView(editor);
    if (!view) return;
    const doc = view.state.doc;
    const fences = cachedFences(doc);
    const cursor = editor.getCursor();
    const block = innerBlockAt(doc, cursor.line + 1, fences);
    if (!block) return;
    const copy = duplicateBlockChange(doc, block);
    view.dispatch({
      changes: { from: copy.from, insert: copy.insert },
      userEvent: "input.duplicate",
    });
    editor.setCursor({
      line: cursor.line + (copy.copyLine - block.startLine),
      ch: cursor.ch,
    });
  }

  return { turnBlockAtCaret, openBlockMenuAtCaret, wrapBlockAtCaret, insertBlockAtCaret, moveBlockVert, duplicateBlock };
}
