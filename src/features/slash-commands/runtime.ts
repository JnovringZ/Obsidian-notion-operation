import * as obsidianApi from "obsidian";
import type { App, Editor, EditorPosition } from "obsidian";
import { EditorSelection, type EditorState, type Text } from "@codemirror/state";
import { EditorView, tooltips } from "@codemirror/view";
import { autocompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import type { SlashColumnDependencies } from "./column-completion";
import type { SlashSuggestRuntime } from "./suggest";
import type { MomentLike } from "./commands";
import type { TocOptions } from "../toc/model";

export function createSlashRuntimeTools(deps: Record<string, any>) {
  const {
    createSlashCommandCatalog, formatSlashDateWith, defaultDateFormat, defaultTimeFormat,
    calloutTypes, colors, colorLabelKeys, strongTier, buildToggleTemplate,
    buildColumnsTemplate, buildTableTemplate, tocEntry, t, cachedFences, fenceAt,
    vaultIndentUnit, createTocOptions, computeTocChipRanges, createTocChipExtension,
    isLivePreviewEditor, hiddenPrefixZones, stepOverHiddenRows, sourcePathForEditorView,
    suppressSlashHint, scanHeadings, tocSnippet, slashBlockColorPlan, Notice,
    applyLinePrefix, quoteMarkerPrefix, SlashSuggest, createColumnSlashCompletion,
    columnsHeaderAbove, openVisualColumnAt, guard, slashCompletionRowParts,
    quoteDepth, calloutHeaderAt,
  } = deps;
  const obsidianExports: Record<string, unknown> = obsidianApi as unknown as Record<string, unknown>;
  const obsidianMoment = obsidianExports["moment"] as MomentLike | undefined;
  type SlashHost = { settings: any };
  type OperationLikePlugin = any;

function formatSlashDate(format: string, dayOffset = 0): string {
  return formatSlashDateWith(format, dayOffset, obsidianMoment);
}

const slashCommandCatalog = createSlashCommandCatalog({
  translate: t,
  defaultDateFormat,
  defaultTimeFormat,
  calloutTypes,
  colors,
  colorLabelKeys,
  strongTier,
  buildToggleTemplate,
  buildColumnsTemplate,
  buildTableTemplate,
  tocEntry,
  formatDate: formatSlashDate,
});

const SLASH_COMMANDS = slashCommandCatalog.commands;
const CALLOUT_SLASH_COMMANDS = slashCommandCatalog.calloutCommands;
const COLOR_SLASH_COMMANDS = slashCommandCatalog.colorCommands;

/** Adapt host indentation and fence detection to the TOC feature. */
function tocOptionsFor(app: App | undefined, view: EditorView): TocOptions {
  const fences = cachedFences(view.state.doc);
  return createTocOptions(app, view, {
    indentUnit: vaultIndentUnit,
    isFence: (_doc: Text, line: number) => fenceAt(fences, line) != null,
  });
}

/** Whether a quoted row belongs to a top-level Callout's rendered widget. */
function insideTopLevelCallout(doc: Text, lineNo: number): boolean {
  let line = lineNo;
  while (line > 1 && quoteDepth(doc.line(line - 1).text) > 0) line--;
  return quoteDepth(doc.line(line).text) > 0 && calloutHeaderAt(doc, line) != null;
}

function tocChipRanges(
  state: EditorState,
  options: TocOptions,
  lines: { from: number; to: number } = { from: 1, to: state.doc.lines }
) {
  return computeTocChipRanges(state, options, insideTopLevelCallout, lines);
}

function makeTocChipPlugin(plugin: OperationLikePlugin) {
  return createTocChipExtension(plugin, {
    isLivePreview: isLivePreviewEditor,
    ranges: tocChipRanges,
  });
}

/** What the slash surfaces need of the plugin: its settings, and a way
 *  to persist them (absent in the lightest test hosts). */

/** `pos`, or — when the editor draws its row over with a chip that a caret
 *  steps past (see `stepOverHiddenRows`) — where a caret placed there goes
 *  instead. Editors that do not expose their view keep `pos`; the selection
 *  filter still takes such a placement into the block. */
function caretOffDrawnOverRow(editor: Editor, pos: EditorPosition): EditorPosition {
  const state = (editor as unknown as { cm?: EditorView }).cm?.state;
  const skips = state ? hiddenPrefixZones.get(state)?.skips : undefined;
  if (!state || !skips || skips.length === 0) return pos;
  if (pos.line < 0 || pos.line >= state.doc.lines) return pos;
  const row = state.doc.line(pos.line + 1);
  const placed = EditorSelection.single(Math.min(row.to, row.from + pos.ch));
  const head = stepOverHiddenRows(state.selection, placed, skips, true)?.main.head;
  if (head == null) return pos;
  const line = state.doc.lineAt(head);
  return { line: line.number - 1, ch: head - line.from };
}

function createSlashSuggestRuntime(plugin: any): SlashSuggestRuntime {
  return {
    catalog: slashCommandCatalog,
    isInsideFence: (doc, line) => fenceAt(cachedFences(doc), line) != null,
    caretOffDrawnOverRow,
    sourcePath: (view) => sourcePathForEditorView(plugin.app.workspace, view),
    suppressSlashHint,
    tocSnippet: (view) => {
      const options = plugin.tocOptions(view);
      return tocSnippet(scanHeadings(view.state.doc, options), options);
    },
    applyBlockColor: (editor, start, end, command) => {
      editor.replaceRange("", start, end);
      const view = (editor as unknown as { cm?: EditorView }).cm;
      if (!view?.state || !command.color) return;
      const plan = slashBlockColorPlan(
        view.state.doc,
        start.line + 1,
        command.kind === "text-color" ? "text" : "bg",
        command.color,
        cachedFences(view.state.doc),
        view.state.selection.main.head
      );
      if ("notice" in plan) {
        new Notice(plan.notice);
        return;
      }
      view.dispatch({
        changes: plan.changes,
        ...(plan.caret != null ? { selection: { anchor: plan.caret } } : {}),
        userEvent: "input.block-color",
      });
    },
    applyLinePrefix,
    openColumns: (editor) => {
      const view = (editor as unknown as { cm?: EditorView }).cm;
      const win = view?.dom?.ownerDocument?.defaultView;
      if (!view || !win) return;
      win.requestAnimationFrame(() =>
        guard("open inserted columns", () => false, () => {
          if (!view.dom.isConnected) return false;
          const doc = view.state.doc;
          const header = columnsHeaderAbove(
            doc,
            doc.lineAt(view.state.selection.main.head).number
          );
          return header != null && openVisualColumnAt(plugin, view, header, 0);
        })
      );
    },
  };
}

/** Preserve the plugin-facing signature while the feature owns column completion. */
function columnSlashCompletion(
  plugin: SlashHost,
  context: Pick<CompletionContext, "state" | "pos">,
  editorAdapter: (view: EditorView) => Editor,
  prepareTemplate?: (template: string, nestedTabs: boolean) => string | null,
  includeColors = false
): CompletionResult | null {
  const dependencies: SlashColumnDependencies = {
    catalog: slashCommandCatalog,
    isInsideFence: (doc, line) => fenceAt(cachedFences(doc), line) != null,
    quoteMarkerPrefix,
    applyLinePrefix,
    buildTableTemplate,
    insertSnippet: (editor, start, end, command, template, settings) =>
      SlashSuggest.insertSnippetInto(editor, start, end, command, template, settings, { caretOffDrawnOverRow }),
    applyBlockColor: (view, start, end, command) => {
      view.dispatch({
        changes: { from: start, to: end, insert: "" },
        selection: { anchor: start },
        userEvent: "input.complete",
      });
      const lineNo = view.state.doc.lineAt(start).number;
      const plan = slashBlockColorPlan(
        view.state.doc,
        lineNo,
        command.kind === "text-color" ? "text" : "bg",
        command.color!,
        cachedFences(view.state.doc),
        view.state.selection.main.head
      );
      if ("notice" in plan) {
        new Notice(plan.notice);
        return;
      }
      view.dispatch({
        changes: plan.changes,
        ...(plan.caret != null ? { selection: { anchor: plan.caret } } : {}),
        userEvent: "input.block-color",
      });
    },
  };
  return createColumnSlashCompletion(
    plugin, context, editorAdapter, dependencies, prepareTemplate, includeColors
  );
}

/** Reuse the block slash menu inside a tab's projected editor. */
function multitabsSlashExtensions(
  plugin: any,
  host: HTMLElement,
  prepareTemplate: (template: string, nestedTabs: boolean) => string | null
): Extension {
  const editorAdapter = (view: EditorView): Editor => ({
    cm: view,
    getLine(lineNo: number) {
      return lineNo >= 0 && lineNo < view.state.doc.lines ? view.state.doc.line(lineNo + 1).text : "";
    },
    lineCount() { return view.state.doc.lines; },
    replaceRange(replacement: string, from: EditorPosition, to: EditorPosition = from) {
      const start = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, from.line + 1)));
      const end = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, to.line + 1)));
      const fromPos = Math.min(start.to, start.from + from.ch);
      const toPos = Math.max(fromPos, Math.min(end.to, end.from + to.ch));
      view.dispatch({ changes: { from: fromPos, to: toPos, insert: replacement },
        selection: { anchor: fromPos + replacement.length }, userEvent: "input.complete" });
    },
    setCursor(position: EditorPosition) {
      const line = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, position.line + 1)));
      view.dispatch({ selection: { anchor: Math.min(line.to, line.from + position.ch) }, scrollIntoView: true });
    },
  } as unknown as Editor);
  return [
    tooltips({ parent: host.ownerDocument.body }),
    autocompletion({
      activateOnTyping: true,
      interactionDelay: 0,
      icons: false,
      maxRenderedOptions: 40,
      optionClass: () => "nf-slash-item",
      tooltipClass: () => "nf-column-slash",
      addToOptions: slashCompletionRowParts(),
      override: [(context) => columnSlashCompletion(plugin, context, editorAdapter, prepareTemplate, true)],
    }),
  ];
}


  return { formatSlashDate, slashCommandCatalog, SLASH_COMMANDS, CALLOUT_SLASH_COMMANDS,
    COLOR_SLASH_COMMANDS, tocOptionsFor, tocChipRanges, makeTocChipPlugin,
    createSlashSuggestRuntime, columnSlashCompletion, multitabsSlashExtensions,
    caretOffDrawnOverRow };
}
