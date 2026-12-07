import MultitabsFeature from "../features/multitabs";
import { registerHtmlEmbeds } from "../features/html-embed";
import {
  App,
  Component,
  Editor,
  EditorPosition,
  Menu,
  MarkdownRenderer,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  addIcon,
  editorLivePreviewField,
  htmlToMarkdown,
  setIcon,
} from "obsidian";
import type { Command } from "obsidian";
import * as obsidianApi from "obsidian";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
} from "@codemirror/view";
import {
  EditorState,
  Prec,
  Text,
} from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import type { CompletionResult } from "@codemirror/autocomplete";
import type { Tree } from "@lezer/common";
import { t } from "../shared/i18n";
import { FACTION_COLORS, FACTION_COLOR_IDS } from "../features/styles/faction-colors";
import { createMermaidRenderer } from "../features/mermaid";
export { mermaidViewport } from "../features/mermaid";
import {
  DEFAULT_SETTINGS,
  PALETTE_COLORS,
  editorSensitiveKey,
  loadedSettings,
  noteStyleKey,
  paletteTextColor,
  paletteTint,
} from "./settings";
import type { OperationLikeSettings, PaletteColor } from "./settings";
export {
  DEFAULT_SETTINGS,
  editorSensitiveKey,
  loadedSettings,
  noteStyleEnv,
  noteStyleKey,
  persistedSettings,
  settingsAtDefaults,
} from "./settings";
export type { OperationLikeSettings, PaletteColor } from "./settings";
import { blockStats } from "../features/blocks";
import {
  applyImageWidth,
  addImageAlignItems,
  addImageSizeItems,
  hasImageEmbed,
  isImageBlockLine,
} from "../features/blocks/images";
export * from "../features/blocks/images";
import { createBlockModel, type BlockRange } from "../features/blocks/model";
import { createBlockKeymapTools } from "../features/blocks/keymaps";
import { createBlockMenuCommands } from "../features/blocks/menu-commands";
export type { BlockType } from "../features/blocks/menu-commands";
import type { QuoteKeyPlan } from "../features/columns/types";
export type { QuoteKeyPlan } from "../features/columns/types";
import { openBlockMenu as openBlockMenuFeature } from "../features/blocks/menu-open";
import {
  createBlockOperations,
  type InPlaceChange,
  type BlockWrapKind,
} from "../features/blocks/operations";
export type { DropLevel, HandleControlPlacement, InPlaceChange, DuplicateBlockChange, BatchFormatMarkers, BlockWrapKind } from "../features/blocks/operations";
export { blockStats, blockStatsText } from "../features/blocks";
import { RE_HTTP_URL } from "../features/links";
import { buildPasteLink, urlPasteContextAllowed } from "../features/links";
import { createUrlPasteHelpers } from "../features/links/url-links";
export { buildPasteLink, buildTitledLink, extractHtmlTitle, urlPasteContextAllowed } from "../features/links";
import { findColorTagPairs, cachedColorTagPairs, sourceOffsetFromVisibleOffset, concealedTagPairs, shouldConcealTagPair, concealBoundaryProtectionEnabled, clampRangeOutOfTags, type TagPair } from "../shared/markdown/inline-tags";
import { guard } from "../shared/editor/safe-build";
export { findColorTagPairs, sourceOffsetFromVisibleOffset, concealedTagPairs, shouldConcealTagPair, concealBoundaryProtectionEnabled, clampRangeOutOfTags } from "../shared/markdown/inline-tags";
import { decodeCommentAttr } from "../features/comments";
export { encodeCommentAttr, decodeCommentAttr, buildCommentWrap } from "../features/comments";
import { CommentController, CommentIconWidget } from "../features/comments";
import { createInlineHtmlConcealment } from "../features/comments/html-concealment";
import { parseBlockCaption, buildBlockCaption } from "../features/blocks/captions";
import type { BlockCaptionKind, BlockCaptionMeta } from "../features/blocks/captions";
export { parseBlockCaption, buildBlockCaption } from "../features/blocks/captions";
export type { BlockCaptionKind, BlockCaptionMeta } from "../features/blocks/captions";
import { createCaptionHelpers } from "../features/blocks/caption-helpers";
import { createBlockPageActions } from "../features/blocks/page-actions";
import { createCalloutInteractions, createCalloutModel } from "../features/callouts";
import { createCalloutEditor } from "../features/callouts/editor";
import { renderedTldrTitleExtension } from "../features/callouts/rendered-title";
import { createCalloutInputRules } from "../features/callouts/input-rules";
import { createCalloutDragHelpers } from "../features/callouts/drag-rows";
import type { CalloutRowElement, CalloutDomRow, NestedCalloutRepair } from "../features/callouts/drag-rows";
export type { CalloutRowElement, CalloutDomRow, NestedCalloutRepair } from "../features/callouts/drag-rows";
import { createColumnWidthTools } from "../features/columns/widths";
import { createColumnEditorTools } from "../features/columns/editor-tools";
import { createMarkdownConcealment } from "../features/styles/markdown-concealment";
import { collectInlineSyntaxGroups, graphemeBoundary, isInlineSyntaxGroupBeingEdited, planConcealedBoundaryDelete } from "../features/styles/inline-syntax";
export { collectInlineSyntaxGroups, isInlineSyntaxGroupBeingEdited, planConcealedBoundaryDelete } from "../features/styles/inline-syntax";
export type { ConcealedBoundaryDeletePlan, InlineSyntaxGroup } from "../features/styles/inline-syntax";
import { createSelectionFormatting } from "../features/styles/selection-formatting";
import { getWrapState, toggleWrap as toggleWrapInFeature } from "../features/styles/wrap-formatting";
import { createDualFormatTools } from "../features/styles/dual-format";
export { getWrapState } from "../features/styles/wrap-formatting";
import { createHtmlFormattingTools } from "../features/styles/html-formatting";
import { createInlineColorTools } from "../features/styles/inline-color";
import { createClearInlineFormatting } from "../features/styles/clear-formatting";
export { intersectingTagRanges } from "../features/styles/clear-formatting";
import { createSlashRuntimeTools } from "../features/slash-commands/runtime";
import { createFloatingToolbar } from "../features/styles/floating-toolbar";
import { toolbarPaneRect, tableToolbarTop, tableToolbarLeft, ariaKeyshortcuts } from "../features/styles/toolbar-layout";
export { toolbarPaneRect, tableToolbarTop, tableToolbarLeft, ariaKeyshortcuts } from "../features/styles/toolbar-layout";
import { createHeadingHints } from "../features/lists/heading-hints";
export type { HeadingPrefix, EmptyHintKind, EmptyBlockHint } from "../features/lists/heading-hints";
import { createColumnSourceModel } from "../features/columns/source-model";
import { createColumnMenus } from "../features/columns/menus";
import { createVisualColumnStateTools } from "../features/columns/editor-state";
import { createVisualColumnEditorExtension } from "../features/columns/editor-extension";
import { createVisualColumnWidget } from "../features/columns/visual-widget";
import { createColumnInteractions } from "../features/columns/interactions";
import { createColumnPreviewRenderer } from "../features/columns/preview";
import { createColumnProjectionTools } from "../features/columns/projection";
import {
  setVisualColumnEffect,
  visualColumnRuntimes,
  sourcePathForEditorView,
  commitStagedRender,
  cleanupVisualColumnRuntime,
  visualColumnRuntimeIsCurrent,
  createCloseVisualColumnEditor,
} from "../features/columns/runtime";
import type { VisualColumnRuntime } from "../features/columns/runtime";
let closeVisualColumnEditorFeature: ReturnType<typeof createCloseVisualColumnEditor>;
export {
  setVisualColumnEffect,
  visualColumnRuntimes,
  sourcePathForEditorView,
  commitStagedRender,
  cleanupVisualColumnRuntime,
  visualColumnRuntimeIsCurrent,
} from "../features/columns/runtime";
export type {
  ActiveVisualColumn,
  ColumnPreviewRuntime,
  ColumnPreviewRequest,
  VisualColumnRuntime,
} from "../features/columns/runtime";
import {
  insertLink,
  enclosingLinkOnLine,
  enclosingWikiLinkOnLine,
} from "../features/links/editor-model";
import {
  createLinkPopoverEditor,
  linkPendingField,
} from "../features/links/popover-editor";
export { linkPendingEffect } from "../features/links/popover-editor";
export {
  insertLink,
  enclosingLinkOnLine,
  enclosingWikiLinkOnLine,
  linkRewriteChange,
  linkUnlinkChange,
  linkSavePlan,
  wikiLinkUnlinkChange,
  wikiTargetResolves,
  vaultUsesMarkdownLinks,
} from "../features/links/editor-model";
import { EditorOperationScope, operationLifecycle } from "../shared/editor/operation-scope";
import { DEFAULT_INDENT_UNIT, indentPrefix, vaultIndentUnit, vimModeEnabled } from "../shared/editor/indentation";
export { DEFAULT_INDENT_UNIT, indentPrefix, vaultIndentUnit, vimModeEnabled } from "../shared/editor/indentation";
import { createDragHandleExtension } from "../features/blocks";
import { createBlockWrapping } from "../features/blocks/wrapping";
import { createBlockPluginActions } from "../features/blocks/plugin-actions";
import {
  BLOCK_MENU_OPEN_CLASS,
  BLOCK_MENU_OPEN_EVENT,
  TRANSIENT_BODY_CLASSES,
  trackMenu,
  hideTrackedMenus,
  tagBlockMenu,
  styleHandleSubmenu,
  isBlockMenuTarget,
} from "../features/blocks/menu-state";
export { OPEN_PLUGIN_MENUS, trackMenu, hideTrackedMenus, tagBlockMenu } from "../features/blocks/menu-state";
import {
  TURN_INTO,
  WRAP_INTO,
  TURN_INTO_MODIFIERS,
  BLOCK_ACTION_CHORDS,
  BLOCK_MODE_INSERT_CHORDS,
  blockActionChord,
  pluginDefaultHotkeys,
} from "../features/blocks/action-chords";
export {
  TURN_INTO,
  WRAP_INTO,
  TURN_INTO_MODIFIERS,
  BLOCK_ACTION_CHORDS,
  BLOCK_MODE_INSERT_CHORDS,
  blockActionChords,
  pluginDefaultHotkeys,
} from "../features/blocks/action-chords";
import {
  blockCaretAwayEffect,
  blockCaretAwayField,
  CARET_KEYS,
  MODIFIER_KEYS,
  caretBlockEscapeKeymap,
  mergeSelectionRects,
  sourceTextRows,
  createBlockEditorHelpers,
} from "../features/blocks/editor-helpers";
export {
  blockCaretAwayEffect,
  blockCaretAwayField,
  CARET_KEYS,
  MODIFIER_KEYS,
  caretBlockEscapeKeymap,
  mergeSelectionRects,
  sourceTextRows,
} from "../features/blocks/editor-helpers";
import { PastedUrlTitles } from "../features/links";
import {
  SlashSuggest,
  SLASH_STRONG_TIER,
  createSlashCommandCatalog,
  formatSlashDateWith,
  columnSlashCompletion as createColumnSlashCompletion,
  type SlashSuggestRuntime,
} from "../features/slash-commands";
import { slashCompletionRowParts } from "../features/slash-commands";
import {
  listContentIndent,
  listMarkerBackspacePlan,
  createListMarkerExtension,
  createListBulletAlignmentExtension,
  listStylePhase as listStylePhaseInFeature,
  formatOrderedListMarker as formatOrderedListMarkerInFeature,
  collectSourceListRendering as collectSourceListRenderingInFeature,
  collectOrderedListMarkers as collectOrderedListMarkersInFeature,
  collectListLineStyles as collectListLineStylesInFeature,
  annotateReadingListPhases as annotateReadingListPhasesInFeature,
  type ListStylePhase as ListStylePhaseFeature,
} from "../features/lists";
export { listRenderingUnaffected } from "../features/lists";
import { createNestedIndentPluginFeature } from "../features/lists/visual-indent";
import { createListNestingTools } from "../features/lists/nesting";
import { createListEditorHelpers } from "../features/lists/editor-helpers";
import { preferTsvOverHtml, tsvToMarkdownTable } from "../features/tables";
import { createTablePasteHelpers } from "../features/tables/paste";
import { createTablePluginEditor } from "../features/tables/plugin-editor";
import { createTablePluginPaste } from "../features/tables/plugin-paste";
import { createTablePluginKeymap } from "../features/tables/plugin-keymap";
import { chordLabel, commandHotkey, commandShortcut } from "../shared/keyboard/keys";
export { commandHotkey, expandProseChords } from "../shared/keyboard/keys";
import { ShortcutsModal } from "../shared/ui/shortcuts-modal";

import { quoteDepth as markdownQuoteDepth, quoteMarkerPrefix, quotePrefixDepth, structuralContentPrefix } from "../shared/markdown/structure";
import { indentWidth } from "../shared/markdown/indentation";
import {
  RE_TABLE,
  isTableRow,
  isDelimRow,
  parseRow,
  formatTable,
  buildTableTemplate,
  tableAddRow,
  tableAddRowTop,
  tableAddColumn,
  tableInsertRowIndex,
  tableInsertRow,
  tableDeleteRow,
  tableInsertColumn,
  tableMoveColumn,
  tableMoveRow,
  tableDeleteColumn,
  tableEditRecipe,
  tableStructureEditEnabled,
  TABLE_STRUCTURE_ROWS,
  TABLE_DELETE_ICONS,
  cellBgColorAt,
  tableBgColor,
  setCellBgAt,
  tableWithBg,
  tableColumnAlignment,
  nearestTableDataRow,
  tableSetAlignment,
  tableSetAllAlignment,
  tableCellAnchor,
  cellAt,
  cellStart,
  makeTableKeymap as createTableKeymap,
} from "../features/tables";
import { createCaptionEditingExtensions, createCodeBlockKeymap } from "../features/code-blocks";
import { createFenceEditingTools } from "../features/code-blocks/fence-editing";
import {
  cachedFences, carryFences, codeCaptionMeta, fenceAt, fenceBodyRange,
  fenceBodyText, fenceLineParts, fenceMeasureLines, imageCaptionMeta,
  indentCharsForColumns, isMultitabsFence, scanFences, tableCaptionMeta,
  RE_FENCE_OPEN, RE_FENCE_OPEN_ITEM,
} from "../features/code-blocks/fence-model";
export {
  cachedFences, codeCaptionMeta, fenceBodyRange, fenceBodyText,
  fenceMeasureLines, imageCaptionMeta, indentCharsForColumns,
  isMultitabsFence, scanFences, tableCaptionMeta,
} from "../features/code-blocks/fence-model";
import type { FenceRange } from "../features/columns/types";
import { renderCodeFormattingTags } from "../features/code-blocks/formatting-tags";
export { renderCodeFormattingTags } from "../features/code-blocks/formatting-tags";
import { legacyCodeMirror, resolveLegacyMode, tokenizeCodeLines } from "../features/code-blocks/quoted-highlighting";
export { legacyCodeMirror, resolveLegacyMode, legacyTokenClass, tokenizeCodeLines } from "../features/code-blocks/quoted-highlighting";
export type { CodeTokenSpan } from "../features/code-blocks/quoted-highlighting";
import {
  clearBodyStyle,
  type BodyStyle,
  type NoteStyleSettings,
} from "../features/styles";
import type { NoteStyleHost } from "../features/styles";
import {
  applyTocRefresh, findTocBlocks, scanHeadings, type TocOptions,
  TOC_SLASH_ENTRY, computeTocChipRanges, createTocChipExtension,
  tocOptionsFor as createTocOptions, tocSnippet,
} from "../features/toc";
import { CODE_LANGUAGE_LIST, languageLabel } from "../features/code-blocks";
import { openLanguagePicker } from "../features/code-blocks";
import { WhatsNewModal, createTourNote, noticeLink } from "./ui/whats-new";
import { ConfirmModal, TextPromptModal, COLOR_LABELS } from "./settings-tab";
import { createPluginSettingsController } from "./plugin-settings";
import { createMarkdownPostProcessor } from "./markdown-postprocessor";
import { createPluginCommandRegistrar } from "./plugin-command-registrar";
export { confirmEnterAction, dependentRowState, dependentStates, settingGroupHidden, descriptionUnits, splitDescription } from "./settings-tab";
import {
  COLOR_LABEL_KEYS,
  blockColorSupport,
  blockTextColorChanges,
  currentBlockColors,
  findBlockBgMarker,
  makeBlockBackgroundPlugin,
  setBlockBgMarker,
} from "../features/blocks";
import {
  NOTE_EMOJI,
  NOTE_EMOJI_RECENT_KEY,
  calloutIconFromMeta,
  currentCalloutIcon,
  openIconPicker,
  setCalloutIconToken,
} from "../features/callouts";
import { TOGGLE_FOLD_USER_EVENT, planToggleFold, registerToggleFoldCommands } from "../features/callouts";
import { registerCommentsList } from "../features/comments";
import { registerPageStyle } from "../features/styles";
export { normalizeStyleSettings } from "../features/styles";
export { GATE_SETTING } from "../features/styles";
export { createCaptionEditingExtensions } from "../features/code-blocks";
export * from "../features/tables";
export { quoteMarkerPrefix } from "../shared/markdown/structure";

/* ------------------------------------------------------------------ */
/* Paste URL over selection → markdown link                            */
/* ------------------------------------------------------------------ */

const urlPasteHelpers = createUrlPasteHelpers({
  urlPasteContextAllowed,
  cachedFences,
  buildPasteLink,
});
export const urlPasteAllowed = urlPasteHelpers.urlPasteAllowed;
export const selectedUrlPaste = urlPasteHelpers.selectedUrlPaste;

/* ------------------------------------------------------------------ */
/* Block detection (shared by drag & drop)                             */
/* ------------------------------------------------------------------ */

/** Same rows: the two ranges describe one block. */
export function sameBlockRange(
  a: BlockRange | null | undefined,
  b: BlockRange | null | undefined
): boolean {
  return !!a && !!b && a.startLine === b.startLine && a.endLine === b.endLine;
}

export interface BlockTextChange {
  from: number;
  to: number;
  insert: string;
}

// Keep the complete marker padding: CommonMark permits 1–4 spaces after a
// marker, and that padding determines the real content column.
const RE_LIST = /^(\s*)(?:[-*+]|\d+[.)])([ \t]+)/;
const RE_LIST_MARKER = /^(\s*)([-*+]|\d+[.)])([ \t]+)/;
const RE_HEADING = /^#{1,6}\s/;
/** A row that is nothing but an Obsidian block id: `^abc123`. */
const RE_BLOCK_ID_ROW = /^\^([A-Za-z0-9-]+)[ \t]*$/;
/** A block id trailing a row's own text: `some text ^abc123`. */
const RE_BLOCK_ID_TAIL = /\s\^([A-Za-z0-9-]+)$/;

const RE_HR = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
const RE_FENCE = /^\s*(```|~~~)/;
const RE_QUOTE = /^\s*>/;
const RE_BLANK = /^\s*$/;
const RE_LEADING_WS = /^[ \t]*/;
export interface ColumnSourceSegment { headerIndex: number; endIndex: number; lines: string[]; width: number | null }
export interface ColumnsSourceLayout { lines: string[]; outerDepth: number; outerMarker: string; head: string[]; columns: ColumnSourceSegment[]; seams: string[][]; tail: string[] }
export interface ColumnInnerLineOrigin { blockLineIndex: number; sourceCh: number; sourceFrom: number; sourceTo: number }
export interface ColumnInnerSource { columnIndex: number; lines: string[]; origins: ColumnInnerLineOrigin[]; doc: Text }
let columnSourceModel: Record<string, (...args: any[]) => any> = {};
let columnInteractionTools: Record<string, (...args: any[]) => any> = {};
export function renderedColumnIndex(...args: any[]): any { return columnInteractionTools.renderedColumnIndex(...args); }
export function renderedColumnCursorAtPoint(...args: any[]): any { return columnInteractionTools.renderedColumnCursorAtPoint(...args); }
export function activateRenderedColumn(...args: any[]): any { return columnInteractionTools.activateRenderedColumn(...args); }
export function openVisualColumnAt(...args: any[]): any { return columnInteractionTools.openVisualColumnAt(...args); }
export function columnToggleBodyPlan(...args: any[]): any { return columnInteractionTools.columnToggleBodyPlan(...args); }
export function columnsHeaderAbove(...args: any[]): any { return columnInteractionTools.columnsHeaderAbove(...args); }
export function columnsEntryPlan(...args: any[]): any { return columnInteractionTools.columnsEntryPlan(...args); }
export function widgetContainerFor(...args: any[]): any { return columnInteractionTools.widgetContainerFor(...args); }
export function dropAsColumn(...args: any[]): any { return columnInteractionTools.dropAsColumn(...args); }
export function columnContentQuoteDepth(doc: Text, lineNo: number): number | null { return columnSourceModel.columnContentQuoteDepth(doc, lineNo); }
export function stripQuoteLevels(text: string, levels: number): string | null { return columnSourceModel.stripQuoteLevels(text, levels); }
export function removeQuoteLevels(text: string, firstLevel: number, count: number): string | null { return columnSourceModel.removeQuoteLevels(text, firstLevel, count); }
export function parseColumnsSource(lines: string[]): ColumnsSourceLayout | null { return columnSourceModel.parseColumnsSource(lines); }
export function columnInnerSource(layout: ColumnsSourceLayout, index: number): ColumnInnerSource | null { return columnSourceModel.columnInnerSource(layout, index); }
export function mapColumnInnerOffset(inner: ColumnInnerSource, pos: number): number | null { return columnSourceModel.mapColumnInnerOffset(inner, pos); }
export function replaceColumnBody(lines: string[], index: number, inner: readonly string[]): string[] | null { return columnSourceModel.replaceColumnBody(lines, index, inner); }
export function insertColumnAt(lines: string[], index: number): string[] | null { return columnSourceModel.insertColumnAt(lines, index); }
export function moveColumnTo(lines: string[], from: number, to: number): string[] | null { return columnSourceModel.moveColumnTo(lines, from, to); }
export function removeColumnAt(lines: string[], index: number): string[] | null { return columnSourceModel.removeColumnAt(lines, index); }
export function dedentLines(lines: string[]): string[] { return columnSourceModel.dedentLines(lines); }
export function buildColumnsWrap(first: string[], second: string[]): string[] { return columnSourceModel.buildColumnsWrap(first, second); }
export function appendColumnLines(lines: string[]): string[] { return columnSourceModel.appendColumnLines(lines); }
export function buildColumnsTemplate(count: number): string { return columnSourceModel.buildColumnsTemplate(count); }
export function countColumns(lines: string[]): number { return columnSourceModel.countColumns(lines); }
export function unwrapColumnsLines(lines: string[]): string[] | null { return columnSourceModel.unwrapColumnsLines(lines); }
// A quote marker may follow the content indentation of a list item that is
// itself inside another quote (`>   > child`).  Keep that indentation in the
// prefix instead of requiring every marker to be adjacent.  Several block
// models share this exact spelling; having one definition prevents fences,
// tables, captions and drag/drop from disagreeing about the same Markdown.
const RE_QUOTE_PREFIX = /^(?:[ \t]*>)+[ \t]?/;
const RE_QUOTE_ONLY = /^(?:[ \t]*>)+[ \t]*$/;

const listEditorHelpers = createListEditorHelpers({
  cachedFences, fenceAt, quoteDepth, quoteMarkerPrefix,
  createListMarkerExtension, listStylePhase: listStylePhaseInFeature,
  formatOrderedListMarker: formatOrderedListMarkerInFeature,
  collectSourceListRendering: collectSourceListRenderingInFeature,
  collectOrderedListMarkers: collectOrderedListMarkersInFeature,
  collectListLineStyles: collectListLineStylesInFeature,
  annotateReadingListPhases: annotateReadingListPhasesInFeature,
});
function makeListMarkerExtension() { return listEditorHelpers.makeListMarkerExtension(); }
export function inlineListQuoteMarker(text: string): { from: number; to: number } | null {
  return listEditorHelpers.inlineListQuoteMarker(text);
}
export function quotedListMarker(text: string): { from: number; to: number; ordered: boolean } | null {
  return listEditorHelpers.quotedListMarker(text);
}
export function visibleLineNumbers(doc: Text, ranges: readonly { from: number; to: number }[]): number[] {
  return listEditorHelpers.visibleLineNumbers(doc, ranges);
}
export type ListStylePhase = ListStylePhaseFeature;
export type OrderedListMarker = import("../features/lists").OrderedListMarker;
export type ListLineStyle = import("../features/lists").ListLineStyle;
export type ListRenderingData = import("../features/lists").ListRenderingData;
export function listStylePhase(depth: number): ListStylePhase {
  return listEditorHelpers.listStylePhase(depth);
}
export function formatOrderedListMarker(value: number, phase: ListStylePhase | number, delimiter: "." | ")" = "."): string {
  return listEditorHelpers.formatOrderedListMarker(value, phase, delimiter);
}
export function collectSourceListRendering(doc: Text): ListRenderingData {
  return listEditorHelpers.collectSourceRendering(doc);
}
export function collectOrderedListMarkers(tree: Tree, doc: Text): OrderedListMarker[] {
  return listEditorHelpers.collectOrderedMarkers(tree, doc);
}
export function collectListLineStyles(tree: Tree, doc: Text): ListLineStyle[] {
  return listEditorHelpers.collectLineStyles(tree, doc);
}
export function annotateReadingListPhases(root: HTMLElement): void {
  listEditorHelpers.annotateReadingListPhases(root);
}

let listNestingTools: ReturnType<typeof createListNestingTools>;

function quoteGroupStart(doc: Text, lineNo: number): number {
  return listNestingTools.quoteGroupStart(doc, lineNo);
}

export function listNestingDepth(doc: Text, lineNo: number, fences?: FenceRange[]): number {
  return listNestingTools.listNestingDepth(doc, lineNo, fences);
}

function effectiveBlockIndent(doc: Text, lineNo: number): number {
  return listNestingTools.effectiveBlockIndent(doc, lineNo);
}

export function getBlockRange(
  doc: Text,
  lineNo: number,
  fences: FenceRange[] = cachedFences(doc)
): BlockRange | null {
  return blockModel.getBlockRange(doc, lineNo, fences);
}

/* ------------------------------------------------------------------ */
/* Quote/Callout interiors                                             */
/*                                                                     */
/* getBlockRange() answers "which block is this line part of" and, for  */
/* a quote, deliberately answers with the whole container: that is the  */
/* thing Reading View draws as one box. Editing wants the opposite      */
/* answer too — the single paragraph, list item or fence a row really   */
/* is — so a row inside a Callout can be hovered, dragged and dropped   */
/* on its own. Both come from the same rules: strip the quote markers   */
/* and the body IS an ordinary document.                               */
/* ------------------------------------------------------------------ */

/**
 * Split `depth` quote markers off the front of a source row: the prefix is
 * what the row carries because it lives inside that many containers, the
 * rest is the content they hold. A lazy continuation row carries no marker
 * and keeps all of its text.
 */
export function splitQuoteMarkers(
  text: string,
  depth: number
): { prefix: string; rest: string } {
  return blockModel.splitQuoteMarkers(text, depth);
}

function isPlainBlockLine(text: string): boolean {
  return blockModel.isPlainBlockLine(text);
}

function quoteContainerRange(doc: Text, lineNo: number, fences: FenceRange[]): BlockRange | null {
  return blockModel.quoteContainerRange(doc, lineNo, fences);
}

function quoteProjection(doc: Text, group: BlockRange) {
  return blockModel.quoteProjection(doc, group);
}

function removeFirstQuoteMarker(text: string): string {
  const whitespace = text.match(/^[ \t]*/)?.[0] ?? "";
  let end = whitespace.length;
  if (text[end] !== ">") return text;
  end++;
  if (text[end] === " " || text[end] === "\t") end++;
  return whitespace + text.slice(end);
}

const RE_CALLOUT_HEAD_CONTENT = /^\s*\[![^\]|\r\n]+[^\]\r\n]*\]/;

function normalizeQuotePrefix(prefix: string | undefined): string {
  return "> ".repeat(quotePrefixDepth(prefix));
}

export function columnsAwareBlockRange(
  doc: Text,
  lineNo: number,
  fences: FenceRange[] = cachedFences(doc)
): BlockRange | null {
  return blockModel.columnsAwareBlockRange(doc, lineNo, fences);
}

export function innerBlockAt(
  doc: Text,
  lineNo: number,
  fences: FenceRange[] = cachedFences(doc)
): BlockRange | null {
  return blockModel.innerBlockAt(doc, lineNo, fences);
}

export function quoteInnerBlocks(
  doc: Text,
  group: BlockRange,
  fences: FenceRange[] = cachedFences(doc)
): BlockRange[] {
  return blockModel.quoteInnerBlocks(doc, group, fences);
}

let calloutDragHelpers: ReturnType<typeof createCalloutDragHelpers>;

export function renderedCalloutRoot<E extends CalloutRowElement>(widget: E): E | null {
  return calloutDragHelpers.renderedCalloutRoot(widget);
}
export function calloutRowsFromDom<E extends CalloutRowElement>(
  root: E, info: { startLine: number; endLine: number }, doc: Text, fences?: FenceRange[]
): CalloutDomRow<E>[] | null {
  return calloutDragHelpers.calloutRowsFromDom(root, info, doc, fences);
}
export function nestedCalloutRepair(doc: Text, lineNo: number, fences?: FenceRange[]): NestedCalloutRepair | null {
  return calloutDragHelpers.nestedCalloutRepair(doc, lineNo, fences);
}

/** Editor indentation unit: how wide one nesting step is, and whether
 *  new indentation is written with tabs (matching the Tab key). */
export interface IndentUnit {
  width: number;
  useTab: boolean;
}

/** Remove at most `columns` of leading indentation without touching text. */
/* Block transform, drag planning and selection operations live in
 * features/blocks/operations.ts; exports are connected after host adapters. */

const tablePluginKeymap = createTablePluginKeymap({
  fenceAt, isTableRow, quoteMarkerPrefix, quotePrefixDepth, ownedBlockCaption,
  cachedFences, columnProjectionAtPosition, applyKeyPlan, mapColumnInnerPlan,
  mapColumnInnerOffset, createTableKeymap,
});
export function getTableRange(doc: Text, lineNo: number, fences: FenceRange[]): BlockRange | null {
  return tablePluginKeymap.getTableRange(doc, lineNo, fences);
}
export function tabOnCaptionRows(state: EditorState): boolean {
  return tablePluginKeymap.tabOnCaptionRows(state);
}
function makeTableKeymap(plugin: OperationLikePlugin): Extension {
  return tablePluginKeymap.makeTableKeymap(plugin);
}

let blockKeymapTools: ReturnType<typeof createBlockKeymapTools>;

export function dedentQuoteLine(text: string): { text: string; cursor: number } | null {
  return blockKeymapTools.dedentQuoteLine(text);
}
export function quoteEnterPlan(doc: Text, pos: number, fences?: FenceRange[]): QuoteKeyPlan | null {
  return blockKeymapTools.quoteEnterPlan(doc, pos, fences);
}
export function quoteBackspacePlan(doc: Text, pos: number, fences?: FenceRange[]): QuoteKeyPlan | null {
  return blockKeymapTools.quoteBackspacePlan(doc, pos, fences);
}
export function buildQuotedPaste(lineText: string, cursorCh: number, clip: string): string | null {
  return blockKeymapTools.buildQuotedPaste(lineText, cursorCh, clip);
}
export function buildQuotedPasteForSelection(doc: Text, from: number, to: number, clip: string, fences?: FenceRange[]): string | null {
  return blockKeymapTools.buildQuotedPasteForSelection(doc, from, to, clip, fences);
}
export function indentBlockChange(doc: Text, block: BlockRange, dir: -1 | 1, fences?: FenceRange[], unit?: IndentUnit): InPlaceChange | null {
  return blockKeymapTools.indentBlockChange(doc, block, dir, fences, unit);
}
export function indentBlockStep(view: EditorView, block: BlockRange, dir: -1 | 1, fences: FenceRange[], unit: IndentUnit): boolean {
  return blockKeymapTools.indentBlockStep(view, block, dir, fences, unit);
}
export function blockIndentTarget(doc: Text, lineNo: number, fences: FenceRange[]): BlockRange | null {
  return blockKeymapTools.blockIndentTarget(doc, lineNo, fences);
}
function makeBlockIndentKeymap(plugin: OperationLikePlugin) {
  return blockKeymapTools.makeBlockIndentKeymap(plugin);
}
function makeQuoteKeymap(plugin: OperationLikePlugin) {
  return blockKeymapTools.makeQuoteKeymap(plugin);
}

let fenceEditingTools: Record<string, (...args: any[]) => any> = {};
function soloCaret(view: EditorView): number | null { return fenceEditingTools.soloCaret(view); }
function applyKeyPlan(view: EditorView, plan: QuoteKeyPlan | null, userEvent: string): boolean {
  return fenceEditingTools.applyKeyPlan(view, plan, userEvent);
}
export function fenceIndentTransaction(...args: any[]): any { return fenceEditingTools.fenceIndentTransaction(...args); }
export function fenceEnterPlan(...args: any[]): any { return fenceEditingTools.fenceEnterPlan(...args); }
export function fenceBackspacePlan(...args: any[]): any { return fenceEditingTools.fenceBackspacePlan(...args); }
export function fenceExitPlan(...args: any[]): any { return fenceEditingTools.fenceExitPlan(...args); }
export function codeBlockDownPlan(...args: any[]): any { return fenceEditingTools.codeBlockDownPlan(...args); }
export function codeBlockUpPlan(...args: any[]): any { return fenceEditingTools.codeBlockUpPlan(...args); }
export function codeFoldExitPlan(...args: any[]): any { return fenceEditingTools.codeFoldExitPlan(...args); }
export function trailingParagraphPlan(...args: any[]): any { return fenceEditingTools.trailingParagraphPlan(...args); }
function makeTrailingClickPlugin(): Extension { return fenceEditingTools.makeTrailingClickPlugin(); }
export function makeCodeBlockKeymap(plugin: OperationLikePlugin): Extension {
  return fenceEditingTools.makeCodeBlockKeymap(plugin);
}
function makeCodeMarkerRewriter(plugin: OperationLikePlugin): Extension {
  return fenceEditingTools.makeCodeMarkerRewriter(plugin);
}

/** Obsidian's built-in Callout types; aliases resolve to these. */
export type { CalloutHeader } from "../features/callouts/model";
const calloutModel = createCalloutModel({
  quoteDepth,
  quoteMarkerPrefix,
  quoteBackspacePlan,
  RE_LEADING_WS,
  PALETTE_COLORS,
  paletteTextColor,
  scanFences,
  fenceAt: (fences: FenceRange[], line: number) => fenceAt(fences, line),
  dedentLines,
  RE_BLANK,
  RE_QUOTE_ONLY,
});
export const {
  CALLOUT_TYPES,
  CALLOUT_ALIASES,
  withCalloutMetaToken,
  parseCalloutHeader,
  opensQuote,
  calloutHeaderAt,
  setCalloutMetaToken,
  calloutMetaColor,
  calloutColorValue,
  calloutSurfaceValue,
  defaultCalloutTitle,
  calloutHeaderVisualRange,
  calloutActivationCursor,
  calloutSourceTextAnchor,
  calloutHeaderKeyPlan,
  setCalloutType,
  toggleCalloutFold,
  quoteToCallout,
  calloutToQuote,
  TOGGLE_TYPE,
  parseToggleHeader,
  toggleHeadersInSection,
  setToggleCollapsed,
  emptyToggleBodyPlan,
  toggleTitleFromLine,
  buildToggleTemplate,
  buildToggleWrap,
} = calloutModel;


const calloutInputRules = createCalloutInputRules({
  calloutTypes: CALLOUT_TYPES,
  calloutAliases: CALLOUT_ALIASES,
  toggleType: TOGGLE_TYPE,
  isBlankLine: (text) => RE_BLANK.test(text),
  isQuoteLine: (text) => RE_QUOTE.test(text),
  cachedFences,
  fenceAt: (fences, lineNo) => fenceAt(fences as FenceRange[], lineNo),
});
export const {
  inputRuleExpansion,
  quoteTypingSeam,
  makeInputRuleFilter,
} = calloutInputRules;


const tablePasteHelpers = createTablePasteHelpers({
  quoteMarkerPrefix,
  buildQuotedPaste,
  formatTable,
  parseCalloutHeader,
  quoteDepth,
});
export const {
  blankPasteLine,
  htmlHasTable,
  splitDelimitedRow,
  delimitedTextToTable,
  tablePasteReplacement,
  tablePasteLanding,
} = tablePasteHelpers;



let blockWrapping: ReturnType<typeof createBlockWrapping>;

export function buildBlockWrap(source: string[], kind: BlockWrapKind): string[] {
  return blockWrapping.buildBlockWrap(source, kind);
}
export function canWrapBlockInto(doc: Text, block: BlockRange, fences: FenceRange[], kind: BlockWrapKind): boolean {
  return blockWrapping.canWrapBlockInto(doc, block, fences, kind);
}
export function wrapBlockInto(view: EditorView, block: BlockRange, kind: BlockWrapKind, fences: FenceRange[]): boolean {
  return blockWrapping.wrapBlockInto(view, block, kind, fences);
}

/* ------------------------------------------------------------------ */
/* Columns (Notion-style side-by-side layout)                          */
/*                                                                     */
/* A column row is a "[!nf-cols]" Callout whose direct children are    */
/* "[!nf-col]" Callouts — plain nested quotes to any other Markdown    */
/* reader, flex columns here. "[!nf-col|30]" pins a width in percent.  */
/* ------------------------------------------------------------------ */

export const COLS_TYPE = "nf-cols";
export const COL_TYPE = "nf-col";

let columnEditorTools: Record<string, (...args: any[]) => any>;

function columnProjectionAtPosition(...args: any[]): any {
  return columnEditorTools.columnProjectionAtPosition(...args);
}
function mapColumnInnerPlan(...args: any[]): any {
  return columnEditorTools.mapColumnInnerPlan(...args);
}
export function columnFenceEnterPlan(doc: Text, pos: number): QuoteKeyPlan | null {
  return columnEditorTools.columnFenceEnterPlan(doc, pos);
}
export function columnFenceBackspacePlan(doc: Text, pos: number, unit?: IndentUnit): QuoteKeyPlan | null {
  return columnEditorTools.columnFenceBackspacePlan(doc, pos, unit);
}
export function quoteLevelSplit(rawDepth: number, calloutDepth: number, outermostHeaderDepth: number): { outer: number; callouts: number; inner: number } {
  return columnEditorTools.quoteLevelSplit(rawDepth, calloutDepth, outermostHeaderDepth);
}
export function quoteDepth(text: string): number {
  return markdownQuoteDepth(text);
}
function dispatchColumnWidths(...args: any[]): boolean {
  return columnEditorTools.dispatchColumnWidths(...args);
}
function renderedColumnsContext(...args: any[]): any {
  return columnEditorTools.renderedColumnsContext(...args);
}
function replaceRenderedColumnWidths(...args: any[]): boolean {
  return columnEditorTools.replaceRenderedColumnWidths(...args);
}
function startColumnResizeFromDOM(...args: any[]): boolean {
  return columnEditorTools.startColumnResizeFromDOM(...args);
}
function resizeColumnsFromKeyboard(...args: any[]): boolean {
  return columnEditorTools.resizeColumnsFromKeyboard(...args);
}
function settleColumnControls(...args: any[]): void {
  columnEditorTools.settleColumnControls(...args);
}

/** The actions every columns row offers: grow it, retune widths, undo it.
 * Shared by the block-handle menu and the row's hover ⋯ button. */
columnSourceModel = createColumnSourceModel({
  quoteDepth,
  quoteMarkerPrefix,
  parseCalloutHeader,
  columnWidthPercent: (meta) => {
    const token = meta?.trim().split(/\s+/).find((part) => /^\d{1,2}$/.test(part));
    const value = token == null ? NaN : Number(token);
    return value >= 10 && value <= 90 ? value : null;
  },
  reLeadingWhitespace: RE_LEADING_WS,
  reFenceOpen: RE_FENCE_OPEN,
  reFenceOpenItem: RE_FENCE_OPEN_ITEM,
  isBlank: (text) => RE_BLANK.test(text),
  isQuote: (text) => RE_QUOTE.test(text),
  indentWidth,
  stripIndentColumns: (text: string, columns: number) => stripIndentColumns(text, columns),
});
const columnWidthTools = createColumnWidthTools({ parseColumnsSource, withCalloutMetaToken });
const visualColumnStateTools = createVisualColumnStateTools({
  isCurrent: (runtime) => visualColumnRuntimeIsCurrent(runtime as VisualColumnRuntime),
  parseColumnsSource,
  columnInnerSource,
});
const columnPreviewRenderer = createColumnPreviewRenderer({
  isCurrent: (runtime) => visualColumnRuntimeIsCurrent(runtime as VisualColumnRuntime),
  sourcePath: (view, plugin) => sourcePathForEditorView(plugin.app.workspace, view),
  app: (plugin) => plugin.app,
});
const { renderVisualColumnPreview } = columnPreviewRenderer;
export const { columnExitPlan, syncVisualColumnChild, authoritativeVisualColumnText } = visualColumnStateTools;
closeVisualColumnEditorFeature = createCloseVisualColumnEditor({
  columnExitPlan,
  columnsAwareBlockRange,
  cachedFences,
  quoteDepth,
});
const {
  columnWidthPercent,
  columnPercentsFromWidths,
  columnResizeCommits,
} = columnWidthTools;
const { columnHeaderWithWidth, resizedColumnPixels } = columnWidthTools;

const columnMenus = createColumnMenus({
  COLS_TYPE, COL_TYPE, insertColumnAt, moveColumnTo, removeColumnAt,
  parseColumnsSource, unwrapColumnsLines, countColumns, dispatchColumnWidths,
  columnsAwareBlockRange, cachedFences, parseCalloutHeader, trackMenu,
  renderedColumnsContext, styleHandleSubmenu,
  needsProtectedSeam: (above: string, below: string) => needsProtectedSeam(above, below), t,
  confirmModal: (...args: ConstructorParameters<typeof ConfirmModal>) => new ConfirmModal(...args),
});
export const { addColumnsMenuItems, openColumnsMenuFromDOM, openColumnMenuFromDOM } = columnMenus;

/* ------------------------------------------------------------------ */
/* Visual column editing                                               */
/*                                                                     */
/* The outer Obsidian EditorView remains the only document and history. */
/* One active nf-cols row is replaced by a stable flex widget: the      */
/* selected column gets a lightweight, history-free child EditorView;   */
/* siblings stay rendered Markdown. Child edits are projected back as   */
/* minimal outer changes, and outer undo/redo remains authoritative.     */
/* ------------------------------------------------------------------ */

const columnProjectionTools = createColumnProjectionTools({
  parseColumnsSource,
  columnInnerSource,
  mapColumnInnerOffset,
  lineContentSpan: (line) => lineContentSpan(line),
});
export const { diffText, projectColumnTextChange, markdownCursorForRenderedOffset } = columnProjectionTools;

export function closeVisualColumnEditor(
  runtime: VisualColumnRuntime,
  placement: "source" | "after",
  plugin: OperationLikePlugin
): void {
  closeVisualColumnEditorFeature(runtime, placement, plugin);
}

/** Inline style for a label only assistive technology reads. */
let VisualColumnWidget: new (...args: any[]) => WidgetType;
let makeVisualColumnEditor!: (plugin: OperationLikePlugin) => Extension[];

import {
  inColumnEditor,
  columnEditorOpen,
  openColumnEditorView as openColumnEditorViewFeature,
  focusInPluginPopover,
  guardPopoverCommand,
  nestedEditorFor as nestedEditorForFeature,
  toggleInlineFormatIn as toggleInlineFormatInFeature,
} from "../features/columns/commands";
export { inColumnEditor, columnEditorOpen, focusInPluginPopover, guardPopoverCommand };
export function openColumnEditorView(outer: EditorView, find?: (el: HTMLElement) => EditorView | null) {
  return openColumnEditorViewFeature(outer, find);
}
export function nestedEditorFor(outer: EditorView, opts: { cells?: boolean } = {}, find?: (el: HTMLElement) => EditorView | null) {
  return nestedEditorForFeature(outer, opts, find);
}
export function toggleInlineFormatIn(view: EditorView, marker: string, codeOpen: string, codeClose: string) {
  return toggleInlineFormatInFeature(view, marker, codeOpen, codeClose, toggleDualFormat, inFenceBody);
}

let calloutInteractionTools: ReturnType<typeof createCalloutInteractions>;

function addCalloutTypeItems(menu: Menu, view: EditorView, lineNo: number) {
  calloutInteractionTools.addCalloutTypeItems(menu, view, lineNo);
}
function addCalloutColorItems(menu: Menu, view: EditorView, lineNo: number) {
  calloutInteractionTools.addCalloutColorItems(menu, view, lineNo);
}
function addCalloutFoldItem(menu: Menu, view: EditorView, lineNo: number) {
  calloutInteractionTools.addCalloutFoldItem(menu, view, lineNo);
}
function addToggleStateItem(menu: Menu, view: EditorView, lineNo: number) {
  calloutInteractionTools.addToggleStateItem(menu, view, lineNo);
}
export function calloutIconFromMetadata(metadata: readonly string[]): string | null {
  return calloutInteractionTools.calloutIconFromMetadata(metadata);
}
export function openCalloutIconPicker(app: App, view: EditorView, lineNo: number, anchor: DOMRect) {
  calloutInteractionTools.openCalloutIconPicker(app, view, lineNo, anchor);
}
function calloutIconRect(view: EditorView, lineNo: number): DOMRect | null {
  return calloutInteractionTools.calloutIconRect(view, lineNo);
}
function makeCalloutIconMenu(plugin: OperationLikePlugin): Extension {
  return calloutInteractionTools.makeCalloutIconMenu(plugin);
}

/** Canonical Callout type → Obsidian theme color variable. */
const CALLOUT_COLOR_VARS: Record<string, string> = {
  note: "--callout-default",
  abstract: "--callout-summary",
  "tl;dr": "--callout-summary",
  info: "--callout-info",
  todo: "--callout-todo",
  tip: "--callout-tip",
  success: "--callout-success",
  question: "--callout-question",
  warning: "--callout-warning",
  failure: "--callout-fail",
  danger: "--callout-error",
  bug: "--callout-bug",
  example: "--callout-example",
  quote: "--callout-quote",
  // Column structure paints neutral, not "unknown Callout" blue.
  [COLS_TYPE]: "--callout-quote",
  [COL_TYPE]: "--callout-quote",
  // A toggle is prose with a triangle, not a colored box.
  [TOGGLE_TYPE]: "--callout-quote",
};

/* ------------------------------------------------------------------ */
/* Drag handle view plugin                                             */
/* ------------------------------------------------------------------ */

/** Measure each logical source line inside a pre-wrap DOM node. Ranges keep
 * wrapped lines at their real height; missing (usually empty) rows are
 * interpolated from measured neighbors and the element's CSS line-height. */
/**
 * Where an empty block goes when it is inserted ABOVE `block`.
 *
 * The new row carries the container's markers and the block's own indent,
 * so it opens at the same column inside the same Callout or list — which is
 * how this reaches a Callout's first block or a note's first line, the two
 * places Live Preview leaves no room to type. Below the new row goes the
 * seam its text will need once written (item 9's "style" seam): a blank row
 * at the top level, a bare marker row inside a Callout or quote, and
 * nothing above a list item, whose neighbour is the next item. Without it
 * the words typed there would join the block below as one paragraph.
 */
let blockEditorHelpers: ReturnType<typeof createBlockEditorHelpers>;

export function blockInsertAbovePlan(doc: Text, block: BlockRange) {
  return blockEditorHelpers.blockInsertAbovePlan(doc, block);
}
export function listSiblingInsert(doc: Text, block: BlockRange) {
  return blockEditorHelpers.listSiblingInsert(doc, block);
}
export function listSiblingAboveInsert(doc: Text, block: BlockRange) {
  return blockEditorHelpers.listSiblingAboveInsert(doc, block);
}
export function insertBlockAbove(view: EditorView, block: BlockRange, openSlashMenu: boolean): void {
  blockEditorHelpers.insertBlockAbove(view, block, openSlashMenu);
}
export function insertBlockBelow(view: EditorView, block: BlockRange, openSlashMenu: boolean): void {
  blockEditorHelpers.insertBlockBelow(view, block, openSlashMenu);
}

/**
 * A block selection whose text caret sits OUTSIDE the selected blocks:
 * after leaving a column (Esc / Done) the caret waits on the line below the
 * row, and after landing a widget block (a columns row, a Callout) it is
 * parked beside it. The screen must then say one thing — the block is
 * selected — so the caret and the empty-line hint stand down while this
 * holds: Backspace, Delete, ⌘X, ⌘V and Tab visibly act on the selected
 * block, and text typed or composed still lands on the waiting line.
 *
 * Set only by an explicit effect; the next edit or caret move (the writer
 * typing there, a click, an arrow) ends it, as Escape does.
 */
function openBlockMenu(
  app: App,
  view: EditorView,
  block: BlockRange,
  fences: FenceRange[],
  anchor: MouseEvent | { x: number; y: number; left?: boolean },
  slashCommandsEnabled: boolean,
  columnsEnabled = false,
  toggleEnabled = false,
  land?: (landed: number, spanLines: number, inside?: boolean) => void,
  onHide?: () => void,
  operations?: EditorOperationScope,
  factionColorsEnabled = false
) {
  return openBlockMenuFeature({
    BLOCK_MENU_OPEN_CLASS, BLOCK_MENU_OPEN_EVENT, COLOR_LABELS, COLS_TYPE, COL_TYPE,
    PALETTE_COLORS, TOGGLE_FOLD_USER_EVENT, TOGGLE_TYPE, WRAP_INTO, RE_BLANK, RE_QUOTE,
    addBlockColorItems, addCalloutColorItems, addCalloutFoldItem, addCalloutTypeItems,
    addColumnsMenuItems, addImageAlignItems, addImageSizeItems, addPageActionItems,
    addToggleStateItem, addTurnIntoSection, blockActionChord, blockColorChanges,
    blockColorTarget, blockColorValues, blockLinkable, blockStats, blockTypeAt,
    canTurnBlockInto, canWrapBlockInto, calloutHeaderAt, calloutIconRect, chordLabel,
    chordText, codeCaptionMeta, codeFoldClick, commandHotkey, commandShortcut,
    copyBlockLink, duplicateBlockChange, editBlockCaption, fenceAt, frontmatterEndLine,
    getBlockRange, getTableRange, hideTrackedMenus, inColumnEditor, innerBlockAt,
    isBlockMenuTarget, isImageBlockLine, isScaffoldCallout, isTableRow, moveBlockToNote,
    newBlockId, noteComposerEnabled, openCalloutIconPicker, paletteTextColor,
    parseCalloutHeader, parseToggleHeader, planToggleFold, protectedBlockRemovalRange,
    quoteDepth, quotePrefixDepth, renderedCalloutRoot, setCalloutType, setToggleCollapsed,
    setIcon, slashBlockColorPlan, tagBlockMenu, t, tableAddColumn, tableAddRow,
    tableAddRowTop, tableBgColor, tableColumnAlignment, tableDeleteColumn, tableDeleteRow,
    tableEditRecipe, tableInsertColumn, tableInsertRow, tableInsertRowIndex,
    tableMoveColumn, tableMoveRow, tableSetAlignment, tableSetAllAlignment,
    tableStructureEditEnabled, tableWithBg, toggleTitleFromLine, trackMenu,
    turnIntoPagePlan, isMultitabsFence, parseRow, formatTable, TABLE_STRUCTURE_ROWS,
    TABLE_DELETE_ICONS, nearestTableDataRow, styleHandleSubmenu, calloutRowsFromDom,
    nestedCalloutRepair, insertBlockAbove, insertBlockBelow, turnBlockInto,
    wrapBlockInto, cachedFences, indentWidth, splitQuoteMarkers,
    imageCaptionMeta, tableCaptionMeta, Menu,
  }, app, view, block, fences, anchor, slashCommandsEnabled, columnsEnabled,
     toggleEnabled, land, onHide, operations, factionColorsEnabled);
}

export function makeDragHandlePlugin(plugin: OperationLikePlugin) {
  return createDragHandleExtension(plugin, {
    CARET_KEYS, COLS_TYPE, MODIFIER_KEYS, RE_BLANK, RE_HEADING, RE_QUOTE,
    RE_QUOTE_PREFIX, addPageActionItems, blockCaretAwayEffect, blockCaretAwayField,
    cachedFences, calloutRowsFromDom, clearInlineFormatting, codeCaptionMeta, columnExitPlan,
    columnInnerSource, columnsAwareBlockRange, columnsHeaderAbove, contiguousBlockSpan,
    dropAsColumn, fenceAt, getBlockRange, guard, inColumnEditor, indentBlockChange,
    indentWidth, innerBlockAt, insertBlockAbove, insertBlockBelow, isImageBlockLine,
    isTableRow, mergeSelectionRects, openBlockMenu, openVisualColumnAt,
    parseCalloutHeader, parseColumnsSource, quoteDepth, quotePrefixDepth, renderedCalloutRoot,
    sourcePathForEditorView, sourceTextRows, splitQuoteMarkers, structuralContentPrefix,
    t, turnIntoPagePlan, vaultIndentUnit, vimModeEnabled, widgetContainerFor,
    canRehover, commandChord, blockActionChord, blockMenuAnchor, chordText, copyBlockLink,
    blocksInLineSpan, isSelectableBlock, blockLinkable, adjacentBlock,
    blockSelectionRemovalRange, batchToggleFormatChanges, blockColorTarget,
    blockColorValues, trackMenu, tagBlockMenu, addBlockColorItems, blockColorChanges,
    noteComposerEnabled, TURN_INTO, TURN_INTO_MODIFIERS, WRAP_INTO,
    BLOCK_MODE_INSERT_CHORDS, blockSelectionScopeIsCurrent, blockSelectionPasteInsert,
    duplicateBlockChange, needsProtectedSeam, findPrevBlockStart, findNextBlock, moveBlock,
    landedBlocks, batchTurnIntoChanges, batchWrapIntoChanges, toggleTaskLines,
    isBlankBlock, blockTypeAt, addTurnIntoSection, isWidgetSourcePosition,
    listNestingDepth, DEFAULT_HANDLE_DISTANCE, hasHeadingLeftBorder,
    headingHandleInset, H1_HANDLE_LINE_GAP, effectiveBlockIndent, rewriteQuotePrefix,
    quotePrefixParts, computeDropLevels, pickDropLevel, dropLevelAnchor,
  });
}

/* ------------------------------------------------------------------ */
/* Live Preview ordered-list markers                                  */
/*                                                                     */
/* CodeMirror displays the literal Markdown `1.` span rather than an   */
/* HTML <ol> marker. Mark decorations attach the Reading-view value so  */
/* CSS can show decimal / alphabetic / Roman phases on inactive lines  */
/* while the active line keeps its editable source marker.             */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Syntax highlighting for code inside a quote or Callout              */
/*                                                                     */
/* Obsidian highlights a TOP-LEVEL fence with the CodeMirror 5 modes    */
/* its `window.CodeMirror` shim carries. Inside a blockquote its parser */
/* never recognises the fence at all (the body arrives as one long      */
/* inline-code span), so those rows stay a flat wall of text. Drive the */
/* very same modes here and emit the very same `cm-*` token classes, so */
/* quoted code is coloured by the vault's theme exactly like unquoted   */
/* code — no bundled highlighter, no second palette to keep in step.    */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Nested-block visual indent                                          */
/*                                                                     */
/* Source lines and rendered widgets are separate Live Preview layers. */
/* Annotate both with the same logical list depth so CSS can keep each  */
/* complete block (text, rule/background, and active source) aligned.   */
/* ------------------------------------------------------------------ */

const nestedIndentTools = createNestedIndentPluginFeature({
  cachedFences, fenceAt: (items: FenceRange[], line: number) => fenceAt(items, line),
  getBlockRange, RE_QUOTE, inlineListQuoteMarker, listNestingDepth,
  indentCharsForColumns, fenceMeasureLines, indentWidth, quotePrefixDepth,
  quoteMarkerPrefix, sourcePathForEditorView,
  stripIndentColumns: (text: string, columns: number) => stripIndentColumns(text, columns),
  legacyCodeMirror, resolveLegacyMode, tokenizeCodeLines,
  commitStagedRender, MarkdownRenderer, Component,
  fenceLanguageSpan: (doc: Text, line: number) => fenceLanguageSpan(doc, line),
  guard, visibleLineNumbers, sourceTextRows, quotedListMarker,
});
export const { caretMoveSwapsWidgets, makeNestedIndentPlugin } = nestedIndentTools;

/* ------------------------------------------------------------------ */
/* Inline HTML formatting concealment                                 */
/*                                                                     */
/* The color tools write plain HTML (<span style="color:…">,           */
/* <mark style="background:…">, <span class="nf-cell-…">) so colors    */
/* survive sync and render everywhere. Underline uses the portable     */
/* <u> element for the same reason. But the moment the cursor           */
/* enters such a region, Live Preview reveals the raw tags — a wall    */
/* of markup around a few words. These decorations hide exactly the    */
/* plugin's own tag pairs and restyle the inner text directly, so      */
/* editing colored text looks the same as reading it. Selecting        */
/* across a tag reveals it (and the toolbar can always remove colors   */
/* without touching raw markup).                                       */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Comments (Notion-style annotations)                                 */
/*                                                                     */
/* A comment lives entirely inside the note: the anchored text is       */
/* wrapped in <span class="nf-cmt" data-nf-cmt="…">…</span>, with the   */
/* note text attribute-encoded in data-nf-cmt. Live Preview shows a     */
/* yellow anchor plus a 💬 icon that opens the editor; Reading view     */
/* shows the anchor with a hover tooltip. Without the plugin the span   */
/* is inert HTML — the anchored text reads normally, the note stays     */
/* invisible.                                                           */
/* ------------------------------------------------------------------ */

/**
 * Reading view shows fenced code as literal text, so the HTML formatting
 * tags the toolbar writes inside code blocks would appear verbatim there.
 * Restyle a rendered <code> element in place: wrap each formatted stretch
 * of text in a real styled span, then delete the tag text itself. Only
 * text nodes are split, wrapped, or trimmed, so any structure the syntax
 * highlighter created stays intact.
 */
/**
 * The lines every selection range touches, as one comparable key
 * ("2:6,9:9"). Live Preview reveals source for each of these lines and
 * re-mounts its inline widgets for the lines that leave the set, so two
 * states with equal keys leave the widgets alone: a caret sliding along
 * one row, or a selection changing only within its rows.
 */
export function selectionLineKey(state: EditorState): string {
  const doc = state.doc;
  return state.selection.ranges
    .map((r) => `${doc.lineAt(r.from).number}:${doc.lineAt(r.to).number}`)
    .join(",");
}

/** Marks an element whose comment tooltip is already attached. */
const COMMENT_TIP_ATTR = "data-nf-tip";

/** The fallback tooltip for commented text when the hover card is off:
 * Obsidian's own tooltip where the API has it, else a title attribute.
 * The optional access keeps the plugin loadable on an older API. */
function setCommentTooltip(el: HTMLElement, note: string) {
  const setTooltip = Reflect.get(obsidianApi, "setTooltip") as
    | ((el: HTMLElement, tooltip: string, options?: { delay?: number }) => void)
    | undefined;
  if (typeof setTooltip === "function") {
    setTooltip(el, note, { delay: 300 });
    el.setAttribute(COMMENT_TIP_ATTR, "");
  } else {
    el.setAttribute("title", note);
  }
}

const htmlConcealment = createInlineHtmlConcealment({
  Decoration, EditorView, ViewPlugin,
  cachedColorTagPairs, shouldConcealTagPair, concealedTagPairs,
  decodeCommentAttr, sourceOffsetFromVisibleOffset, clampRangeOutOfTags,
  collectInlineSyntaxGroups, isInlineSyntaxGroupBeingEdited, syntaxTree,
  setCommentTooltip, COMMENT_TIP_ATTR, CommentIconWidget, guard, selectionLineKey,
});
export const {
  strayConcealSelectionAction,
  concealMarkSpec,
  makeConcealPlugin,
} = htmlConcealment;

const markdownConcealment = createMarkdownConcealment({
  collectInlineSyntaxGroups,
  isInlineSyntaxGroupBeingEdited,
  concealedTagPairs,
  concealBoundaryProtectionEnabled,
  planConcealedBoundaryDelete,
  isLivePreviewEditor,
  graphemeBoundary,
});
export const { makeMarkdownConcealPlugin } = markdownConcealment;

/**
 * What to do with a non-empty DOM selection whose ends both fall inside one
 * concealed tag pair. Only the stray selection a fresh single click on an
 * inactive line's inline-HTML widget leaves behind is rewritten (to a caret
 * at the clicked character), and a fresh double-click there selects the
 * clicked word. Anything CodeMirror itself mirrored into the DOM — a
 * keyboard or programmatic selection, a toolbar format's result, a drag —
 * is a real selection and stays exactly as it is.
 */
/** A concealed tag pair in absolute document positions. */
/* ------------------------------------------------------------------ */
/* Inline Markdown syntax concealment                                 */
/*                                                                     */
/* Use Obsidian's parsed Markdown tree instead of regular expressions: */
/* escaped markers, nested emphasis, and code spans must not be mistaken */
/* for ordinary source text. Hidden source ranges                         */
/* are atomic, so arrow keys and deletion never land inside an          */
/* invisible marker. Source mode always remains untouched.             */
/* ------------------------------------------------------------------ */

function isLivePreviewEditor(view: EditorView): boolean {
  return (
    view.state.field(editorLivePreviewField, false) ||
    !!view.dom.closest(".markdown-source-view.is-live-preview")
  );
}

/** Whether the table source at [from, to] is on screen as Live Preview's
 *  table widget (rather than as raw rows). Reads the DOM, so it belongs
 *  in event paths, never in a ViewPlugin update. */
function tableRenderedAsWidget(view: EditorView, from: number, to: number): boolean {
  for (const el of Array.from(view.contentDOM.querySelectorAll<HTMLElement>(".cm-table-widget"))) {
    // Widgets of nested editors (a table inside a column) map elsewhere.
    if (el.closest(".cm-content") !== view.contentDOM) continue;
    try {
      const pos = view.posAtDOM(el);
      if (pos >= from && pos <= to) return true;
    } catch {
      /* detached mid-rebuild: not this table */
    }
  }
  return false;
}

let captionHelperTools: Record<string, (...args: any[]) => any> = {};
function queryAllIn<E extends Element = Element>(doc: Document, selector: string): E[] {
  return captionHelperTools.queryAllIn(doc, selector);
}
export function codeFoldClick(view: EditorView, ownerLine: number, caption: string, collapse: boolean): void {
  captionHelperTools.codeFoldClick(view, ownerLine, caption, collapse);
}
function editBlockCaption(view: EditorView, kind: BlockCaptionKind, ownerLine: number, offset?: number): void {
  captionHelperTools.editBlockCaption(view, kind, ownerLine, offset);
}
export function ownedBlockCaption(doc: Text, lineNo: number, fences?: FenceRange[]): (BlockCaptionMeta & { ownerLine: number }) | null {
  return captionHelperTools.ownedBlockCaption(doc, lineNo, fences);
}
export function captionSourceTarget(caption: HTMLElement): { view: EditorView; kind: BlockCaptionKind; ownerLine: number } | null {
  return captionHelperTools.captionSourceTarget(caption);
}
export function captionOwnerIn(captionBlock: Element, kind: string | undefined, section: Element | null = null): Element | null {
  return captionHelperTools.captionOwnerIn(captionBlock, kind, section);
}
export function captionOwnedInSource(text: string, lineStart: number): boolean {
  return captionHelperTools.captionOwnedInSource(text, lineStart);
}
export function bindCaptionOwner(caption: HTMLElement, captionBlock: HTMLElement, owner: Element | null): void {
  captionHelperTools.bindCaptionOwner(caption, captionBlock, owner);
}
function sectionLeadCaption(section: Element | null): { caption: HTMLElement; captionBlock: HTMLElement } | null {
  return captionHelperTools.sectionLeadCaption(section);
}

const headingHintTools = createHeadingHints({
  cachedFences, fenceAt, quoteMarkerPrefix, RE_BLANK, RE_QUOTE_PREFIX,
  quoteDepth, calloutHeaderAt, RE_LIST_MARKER,
  parseCalloutHeader, isScaffoldCallout: (type: string) => isScaffoldCallout(type), listMarkerBackspacePlan,
  isTableRow, frontmatterEndLine,
  cachedMathBlockLines: (doc: Text) => cachedMathBlockLines(doc),
  isLivePreviewEditor, blockCaretAwayField, guard, t,
});
export const {
  collectHeadingPrefixes, headingPrefixHidden, headingMarkerDeletePlan,
  emptyHintLine, emptyBlockHint, emptyHintEnabled, backspaceMarkerPlan,
  makeMarkerBackspaceKeymap, listMarkerBackspace, makeEmptyHintPlugin,
  makeHeadingConcealPlugin, suppressSlashHint,
} = headingHintTools;

/* ------------------------------------------------------------------ */
/* Block menu (click the handle)                                       */
/* ------------------------------------------------------------------ */

/**
 * The editor's keyboard guide, assembled from the tables the commands and
 * the block-selection keys read, with each command's current hotkey so a
 * rebind shows up here too. A command without a chord (unbound by the
 * person, or shipped without one, like Obsidian's inline code) has no row:
 * the guide never shows a key that does nothing. Section titles and
 * descriptions are keys the renderer translates; the chords are labelled
 * here.
 */
let blockMenuCommandTools: ReturnType<typeof createBlockMenuCommands>;
type BlockMenuCommandTools = ReturnType<typeof createBlockMenuCommands>;

export const editorHelpSections: BlockMenuCommandTools["editorHelpSections"] = (...args) => blockMenuCommandTools.editorHelpSections(...args);
export const menuTitleWithHint: BlockMenuCommandTools["menuTitleWithHint"] = (...args) => blockMenuCommandTools.menuTitleWithHint(...args);
export const blockTypeAt: BlockMenuCommandTools["blockTypeAt"] = (...args) => blockMenuCommandTools.blockTypeAt(...args);
export const addTurnIntoSection: BlockMenuCommandTools["addTurnIntoSection"] = (...args) => blockMenuCommandTools.addTurnIntoSection(...args);
export const canTurnBlockInto: BlockMenuCommandTools["canTurnBlockInto"] = (...args) => blockMenuCommandTools.canTurnBlockInto(...args);
export const turnBlockInto: BlockMenuCommandTools["turnBlockInto"] = (...args) => blockMenuCommandTools.turnBlockInto(...args);
export const newBlockId: BlockMenuCommandTools["newBlockId"] = (...args) => blockMenuCommandTools.newBlockId(...args);
export const blockIdPlacement: BlockMenuCommandTools["blockIdPlacement"] = (...args) => blockMenuCommandTools.blockIdPlacement(...args);
function blockLinkable(...args: Parameters<BlockMenuCommandTools["blockLinkable"]>) { return blockMenuCommandTools.blockLinkable(...args); }
function copyBlockLink(...args: Parameters<BlockMenuCommandTools["copyBlockLink"]>) { blockMenuCommandTools.copyBlockLink(...args); }
function isMultiLineQuoteBlock(...args: Parameters<BlockMenuCommandTools["isMultiLineQuoteBlock"]>) { return blockMenuCommandTools.isMultiLineQuoteBlock(...args); }
export const blockMenuAnchor: BlockMenuCommandTools["blockMenuAnchor"] = (...args) => blockMenuCommandTools.blockMenuAnchor(...args);
export const chordText: BlockMenuCommandTools["chordText"] = (...args) => blockMenuCommandTools.chordText(...args);
function commandChord(...args: Parameters<BlockMenuCommandTools["commandChord"]>) { return blockMenuCommandTools.commandChord(...args); }
export const blockChordRows: BlockMenuCommandTools["blockChordRows"] = (...args) => blockMenuCommandTools.blockChordRows(...args);

/** Whether the main selection lies inside a fenced code block's body. */
function inFenceBody(state: EditorState): boolean {
  const sel = state.selection.main;
  return fenceBodyRange(state.doc, sel.from, sel.to) != null;
}

let selectionFormatting: Record<string, (...args: any[]) => any> = {};
function cachedMathBlockLines(doc: Text): [number, number][] { return selectionFormatting.cachedMathBlockLines(doc); }
export function lineFormatSegments(state: EditorState): { from: number; to: number }[] | null { return selectionFormatting.lineFormatSegments(state); }
export function segmentsActive(state: EditorState, isActive: (state: EditorState) => boolean): boolean { return selectionFormatting.segmentsActive(state, isActive); }
export function formatAcrossLines(view: EditorView, isActive: ((state: EditorState) => boolean) | null, act: (view: EditorView) => void): boolean { return selectionFormatting.formatAcrossLines(view, isActive, act); }

export function toggleWrap(view: EditorView, marker: string, endMarker?: string): void {
  toggleWrapInFeature(view, marker, endMarker, formatAcrossLines);
}

/* Obsidian's Live Preview renders an inline HTML element as ONE widget
 * built from its RAW source on inactive lines. Markdown inside the element
 * therefore stays literal (`<u>**x**</u>` shows the asterisks), and
 * Markdown wrapped around it cannot restyle the widget's interior
 * (`**<u>x</u>**` is not bold). Combined formats only render when the
 * whole stack stays in ONE family — and since underline and colors have no
 * Markdown form, that family must be HTML: `<b><u>x</u></b>`. The helpers
 * below keep every mixed application inside the HTML family. */

/** Whether [from, to] overlaps any plugin HTML tag pair in `source`. */
let htmlFormattingTools: Record<string, (...args: any[]) => any> = {};
export function rangeTouchesHtmlPairIn(source: string, from: number, to: number): boolean { return htmlFormattingTools.rangeTouchesHtmlPairIn(source, from, to); }
export function selectionTouchesHtmlPair(state: EditorState): boolean { return htmlFormattingTools.selectionTouchesHtmlPair(state); }
export function enclosingTagPairIn(source: string, from: number, to: number, open: string, close: string): TagPair | null { return htmlFormattingTools.enclosingTagPairIn(source, from, to, open, close); }
export function convertAdjacentMarkersToTags(view: EditorView): void { htmlFormattingTools.convertAdjacentMarkersToTags(view); }
export function toggleHtmlWrap(view: EditorView, open: string, close: string): void { htmlFormattingTools.toggleHtmlWrap(view, open, close); }
export function isUnderlineActive(state: EditorState): boolean { return htmlFormattingTools.isUnderlineActive(state); }
export function toggleUnderline(view: EditorView): void { htmlFormattingTools.toggleUnderline(view); }

/* ---------- Inline color (rendered by Obsidian as inline HTML) ---------- */

/**
 * Palette written into the note as CSS variables with a hex fallback, so a
 * color follows the light/dark ink defined in styles.css while still
 * surviving anywhere the plugin's CSS is not loaded.
 */
let inlineColorTools: Record<string, any> = {};
export let TEXT_COLORS: string[] = [];
export let BG_COLORS: string[] = [];
export type MathRange = { from:number; to:number; bodyFrom:number; bodyTo:number; display:boolean };
export function paletteChoice(...args: any[]): any { return inlineColorTools.paletteChoice(...args); }
export function currentColorCss(...args: any[]): any { return inlineColorTools.currentColorCss(...args); }
function paletteForCss(css: string): PaletteColor | null { return inlineColorTools.paletteForCss(css); }
export function findMathRanges(text: string): MathRange[] { return inlineColorTools.findMathRanges(text); }
function cachedMathRanges(doc: Text): MathRange[] { return inlineColorTools.cachedMathRanges(doc); }
export function withMathColorClass(...args: any[]): any { return inlineColorTools.withMathColorClass(...args); }
export function currentInlineColor(state: EditorState, kind: "color"|"bg"): string|null { return inlineColorTools.currentInlineColor(state,kind); }
export function applyTextColor(view: EditorView, color: string|null): void { inlineColorTools.applyTextColor(view,color); }
export function applyHighlightColor(view: EditorView, color: string|null): void { inlineColorTools.applyHighlightColor(view,color); }
export function removeHighlight(view: EditorView): void { inlineColorTools.removeHighlight(view); }
export function applyDefaultHighlight(view: EditorView): void { inlineColorTools.applyDefaultHighlight(view); }

let blockPageActionTools: Record<string, (...args: any[]) => any> = {};
function frontmatterEndLine(doc: Text): number { return blockPageActionTools.frontmatterEndLine(doc); }
export function blockColorTarget(doc: Text, block: BlockRange, fences: FenceRange[]): { text: boolean; background: boolean } { return blockPageActionTools.blockColorTarget(doc, block, fences); }
export function blockColorValues(doc: Text, block: BlockRange): { text: PaletteColor | null; bg: PaletteColor | null } { return blockPageActionTools.blockColorValues(doc, block); }
export function blockColorChanges(doc: Text, block: BlockRange, fences: FenceRange[], kind: "text" | "bg", color: PaletteColor | null) { return blockPageActionTools.blockColorChanges(doc, block, fences, kind, color); }
function addBlockColorItems(...args: any[]): any { return blockPageActionTools.addBlockColorItems(...args); }
export function slashBlockColorPlan(...args: any[]): any { return blockPageActionTools.slashBlockColorPlan(...args); }
function noteComposerEnabled(app: App): boolean { return blockPageActionTools.noteComposerEnabled(app); }
function moveBlockToNote(...args: any[]): any { return blockPageActionTools.moveBlockToNote(...args); }
export function turnIntoPagePlan(...args: any[]): any { return blockPageActionTools.turnIntoPagePlan(...args); }
function addPageActionItems(...args: any[]): any { return blockPageActionTools.addPageActionItems(...args); }
export function contiguousBlockSpan(doc: Text, blocks: readonly BlockRange[]): BlockRange | null { return blockPageActionTools.contiguousBlockSpan(doc, blocks); }

let clearInlineFormattingFeature: (view: EditorView) => void;
export function clearInlineFormatting(view: EditorView): void {
  clearInlineFormattingFeature(view);
}

/** The words the link card is about to link, tinted while the card holds
 * focus (the editor's own selection is not drawn then): a range, or null
 * to clear it. */
/** The link card whose words are tinted in each editor (see openLinkPopover). */
const LINK_TINT_OWNER = new WeakMap<EditorView, object>();

/** Editors whose link card just closed on Escape: that Escape's keyup
 * brings the formatting toolbar back over the selection (see ToolbarView's
 * onKeyUp) instead of hiding it. */
const RESHOW_TOOLBAR_AFTER_ESC = new WeakSet<EditorView>();

/** What the rest of the plugin may ask of an editor's formatting toolbar. */
interface ToolbarHandle {
  /** Show it for the current selection, if there is one to format. */
  show(): void;
  /** Show it with a colour row open and its first swatch focused. */
  openPalette(mode: "color" | "bg"): boolean;
}
/** Every editor's toolbar (the note's, and each column editor's own). */
const TOOLBAR_HANDLES = new WeakMap<EditorView, ToolbarHandle>();
let linkPopoverEditor: ReturnType<typeof createLinkPopoverEditor>;

export function openLinkPopover(view: EditorView, plugin: OperationLikePlugin): void {
  linkPopoverEditor.openLinkPopover(view, plugin);
}

/** Markdown markers in plain text; the equivalent HTML tag pair inside a
 * fenced code block (where Markdown markers stay literal code) and around
 * any HTML-tagged text (where mixing families breaks Live Preview — see
 * the note above rangeTouchesHtmlPairIn). Toggling off recognizes both. */
let dualFormatTools: ReturnType<typeof createDualFormatTools>;
export function isDualFormatActive(state: EditorState, marker: string, codeOpen: string, codeClose: string): boolean {
  return dualFormatTools.isDualFormatActive(state, marker, codeOpen, codeClose);
}
export function toggleDualFormat(view: EditorView, marker: string, codeOpen: string, codeClose: string): void {
  dualFormatTools.toggleDualFormat(view, marker, codeOpen, codeClose);
}

let floatingToolbarTools: { makeToolbarPlugin: (plugin: OperationLikePlugin) => Extension } | null = null;
export function makeToolbarPlugin(plugin: OperationLikePlugin): Extension {
  if (!floatingToolbarTools) throw new Error("Floating toolbar tools are not initialized.");
  return floatingToolbarTools.makeToolbarPlugin(plugin);
}

/* ------------------------------------------------------------------ */
/* Slash command menu                                                  */
/* ------------------------------------------------------------------ */

let slashRuntimeTools: Record<string, any> = {};
export function formatSlashDate(format: string, dayOffset = 0): string { return slashRuntimeTools.formatSlashDate(format, dayOffset); }
export let SLASH_COMMANDS: any[] = [];
export let CALLOUT_SLASH_COMMANDS: any[] = [];
export let COLOR_SLASH_COMMANDS: any[] = [];
export function tocOptionsFor(app: App | undefined, view: EditorView): TocOptions { return slashRuntimeTools.tocOptionsFor(app, view); }
export function tocChipRanges(state: EditorState, options: TocOptions, lines?: {from:number;to:number}) { return slashRuntimeTools.tocChipRanges(state, options, lines); }
function makeTocChipPlugin(plugin: OperationLikePlugin): Extension { return slashRuntimeTools.makeTocChipPlugin(plugin); }
function createSlashSuggestRuntime(plugin: OperationLikePlugin): SlashSuggestRuntime { return slashRuntimeTools.createSlashSuggestRuntime(plugin); }
export function columnSlashCompletion(...args: any[]): CompletionResult | null { return slashRuntimeTools.columnSlashCompletion(...args); }
function multitabsSlashExtensions(...args: any[]): Extension { return slashRuntimeTools.multitabsSlashExtensions(...args); }
export { RE_SLASH_TRIGGER, SLASH_GROUP_ORDER, parseSlashTableSize, slashEntries, slashMenuLayout, slashQuoteSeams, SlashSuggest } from "../features/slash-commands";

const tablePluginEditor = createTablePluginEditor({
  cachedFences,
  cellAt,
  cellBgColorAt,
  cellStart,
  COLOR_LABELS,
  formatTable,
  getTableRange,
  isDelimRow,
  nearestTableDataRow,
  PALETTE_COLORS,
  parseRow,
  setCellBgAt,
  t,
  TABLE_DELETE_ICONS,
  TABLE_STRUCTURE_ROWS,
  tableBgColor,
  tableColumnAlignment,
  tableDeleteColumn,
  tableDeleteRow,
  tableEditRecipe,
  tableInsertColumn,
  tableInsertRow,
  tableInsertRowIndex,
  tableSetAlignment,
  tableStructureEditEnabled,
  tableWithBg,
});
const tablePluginPaste = createTablePluginPaste({
  blankPasteLine,
  buildQuotedPaste,
  cachedFences,
  fenceAt,
  isTableRow,
  quoteMarkerPrefix,
  tablePasteLanding,
});
let blockPluginActions: ReturnType<typeof createBlockPluginActions>;
let pluginSettingsController: ReturnType<typeof createPluginSettingsController>;
let processMarkdownPostProcessor: ReturnType<typeof createMarkdownPostProcessor>;
let registerPluginCommands: ReturnType<typeof createPluginCommandRegistrar>;

/* ------------------------------------------------------------------ */
/* Plugin                                                              */
/* ------------------------------------------------------------------ */

/** An Obsidian command's editorCallback, as the plugin wraps it. */
const blockModel = createBlockModel({
  cachedFences: (doc) => cachedFences(doc),
  fenceAt: (items, line) => fenceAt(items as FenceRange[], line),
  parseBlockCaption,
  codeCaptionMeta: (doc, fence) => codeCaptionMeta(doc, fence as FenceRange),
  imageCaptionMeta,
  tableCaptionMeta,
  isImageBlockLine,
  isTableRow,
  getTableRange: (doc, line, items) => getTableRange(doc, line, items as FenceRange[]),
  listContentIndent,
  indentWidth,
  quotePrefixDepth,
  frontmatterEndLine,
  cachedMathBlockLines,
  parseCalloutHeader,
  calloutColumnsType: COLS_TYPE,
  scanFences,
});

listNestingTools = createListNestingTools({
  cachedFences,
  fenceAt,
  getBlockRange,
  indentWidth,
  listContentIndent,
  RE_BLANK,
  RE_LIST,
  RE_QUOTE,
});

calloutDragHelpers = createCalloutDragHelpers({
  cachedFences,
  fenceAt,
  getBlockRange,
  indentWidth,
  isPlainBlockLine,
  listContentIndent,
  quoteGroupStart,
  quoteInnerBlocks,
  quotePrefixDepth,
  quoteProjection,
  RE_QUOTE,
  splitQuoteMarkers,
});

const blockOperations = createBlockOperations({
  RE_LIST, RE_HEADING, RE_HR, RE_FENCE, RE_QUOTE, RE_BLANK, RE_QUOTE_PREFIX,
  cachedFences, fenceAt, getBlockRange, sameBlockRange, innerBlockAt,
  quoteMarkerPrefix, quotePrefixDepth, indentWidth, listContentIndent,
  parseCalloutHeader, parseBlockCaption, getTableRange, isTableRow,
  frontmatterEndLine, quoteContainerRange, quoteProjection, isPlainBlockLine,
  splitQuoteMarkers, removeFirstQuoteMarker, RE_TABLE, RE_LEADING_WS,
  DEFAULT_INDENT_UNIT, indentPrefix, COLS_TYPE, COL_TYPE, quoteDepth,
  calloutToQuote, setBlockBgMarker, canTurnBlockInto, isMultiLineQuoteBlock,
  canWrapBlockInto, buildBlockWrap, rangeTouchesHtmlPairIn, scanFences,
  TOGGLE_TYPE, defaultCalloutTitle, RE_CALLOUT_HEAD_CONTENT,
});

export const {
  stripIndentColumns,
  reindentBlock,
  computeTargetIndent,
  seamRowBetween,
  computeDropIndents,
  pickIndent,
  pickIndentByDrag,
  quotePrefixLadder,
  computeDropLevels,
  pickDropLevel,
  dropLevelAnchor,
  canRehover,
  clampHandlePairLeft,
  placeHandleControls,
  isWidgetSourcePosition,
  reindentInPlaceChange,
  exactBlockDropChange,
  moveBlock,
  duplicateBlockChange,
  findPrevBlockStart,
  findNextBlock,
  findSiblingBlock,
  applyLinePrefix,
  adjacentBlock,
  blocksInLineSpan,
  landedBlocks,
  blockSelectionRemovalRange,
  blockSelectionPasteInsert,
  blockSelectionScopeIsCurrent,
  turnQuoteBlockInto,
  turnContainerInto,
  turnBlockChange,
  blocksTouchedBySelection,
  batchTurnIntoChanges,
  toggleTaskLines,
  batchWrapIntoChanges,
  lineContentSpan,
  inlineFormatSpan,
  batchToggleFormatChanges,
  H1_HANDLE_LINE_GAP,
  DEFAULT_HANDLE_DISTANCE,
  headingHandleInset,
  hasHeadingLeftBorder,
  isScaffoldCallout,
  needsProtectedSeam,
  protectedBlockRemovalRange,
  isSelectableBlock,
  isBlankBlock,
  rewriteQuotePrefix,
  quotePrefixParts,
  RE_LINE_PREFIX,
} = blockOperations;

blockWrapping = createBlockWrapping({
  RE_QUOTE,
  RE_BLANK,
  RE_FENCE,
  fenceAt,
  setBlockBgMarker,
  buildToggleWrap,
  dedentLines,
  needsProtectedSeam,
  parseCalloutHeader,
  isScaffoldCallout,
  TOGGLE_TYPE,
});

blockEditorHelpers = createBlockEditorHelpers({
  RE_BLANK,
  RE_LEADING_WS,
  RE_LIST,
  RE_QUOTE,
  effectiveBlockIndent,
  indentWidth,
  isTableRow,
  listContentIndent,
  parseCalloutHeader,
  quoteMarkerPrefix,
  quotePrefixDepth,
  seamRowBetween,
  splitQuoteMarkers,
});

blockMenuCommandTools = createBlockMenuCommands({
  TURN_INTO, WRAP_INTO, TURN_INTO_MODIFIERS, BLOCK_ACTION_CHORDS,
  blockActionChord, commandShortcut, pluginDefaultHotkeys, RE_LINE_PREFIX,
  RE_BLOCK_ID_ROW, RE_BLOCK_ID_TAIL, RE_HEADING, RE_HR, RE_LIST, RE_BLANK,
  RE_QUOTE, fenceAt, isTableRow, opensQuote,
  parseToggleHeader, parseCalloutHeader, isScaffoldCallout, quotePrefixDepth,
  splitQuoteMarkers, parseBlockCaption, turnBlockChange, lineContentSpan,
  sourcePathForEditorView, styleHandleSubmenu, chordLabel,
});

blockPluginActions = createBlockPluginActions({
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
  Notice,
  t,
});

blockPageActionTools = createBlockPageActions({
  RE_BLANK, RE_LIST_MARKER, PALETTE_COLORS, COLOR_LABEL_KEYS,
  paletteTextColor, paletteForCss, TEXT_COLORS,
  fenceAt, isTableRow, parseCalloutHeader, blockColorSupport, currentBlockColors,
  blockTextColorChanges, setBlockBgMarker, findBlockBgMarker, innerBlockAt,
  t, inColumnEditor, toggleTitleFromLine, dedentLines, sourcePathForEditorView,
  noteComposerEnabled: (app: App) => {
    const plugins = (app as unknown as { internalPlugins?: { getEnabledPluginById?(id: string): unknown } }).internalPlugins;
    return !!plugins?.getEnabledPluginById?.("note-composer");
  },
  cachedFences,
});

selectionFormatting = createSelectionFormatting({
  cachedFences, fenceAt, cachedColorTagPairs,
  inlineFormatSpan, isTableRow, RE_HR, carryFences,
});
htmlFormattingTools = createHtmlFormattingTools({ formatAcrossLines, getWrapState, toggleWrap });
dualFormatTools = createDualFormatTools({
  inFenceBody,
  getWrapState,
  enclosingTagPair,
  formatAcrossLines,
  toggleWrap,
  removeTagPair,
  selectionTouchesHtmlPair,
});
inlineColorTools = createInlineColorTools({
  paletteColors: [...PALETTE_COLORS, ...FACTION_COLOR_IDS],
  paletteTextColor,
  paletteTint,
  formatAcrossLines,
  getWrapState,
  toggleWrap,
  selectionTouchesHtmlPair,
  convertAdjacentMarkersToTags,
  selectionOutOfTags,
});
clearInlineFormattingFeature = createClearInlineFormatting({
  cachedMathRanges,
  fenceBodyRange,
  withMathColorClass,
});
TEXT_COLORS = inlineColorTools.TEXT_COLORS;
BG_COLORS = inlineColorTools.BG_COLORS;
linkPopoverEditor = createLinkPopoverEditor({
  sourcePathForEditorView,
  isTableRow,
  RE_HTTP_URL,
  tintOwnerByView: LINK_TINT_OWNER,
  reshowToolbarAfterEscape: RESHOW_TOOLBAR_AFTER_ESC,
  toolbarHandles: TOOLBAR_HANDLES,
});
function rangeTouchesPairs(pairs: TagPair[], from: number, to: number): boolean { return htmlFormattingTools.rangeTouchesPairs(pairs, from, to); }
function enclosingTagPairInDoc(doc: Text, from: number, to: number, open: string, close: string): TagPair | null { return htmlFormattingTools.enclosingTagPairInDoc(doc, from, to, open, close); }
function enclosingTagPair(state: EditorState, open: string, close: string): TagPair | null { return htmlFormattingTools.enclosingTagPair(state, open, close); }
function removeTagPair(view: EditorView, pair: TagPair): void { htmlFormattingTools.removeTagPair(view, pair); }
function selectionOutOfTags(view: EditorView): boolean { return htmlFormattingTools.selectionOutOfTags(view); }

type EditorCommandCallback = (editor: Editor, ctx: unknown) => unknown;

export default class OperationLikePlugin extends Plugin {
  settings: OperationLikeSettings = loadedSettings(null).settings;
  /** The drag-handle ViewPlugin, kept so commands can ask an editor's
   *  instance for its block selection. */
  private dragHandlePlugin: ReturnType<typeof makeDragHandlePlugin> | null = null;
  public unloaded = false;
  readonly operations = new EditorOperationScope();
  readonly comments = new CommentController({
    operations: this.operations,
    enabled: () => !this.unloaded && this.settings.commenting,
    hoverCard: () => this.settings.commentHoverCard,
    identity: (view) => sourcePathForEditorView(this.app.workspace, view),
  });
  private pastedUrlTitles = new PastedUrlTitles({
    operations: this.operations,
    enabled: () => !this.unloaded && this.settings.pasteUrlTitles,
    view: (editor) => this.editorView(editor),
    identity: (view) => sourcePathForEditorView(this.app.workspace, view),
  });
  /** Every body class and custom property applyBodyState has written. */
  private bodyClassesSet = new Set<string>();
  private bodyVarsSet = new Set<string>();
  private tableScrollObservers = new Set<ResizeObserver>();
  private readonly mermaidRenderer = createMermaidRenderer();
  /** The version whose first-run or update notice was shown, read from
   *  data.json beside the settings: undefined on a fresh install, "" for
   *  data saved before the version was recorded. */
  private lastSeenVersion: string | undefined;
  savedData: Record<string, unknown> = {};
  /** editorSensitiveKey / noteStyleKey of the settings the open editors
   *  were last configured and measured with. */
  editorOptionsKey = "";
  noteStyleOptionsKey = "";
  /** The settings tab, so a note-style commit made outside it (the style
   *  switcher) brings its galleries in line while it shows. */
  settingTab: import("./settings-tab").OperationLikeSettingTab | null = null;
  /** The page icon and cover (a child component, unloaded with the plugin). */

  async onload() {
    addIcon("nf-inline-equation", '<g transform="scale(4.1666667)" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 14l3-1 3 7L13 4h9"/><path d="m15 10 5 6m0-6-5 6"/></g>');
    addIcon("nf-turn-into", '<g transform="scale(4.1666667)" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V5a2 2 0 0 1 2-2h8"/><path d="m1 8 3-3 3 3"/><path d="M20 16v3a2 2 0 0 1-2 2h-8"/><path d="m17 16 3 3 3-3"/><path d="M15 3h2a3 3 0 0 1 3 3v9"/><path d="M9 21H7a3 3 0 0 1-3-3V9"/></g>');
    addIcon("nf-block-color", '<g transform="scale(4.1666667)" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="16" height="7" rx="1.5"/><path d="M3 7H1m18 0h2a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-8v3"/><rect x="11" y="16" width="4" height="6" rx="1"/></g>');
    this.unloaded = false;
    // Every editor command registered from here on (the modules' too) does
    // nothing while one of the plugin's cards has focus.
    const addCommand = this.addCommand.bind(this);
    this.addCommand = (command: Command) =>
      addCommand(guardPopoverCommand(command, (editor) => this.cardHasFocus(editor)));
    await this.loadSettings();
    const htmlEmbeds = registerHtmlEmbeds(this);
    this.addChild(new MultitabsFeature(this, (host, prepare) => multitabsSlashExtensions(this, host, prepare)));
    // The editors registered below are configured from these settings.
    this.editorOptionsKey = editorSensitiveKey(this.settings);
    this.noteStyleOptionsKey = noteStyleKey(this.settings);
    // Expose the faction palette without enabling the legacy preferences panel.
    const plugin = this;
    this.addSettingTab(new class extends PluginSettingTab {
      display(): void {
        this.containerEl.empty();
        new Setting(this.containerEl)
          .setName("HTML Embed")
          .setDesc("Display interactive webpages in HTML Embed blocks.")
          .addToggle((toggle) => toggle
            .setValue(plugin.settings.htmlEmbed)
            .onChange(async (value) => {
              plugin.settings.htmlEmbed = value;
              htmlEmbeds.refresh();
              await plugin.saveSettings();
            }));
        new Setting(this.containerEl)
          .setName("Marathon Faction Colors")
          .setDesc("Show Marathon faction text and background colors in the color menus.")
          .addToggle((toggle) => toggle.setValue(plugin.settings.marathonFactionColors).onChange(async (value) => {
            plugin.settings.marathonFactionColors = value;
            await plugin.saveSettings();
          }));
      }
    }(this.app, this));
    this.registerEditorExtension(operationLifecycle(this.operations));
    this.registerEvent(this.app.workspace.on("file-open", () => this.operations.check()));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.operations.check()));
    const slash = new SlashSuggest(this, createSlashSuggestRuntime(this));
    this.register(() => slash.tablePickerClose?.());
    this.registerEditorSuggest(slash);
    this.dragHandlePlugin = makeDragHandlePlugin(this);
    this.registerEditorExtension(this.dragHandlePlugin);
    // A block selection whose caret waits outside it shows no caret: see
    // blockCaretAwayField. Obsidian draws the native caret, so its colour
    // is what stands down.
    this.registerEditorExtension([
      blockCaretAwayField,
      EditorView.contentAttributes.compute([blockCaretAwayField], (state): Record<string, string> =>
        state.field(blockCaretAwayField) ? { style: "caret-color: transparent" } : {}
      ),
    ]);
    // Escape selects the caret's block, once every Escape binding of
    // Obsidian's has declined the key (see caretBlockEscapeKeymap). The
    // suggester, menus and popovers that own Escape take it earlier, in
    // the capture phase.
    this.registerEditorExtension(
      caretBlockEscapeKeymap(
        (v) => (this.dragHandlePlugin ? v.plugin(this.dragHandlePlugin)?.selectCaretBlock() : false) ?? false
      )
    );
    this.registerEditorExtension(makeToolbarPlugin(this));
    this.registerEditorExtension(linkPendingField());
    this.registerEditorExtension(makeListMarkerExtension());
    this.registerEditorExtension(createListBulletAlignmentExtension(this.app, inColumnEditor));
    this.registerEditorExtension(makeNestedIndentPlugin(this));
    this.registerEditorExtension(makeConcealPlugin(this));
    this.registerEditorExtension(makeMarkdownConcealPlugin(this));
    this.registerEditorExtension(makeHeadingConcealPlugin(this));
    this.registerEditorExtension(makeTocChipPlugin(this));
    // Block backgrounds: every Live Preview row of a block whose first row
    // carries an nf-blk marker is tinted (Reading view tints by CSS alone).
    this.registerEditorExtension(
      makeBlockBackgroundPlugin((state, lineNo) => innerBlockAt(state.doc, lineNo, cachedFences(state.doc)))
    );
    this.registerEditorExtension(makeEmptyHintPlugin(this));
    this.registerEditorExtension(createCaptionEditingExtensions({
      enabled: () => this.settings.calloutEditing || this.settings.codeBlockEditing,
      livePreview: (state) => !!state.field(editorLivePreviewField, false),
      captionAt: ownedBlockCaption,
    }));
    this.registerEditorExtension(makeTableKeymap(this));
    // After the table keymap: both claim Tab, and a table cell's own
    // navigation is the more specific meaning of the two.
    this.registerEditorExtension(makeBlockIndentKeymap(this));
    this.registerEditorExtension(makeQuoteKeymap(this));
    this.registerEditorExtension(makeCodeBlockKeymap(this));
    this.registerEditorExtension(makeTrailingClickPlugin());
    this.registerEditorExtension(makeCodeMarkerRewriter(this));
    this.registerEditorExtension(makeInputRuleFilter(this));
    this.registerEditorExtension(EditorState.transactionFilter.of(quoteTypingSeam));
    this.registerEditorExtension(makeVisualColumnEditor(this));
    this.registerEditorExtension(makeCalloutIconMenu(this));
    this.registerEditorExtension(renderedTldrTitleExtension({ cachedFences, fenceAt, calloutHeaderAt, quoteContainerRange }));
    // Highest precedence, deliberately. Obsidian's own Live Preview
    // decorations replace some of the very ranges this plugin presents:
    // the code-fence opener (its language "flair" widget) and any inline
    // HTML row (a caption). At equal precedence Obsidian's win, which made
    // the fence header flip between its flair and our language/fold chip
    // depending on where the caret sat, and left caption rows rendered as
    // raw 10px <small> embeds that never reached our widget or
    // postprocessor. Winning these ranges is what makes the block's
    // appearance stable while editing.
    this.registerEditorExtension(Prec.highest(makeCalloutEditPlugin(this)));

    // Reading View does not consistently provide the horizontal table
    // wrapper used by Live Preview. Add a narrowly scoped, focusable scroll
    // region around native Markdown tables so wide content never expands the
    // whole pane. Common plugin-generated table classes are left untouched.
    this.registerMarkdownPostProcessor((el, ctx) => {
      processMarkdownPostProcessor(this, el, ctx);
    });

    registerPluginCommands(this);
    // Pop-out windows get the same body state, including ones opened later
    // (and, once the layout is restored, the ones it reopened).
    this.registerEvent(
      this.app.workspace.on("window-open", (win) => {
        try {
          this.applyBodyState(win.doc);
        } catch (error) {
          console.error("Notion Operation: styling a new window failed", error);
        }
      })
    );
    this.app.workspace.onLayoutReady(() => {
      this.applyCleanClass();
      this.routeEditorChords();
      this.showVersionNotice();
    });
  }

  /**
   * Obsidian's hotkey scope runs ⌘B / ⌘I / ⌘K before any CodeMirror keymap,
   * always on the workspace's OUTER editor — even when focus is in a
   * column's child editor, where the edit then landed in front of the
   * `> [!nf-cols]` row. Wrapping the commands routes them to the editor
   * that really has focus, and gives ⌘K the link card the toolbar
   * advertises.
   */
  private routeEditorChords() {
    this.wrapEditorCommand("editor:insert-link", (orig, editor, ctx) => {
      // Typed inside one of our cards (the link card itself): the chord
      // belongs to that card, never to the note behind it.
      const outer = this.editorView(editor);
      if (outer && focusInPluginPopover(outer.dom.ownerDocument)) return;
      const view = this.focusedNestedView(editor, { cells: true }) ?? outer;
      const card = this.settings.floatingToolbar && !!view && !inFenceBody(view.state);
      // An open column owns the caret even when focus is elsewhere; the
      // outer editor's caret waits on the row's hidden source.
      if (view === outer && outer && columnEditorOpen(outer)) return;
      if (view && inColumnEditor(view)) {
        // Never the original here: it would write into the outer note.
        if (card) openLinkPopover(view, this);
        else insertLink(view);
        return;
      }
      if (view && card) {
        openLinkPopover(view, this);
        return;
      }
      return orig(editor, ctx);
    });
    const formats: [string, string, string, string][] = [
      ["editor:toggle-bold", "**", "<b>", "</b>"],
      ["editor:toggle-italics", "*", "<i>", "</i>"],
    ];
    for (const [id, marker, open, close] of formats) {
      this.wrapEditorCommand(id, (orig, editor, ctx) => {
        const outer = this.editorView(editor);
        // Inside one of our cards (the link card's inputs) ⌘B/⌘I are the
        // card's; Obsidian's toggle would write into the note behind it.
        if (outer && focusInPluginPopover(outer.dom.ownerDocument)) return;
        // Table cells and the note itself keep Obsidian's own toggle.
        const view = this.focusedNestedView(editor);
        if (view && inColumnEditor(view)) {
          toggleInlineFormatIn(view, marker, open, close);
          return;
        }
        // Never the original while a column is open: the outer caret sits
        // at the start of `> [!nf-cols]`, where markers would break the row.
        if (outer && columnEditorOpen(outer)) return;
        return orig(editor, ctx);
      });
    }
  }

  /** Swap an Obsidian command's editorCallback for `wrap`, restored on
   *  unload unless something wrapped it again after us. Obsidian's derived
   *  checkCallback reads editorCallback at call time, so this takes effect
   *  for hotkeys and the palette alike. */
  private wrapEditorCommand(
    id: string,
    wrap: (orig: EditorCommandCallback, editor: Editor, ctx: unknown) => unknown
  ) {
    const commands = (this.app as unknown as {
      commands?: { commands?: Record<string, { editorCallback?: EditorCommandCallback }> };
    }).commands?.commands;
    const cmd = commands?.[id];
    const orig = cmd?.editorCallback;
    if (!cmd || !orig) return;
    const wrapped: EditorCommandCallback = (editor, ctx) => wrap(orig.bind(cmd), editor, ctx);
    cmd.editorCallback = wrapped;
    this.register(() => {
      if (cmd.editorCallback === wrapped) cmd.editorCallback = orig;
    });
  }

  /** The nested CodeMirror inside `editor` a command acts on — the focused
   *  column child or (with `cells`) table-cell editor, else the open column
   *  while focus is outside every nested editor (see nestedEditorFor) — or
   *  null when the note itself is meant. */
  public focusedNestedView(editor: Editor, opts: { cells?: boolean } = {}): EditorView | null {
    const outer = this.editorView(editor);
    if (!outer) return null;
    return nestedEditorFor(outer, opts);
  }

  /** The editor's keyboard guide, from the command palette, the settings
   *  tab and the first-run notice. */
  openShortcutGuide() {
    new ShortcutsModal(
      this.app,
      editorHelpSections(this.settings, this.app),
      t("Change these under Settings → Hotkeys."),
      () => this.openHotkeySettings()
    ).open();
  }

  /** Obsidian's Hotkeys tab, filtered to the plugin's commands — or a
   *  Notice saying where it is when the (private) settings API is gone. */
  openHotkeySettings() {
    try {
      const setting = (this.app as unknown as {
        setting?: {
          open?: () => void;
          openTabById?: (id: string) => unknown;
          activeTab?: {
            searchComponent?: { setValue?: (value: string) => unknown; onChanged?: () => void };
          };
        };
      }).setting;
      setting?.open?.();
      if (!setting?.openTabById?.("hotkeys")) throw new Error("no Hotkeys tab");
      const search = setting.activeTab?.searchComponent;
      search?.setValue?.("Notion Operation");
      search?.onChanged?.();
    } catch {
      new Notice(t("Could not open Hotkeys; open Settings → Hotkeys and search Notion Operation."));
    }
  }

  /** Once the workspace is up: welcome a fresh install with a pointer to
   *  the handle and the guide, or tell an updated one where the changes
   *  are. Shown once per version; the version is recorded right away so a
   *  session that changes no setting does not see it again. */
  private showVersionNotice() {
    const version = this.manifest.version;
    if (this.unloaded || this.lastSeenVersion === version) return;
    if (this.lastSeenVersion === undefined) {
      const notice = new Notice(
        t("Notion Operation is ready. Hover a block for ⋮⋮ and +, or open the shortcut guide."),
        12000
      );
      noticeLink(notice, () => this.openShortcutGuide());
    } else {
      const notice = new Notice(
        t("Notion Operation updated to {v}. Click to see what changed.").replace("{v}", version),
        12000
      );
      // What changed, in the app: the highlights with Try it, and the tour.
      noticeLink(notice, () => this.openWhatsNew());
    }
    this.lastSeenVersion = version;
    void this.persistSettings();
  }

  /** This version's What's new dialog: each highlight's Try it runs its
   *  command (or opens these settings), and the tour notes are written
   *  into the vault on request. */
  openWhatsNew() {
    new WhatsNewModal(this.app, {
      version: this.manifest.version,
      onTour: () => void createTourNote(this.app),
      run: (id) =>
        (this.app as unknown as { commands: { executeCommandById(id: string): boolean } }).commands.executeCommandById(id),
    }).open();
  }

  /** Settings → Notion Operation (Obsidian's private settings API), scrolled to
   *  the Note style section. */
  openOwnSettings() {
    const setting = (this.app as unknown as {
      setting?: { open?: () => void; openTabById?: (id: string) => unknown };
    }).setting;
    setting?.open?.();
    setting?.openTabById?.(this.manifest.id);
    this.settingTab?.revealNoteStyle();
  }

  public cardHasFocus(editor: Editor): boolean {
    const doc = this.editorView(editor)?.dom.ownerDocument ??
      (typeof document === "undefined" ? null : document);
    return !!doc && focusInPluginPopover(doc);
  }

  public editorView(editor: Editor): EditorView | null {
    return ((editor as unknown as { cm?: EditorView }).cm as EditorView) ?? null;
  }

  blockSelectionFor(view: EditorView) {
    if (!this.settings.dragHandles || !this.dragHandlePlugin) return null;
    return view.plugin(this.dragHandlePlugin);
  }

  public turnBlockAtCaret(editor: Editor, prefix: string): void {
    blockPluginActions.turnBlockAtCaret(this, editor, prefix);
  }
  public openBlockMenuAtCaret(editor: Editor): void {
    blockPluginActions.openBlockMenuAtCaret(this, editor);
  }
  public wrapBlockAtCaret(editor: Editor, kind: BlockWrapKind): void {
    blockPluginActions.wrapBlockAtCaret(this, editor, kind);
  }
  public insertBlockAtCaret(editor: Editor, dir: 1 | -1): void {
    blockPluginActions.insertBlockAtCaret(this, editor, dir);
  }

  public pasteTableAllowed(editor: Editor): boolean {
    return tablePluginPaste.pasteTableAllowed(
      { editorView: (target) => this.editorView(target) },
      editor
    );
  }
  public insertTableAtCaret(editor: Editor, markdown: string): void {
    tablePluginPaste.insertTableAtCaret(editor, markdown);
  }

  /** Upgrade a just-pasted bare URL to [Title](url) once the page title
   * arrives. The raw URL must still sit untouched at the paste position;
   * if any edit moved or changed it, the plain URL simply stays. */
  async linkifyPastedUrl(
    editor: Editor,
    url: string,
    at: EditorPosition
  ) {
    await this.pastedUrlTitles.linkify(editor, url, at);
  }

  public withTable(editor: Editor, fn: (text: string) => string): void {
    tablePluginEditor.withTable({ editorView: (target) => this.editorView(target) }, editor, fn);
  }

  public editTable(
    editor: Editor,
    fn: (text: string, row: number, col: number) => string,
    target?: (row: number, col: number, oldText: string, newText: string) => { row: number; col: number }
  ): void {
    tablePluginEditor.editTable({ editorView: (target) => this.editorView(target) }, editor, fn, target);
  }

  public addTableMenu(menu: Menu, editor: Editor): void {
    tablePluginEditor.addTableMenu({ editorView: (target) => this.editorView(target) }, menu, editor);
  }

  moveBlockVert(editor: Editor, dir: -1 | 1): void {
    blockPluginActions.moveBlockVert(this, editor, dir);
  }
  duplicateBlock(editor: Editor): void {
    blockPluginActions.duplicateBlock(this, editor);
  }

  onunload() {
    // Collected before the teardown below detaches anything; menus go
    // first, since an open one could still edit a note.
    const docs = this.styleDocuments();
    hideTrackedMenus();
    this.unloaded = true;
    this.operations.dispose();
    for (const observer of this.tableScrollObservers) observer.disconnect();
    this.tableScrollObservers.clear();
    this.mermaidRenderer.dispose();
    // Every open window's tables, pop-outs included (styleDocuments finds
    // them through their leaves), go back to their unwrapped DOM.
    for (const doc of docs) {
      try {
        for (const wrapper of queryAllIn<HTMLElement>(doc, ".nf-table-scroll")) {
          const table = wrapper.querySelector<HTMLTableElement>(":scope > table");
          if (table && wrapper.parentElement) wrapper.parentElement.insertBefore(table, wrapper);
          wrapper.remove();
        }
      } catch (error) {
        console.error("Notion Operation: unwrapping tables on unload failed", error);
      }
    }
    for (const doc of docs) {
      // One detached pop-out must not stop the others from being cleaned.
      try {
        const body = doc.body;
        clearBodyStyle(body);
        for (const cls of this.bodyClassesSet) body.classList.remove(cls);
        for (const cls of TRANSIENT_BODY_CLASSES) body.classList.remove(cls);
        for (const name of this.bodyVarsSet) body.style.removeProperty(name);
        for (const host of queryAllIn(doc, ".nf-block-menu-anchor")) host.remove();
        for (const el of queryAllIn(doc, "[data-nf-list-phase]")) {
          el.removeAttribute("data-nf-list-phase");
        }
      } catch (error) {
        console.error("Notion Operation: cleaning a window on unload failed", error);
      }
    }
  }

  styleDocuments(): Document[] { return pluginSettingsController.styleDocuments(this); }
  applyNoteStyle(docs?: Document[], style?: BodyStyle): void {
    pluginSettingsController.applyNoteStyle(this, docs, style);
  }
  tocOptions(view: EditorView): TocOptions { return pluginSettingsController.tocOptions(this, view); }
  noteStyleHost(): NoteStyleHost { return pluginSettingsController.noteStyleHost(this); }
  previewNoteStyle(settings: NoteStyleSettings): void {
    pluginSettingsController.previewNoteStyle(this, settings);
  }
  applyBodyState(doc: Document, style?: BodyStyle): void {
    pluginSettingsController.applyBodyState(this, doc, style);
  }
  applyCleanClass(): void { pluginSettingsController.applyCleanClass(this); }
  async loadSettings(): Promise<void> { await pluginSettingsController.loadSettings(this); }
  persistSettings(): Promise<void> { return pluginSettingsController.persistSettings(this); }
  rememberColor(kind: "color" | "bg", name: PaletteColor | "default"): void {
    pluginSettingsController.rememberColor(this, kind, name);
  }
  applyLastColor(view: EditorView, kind: "color" | "bg"): void {
    pluginSettingsController.applyLastColor(this, view, kind);
  }
  async saveSettings(): Promise<void> { await pluginSettingsController.saveSettings(this); }
}

processMarkdownPostProcessor = createMarkdownPostProcessor({
  annotateReadingListPhases,
  toggleHeadersInSection,
  calloutHeaderAt,
  t,
  setIcon,
  renderCodeFormattingTags,
  captionSourceTarget,
  editBlockCaption,
  captionOwnerIn,
  fenceAt,
  cachedFences,
  isMultitabsFence,
  codeFoldClick,
  codeCaptionMeta,
  bindCaptionOwner,
  captionOwnedInSource,
  sectionLeadCaption,
  setCommentTooltip,
  decodeCommentAttr,
  columnWidthPercent,
  COL_TYPE,
  columnPercentsFromWidths,
  startColumnResizeFromDOM,
  replaceRenderedColumnWidths,
  resizeColumnsFromKeyboard,
  openColumnMenuFromDOM,
  openColumnsMenuFromDOM,
  settleColumnControls,
  guard,
});

registerPluginCommands = createPluginCommandRegistrar({
  pluginDefaultHotkeys,
  TURN_INTO,
  WRAP_INTO,
  t,
  delimitedTextToTable,
  nestedCalloutRepair,
  cachedFences,
  RE_HTTP_URL,
  preferTsvOverHtml,
  tsvToMarkdownTable,
  formatTable,
  buildQuotedPasteForSelection,
  buildQuotedPaste,
  htmlToMarkdown,
  applyKeyPlan,
  fenceExitPlan,
  inFenceBody,
  openLinkPopover,
  registerToggleFoldCommands,
  fenceAt,
  findTocBlocks,
  applyTocRefresh,
  scanHeadings,
  registerCommentsList,
  registerPageStyle,
  clearInlineFormatting,
  toggleUnderline,
  TOOLBAR_HANDLES,
  tableInsertRow,
  tableInsertRowIndex,
  tableInsertColumn,
  tableDeleteRow,
  tableDeleteColumn,
  nearestTableDataRow,
  parseRow,
  tableEditRecipe,
  selectedUrlPaste,
  urlPasteAllowed,
});

pluginSettingsController = createPluginSettingsController({
  tocOptionsFor,
  paletteChoice,
  textColors: () => TEXT_COLORS,
  backgroundColors: () => BG_COLORS,
  applyDefaultHighlight,
  applyTextColor,
  applyHighlightColor,
});

columnEditorTools = createColumnEditorTools({
  COLS_TYPE, COL_TYPE, columnContentQuoteDepth, parseCalloutHeader, quoteMarkerPrefix,
  parseColumnsSource, columnInnerSource, mapColumnInnerOffset, cachedFences,
  fenceEnterPlan, fenceBackspacePlan, defaultIndentUnit: DEFAULT_INDENT_UNIT,
  columnHeaderWithWidth, columnPercentsFromWidths, resizedColumnPixels,
  columnResizeCommits, columnsAwareBlockRange, fenceAt,
});

blockKeymapTools = createBlockKeymapTools({
  columnFenceEnterPlan, columnFenceBackspacePlan, quoteDepth, quoteMarkerPrefix,
  quotePrefixDepth, indentWidth, cachedFences, fenceAt, quoteContainerRange,
  parseCalloutHeader, COLS_TYPE, COL_TYPE, columnContentQuoteDepth, RE_QUOTE_ONLY,
  RE_QUOTE, RE_LIST, RE_BLANK, RE_CALLOUT_HEAD_CONTENT, calloutHeaderAt,
  isScaffoldCallout, isTableRow, calloutHeaderVisualRange, turnQuoteBlockInto,
  normalizeQuotePrefix, scanFences, splitQuoteMarkers, computeDropLevels,
  pickDropLevel, computeDropIndents, pickIndent, reindentInPlaceChange,
  defaultIndentUnit: DEFAULT_INDENT_UNIT, innerBlockAt, tabOnCaptionRows,
  vaultIndentUnit, soloCaret, isLivePreviewEditor, calloutHeaderKeyPlan, applyKeyPlan,
});

const calloutEditor = createCalloutEditor({
  cachedFences, fenceAt, isMultitabsFence, quoteDepth, quoteMarkerPrefix,
  quotePrefixDepth, splitQuoteMarkers, structuralContentPrefix, RE_LEADING_WS, RE_BLANK, RE_QUOTE,
  RE_QUOTE_PREFIX, RE_QUOTE_ONLY, RE_LIST, RE_HEADING,
  parseCalloutHeader, calloutHeaderAt, parseToggleHeader, setToggleCollapsed,
  toggleHeadersInSection, emptyToggleBodyPlan, toggleTitleFromLine, calloutHeaderVisualRange, TOGGLE_TYPE,
  COLS_TYPE, COL_TYPE, CALLOUT_TYPES,
  blockRange: getBlockRange, innerBlockAt, quoteBackspacePlan, quoteEnterPlan,
  scanFences, codeCaptionMeta, ownedBlockCaption, calloutIconFromMetadata,
  calloutColorValue, calloutSurfaceValue, defaultCalloutTitle, listNestingDepth,
  inlineListQuoteMarker, quotedListMarker, visibleLineNumbers, parseBlockCaption,
  quoteLevelSplit, applyKeyPlan, createCaptionExtensions: createCaptionEditingExtensions,
  isLivePreviewEditor, renderedCalloutRoot, iconPicker: openCalloutIconPicker,
  guard, setIcon, indentWidth, quoteContainerRange, getBlockRange,
  calloutMetaColor, CALLOUT_COLOR_VARS, codeFoldClick, languageLabel,
  fenceBodyText, openLanguagePicker, TextPromptModal, fenceLineParts, CODE_LANGUAGE_LIST,
});
const makeCalloutEditPlugin = calloutEditor.makeCalloutEditPlugin;

calloutInteractionTools = createCalloutInteractions({
  CALLOUT_TYPES, COLOR_LABELS, PALETTE_COLORS, TOGGLE_TYPE, COLS_TYPE, COL_TYPE,
  NOTE_EMOJI, NOTE_EMOJI_RECENT_KEY, t, parseCalloutHeader, setCalloutType,
  quoteToCallout, calloutMetaColor, setCalloutMetaToken, parseToggleHeader,
  toggleCalloutFold, setToggleCollapsed, getBlockRange, cachedFences,
  calloutToQuote, RE_QUOTE_ONLY, RE_QUOTE, calloutIconFromMeta, openIconPicker,
  currentCalloutIcon, setCalloutIconToken, trackMenu, calloutSourceTextAnchor,
  calloutActivationCursor, columnsAwareBlockRange, hasImageEmbed, applyImageWidth,
  calloutEditBlocks: calloutEditor.calloutEditBlocks, columnToggleBodyPlan,
  setVisualColumnEffect, emptyToggleBodyPlan,
  isLivePreviewEditor, addColumnsMenuItems, renderedColumnIndex, activateRenderedColumn,
});

export const VisualBlockCaptionWidget = calloutEditor.VisualBlockCaptionWidget;

export const calloutEditBlocks = calloutEditor.calloutEditBlocks;
export const visualAnalysisWindow = calloutEditor.visualAnalysisWindow;
export const selectionEntersSpan = calloutEditor.selectionEntersSpan;
export const VisualCalloutLeadWidget = calloutEditor.VisualCalloutLeadWidget;
export const fenceVisualTokenRange = calloutEditor.fenceVisualTokenRange;
export const CODE_LANGUAGES = calloutEditor.CODE_LANGUAGES;
export const fenceLanguageSpan = calloutEditor.fenceLanguageSpan;
export const fenceLanguagePlan = calloutEditor.fenceLanguagePlan;
export const measureCalloutMetrics = calloutEditor.measureCalloutMetrics;
export const sameMetrics = calloutEditor.sameMetrics;
export const stepOverHiddenRows = calloutEditor.stepOverHiddenRows;
export const hiddenRowsSelectionFilter = calloutEditor.hiddenRowsSelectionFilter;
export const snapOutOfHiddenPrefix = calloutEditor.snapOutOfHiddenPrefix;
export const hiddenPrefixLeftTarget = calloutEditor.hiddenPrefixLeftTarget;

export const calloutRangeFromHeader = calloutEditor.calloutRangeFromHeader;
export const selectionLineSpans = calloutEditor.selectionLineSpans;
export const selectionTouchesLines = calloutEditor.selectionTouchesLines;
export const codeOpenerAfter = calloutEditor.codeOpenerAfter;
export const fenceRowTextStart = calloutEditor.fenceRowTextStart;

slashRuntimeTools = createSlashRuntimeTools({
  createSlashCommandCatalog, formatSlashDateWith,
  defaultDateFormat: DEFAULT_SETTINGS.dateFormat,
  defaultTimeFormat: DEFAULT_SETTINGS.timeFormat,
  calloutTypes: CALLOUT_TYPES,
  colors: PALETTE_COLORS,
  colorLabelKeys: COLOR_LABEL_KEYS,
  strongTier: SLASH_STRONG_TIER,
  buildToggleTemplate, buildColumnsTemplate, buildTableTemplate, tocEntry: TOC_SLASH_ENTRY,
  t, cachedFences, fenceAt, vaultIndentUnit, createTocOptions,
  computeTocChipRanges, createTocChipExtension, isLivePreviewEditor,
  hiddenPrefixZones: calloutEditor.hiddenPrefixZones,
  stepOverHiddenRows: calloutEditor.stepOverHiddenRows,
  sourcePathForEditorView, suppressSlashHint, scanHeadings, tocSnippet,
  slashBlockColorPlan, Notice, applyLinePrefix, quoteMarkerPrefix, SlashSuggest,
  createColumnSlashCompletion, columnsHeaderAbove, openVisualColumnAt, guard,
  slashCompletionRowParts, quoteDepth, calloutHeaderAt,
});
const slashRuntimeValues = slashRuntimeTools.slashCommandCatalog;
SLASH_COMMANDS = slashRuntimeValues.commands;
CALLOUT_SLASH_COMMANDS = slashRuntimeValues.calloutCommands;
COLOR_SLASH_COMMANDS = slashRuntimeValues.colorCommands;

floatingToolbarTools = createFloatingToolbar({
  t, isDualFormatActive, toggleDualFormat, isUnderlineActive, toggleUnderline,
  toggleWrap, inFenceBody, ariaKeyshortcuts, BLOCK_MENU_OPEN_CLASS, BLOCK_MENU_OPEN_EVENT,
  RESHOW_TOOLBAR_AFTER_ESC, TOOLBAR_HANDLES,
  currentInlineColor, currentColorCss, paletteChoice, TEXT_COLORS, BG_COLORS,
  applyDefaultHighlight, applyTextColor, applyHighlightColor, removeHighlight,
  clearInlineFormatting, formatAcrossLines, getWrapState,
  openLinkPopover, commandHotkey, commandShortcut, isBlockMenuTarget, guard,
  COLOR_LABELS, PALETTE_COLORS, FACTION_COLORS, addBlockColorItems, paletteTint, TABLE_STRUCTURE_ROWS, TABLE_DELETE_ICONS,
  tableEditRecipe, tableStructureEditEnabled, getTableRange, cachedFences,
  isTableRow, isDelimRow, parseRow, formatTable, tableInsertRowIndex,
  tableInsertRow, tableDeleteRow, tableInsertColumn, tableDeleteColumn,
  tableSetAlignment, nearestTableDataRow, tableColumnAlignment, tableBgColor,
  cellBgColorAt, setCellBgAt, tableWithBg, tableCellAnchor, cellAt,
  tableCaptionMeta, editBlockCaption, toolbarPaneRect, tableToolbarTop,
  tableToolbarLeft, tableRenderedAsWidget, setIcon, trackMenu, isLivePreviewEditor,
  enclosingLinkOnLine, enclosingWikiLinkOnLine, segmentsActive, tagBlockMenu, styleHandleSubmenu,
});

VisualColumnWidget = createVisualColumnWidget({
  columnInnerSource, parseColumnsSource, visualColumnRuntimes,
  cleanupVisualColumnRuntime, visualColumnRuntimeIsCurrent, syncVisualColumnChild,
  renderVisualColumnPreview, closeVisualColumnEditor, setVisualColumnEffect,
  columnExitPlan, diffText, projectColumnTextChange, authoritativeVisualColumnText,
  makeCalloutEditPlugin, makeCalloutIconMenu, makeCodeBlockKeymap, makeCodeMarkerRewriter,
  makeConcealPlugin, makeInputRuleFilter, makeListMarkerExtension, makeMarkdownConcealPlugin,
  makeMarkerBackspaceKeymap, makeNestedIndentPlugin, makeQuoteKeymap, makeTableKeymap,
  makeToolbarPlugin, makeTrailingClickPlugin, clearInlineFormatting, operationLifecycle,
  linkPendingField, quoteTypingSeam, selectedUrlPaste, preferTsvOverHtml, blankPasteLine,
  isTableRow, fenceAt, cachedFences, tsvToMarkdownTable, formatTable,
  quoteMarkerPrefix, tablePasteLanding, htmlToMarkdown, buildQuotedPasteForSelection,
  slashCompletionRowParts, columnSlashCompletion, makeVisualColumnEditor,
  t, setIcon,
});

makeVisualColumnEditor = createVisualColumnEditorExtension({
  parseColumnsSource,
  columnInnerSource,
  setVisualColumnEffect,
  editorLivePreviewField,
  cachedFences,
  guard,
  columnsEntryPlan: (doc, from, to, fences) => columnsEntryPlan(doc, from, to, fences as FenceRange[]),
  VisualColumnWidget,
});

columnInteractionTools = createColumnInteractions({
  COLS_TYPE, COL_TYPE, renderedColumnsContext, parseColumnsSource, columnInnerSource,
  markdownCursorForRenderedOffset, setVisualColumnEffect, quoteDepth, parseCalloutHeader,
  quoteMarkerPrefix, columnsAwareBlockRange, cachedFences, fenceAt, codeOpenerAfter,
  RE_QUOTE, getBlockRange, innerBlockAt, isTableRow, isImageBlockLine,
  appendColumnLines, buildColumnsWrap, protectedBlockRemovalRange, needsProtectedSeam,
  columnProjectionAtPosition, isLivePreviewEditor, emptyToggleBodyPlan,
});

captionHelperTools = createCaptionHelpers({
  quoteMarkerPrefix, RE_LEADING_WS, cachedFences, fenceAt, isMultitabsFence,
  getTableRange, codeCaptionMeta, tableCaptionMeta, imageCaptionMeta,
  buildBlockCaption, parseBlockCaption, selectionTouchesLines, selectionLineSpans,
  codeFoldExitPlan, structuralContentPrefix, isTableRow, isImageBlockLine,
  calloutRangeFromHeader, quoteContainerRange, t, setIcon,
});

fenceEditingTools = createFenceEditingTools({
  cachedFences, fenceAt, RE_LEADING_WS, RE_BLANK, RE_QUOTE, RE_LIST,
  RE_QUOTE_PREFIX, RE_QUOTE_ONLY, RE_CALLOUT_HEAD_CONTENT, RE_HR, RE_HEADING,
  indentWidth, indentCharsForColumns, indentPrefix, DEFAULT_INDENT_UNIT,
  quoteMarkerPrefix, quotePrefixParts, splitQuoteMarkers, quoteDepth,
  codeCaptionMeta, parseBlockCaption, isImageBlockLine, isTableRow, RE_FENCE,
  fenceLineParts, findColorTagPairs, isLivePreviewEditor, fenceBodyRange,
  toggleWrap, enclosingTagPairInDoc, rangeTouchesPairs, cachedColorTagPairs,
  vaultIndentUnit, createCodeBlockKeymap, RE_LIST_MARKER, fenceRowTextStart,
});

captionHelperTools = createCaptionHelpers({
  quoteMarkerPrefix, RE_LEADING_WS, cachedFences, fenceAt, isMultitabsFence,
  getTableRange, codeCaptionMeta, tableCaptionMeta, imageCaptionMeta,
  buildBlockCaption, parseBlockCaption, selectionTouchesLines, selectionLineSpans,
  codeFoldExitPlan, structuralContentPrefix, isTableRow, isImageBlockLine,
  calloutRangeFromHeader, quoteContainerRange, t, setIcon,
});
