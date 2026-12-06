import { Notice, type App } from "obsidian";
import { Text, EditorSelection, EditorState, Prec, type Transaction, type TransactionSpec } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, ViewUpdate, WidgetType, keymap, type DecorationSet } from "@codemirror/view";
import type { Range } from "@codemirror/state";
import { t } from "../../shared/i18n";
import type { BlockRange } from "../blocks/model";

export type OperationLikePlugin = CalloutEditHost;
export interface CalloutEditHost { app: App; settings: any; }
export interface CalloutEditorDependencies extends Record<string, any> {
  RE_LEADING_WS: RegExp;
  splitQuoteMarkers(text: string, depth: number): { prefix: string; rest: string };
  CODE_LANGUAGE_LIST: readonly { id: string; label: string }[];
}
export interface FenceRange { startLine:number; endLine:number; indent:number; closed:boolean; marker:string; bodyPrefix:string; quotePrefix:string; quoteDepth:number; markerOpener:boolean }
export interface QuoteKeyPlan { from:number; to:number; insert:string; cursor:number }
export type BlockCaptionKind = "code" | "image" | "table";
export interface CalloutEditBlock extends BlockRange { colorVar: string | null; }
export interface CalloutMetrics { [key: string]: number | string | null; }
export interface HiddenPrefixZone { from:number; to:number; }
export interface HiddenRowSkip { from:number; to:number; before:number|null; after:number|null; }

export function createCalloutEditor(deps: CalloutEditorDependencies) {
  const {
    cachedFences, fenceAt, isMultitabsFence, quoteDepth, quoteMarkerPrefix,
    calloutHeaderAt, setIcon, RE_LEADING_WS, guard, isLivePreviewEditor,
    parseCalloutHeader, RE_QUOTE_ONLY, quotePrefixDepth, quoteLevelSplit,
    quotedListMarker, parseToggleHeader, visibleLineNumbers,
    TOGGLE_TYPE, COLS_TYPE, COL_TYPE, CALLOUT_TYPES,
    codeCaptionMeta, ownedBlockCaption, calloutIconFromMetadata,
    calloutColorValue, calloutSurfaceValue, defaultCalloutTitle,
    indentWidth, quoteContainerRange, getBlockRange, calloutMetaColor,
    CALLOUT_COLOR_VARS, codeFoldClick, languageLabel, fenceBodyText,
    openLanguagePicker, TextPromptModal, fenceLineParts, splitQuoteMarkers,
    calloutHeaderVisualRange,
    editBlockCaption,
  } = deps;
interface CalloutEditBlock {
  startLine: number;
  endLine: number;
  colorVar: string;
}

/** Exact Callout interval beginning on a header row. Unlike the broader
 * quote container, this stops when the source leaves the header's own quote
 * depth, so nested Callouts form proper child intervals instead of being
 * flattened into their outer box. */
function calloutRangeFromHeader(
  doc: Text,
  lineNo: number,
  fences: FenceRange[]
): BlockRange | null {
  // Only a header that opens its blockquote is one. A "[!type]" row further
  // down the same quote — also after a quoted blank row ("> [!note] A\n>\n
  // > [!tip] B") — is text of the box above, as Obsidian draws it; that box
  // runs on through it.
  if (fenceAt(fences, lineNo) || !calloutHeaderAt(doc, lineNo)) {
    return null;
  }
  const depth = quoteDepth(doc.line(lineNo).text);
  if (depth === 0) return null;
  const outerIndent = indentWidth(doc.line(lineNo).text);
  let endLine = lineNo;
  for (let n = lineNo + 1; n <= doc.lines; n++) {
    const fence = fenceAt(fences, n);
    const rowDepth = fence?.quoteDepth ?? quoteDepth(doc.line(n).text);
    const rowIndent = fence
      ? indentWidth(doc.line(fence.startLine).text)
      : indentWidth(doc.line(n).text);
    if (rowDepth < depth || rowIndent !== outerIndent) break;
    endLine = n;
  }

  // A top-level Callout at this indentation may own CommonMark's unmarked
  // lazy paragraph tail. Nested intervals deliberately do not borrow the
  // outer container's tail.
  const quoteGroup = quoteContainerRange(doc, lineNo, fences);
  let shallowestMarkedDepth = Number.POSITIVE_INFINITY;
  if (quoteGroup) {
    for (let n = quoteGroup.startLine; n <= quoteGroup.endLine; n++) {
      const ownFence = fenceAt(fences, n);
      const markedDepth = ownFence?.quoteDepth ?? quoteDepth(doc.line(n).text);
      if (markedDepth > 0) {
        shallowestMarkedDepth = Math.min(shallowestMarkedDepth, markedDepth);
      }
    }
  }
  if (
    quoteGroup?.startLine === lineNo &&
    quoteDepth(doc.line(quoteGroup.startLine).text) === depth &&
    shallowestMarkedDepth === depth
  ) {
    endLine = Math.max(endLine, quoteGroup.endLine);
  }
  return { startLine: lineNo, endLine };
}

/**
 * Callout blocks whose quote lines intersect [fromLine, toLine]. When the
 * caret is inside a Callout, Live Preview swaps the rendered widget for
 * these source lines; the edit plugin re-paints the rendered box on them
 * so entering a Callout doesn't visually collapse it into bare source.
 */
function calloutEditBlocks(
  doc: Text,
  fromLine: number,
  toLine: number,
  fences: FenceRange[] = cachedFences(doc)
): CalloutEditBlock[] {
  const blocks: CalloutEditBlock[] = [];
  const first = Math.max(1, Math.min(fromLine, doc.lines));
  const last = Math.max(first, Math.min(toLine, doc.lines));
  const startGroup = quoteContainerRange(doc, first, fences);
  const endGroup = quoteContainerRange(doc, last, fences);
  const scanFrom = startGroup?.startLine ?? first;
  const scanTo = endGroup?.endLine ?? last;
  const seen = new Set<string>();

  for (let n = scanFrom; n <= scanTo; n++) {
    const fence = fenceAt(fences, n);
    if (fence) {
      n = fence.endLine;
      continue;
    }
    const header = calloutHeaderAt(doc, n);
    if (!header) continue;
    const range = calloutRangeFromHeader(doc, n, fences);
    if (!range || range.endLine < first || range.startLine > last) continue;
    const key = `${range.startLine}:${range.endLine}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const metaColor = calloutMetaColor(header.metadata);
    blocks.push({
      startLine: range.startLine,
      endLine: range.endLine,
      colorVar: metaColor
        ? `--nf-${metaColor}-rgb`
        : CALLOUT_COLOR_VARS[header.type] ?? "--callout-default",
    });
  }
  return blocks;
}

/**
 * The line span the visual-structure pass must analyse to decorate the
 * viewport correctly.
 *
 * Decorations are only ever emitted for visible lines, so analysing the
 * whole document cost O(document) on every keystroke, caret move and
 * scroll. The window is the visible span widened until both edges sit on a
 * structural boundary, because the membership sets built from it are also
 * consulted for a straddling fence's opening line and for the caption row
 * that may trail the last block:
 *
 *   - an edge inside a fence widens to that whole fence, so a code block
 *     scrolled half out of view still resolves its own header/footer;
 *   - an edge inside a quote container widens to the container, so a
 *     Callout entered from its middle is still recognised as one;
 *   - one trailing line covers a caption row owned by the last block.
 *
 * Gaps between `visibleRanges` (folded regions) are spanned rather than
 * walked separately: the result is a superset, which stays correct, and
 * the gaps are small in practice.
 */
function visualAnalysisWindow(
  doc: Text,
  ranges: readonly { from: number; to: number }[],
  fences: FenceRange[]
): { fromLine: number; toLine: number } | null {
  if (ranges.length === 0) return null;
  let fromLine = doc.lines;
  let toLine = 1;
  for (const range of ranges) {
    fromLine = Math.min(fromLine, doc.lineAt(range.from).number);
    toLine = Math.max(toLine, doc.lineAt(range.to).number);
  }
  const startFence = fenceAt(fences, fromLine);
  if (startFence) fromLine = Math.min(fromLine, startFence.startLine);
  // A viewport may begin on CommonMark's marker-less lazy continuation of
  // a quote paragraph. quoteContainerRange() cannot start from that row,
  // but getBlockRange() still resolves it to the owning quote/Callout.
  const startBlock = getBlockRange(doc, fromLine, fences);
  if (startBlock) fromLine = Math.min(fromLine, startBlock.startLine);
  const startContainer = quoteContainerRange(doc, fromLine, fences);
  if (startContainer) fromLine = Math.min(fromLine, startContainer.startLine);

  const endFence = fenceAt(fences, toLine);
  if (endFence) toLine = Math.max(toLine, endFence.endLine);
  const endBlock = getBlockRange(doc, toLine, fences);
  if (endBlock) toLine = Math.max(toLine, endBlock.endLine);
  const endContainer = quoteContainerRange(doc, toLine, fences);
  if (endContainer) toLine = Math.max(toLine, endContainer.endLine);

  return {
    fromLine: Math.max(1, fromLine),
    toLine: Math.min(doc.lines, toLine + 1),
  };
}

/** Whether a caret or either end of a selection sits strictly inside
 *  `from`…`to`. A toggle header shows its "[!nf-toggle]±" source only then:
 *  a caret at the title start, or a selection sweeping over the whole row,
 *  keeps the triangle, as a Callout header keeps its lead. */
function selectionEntersSpan(
  ranges: readonly { anchor: number; head: number }[],
  from: number,
  to: number
): boolean {
  return ranges.some(
    (range) =>
      (range.head > from && range.head < to) ||
      (range.anchor > from && range.anchor < to)
  );
}

/** The triangle that stands in for "[!nf-toggle]±" on a toggle's header,
 *  the caret's own row included, so a toggle looks like a toggle while it
 *  is edited (see `selectionEntersSpan` for the one exception). Clicking it
 *  folds, exactly like the rendered one. */
class ToggleMarkWidget extends WidgetType {
  constructor(readonly collapsed: boolean) {
    super();
  }

  eq(other: ToggleMarkWidget) {
    return other.collapsed === this.collapsed;
  }

  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement("span");
    el.className = "nf-toggle-mark" + (this.collapsed ? " is-collapsed" : "");
    setIcon(el, "chevron-down");
    return el;
  }

  ignoreEvent() {
    return false;
  }
}

type VisualStructureKind = "quote" | "callout" | "toggle";

/** Stable inline space standing in for structural quote markers. Keeping
 * the gap as a widget (rather than merely making `>` transparent) prevents
 * the text column and caret geometry from changing when Live Preview swaps
 * a rendered block for editable lines.
 *
 * A "toggle" gap is a toggle row's whole prefix. Its levels split into
 * quotes outside every box (`outerDepth`), Callout boxes around the toggle
 * (`calloutDepth`), toggles (`toggleDepth`, each one content inset) and a
 * plain quote inside the toggle (the rest). A header row passes the levels
 * BEFORE its own marker: the triangle widget after it is that toggle's
 * column. The width is written inline, so the text sits on the rendered
 * toggle's column whatever the stylesheet says about Callout prefixes. */
class VisualStructureGapWidget extends WidgetType {
  constructor(
    readonly kind: VisualStructureKind,
    readonly depth: number,
    /** Row inside a fenced block within an open Callout. Such a row must
     *  clear the Callout's content inset AND the code card's own text
     *  padding, because the rendered block indents its code by both. The gap
     *  is what actually positions the text — padding on the line does not,
     *  since the widget is the line's first inline box. */
    readonly insideCode = false,
    /** Number of actual Callout boxes in this prefix. Any remaining quote
     * levels use the narrower blockquote inset instead. */
    readonly calloutDepth = kind === "callout" ? 1 : 0,
    /** Quote levels OUTSIDE the outermost Callout. The rest are a plain
     * quote nested inside it, which the box indents like the rendered one
     * does. Left unset, every extra level counts as outer — the shape this
     * widget saw before nesting inside a Callout was distinguished. */
    readonly outerDepth: number | null = null,
    /** Toggle levels whose content inset this gap spends ("toggle" only). */
    readonly toggleDepth = 0
  ) {
    super();
  }

  eq(other: VisualStructureGapWidget) {
    return (
      other.kind === this.kind &&
      other.depth === this.depth &&
      other.insideCode === this.insideCode &&
      other.calloutDepth === this.calloutDepth &&
      other.outerDepth === this.outerDepth &&
      other.toggleDepth === this.toggleDepth
    );
  }

  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement("span");
    el.className =
      `nf-visual-prefix nf-${this.kind}-prefix` +
      (this.insideCode ? " is-code" : "");
    const toggle = this.kind === "toggle";
    // A toggle header at the top level stands for no level at all.
    const depth = toggle ? Math.max(0, this.depth) : Math.max(1, this.depth);
    const callouts = Math.max(0, Math.min(depth, this.calloutDepth));
    const outer = Math.max(
      0,
      Math.min(depth - callouts, this.outerDepth ?? depth - callouts)
    );
    const toggles = toggle
      ? Math.max(0, Math.min(depth - callouts - outer, this.toggleDepth))
      : 0;
    el.style.setProperty("--nf-prefix-depth", String(depth));
    el.style.setProperty("--nf-prefix-callout-depth", String(callouts));
    el.style.setProperty("--nf-prefix-outer-depth", String(outer));
    el.style.setProperty(
      "--nf-prefix-inner-depth",
      String(Math.max(0, depth - callouts - outer - toggles))
    );
    if (toggle) {
      el.style.setProperty("--nf-prefix-toggle-depth", String(toggles));
      // A quote level costs the shared quote inset, the same token the
      // stylesheet spends on every other quote column (16px under the
      // clean look), so the row does not jump when the caret enters.
      el.style.width =
        "calc(var(--nf-prefix-outer-depth,0) * var(--nf-quote-inset,0.7em)" +
        " + var(--nf-prefix-callout-depth,0) * var(--nf-co-inset,39px)" +
        " + var(--nf-prefix-toggle-depth,0) * var(--nf-toggle-content-inset,24px)" +
        " + var(--nf-prefix-inner-depth,0) * var(--nf-co-quote-step,26px)" +
        // A code row also clears the card's text padding, as a Callout's
        // .nf-callout-prefix.is-code does.
        (this.insideCode ? " + var(--nf-co-code-pad,16px)" : "") +
        ")";
    }
    el.setAttribute("aria-hidden", "true");
    return el;
  }
}

/** Notion-style Callout lead: the persisted `[!type]` token remains the
 * source of truth but is represented by its icon (and the default label
 * when the note has no custom title). `icon` is the header's own choice
 * (calloutIconFromMetadata): a Lucide name, or "emoji" — then the title's
 * first character is the icon and the lead draws none, so the emoji stays
 * where the rendered Callout shows it. */
class VisualCalloutLeadWidget extends WidgetType {
  constructor(
    readonly type: string,
    readonly showDefaultTitle: boolean,
    readonly quoteDepth = 1,
    readonly calloutDepth = 1,
    readonly icon: string | null = null
  ) {
    super();
  }

  eq(other: VisualCalloutLeadWidget) {
    return (
      other.type === this.type &&
      other.showDefaultTitle === this.showDefaultTitle &&
      other.quoteDepth === this.quoteDepth &&
      other.calloutDepth === this.calloutDepth &&
      other.icon === this.icon
    );
  }

  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement("span");
    el.className =
      "nf-visual-callout-lead" +
      (this.showDefaultTitle ? " has-default-title" : "") +
      (this.icon === "emoji" ? " is-emoji" : "");
    el.dataset.callout = this.type;
    const depth = Math.max(1, this.quoteDepth);
    const callouts = Math.max(1, Math.min(depth, this.calloutDepth));
    el.style.setProperty("--nf-prefix-depth", String(depth));
    el.style.setProperty("--nf-prefix-callout-depth", String(callouts));
    // A header row IS the Callout's own marker, so nothing quotes it from
    // the inside: every remaining level is outer.
    el.style.setProperty(
      "--nf-prefix-outer-depth",
      String(Math.max(0, depth - callouts))
    );
    el.style.setProperty("--nf-prefix-inner-depth", "0");

    if (this.icon !== "emoji") {
      const icon = el.createSpan({ cls: "callout-icon", attr: { "aria-hidden": "true" } });
      const entry = CALLOUT_TYPES.find((candidate: { type: string; icon: string }) => candidate.type === this.type);
      setIcon(icon, this.icon ?? entry?.icon ?? "message-square");
    }

    if (this.showDefaultTitle) {
      el.createSpan({
        cls: "nf-visual-callout-default-title",
        text: defaultCalloutTitle(this.type),
      });
    }
    return el;
  }

  ignoreEvent(event: Event) {
    return event.type !== "mousedown" && event.type !== "click";
  }
}

/** Compact language/fold control standing in for an opening code fence.
 * Language remains editable in Source mode; folding is persisted in the
 * portable caption row immediately after the block. */
class VisualCodeFenceWidget extends WidgetType {
  constructor(
    readonly plugin: OperationLikePlugin,
    readonly language: string,
    readonly startLine: number,
    readonly collapsed: boolean
  ) {
    super();
  }

  eq(other: VisualCodeFenceWidget) {
    return (
      other.language === this.language &&
      other.startLine === this.startLine &&
      other.collapsed === this.collapsed
    );
  }

  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement("span");
    el.className =
      "nf-visual-code-fence" + (this.collapsed ? " is-collapsed" : "");
    const fold = el.createEl("button", {
      cls: "nf-code-fold-toggle",
      attr: {
        type: "button",
        "aria-label": t(this.collapsed ? "Expand code block" : "Collapse code block"),
        "aria-expanded": String(!this.collapsed),
      },
    });
    setIcon(fold, "chevron-down");
    fold.addEventListener("mousedown", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
    });
    fold.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      const doc = view.state.doc;
      const fence = cachedFences(doc).find(
        (candidate: FenceRange) => candidate.startLine === this.startLine
      );
      if (!fence) return;
      const current = codeCaptionMeta(doc, fence);
      codeFoldClick(view, fence.startLine, current?.caption ?? "", !this.collapsed);
    });
    const icon = el.createSpan({ cls: "nf-visual-code-icon" });
    setIcon(icon, "code-2");
    // The chip stands in for the whole "```lang" token, so the language is
    // not otherwise reachable in Live Preview: the label has to BE the
    // control that changes it.
    const label = el.createEl("button", {
      cls: "nf-visual-code-language",
      text: languageLabel(this.language) || t("Code"),
      attr: { type: "button", "aria-label": t("Change language") },
    });
    label.addEventListener("mousedown", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
    });
    label.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      openCodeLanguageMenu(this.plugin, view, this.startLine);
    });
    // Reading view gets Obsidian's own copy button; Live Preview never did,
    // so the only way to lift code out of a note being edited was to select
    // it by hand — across rows whose quote markers are hidden widgets.
    const copy = el.createEl("button", {
      cls: "nf-code-copy",
      attr: { type: "button", "aria-label": t("Copy code") },
    });
    setIcon(copy, "copy");
    copy.addEventListener("mousedown", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
    });
    copy.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      const fence = cachedFences(view.state.doc).find(
        (candidate: FenceRange) => candidate.startLine === this.startLine
      );
      if (!fence) return;
      navigator.clipboard
        .writeText(fenceBodyText(view.state.doc, fence))
        .then(() => {
          // The chip is a widget: it is rebuilt on the next update, so the
          // acknowledgement rides on the element only until then.
          copy.classList.add("is-copied");
          setIcon(copy, "check");
          new Notice(t("Code copied."));
        })
        .catch(() => new Notice(t("Could not write to the clipboard.")));
    });
    return el;
  }

  ignoreEvent() {
    return false;
  }
}

/** Retype a fence's language, leaving the rest of its info string alone. */
function setFenceLanguage(view: EditorView, startLine: number, language: string) {
  const plan = fenceLanguagePlan(view.state.doc, startLine, language);
  if (!plan) return;
  view.dispatch({ changes: plan, userEvent: "input.code-language" });
}

/** The chip's language picker: a searchable prompt that reads aliases (a
 *  "js" fence has JavaScript checked, and picking it leaves "js" alone),
 *  with "No language" and, for anything unlisted, "Other language…". */
function openCodeLanguageMenu(plugin: OperationLikePlugin, view: EditorView, startLine: number) {
  const current = fenceLanguageSpan(view.state.doc, startLine)?.language ?? "";
  openLanguagePicker(
    plugin.app,
    current,
    (token: string) => setFenceLanguage(view, startLine, token),
    () =>
      new TextPromptModal(plugin.app, {
        title: t("Code block language"),
        placeholder: t("For example: kotlin"),
        initial: current,
        onSave: (value: string) => setFenceLanguage(view, startLine, value.trim()),
      }).open()
  );
}

class VisualCodeFenceEndWidget extends WidgetType {
  eq(other: VisualCodeFenceEndWidget) {
    return other instanceof VisualCodeFenceEndWidget;
  }

  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement("span");
    el.className = "nf-visual-code-fence-end";
    el.setAttribute("aria-hidden", "true");
    return el;
  }
}

/** How many characters into a rendered caption a click landed. The widget
 * shows the caption's own text, so an offset inside its text node is the
 * same offset in the document — as long as the source is not entity
 * encoded, which the caller checks. */
function captionClickOffset(node: HTMLElement, evt: MouseEvent): number {
  // Typed structurally: `Range` in this file is CodeMirror's generic one.
  const owner = node.ownerDocument as Document & {
    caretRangeFromPoint?(
      x: number,
      y: number
    ): { startContainer: Node; startOffset: number } | null;
  };
  const text = node.firstChild;
  const range = owner.caretRangeFromPoint?.(evt.clientX, evt.clientY);
  if (!range || !text || range.startContainer !== text) {
    return node.textContent?.length ?? 0;
  }
  return range.startOffset;
}

/** A caption at rest: the row as the reader sees it. The caret is not on
 * it, so nothing is being edited, and the whole row is one widget — which
 * is also what keeps Obsidian's own inline-HTML embed off a row that is
 * nothing but HTML. Clicking hands the row back to the editor with the
 * caret where the click landed; from there the text is edited in place. */
class VisualBlockCaptionWidget extends WidgetType {
  constructor(
    readonly kind: BlockCaptionKind,
    readonly ownerLine: number,
    readonly caption: string,
    readonly collapsed = false,
    readonly language = "",
    readonly visualKind: BlockCaptionKind = kind
  ) {
    super();
  }

  eq(other: VisualBlockCaptionWidget) {
    return (
      other.kind === this.kind &&
      other.ownerLine === this.ownerLine &&
      other.caption === this.caption &&
      other.collapsed === this.collapsed &&
      other.language === this.language &&
      other.visualKind === this.visualKind
    );
  }

  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement("span");
    const folded = this.kind === "code" && this.visualKind === "code" && this.collapsed;
    el.className =
      `nf-block-caption nf-${this.visualKind}-caption` +
      (folded ? " is-code-collapsed" : "");
    if (folded) {
      const fold = el.createEl("button", {
        cls: "nf-code-fold-toggle",
        attr: {
          type: "button",
          "aria-label": t("Expand code block"),
          "aria-expanded": "false",
        },
      });
      setIcon(fold, "chevron-right");
      fold.addEventListener("mousedown", (evt) => {
        evt.preventDefault();
        evt.stopPropagation();
      });
      fold.addEventListener("click", (evt) => {
        evt.preventDefault();
        evt.stopPropagation();
        codeFoldClick(view, this.ownerLine, this.caption, false);
      });
      const icon = el.createSpan({ cls: "nf-visual-code-icon" });
      setIcon(icon, "code-2");
      el.createSpan({
        cls: "nf-visual-code-language",
        text: languageLabel(this.language) || t("Code"),
      });
    }
    const text = el.createSpan({ cls: "nf-caption-text" });
    text.setAttribute("title", t("Edit caption"));
    text.textContent = this.caption || t("Add caption");
    if (!this.caption) text.classList.add("is-empty");
    text.addEventListener("mousedown", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      editBlockCaption(
        view,
        this.kind,
        this.ownerLine,
        this.caption ? captionClickOffset(text, evt) : 0
      );
    });
    return el;
  }

  ignoreEvent() {
    return false;
  }
}

/** The chrome a FOLDED code block shows on its caption row: the arrow that
 * unfolds it, the code icon, and the language. It stands in for the row's
 * opening tag, so the caption text right after it stays editable — the row
 * is both the block's stand-in and its label. */
class VisualCaptionLeadWidget extends WidgetType {
  constructor(
    readonly ownerLine: number,
    readonly caption: string,
    readonly language = ""
  ) {
    super();
  }

  eq(other: VisualCaptionLeadWidget) {
    return (
      other.ownerLine === this.ownerLine &&
      other.caption === this.caption &&
      other.language === this.language
    );
  }

  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement("span");
    el.className = "nf-caption-lead";
    const fold = el.createEl("button", {
      cls: "nf-code-fold-toggle",
      attr: {
        type: "button",
        "aria-label": t("Expand code block"),
        "aria-expanded": "false",
      },
    });
    setIcon(fold, "chevron-right");
    fold.addEventListener("mousedown", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
    });
    fold.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      codeFoldClick(view, this.ownerLine, this.caption, false);
    });
    const icon = el.createSpan({ cls: "nf-visual-code-icon" });
    setIcon(icon, "code-2");
    el.createSpan({
      cls: "nf-visual-code-language",
      text: languageLabel(this.language) || t("Code"),
    });
    return el;
  }

  ignoreEvent() {
    return false;
  }
}

/** A selection range reduced to the line numbers it spans. */
interface SelectionLineSpan {
  first: number;
  last: number;
}

/** Resolve each selection range to line numbers once per pass. The visual
 * pass asks "does the selection touch this block?" for every Callout and
 * fence it considers, and doc.lineAt() is a tree descent — recomputing it
 * per question made the answer cost scale with the number of blocks. */
function selectionLineSpans(
  doc: Text,
  ranges: readonly { from: number; to: number }[]
): SelectionLineSpan[] {
  return ranges.map((range) => {
    // CodeMirror ranges are half-open. A selection ending exactly at the
    // next row's `from` does not touch that row; treating `to` as inclusive
    // made selecting the paragraph above a Callout expand the Callout too.
    const lastPos = range.to > range.from ? range.to - 1 : range.to;
    return {
      first: doc.lineAt(range.from).number,
      last: doc.lineAt(Math.max(range.from, lastPos)).number,
    };
  });
}

function selectionTouchesLines(
  spans: readonly SelectionLineSpan[],
  startLine: number,
  endLine: number
): boolean {
  return spans.some((span) => span.first <= endLine && span.last >= startLine);
}

/** Character range occupied by a fence's structural opener/closer. Literal
 * list indentation stays outside the range so nested blocks retain their
 * exact text column. */
function fenceVisualTokenRange(
  doc: Text,
  fence: FenceRange,
  closing: boolean
): { from: number; to: number; language: string } | null {
  const line = doc.line(closing ? fence.endLine : fence.startLine);
  if (closing && !fence.closed) return null;
  const parts = fenceLineParts(line.text);
  if (!parts) return null;
  // A list marker belongs to its item, not to the fence: leaving it outside
  // the token keeps the bullet drawn and the block in its content column.
  // Quote markers are the opposite — the structural gap widget already
  // stands in for them, so the token starts before them.
  const ch = parts.outerListMarker
    ? parts.ws.length + parts.outerListMarker.length
    : parts.listMarker
      ? parts.ws.length +
        parts.quotePrefix.length +
        parts.innerWs.length +
        parts.listMarker.length
      : parts.ws.length;
  return {
    from: line.from + ch,
    to: line.to,
    language: closing ? "" : parts.info.trim(),
  };
}

/** The languages the code chip's picker lists (src/core/code-languages.ts),
 *  kept under this name for the bundle's consumers. */
const CODE_LANGUAGES: { id: string; label: string }[] = deps.CODE_LANGUAGE_LIST.map(({ id, label }: { id: string; label: string }) => ({ id, label }));

/**
 * The language token on a fence's opening line: the FIRST word of the info
 * string, which is the part Obsidian highlights by.
 *
 * `only` records whether that word is the whole info string — a fence
 * written as "```js title=x" keeps everything after the language when the
 * language is replaced, and gives up its padding only when there is
 * nothing else to hold.
 */
function fenceLanguageSpan(
  doc: Text,
  startLine: number
): { from: number; to: number; infoFrom: number; language: string; only: boolean } | null {
  if (startLine < 1 || startLine > doc.lines) return null;
  const line = doc.line(startLine);
  const parts = fenceLineParts(line.text);
  if (!parts) return null;
  const infoFrom = line.to - parts.info.length;
  const trimmed = parts.info.trimStart();
  const language = trimmed.split(/\s+/, 1)[0] ?? "";
  const from = infoFrom + (parts.info.length - trimmed.length);
  return {
    from,
    to: from + language.length,
    infoFrom,
    language,
    only: trimmed.length === language.length,
  };
}

/** The edit that retypes a fence's language, or null when it already reads
 *  that way. An empty `language` clears it. */
function fenceLanguagePlan(
  doc: Text,
  startLine: number,
  language: string
): { from: number; to: number; insert: string } | null {
  const span = fenceLanguageSpan(doc, startLine);
  if (!span || span.language === language) return null;
  // With nothing else in the info string, the whole of it is replaced, so
  // clearing a language cannot leave "``` " behind and setting one on a
  // fence written "```  " cannot push it away from the marker.
  const from = span.only || !span.language ? span.infoFrom : span.from;
  const to = span.only ? doc.line(startLine).to : span.to;
  return { from, to, insert: language };
}

/**
 * Where a RENDERED Callout puts its own content, in px relative to the
 * Callout box. Every value is theme-defined — Obsidian's default moves the
 * padding off `.callout` and onto its title/content children, and snippets
 * move it again — so these cannot be computed, only measured.
 *
 * Edit mode previously hardcoded them (a 22px prefix gap, blockquote-derived
 * card insets), which is why opening a Callout shifted its body 15px left
 * and let a nested code block span the full editor width.
 */
interface CalloutMetrics {
  /** Body text column. Drives the prefix gap AND the code card's leading
   *  edge, which a rendered Callout puts on that same column. */
  contentInset: number;
  /** Nested code card's inset from the Callout's trailing edge. */
  codeEnd: number;
  /** The card's own text padding, so code lands in the same column. */
  codePad: number;
  /** Space a rendered Callout leaves above/below a nested code block. */
  codeGap: number;
  /** The Callout's own air above its first row and below its last one. Kept
   *  free of the first/last child's own margin so it composes with the
   *  per-block gaps (codeGap) exactly the way the rendered box stacks them. */
  topAir: number;
  bottomAir: number;
}

/** Plausible px inset; rejects a mid-layout or collapsed measurement. */
function saneInset(value: number, max = 200): boolean {
  return Number.isFinite(value) && value >= 0 && value <= max;
}

/**
 * Measure the geometry off a Callout that Obsidian has actually rendered in
 * this editor.
 *
 * Measuring the real thing rather than a synthetic probe means the numbers
 * come from whatever the theme, snippets and font settings really produce,
 * with no second element to keep in sync and nothing inserted into
 * CodeMirror's managed DOM. A rendered Callout is available exactly when it
 * is needed: every Callout in the note is rendered until the caret enters
 * one, and the others stay rendered while it is open. Results are merged
 * into the previous measurement, so a note whose only Callout is currently
 * open keeps the column it was last seen with.
 */
function measureCalloutMetrics(
  view: EditorView,
  previous: CalloutMetrics | null
): CalloutMetrics | null {
  // The plugin's own structural Callouts (column scaffolding, toggles) are
  // deliberately styled with different padding, so measuring one would
  // publish the wrong column for ordinary Callouts.
  const structural = new Set<string>([COLS_TYPE, COL_TYPE, TOGGLE_TYPE]);
  // Only Obsidian's own top-level Callout widgets are probed: a `.callout`
  // deeper in the tree belongs to an embed or a transclusion whose padding
  // is not the column edit mode reproduces, and scoping the query keeps the
  // measure phase from walking every rendered subtree. The unscoped query
  // remains for editors whose widget wrapper differs (test doubles).
  const root = view.contentDOM;
  const rendered = root.querySelectorAll<HTMLElement>(
    ":scope > .cm-embed-block.cm-callout .callout"
  );
  const callouts = Array.from(
    rendered.length > 0
      ? rendered
      : root.querySelectorAll<HTMLElement>(".callout")
  ).filter(
    (el) =>
      !structural.has(el.dataset.callout ?? "") &&
      el.getBoundingClientRect().width > 0
  );
  if (callouts.length === 0) return null;

  const next: CalloutMetrics = previous
    ? { ...previous }
    : {
        // Matches the polished Callout CSS before a rendered probe is
        // available (38px content padding + 1px border, 14px + border at
        // the trailing edge, and the card's 16px text padding).
        contentInset: 39,
        codeEnd: 15,
        codePad: 16,
        codeGap: 17,
        topAir: 11,
        bottomAir: 13,
      };
  let learned = false;

  // Prefer the content box's own logical padding: unlike a paragraph probe,
  // it also exists in list-only, table-only and code-only Callouts. Fall back
  // to a paragraph rect for older themes/test doubles that do not expose
  // logical padding through getComputedStyle().
  for (const callout of callouts) {
    const boxRect = callout.getBoundingClientRect();
    const content = callout.querySelector<HTMLElement>(
      ":scope > .callout-content"
    );
    const contentRect = content?.getBoundingClientRect();
    const contentStyle = content ? getComputedStyle(content) : null;
    const padStart = Number.parseFloat(
      contentStyle?.paddingInlineStart ?? contentStyle?.paddingLeft ?? ""
    );
    const padEnd = Number.parseFloat(
      contentStyle?.paddingInlineEnd ?? contentStyle?.paddingRight ?? ""
    );
    const para = callout.querySelector<HTMLElement>(".callout-content p");
    const inset =
      contentRect && Number.isFinite(padStart)
        ? contentRect.left - boxRect.left + padStart
        : para
          ? para.getBoundingClientRect().left - boxRect.left
          : Number.NaN;
    if (saneInset(inset)) {
      next.contentInset = inset;
      learned = true;
    }
    if (contentRect && Number.isFinite(padEnd)) {
      const end = boxRect.right - contentRect.right + padEnd;
      if (saneInset(end)) {
        // The rendered code card and ordinary content share this trailing
        // column in the polished Callout layout.
        next.codeEnd = end;
        learned = true;
      }
    }
    if (saneInset(inset)) break;
  }

  const body = callouts[0];
  const bodyRect = body.getBoundingClientRect();

  // Vertical air, measured the same way and for the same reason as the
  // horizontal insets: Obsidian's default puts 12px on `.callout` while edit
  // mode long assumed 8px, so an opened Callout sat visibly tighter than the
  // box it replaced. Themes move this padding onto the title/content children,
  // so read it off the rows rather than off `.callout`'s own style.
  const title = body.querySelector<HTMLElement>(":scope > .callout-title");
  const content = body.querySelector<HTMLElement>(":scope > .callout-content");
  // The first/last child's own margin is deliberately excluded: it belongs to
  // that block, not to the Callout, and edit mode adds it back per block (a
  // fence contributes codeGap). Keeping the two separate is what lets the
  // rendered stack — padding + block margin — be reproduced instead of
  // double-counted.
  const outerMargin = (el: HTMLElement, side: "Top" | "Bottom") => {
    const raw = Number.parseFloat(getComputedStyle(el)[`margin${side}`]);
    return Number.isFinite(raw) ? Math.max(0, raw) : 0;
  };
  const firstRow = title ?? (content?.firstElementChild as HTMLElement | null);
  if (firstRow) {
    const paddingTop = Number.parseFloat(getComputedStyle(firstRow).paddingTop);
    const air =
      firstRow.getBoundingClientRect().top -
      bodyRect.top -
      outerMargin(firstRow, "Top") +
      (Number.isFinite(paddingTop) ? paddingTop : 0);
    if (saneInset(air, 60)) {
      next.topAir = air;
      learned = true;
    }
  }
  // A collapsed Callout has no content element; the previous measurement then
  // stands, which is the same merge rule the insets use.
  const lastRow = content?.lastElementChild as HTMLElement | null;
  if (lastRow) {
    const air =
      bodyRect.bottom -
      lastRow.getBoundingClientRect().bottom -
      outerMargin(lastRow, "Bottom");
    if (saneInset(air, 60)) {
      next.bottomAir = air;
      learned = true;
    }
  }

  // Code geometry needs a Callout that actually contains a fenced block.
  for (const callout of callouts) {
    const pre = callout.querySelector<HTMLElement>("pre");
    const code = pre?.querySelector<HTMLElement>("code");
    if (!pre || !code) continue;
    const boxRect = callout.getBoundingClientRect();
    const preRect = pre.getBoundingClientRect();
    if (preRect.width <= 0) continue;
    // `start` is measured only to reject a block that is not laid out where
    // a rendered Callout would put it; the card's own leading edge comes
    // from contentInset, which the two states already agree on.
    const start = preRect.left - boxRect.left;
    const end = boxRect.right - preRect.right;
    const pad = code.getBoundingClientRect().left - preRect.left;
    const gap = Number.parseFloat(getComputedStyle(pre).marginTop);
    if (!saneInset(start) || !saneInset(end) || !saneInset(pad)) continue;
    next.codeEnd = end;
    next.codePad = pad;
    // A theme may pull the block up with a negative margin; clamp rather
    // than reject, since the insets above are still good.
    next.codeGap = Number.isFinite(gap) ? Math.max(0, gap) : 0;
    learned = true;
    break;
  }

  return learned ? next : null;
}

/** Two measurements that would publish the same column: every field lands
 *  within half a pixel, which is below anything the CSS can show. */
function sameMetrics(
  a: CalloutMetrics | null,
  b: CalloutMetrics | null
): boolean {
  if (!a || !b) return a === b;
  const keys: Array<keyof CalloutMetrics> = [
    "contentInset",
    "codeEnd",
    "codePad",
    "codeGap",
    "topAir",
    "bottomAir",
  ];
  return keys.every((key) => Math.abs(a[key] - b[key]) <= 0.5);
}

/** Publish the measured geometry as CSS variables the edit-mode rules read.
 *  Written on contentDOM so every row inherits one consistent column. */
function applyCalloutMetrics(view: EditorView, metrics: CalloutMetrics) {
  const style = view.contentDOM.style;
  style.setProperty("--nf-co-inset", `${metrics.contentInset}px`);
  style.setProperty("--nf-co-code-end", `${metrics.codeEnd}px`);
  style.setProperty("--nf-co-code-pad", `${metrics.codePad}px`);
  style.setProperty("--nf-co-code-gap", `${metrics.codeGap}px`);
  style.setProperty("--nf-co-top", `${metrics.topAir}px`);
  style.setProperty("--nf-co-bottom", `${metrics.bottomAir}px`);
}

/** Line decorations that keep an expanded (source-mode) Callout looking
 *  like its rendered box: type-colored background, rounded first/last
 *  rows, and a colored title line. Structural markers are replaced with
 *  stable visual tokens so entering the block never reveals Markdown. */
/** Exported for tests: the decoration pass is the whole of what a block
 *  looks like while it is being edited, and the ranges it produces have to
 *  be checkable without an Obsidian window. */
/** The concealed head of a Callout or toggle body row: from the line start
 *  to the end of its "> " markers, where the row's text begins. A code row
 *  of a fence nested in a list item or a quote has one too: its markers and
 *  the item's indentation, up to fenceRowTextStart. */
interface HiddenPrefixZone {
  from: number;
  to: number;
}

/** A row drawn entirely as a widget — a code block's opener, shown as its
 *  language chip — which a caret steps over: `before` is where a move back
 *  lands (the end of the row above), `after` where a move forward lands
 *  (the text start of the first code row). */
interface HiddenRowSkip {
  from: number;
  to: number;
  before: number | null;
  after: number | null;
}

/**
 * Where the text of `fence`'s code row `text` begins: past its quote
 * markers and the indentation that puts the block in a list item (the
 * fence's own content column), but never into the code's own indentation.
 * A caret left in front of a list item's column would, at the first
 * keystroke, pull the row out of the item and cut the block in two.
 */
function fenceRowTextStart(text: string, fence: FenceRange): number {
  const row = splitQuoteMarkers(text, fence.quoteDepth);
  const column = splitQuoteMarkers(fence.bodyPrefix, fence.quoteDepth).rest.length;
  const indent = row.rest.match(RE_LEADING_WS)?.[0].length ?? 0;
  return row.prefix.length + Math.min(indent, column);
}

/** Where a caret carried forward over `fence`'s opener chip lands: the
 *  text start of its first code row, or, for a block with no code rows,
 *  the text start of the row after its closer. Null when there is none
 *  (an empty block ending the document). */
function codeOpenerAfter(doc: Text, fence: FenceRange): number | null {
  const bodyRows = fence.closed
    ? fence.endLine - fence.startLine - 1
    : fence.endLine - fence.startLine;
  if (bodyRows > 0) {
    const next = doc.line(fence.startLine + 1);
    return next.from + fenceRowTextStart(next.text, fence);
  }
  if (fence.endLine >= doc.lines) return null;
  const next = doc.line(fence.endLine + 1);
  return next.from + (quoteMarkerPrefix(next.text)?.length ?? 0);
}

/** Each editor state's hidden zones and skipped rows, for the selection
 *  filter, which is handed states rather than views. Written by the
 *  Callout edit plugin on every update, so a lookup by a transaction's
 *  start state finds what that state was drawn with. */
const hiddenPrefixZones = new WeakMap<
  EditorState,
  { zones: readonly HiddenPrefixZone[]; skips: readonly HiddenRowSkip[] }
>();

/**
 * Carry every head that landed on a skipped row (a code block's opener
 * chip) on past it, in the direction it was moving: forward to the first
 * code row's text, back to the end of the row above. The opener's source
 * sits behind the chip, so a caret resting there looks like it is before
 * the code — and the first character typed goes in front of the ``` and
 * turns the rest of the note into code. Null when no head moved.
 *
 * `placed`: the selection was set by code (Editor.setCursor after a slash
 * snippet, a block operation parking the caret), not moved by a person.
 * Such a placement has no direction to read — taking it for a move back
 * would send a caret meant for the code to the row above, and the code
 * typed next would land there — so a placed caret always goes forward into
 * the block. A placed range is an operation's span and is left as it is.
 *
 * A forward range whose head stops exactly at the opener's line start
 * (a triple-click on the row above, a drag or Shift+click to the row's
 * left edge) ends at the line break before the opener and holds none of
 * it: with its anchor at a line start it covers whole rows and stays as it
 * is; from a mid-line anchor its head goes back to the end of the row
 * above. Carried past the chip, a Backspace would take the ``` with it and
 * turn the rest of the note into code. `doc` (the selection's document)
 * enables that rule.
 */
function stepOverHiddenRows(
  before: EditorSelection,
  after: EditorSelection,
  skips: readonly HiddenRowSkip[],
  placed = false,
  doc?: Text
): EditorSelection | null {
  if (skips.length === 0) return null;
  let moved = false;
  const ranges = after.ranges.map((range, index) => {
    if (placed && !range.empty) return range;
    const skip = skips.find((row) => range.head >= row.from && range.head <= row.to);
    if (!skip) return range;
    if (doc && !range.empty && range.anchor < range.head && range.head === skip.from) {
      if (doc.lineAt(range.anchor).from === range.anchor) return range;
      if (skip.before != null) {
        moved = true;
        return EditorSelection.range(range.anchor, skip.before, range.goalColumn);
      }
    }
    const old = (before.ranges[index] ?? before.main).head;
    const back = !placed && range.head < old;
    const target = back ? skip.before ?? skip.after : skip.after ?? skip.before;
    if (target == null || target === range.head) return range;
    moved = true;
    return range.empty
      ? EditorSelection.cursor(target, back ? -1 : 1, undefined, range.goalColumn)
      : EditorSelection.range(range.anchor, target, range.goalColumn);
  });
  return moved ? EditorSelection.create(ranges, after.mainIndex) : null;
}

/**
 * The Callout edit plugin's selection filter (exported for tests): keeps
 * heads off the rows and markers the state was drawn without. A selection
 * that comes with a doc change (typing, a snippet written with its caret)
 * is left to the change. Only a "select" event (keys, pointer, search,
 * undo) is a move with a direction; any other selection was placed by code
 * (see `stepOverHiddenRows`).
 */
function hiddenRowsSelectionFilter(
  tr: Transaction
): TransactionSpec | readonly TransactionSpec[] {
  if (!tr.selection || tr.docChanged) return tr;
  if (tr.isUserEvent("input.type.compose")) return tr;
  const hidden = hiddenPrefixZones.get(tr.startState);
  if (!hidden) return tr;
  // No doc change: the start state's document is the selection's.
  const doc = tr.startState.doc;
  const stepped = stepOverHiddenRows(
    tr.startState.selection,
    tr.selection,
    hidden.skips,
    !tr.isUserEvent("select"),
    doc
  );
  const selection = stepped ?? tr.selection;
  const snapped = snapOutOfHiddenPrefix(selection, hidden.zones, doc);
  const next = snapped ?? stepped;
  return next ? [tr, { selection: next, sequential: true }] : tr;
}

/** The zone holding `pos` (from ≤ pos < to), or null. Zones are sorted
 *  and one per row, so they never overlap. */
function hiddenZoneAt(
  zones: readonly HiddenPrefixZone[],
  pos: number
): HiddenPrefixZone | null {
  let lo = 0;
  let hi = zones.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const zone = zones[mid];
    if (pos < zone.from) hi = mid - 1;
    else if (pos >= zone.to) lo = mid + 1;
    else return zone;
  }
  return null;
}

/**
 * Keep the caret out of a Callout or toggle body row's hidden "> ".
 *
 * The markers are drawn as one gap, so every position in front of the
 * text looks like the start of the text — but typing there lands before
 * or between the markers ("x> ", ">x") and breaks the row out of its box.
 * A head that falls into the zone (a click on the row's left edge, Home,
 * a vertical move, ArrowRight from the row above) goes to the zone's end,
 * where the text starts. Only heads move, so a range keeps its anchor.
 * A forward range from a line start that ends at the zone's start (a
 * triple-click on the row above, or a drag over whole rows) covers whole
 * rows up to this row's line break, and is left as it is: pulled into the
 * zone it would take this row's markers with it, and a Backspace would
 * then drop the row out of its box. `doc` enables that rule. Null when no
 * head needed moving.
 */
function snapOutOfHiddenPrefix(
  selection: EditorSelection,
  zones: readonly HiddenPrefixZone[],
  doc?: Text
): EditorSelection | null {
  if (zones.length === 0) return null;
  let moved = false;
  const ranges = selection.ranges.map((range) => {
    const zone = hiddenZoneAt(zones, range.head);
    if (!zone) return range;
    if (
      doc &&
      !range.empty &&
      range.anchor < range.head &&
      range.head === zone.from &&
      doc.lineAt(range.anchor).from === range.anchor
    ) return range;
    moved = true;
    return range.empty
      ? EditorSelection.cursor(zone.to, 1, range.bidiLevel ?? undefined, range.goalColumn)
      : EditorSelection.range(range.anchor, zone.to, range.goalColumn);
  });
  return moved ? EditorSelection.create(ranges, selection.mainIndex) : null;
}

/**
 * Where a leftward step from `head` goes when `head` is a body row's text
 * start: the end of the row above, as it would from any other line start.
 * The hidden markers in between are no stop — the snap would put the
 * caret straight back, and the key would look dead. Null anywhere else.
 */
function hiddenPrefixLeftTarget(
  doc: Text,
  head: number,
  zones: readonly HiddenPrefixZone[]
): number | null {
  if (head <= 0) return null;
  const zone = hiddenZoneAt(zones, head - 1);
  if (!zone || zone.to !== head) return null;
  const line = doc.lineAt(head);
  if (line.number <= 1 || zone.from !== line.from) return null;
  return doc.line(line.number - 1).to;
}

function makeCalloutEditPlugin(plugin: CalloutEditHost) {
  return ViewPlugin.fromClass(
    class CalloutEditView {
      decorations: DecorationSet;
      /** Header replacements are structural atoms: arrows and pointer
       * placement must land on the visible title side, never inside the
       * hidden `> [!type] ` source token. Body rows' gap widgets join
       * them, so a caret steps over a row's hidden "> " in one move. */
      hidden: DecorationSet = Decoration.none;
      /** Body rows' concealed heads (see `snapOutOfHiddenPrefix`). */
      zones: readonly HiddenPrefixZone[] = [];
      /** Code openers drawn as their chip (see `stepOverHiddenRows`). */
      skips: readonly HiddenRowSkip[] = [];
      /** Geometry last written to contentDOM's CSS variables. A remeasure
       * that lands within 0.5px of it (sameMetrics) is dropped before the
       * write, so a settled editor publishes nothing new. Null until a
       * rendered Callout has been probed. */
      private metrics: CalloutMetrics | null = null;

      constructor(view: EditorView) {
        this.decorations = guard(
          "callout editing",
          () => Decoration.none,
          () => this.build(view)
        );
        hiddenPrefixZones.set(view.state, { zones: this.zones, skips: this.skips });
        this.syncMetrics(view);
      }

      update(update: ViewUpdate) {
        // The toggle triangle stands down on the row holding the caret,
        // so a plain cursor move has to rebuild too.
        if (update.docChanged || update.viewportChanged || update.selectionSet) {
          this.decorations = guard(
            "callout editing",
            () => this.decorations.map(update.changes),
            () => this.build(update.view)
          );
        }
        hiddenPrefixZones.set(update.state, { zones: this.zones, skips: this.skips });
        // When CodeMirror is about to rewrite contentDOM's style attribute
        // (a tab-size change or new content attributes assign cssText),
        // every published `--nf-co-*` variable goes with it. That rewrite
        // happens after this update() runs, so the inline style cannot be
        // checked here; the facet identities can, and dropping the shadow
        // copy is what queues a re-publish. Facets keep identity while
        // unchanged, so this is a cheap comparison and no DOM read.
        const attrsRewritten =
          update.state.tabSize !== update.startState.tabSize ||
          update.state.facet(EditorView.contentAttributes) !==
            update.startState.facet(EditorView.contentAttributes);
        if (attrsRewritten) this.metrics = null;
        // A rendered Callout can appear or disappear on any of these, and
        // the insets change when the pane resizes. A caret move alone
        // cannot change the numbers a rendered Callout produces, so it
        // schedules nothing: the measurement runs in CodeMirror's measure
        // phase, never as a forced layout inside update().
        if (
          update.geometryChanged ||
          update.docChanged ||
          update.viewportChanged ||
          !this.metrics
        ) {
          this.syncMetrics(update.view);
        }
      }

      /** Probe a rendered Callout in the next measure phase. Keyed on the
       * plugin so back-to-back requests coalesce into one read, and the
       * write is skipped when the numbers already match what is published. */
      syncMetrics(view: EditorView) {
        if (!plugin.settings.calloutEditing || !isLivePreviewEditor(view)) return;
        view.requestMeasure<CalloutMetrics | null>({
          key: this,
          read: (v) => measureCalloutMetrics(v, this.metrics),
          write: (next, v) => {
            if (!next) return;
            // The shadow copy alone cannot tell whether the variables are
            // still on the element: compare against the live inline style
            // too (reading the style attribute forces no layout), so a
            // wiped contentDOM is republished even when the numbers match.
            const published =
              v.contentDOM.style.getPropertyValue("--nf-co-inset") !== "";
            if (published && sameMetrics(next, this.metrics)) return;
            this.metrics = next;
            applyCalloutMetrics(v, next);
          },
        });
      }

      build(view: EditorView): DecorationSet {
        this.hidden = Decoration.none;
        this.zones = [];
        this.skips = [];
        if (
          (!plugin.settings.calloutEditing &&
            !plugin.settings.codeBlockEditing) ||
          !isLivePreviewEditor(view)
        ) {
          return Decoration.none;
        }
        const doc = view.state.doc;
        const fences = cachedFences(doc);
        const window = visualAnalysisWindow(doc, view.visibleRanges, fences);
        if (!window) return Decoration.none;
        const selections = selectionLineSpans(doc, view.state.selection.ranges);
        // Rows holding a bare caret (no selected text). A sweep across the
        // block is deliberately excluded: revealing rows mid-drag would
        // reflow the very block being selected.
        const bareCaretLines = new Set<number>();
        for (const range of view.state.selection.ranges) {
          if (!range.empty) continue;
          const lineNo = doc.lineAt(range.head).number;
          if (lineNo >= window.fromLine && lineNo <= window.toLine) {
            bareCaretLines.add(lineNo);
          }
        }
        // Scoped to the analysis window, not the document: this runs on
        // every keystroke and caret move, so it must cost viewport-size.
        const allCallouts = plugin.settings.calloutEditing
          ? calloutEditBlocks(doc, window.fromLine, window.toLine, fences)
          : [];
        const calloutLines = new Set<number>();
        for (const block of allCallouts) {
          for (let n = block.startLine; n <= block.endLine; n++) {
            calloutLines.add(n);
          }
        }
        const activeCallouts = allCallouts.filter(
          (block) => {
            const type = parseCalloutHeader(
              doc.line(block.startLine).text
            )?.type;
            return (
              type !== COLS_TYPE &&
              type !== COL_TYPE &&
              selectionTouchesLines(
                selections,
                block.startLine,
                block.endLine
              )
            );
          }
        );
        // A Callout or toggle nested in a plain quote ("> quote" over
        // "> > [!note]", or a quote that opens with "> > [!note]") gets no
        // widget from Obsidian in Live Preview, at rest either. Its rows
        // would show Obsidian's raw quote formatting until the caret
        // arrived, and then everything would move; so such a block is drawn
        // open whatever the caret does. A top-level Callout, and anything
        // inside another Callout, is Obsidian's widget at rest.
        const quotedCallouts = allCallouts.filter((block) => {
          const text = doc.line(block.startLine).text;
          const type = parseCalloutHeader(text)?.type;
          return (
            type !== COLS_TYPE &&
            type !== COL_TYPE &&
            quoteDepth(text) > 1 &&
            !allCallouts.some(
              (other) =>
                other.startLine < block.startLine &&
                other.endLine >= block.endLine
            )
          );
        });
        const openCallouts = activeCallouts.concat(
          quotedCallouts.filter((block) => !activeCallouts.includes(block))
        );
        const openCalloutLines = new Set<number>();
        for (const block of openCallouts) {
          for (let n = block.startLine; n <= block.endLine; n++) {
            openCalloutLines.add(n);
          }
        }
        const typeOfCallout = (block: CalloutEditBlock) =>
          parseCalloutHeader(doc.line(block.startLine).text)?.type;
        const visibleCallouts = allCallouts.filter(
          (block) =>
            block.startLine <= window.toLine &&
            block.endLine >= window.fromLine
        );
        // Columns are rendered by their dedicated projection editor. They
        // remain in calloutLines for ownership/caption decisions, but never
        // become another painted Callout layer here.
        const layeredCallouts = visibleCallouts.filter((block) => {
          const type = typeOfCallout(block);
          return type !== COLS_TYPE && type !== COL_TYPE;
        });
        // Opening an outer Callout exposes the source rows of every child
        // Callout too. Paint those descendants even when the caret is not
        // inside the child itself, or the inner box collapses into raw rows.
        const visualCallouts = layeredCallouts.filter((candidate) =>
          openCallouts.some(
            (active) =>
              candidate.startLine >= active.startLine &&
              candidate.endLine <= active.endLine
          )
        );
        const sameCallout = (
          a: CalloutEditBlock,
          b: CalloutEditBlock
        ) => a.startLine === b.startLine && a.endLine === b.endLine;
        const isVisualCallout = (candidate: CalloutEditBlock) =>
          visualCallouts.some((visual) => sameCallout(visual, candidate));
        const firstContentLines = new Set<number>();
        for (const block of visualCallouts) {
          for (let n = block.startLine + 1; n <= block.endLine; n++) {
            if (RE_QUOTE_ONLY.test(doc.line(n).text)) continue;
            firstContentLines.add(n);
            break;
          }
        }
        const visualCalloutDepthAt = (lineNo: number) =>
          visualCallouts.filter(
            (candidate) =>
              lineNo >= candidate.startLine && lineNo <= candidate.endLine
          ).length;
        /** Quote levels outside the outermost open Callout on this row, or
         * null where no Callout owns it and every level is a plain quote. */
        const outerQuoteDepthAt = (lineNo: number): number | null => {
          const containers = visualCallouts.filter(
            (candidate) =>
              lineNo >= candidate.startLine && lineNo <= candidate.endLine
          );
          if (containers.length === 0) return null;
          const outermost = containers.reduce((best, candidate) =>
            quoteDepth(doc.line(candidate.startLine).text) <
            quoteDepth(doc.line(best.startLine).text)
              ? candidate
              : best
          );
          return Math.max(
            0,
            quoteDepth(doc.line(outermost.startLine).text) - 1
          );
        };
        const visualFences = plugin.settings.codeBlockEditing
          ? fences.filter(
              (fence: FenceRange) => {
                const visible =
                  fence.startLine <= window.toLine &&
                  fence.endLine >= window.fromLine;
                return (
                  visible &&
                  (
                    !calloutLines.has(fence.startLine) ||
                    selectionTouchesLines(
                      selections,
                      fence.startLine,
                      fence.endLine
                    ) ||
                    openCallouts.some(
                      (block) =>
                        fence.startLine >= block.startLine &&
                        fence.endLine <= block.endLine
                    )
                  )
                );
              }
            )
          : [];
        const visualFenceLines = new Set<number>();
        for (const fence of visualFences) {
          for (let n = fence.startLine; n <= fence.endLine; n++) {
            visualFenceLines.add(n);
          }
        }
        // Several semantic layers contribute ranges (Callout chrome, plain
        // quotes, then fences). Collect first and let Decoration.set sort;
        // RangeSetBuilder would require those independent walks to be
        // manually interleaved by source position.
        const visualRanges: Range<Decoration>[] = [];
        const hiddenRanges: Range<Decoration>[] = [];
        const zones: HiddenPrefixZone[] = [];
        const skips: HiddenRowSkip[] = [];
        /** Fence rows straight inside an open toggle → the Callout boxes
         *  and toggles (that one included) their gap spends. */
        const toggleCodeRows = new Map<number, { boxes: number; toggles: number }>();
        const builder = {
          add(from: number, to: number, decoration: Decoration) {
            visualRanges.push(decoration.range(from, to));
          },
        };
        if (plugin.settings.calloutEditing) {
          for (let n = window.fromLine; n <= window.toLine; n++) {
            const containing = layeredCallouts.filter(
              (block) => n >= block.startLine && n <= block.endLine
            );
            if (containing.length === 0) continue;
            const block = containing.reduce((best, candidate) => {
              const bestDepth = quoteDepth(doc.line(best.startLine).text);
              const candidateDepth = quoteDepth(
                doc.line(candidate.startLine).text
              );
              if (candidateDepth !== bestDepth) {
                return candidateDepth > bestDepth ? candidate : best;
              }
              const bestSpan = best.endLine - best.startLine;
              const candidateSpan = candidate.endLine - candidate.startLine;
              return candidateSpan < bestSpan ? candidate : best;
            });
            const visualContainers = visualCallouts.filter(
              (candidate) =>
                n >= candidate.startLine && n <= candidate.endLine
            );
            const calloutDepth = Math.max(1, visualContainers.length);
            const parentBlock = visualContainers
              .filter((candidate) => !sameCallout(candidate, block))
              .reduce<CalloutEditBlock | null>((best, candidate) => {
                if (!best) return candidate;
                const bestDepth = quoteDepth(doc.line(best.startLine).text);
                const candidateDepth = quoteDepth(
                  doc.line(candidate.startLine).text
                );
                return candidateDepth > bestDepth ? candidate : best;
              }, null);
            const line = doc.line(n);
            const prefix = quoteMarkerPrefix(line.text);
            const rawQuoteDepth = quotePrefixDepth(prefix ?? "");
            // The outermost box this row sits in decides how many of its
            // ">" levels are OUTSIDE the Callout — those indent the box
            // itself — and how many are a plain quote nested INSIDE it,
            // which the box has to indent instead.
            const outermost = visualContainers.reduce<CalloutEditBlock>(
              (best, candidate) =>
                quoteDepth(doc.line(candidate.startLine).text) <
                quoteDepth(doc.line(best.startLine).text)
                  ? candidate
                  : best,
              visualContainers[0] ?? block
            );
            const levels = quoteLevelSplit(
              rawQuoteDepth,
              calloutDepth,
              quoteDepth(doc.line(outermost.startLine).text)
            );
            const plainQuoteDepth = levels.outer;
            const blockIsToggle =
              plugin.settings.toggleBlocks &&
              typeOfCallout(block) === TOGGLE_TYPE;
            const blockIsVisual =
              isVisualCallout(block) && !blockIsToggle;
            // An open toggle is not a box, but its rows still hide their
            // "> ": the text has to stay on the rendered toggle's column.
            // Its levels split into the Callout boxes and the toggles
            // around it, which inset by different amounts.
            const toggleIsVisual = blockIsToggle && isVisualCallout(block);
            let parentBoxes = 0;
            let parentToggles = 0;
            for (const candidate of visualContainers) {
              if (sameCallout(candidate, block)) continue;
              if (
                plugin.settings.toggleBlocks &&
                typeOfCallout(candidate) === TOGGLE_TYPE
              ) {
                parentToggles++;
              } else {
                parentBoxes++;
              }
            }
            // A Callout or toggle straight inside an open toggle: its
            // parent layer is no box, and the toggle level insets by the
            // toggle's content column, not a Callout's. The row says so
            // (nf-co-parent-toggle plus the counts below) for the
            // stylesheet to paint and place it.
            const parentIsToggle =
              !!parentBlock &&
              isVisualCallout(block) &&
              plugin.settings.toggleBlocks &&
              typeOfCallout(parentBlock) === TOGGLE_TYPE;

            // Column scaffolding rows ("> [!nf-cols]", "> > [!nf-col]")
            // are structure, not prose — fade them while editing. A
            // "[!type]" row that does not open its quote is prose.
            const header = calloutHeaderAt(doc, n);
            const headType = header?.type;
            const meta = headType === COLS_TYPE || headType === COL_TYPE;
            const boundaryClasses =
              (n === block.startLine ? " nf-co-first" : "") +
              (n === block.endLine ? " nf-co-last" : "") +
              (firstContentLines.has(n) ? " nf-co-content-first" : "") +
              (calloutDepth > 1 ? " nf-co-nested" : "") +
              // A plain quote nested inside the box: the rendered Callout
              // gives it a bar and its own inset, so the edit rows have to
              // as well, or the block moves when the caret arrives.
              (levels.inner > 0 ? " nf-co-quote" : "") +
              (blockIsToggle ? " nf-co-toggle" : "");
            const cls =
              "nf-co-edit" + boundaryClasses + (meta ? " nf-co-meta" : "");
            // A wrapped row cannot see the width of the widget standing in
            // for the quote markers, so it resumes at the line's own text
            // column — and Obsidian's measured hanging indent, which would
            // otherwise supply one, is cached per line NUMBER and keyed by
            // a prefix ("> ") every row of every Callout shares, so it can
            // hand a row a column measured somewhere else entirely. Declare
            // the column here instead: `nf-co-hang` rows own their indent
            // outright. List rows are excluded on purpose — their wrap
            // belongs after the bullet, which only a measurement can find.
            const inFence = !!fenceAt(fences, n);
            const hang =
              blockIsVisual &&
              !!prefix &&
              !inFence &&
              !visualFenceLines.has(n) &&
              !quotedListMarker(line.text) &&
              // The column IS the widget: a header row that keeps its raw
              // token (no visual range to replace) has no widget, and
              // indenting it would pull its first row out of the box.
              (!headType || !!calloutHeaderVisualRange(line.text));
            // A toggle row wraps at the toggle's content column (its header
            // too: the triangle is one inset wide). The stylesheet owns the
            // formula; the row says how many boxes and toggles hold it.
            const toggleHang =
              toggleIsVisual &&
              !!prefix &&
              !inFence &&
              !visualFenceLines.has(n) &&
              !quotedListMarker(line.text);
            // A list row in an open Callout or toggle keeps its measured
            // wrap (see above), but says what it is: its continuation
            // belongs at the item's text column, after the bullet, which
            // the stylesheet builds from the same prefix terms as a hang.
            const qlist =
              (blockIsVisual || toggleIsVisual) &&
              !inFence &&
              !visualFenceLines.has(n) &&
              !!quotedListMarker(line.text);
            // A fence straight inside an open toggle: its rows sit on the
            // toggle's column too. The fence pass below sizes their gaps as
            // toggle gaps; the row publishes the same counts for the card.
            const toggleCode = toggleIsVisual && inFence;
            if (toggleCode) {
              toggleCodeRows.set(n, {
                boxes: parentBoxes,
                toggles: parentToggles + 1,
              });
            }
            // Boxes around the block, and toggles around it (itself
            // included when it is a toggle): one meaning on every row
            // that carries them.
            const toggleCounts = toggleHang || toggleCode || parentIsToggle;
            builder.add(
              line.from,
              line.from,
              Decoration.line({
                attributes: {
                  class: (inFence
                    ? "nf-co-code" + boundaryClasses +
                      (toggleCode ? " nf-co-toggle-code" : "")
                    : cls +
                      (hang ? " nf-co-hang" : "") +
                      (toggleHang ? " nf-co-hang nf-co-toggle-hang" : "") +
                      (qlist ? " nf-co-qlist" : "")) +
                    (parentIsToggle ? " nf-co-parent-toggle" : ""),
                  style:
                    `--callout-color:${calloutColorValue(block.colorVar)};` +
                    `--nf-co-parent-color:${calloutColorValue(parentBlock?.colorVar ?? block.colorVar)};` +
                    // The fill sources, on the row itself: styles.css resets
                    // --nf-co-surface on .callout, so an ancestor would lose it.
                    `--nf-co-surface:${calloutSurfaceValue(block.colorVar)};` +
                    `--nf-co-parent-surface:${calloutSurfaceValue(parentBlock?.colorVar ?? block.colorVar)};` +
                    `--nf-co-depth:${calloutDepth};` +
                    // The BOXES among those layers: every Callout around the
                    // row, its own block included unless that is a toggle.
                    // A rendered toggle has no box, so no air, end inset or
                    // closing edge of its own; the stylesheet counts those in
                    // boxes, never in depth.
                    `--nf-co-boxes:${parentBoxes + (blockIsToggle ? 0 : 1)};` +
                    // Outer levels place the box; inner levels are placed by
                    // it. Only the first is a position for the box's layers.
                    `--nf-co-plain-depth:${plainQuoteDepth};` +
                    `--nf-co-quote-depth:${levels.inner};` +
                    (toggleCounts
                      ? `--nf-co-toggle-boxes:${parentBoxes};` +
                        `--nf-co-toggle-depth:${parentToggles + (blockIsToggle ? 1 : 0)};`
                      : ""),
                },
              })
            );

            if (blockIsVisual && prefix && !visualFenceLines.has(n)) {
              const leading =
                line.text.match(RE_LEADING_WS)?.[0].length ?? 0;
              if (header) {
                const visual = calloutHeaderVisualRange(line.text);
                if (!visual) continue;
                const tokenFrom = line.from + visual.from;
                const tokenTo = line.from + visual.to;
                const hasCustomTitle =
                  line.text.slice(visual.to).trim().length > 0;
                const replacement = Decoration.replace({
                  widget: new VisualCalloutLeadWidget(
                    header.type,
                    !hasCustomTitle,
                    rawQuoteDepth,
                    calloutDepth,
                    calloutIconFromMetadata(header.metadata)
                  ),
                });
                builder.add(tokenFrom, tokenTo, replacement);
                hiddenRanges.push(replacement.range(tokenFrom, tokenTo));
              } else {
                const gap = Decoration.replace({
                  widget: new VisualStructureGapWidget(
                    "callout",
                    rawQuoteDepth,
                    false,
                    calloutDepth,
                    levels.outer
                  ),
                });
                builder.add(line.from + leading, line.from + prefix.length, gap);
                // The row's "> " is one atom, and no caret rests inside it.
                hiddenRanges.push(gap.range(line.from + leading, line.from + prefix.length));
                zones.push({ from: line.from, to: line.from + prefix.length });
              }
            }
            // A toggle row's "> " markers become the gap to its column, so
            // entering the toggle shows no ">" and moves no text. On the
            // header the gap ends at the "[!nf-toggle]±" token and spends
            // only the levels before the toggle's own marker. Fence rows
            // keep theirs, as a Callout's do.
            const toggleHeader = blockIsToggle && n === block.startLine
              ? parseToggleHeader(line.text)
              : null;
            // The header's "[!nf-toggle]±" is scaffolding: the triangle it
            // stands for is drawn instead, on the caret's row too (a
            // Callout header shows its lead the same way; the header key
            // plans already treat the token as hidden). Only a caret or a
            // selection end inside the token itself brings the source back.
            const toggleMarked =
              !!toggleHeader &&
              !selectionEntersSpan(
                view.state.selection.ranges,
                line.from + toggleHeader.tokenFrom,
                line.from + toggleHeader.tokenTo
              );
            if (toggleIsVisual && prefix && !visualFenceLines.has(n)) {
              const leading =
                line.text.match(RE_LEADING_WS)?.[0].length ?? 0;
              const head = n === block.startLine;
              const to = head
                ? Math.max(prefix.length, toggleHeader?.tokenFrom ?? 0)
                : prefix.length;
              if (to > leading) {
                const gap = Decoration.replace({
                  widget: new VisualStructureGapWidget(
                    "toggle",
                    head ? rawQuoteDepth - 1 : rawQuoteDepth,
                    false,
                    parentBoxes,
                    levels.outer,
                    head ? parentToggles : parentToggles + 1
                  ),
                });
                builder.add(line.from + leading, line.from + to, gap);
                if (!head) {
                  hiddenRanges.push(gap.range(line.from + leading, line.from + to));
                  zones.push({ from: line.from, to: line.from + to });
                }
              }
              // A marked header's gap and triangle are one atom, and its
              // zone ends at the title, as a body row's ends at its text:
              // ArrowLeft from the title goes on to the row above, and a
              // click or vertical move into the markers lands on the title.
              if (head && toggleHeader && toggleMarked) {
                const tokenTo = line.from + toggleHeader.tokenTo;
                hiddenRanges.push(
                  Decoration.replace({}).range(line.from + leading, tokenTo)
                );
                zones.push({ from: line.from, to: tokenTo });
              }
            }
            if (!blockIsToggle || n !== block.startLine) continue;
            if (!toggleHeader || !toggleMarked) continue;
            builder.add(
              line.from + toggleHeader.tokenFrom,
              line.from + toggleHeader.tokenTo,
              Decoration.replace({
                widget: new ToggleMarkWidget(toggleHeader.collapsed),
              })
            );
          }
        }

        // Plain blockquotes never need to expose their structural markers.
        // Callouts are excluded unless active (handled above), avoiding any
        // overlap with Obsidian's rendered embed replacement.
        if (plugin.settings.calloutEditing) {
          for (const n of visibleLineNumbers(doc, view.visibleRanges)) {
            const line = doc.line(n);
            if (
              fenceAt(fences, line.number) ||
              calloutLines.has(line.number)
            ) continue;
            const prefix = quoteMarkerPrefix(line.text);
            if (!prefix) continue;
            const leading = line.text.match(RE_LEADING_WS)?.[0].length ?? 0;
            builder.add(
              line.from + leading,
              line.from + prefix.length,
              Decoration.replace({
                widget: new VisualStructureGapWidget(
                  "quote",
                  quotePrefixDepth(prefix)
                ),
              })
            );
          }
        }

        // Caption metadata stays a readable <small> row in portable
        // Markdown, but Live Preview presents it as a direct, clickable
        // caption. An inactive rendered Callout owns its inner DOM, so its
        // postprocessor handles those captions until the Callout is opened.
        for (const n of visibleLineNumbers(doc, view.visibleRanges)) {
          const line = doc.line(n);
          const meta = ownedBlockCaption(doc, line.number, fences);
          if (!meta) continue;
          if (
            calloutLines.has(line.number) &&
            !openCalloutLines.has(line.number)
          ) continue;
          const ownerLine = meta.ownerLine;
          const ownerFence = meta.kind === "code" ? fenceAt(fences, ownerLine) : null;
          const language = ownerFence
            ? fenceVisualTokenRange(doc, ownerFence, false)?.language ?? "" : "";
          const isTabsCaption = isMultitabsFence(doc, ownerFence);
          const captionVisualKind = isTabsCaption ? "image" : meta.kind;
          builder.add(
            line.from,
            line.from,
            Decoration.line({
              // The kind rides on the line so the caption can adopt its
              // owner's text column: a code card insets its text, an
              // image starts at the content edge.
              attributes: {
                class:
                  `nf-caption-line nf-caption-line-${captionVisualKind}` +
                  (isTabsCaption ? " nf-caption-line-tabs" : "") +
                  (selectionTouchesLines(selections, line.number, line.number)
                    ? " is-caption-editing" : "") +
                  (meta.bodyTo === meta.bodyFrom ? " is-empty" : "") +
                  (meta.kind === "code" && meta.collapsed
                    ? " nf-caption-line-collapsed"
                    : ""),
              },
            })
          );
          const bodyFrom = line.from + meta.bodyFrom;
          const bodyTo = line.from + meta.bodyTo;
          if (!selectionTouchesLines(selections, line.number, line.number)) {
            // Caret away: one widget for the whole row. Not only because a
            // caption should read as a caption — Obsidian renders a row
            // that is nothing but HTML through its own inline embed, and
            // that embed is atomic, so a click on the caption would select
            // the entire row and the next keystroke would replace it.
            builder.add(
              line.from + meta.prefix.length,
              line.to,
              Decoration.replace({
                widget: new VisualBlockCaptionWidget(
                  meta.kind,
                  ownerLine,
                  meta.caption,
                  meta.collapsed,
                  language,
                  captionVisualKind
                ),
              })
            );
            continue;
          }
          // Caret on the row: the caption text is ordinary document text
          // and is edited in place — a caption is one line of prose, and a
          // dialog to change it is heavier than the thing it edits. Only
          // the two tags are replaced, and both are atomic, so the caret
          // reaches every position in the text and none outside it: a
          // keystroke can never land past `</small>` and unmake the row.
          const lead = Decoration.replace(
            // A folded code block is represented by this row alone, so the
            // chrome that stands for the block takes the opening tag's
            // place. Everywhere else the tag simply goes.
            meta.kind === "code" && meta.collapsed
              ? {
                  widget: new VisualCaptionLeadWidget(
                    ownerLine,
                    meta.caption,
                    language
                  ),
                }
              : {}
          );
          builder.add(line.from + meta.prefix.length, bodyFrom, lead);
          hiddenRanges.push(lead.range(line.from + meta.prefix.length, bodyFrom));
          if (bodyTo > bodyFrom) {
            builder.add(
              bodyFrom,
              bodyTo,
              Decoration.mark({ class: "nf-caption-text" })
            );
          }
          const tail = Decoration.replace({});
          builder.add(bodyTo, line.to, tail);
          hiddenRanges.push(tail.range(bodyTo, line.to));
        }

        // The gap standing in for a fence row's quote markers. Inside an
        // open toggle it is a toggle gap: the toggle level costs the
        // toggle's content inset, not a 39px Callout box, so the code does
        // not jump when the caret enters.
        const fenceGap = (
          n: number,
          prefix: string,
          insideCode: boolean
        ) => {
          const toggle = toggleCodeRows.get(n);
          return toggle
            ? new VisualStructureGapWidget(
                "toggle",
                quotePrefixDepth(prefix),
                insideCode,
                toggle.boxes,
                outerQuoteDepthAt(n),
                toggle.toggles
              )
            : new VisualStructureGapWidget(
                openCalloutLines.has(n) ? "callout" : "quote",
                quotePrefixDepth(prefix),
                insideCode,
                visualCalloutDepthAt(n),
                outerQuoteDepthAt(n)
              );
        };

        // Every visible fenced block uses one stable header and collapsed
        // footer. Code text stays in CodeMirror, preserving highlighting,
        // selection, and IME behavior without exposing fence source.
        for (const fence of visualFences) {
          const meta = codeCaptionMeta(doc, fence);
          const collapsed = meta?.collapsed ?? false;
          // The opener counts as part of what folds away, so it has to be
          // part of what a caret keeps open. Fold hides it too, and a caret
          // stranded there — restored by undo, dropped by a search hit —
          // would be invisible while every keystroke went into the fence.
          const hideBody =
            collapsed &&
            !selectionTouchesLines(
              selections,
              fence.startLine,
              fence.endLine
            );
          const open = fenceVisualTokenRange(doc, fence, false);
          if (open) {
            builder.add(
              doc.line(fence.startLine).from,
              doc.line(fence.startLine).from,
              Decoration.line({
                attributes: {
                  // Keyed to hideBody, not to `collapsed`. A folded block is
                  // represented by the single caption chip below it, so its
                  // opener row stands down to avoid showing the language
                  // twice. When the caret sits inside a collapsed block the
                  // body is revealed for editing, and then the opener has to
                  // come back or the visible code would have no header.
                  class:
                    "nf-visual-fence-open" +
                    (hideBody ? " nf-code-is-collapsed" : ""),
                },
              })
            );
            builder.add(
              open.from,
              open.to,
              Decoration.replace({
                widget: new VisualCodeFenceWidget(
                  plugin,
                  open.language,
                  fence.startLine,
                  collapsed
                ),
              })
            );
            // The chip is the whole row: no caret rests in front of it.
            if (!hideBody) {
              const opener = doc.line(fence.startLine);
              skips.push({
                from: opener.from,
                to: opener.to,
                before: fence.startLine > 1 ? doc.line(fence.startLine - 1).to : null,
                after: codeOpenerAfter(doc, fence),
              });
            }
          }
          if (hideBody) {
            for (let n = fence.startLine + 1; n <= fence.endLine; n++) {
              builder.add(
                doc.line(n).from,
                doc.line(n).from,
                Decoration.line({
                  attributes: { class: "nf-code-folded-row" },
                })
              );
            }
          }
          const close = fenceVisualTokenRange(doc, fence, true);
          // The closer normally collapses to the card's 4px bottom edge. A
          // caret parked there would then be invisible — and anything typed
          // would land on the ``` row, turning the closer into a new opener
          // and swallowing the rest of the note. Give the row back its own
          // height and source while the caret is on it.
          if (close && !bareCaretLines.has(fence.endLine)) {
            builder.add(
              doc.line(fence.endLine).from,
              doc.line(fence.endLine).from,
              Decoration.line({
                attributes: { class: "nf-visual-fence-close" },
              })
            );
            builder.add(
              close.from,
              close.to,
              Decoration.replace({
                widget: new VisualCodeFenceEndWidget(),
              })
            );
          }
          // Quote markers on code body rows are structural too.
          if (fence.quoteDepth > 0) {
            // Normally the opening token starts before the quote markers and
            // hides them itself. It cannot when the fence opens on a list
            // marker ("> - ```sh"): the bullet belongs to the item and has to
            // keep its place, so the token has to start after it — leaving
            // this one row showing a bare ">" while every sibling row hides
            // one. Give the opener its own gap in that case.
            if (fence.markerOpener) {
              const line = doc.line(fence.startLine);
              const prefix = quoteMarkerPrefix(line.text);
              const leading = line.text.match(RE_LEADING_WS)?.[0].length ?? 0;
              if (prefix) {
                builder.add(
                  line.from + leading,
                  line.from + prefix.length,
                  Decoration.replace({
                    widget: fenceGap(fence.startLine, prefix, false),
                  })
                );
              }
            }
            for (
              let n = fence.startLine + 1;
              n <= (fence.closed ? fence.endLine - 1 : fence.endLine);
              n++
            ) {
              const line = doc.line(n);
              const prefix = quoteMarkerPrefix(line.text);
              if (!prefix) continue;
              const leading =
                line.text.match(RE_LEADING_WS)?.[0].length ?? 0;
              builder.add(
                line.from + leading,
                line.from + prefix.length,
                Decoration.replace({
                  // Inside an open Callout these are code rows, so the gap
                  // also has to cover the card's text padding.
                  widget: fenceGap(n, prefix, openCalloutLines.has(n)),
                })
              );
            }
          }
          // A code row of a fence inside a list item or a quote begins at
          // that container's column (fenceRowTextStart), and no caret may
          // rest in front of it. Obsidian's own vertical move steps over
          // the opener chip by itself — the chip skip never sees it — and
          // lands on the row below at column 0; a click on the card's left
          // edge lands there too. The first keystroke would then pull the
          // row out of the item and cut the block in two. As a zone, the
          // indentation snaps a head to the text, and ArrowLeft from the
          // text goes on to the row above. The closer counts too: a caret
          // on it reveals its "```", and it must reveal it in the item.
          for (let n = fence.startLine + 1; n <= fence.endLine; n++) {
            const line = doc.line(n);
            const start = fenceRowTextStart(line.text, fence);
            if (start > 0) zones.push({ from: line.from, to: line.from + start });
          }
        }
        this.hidden = Decoration.set(hiddenRanges, true);
        this.zones = zones.sort((a, b) => a.from - b.from);
        this.skips = skips;
        return Decoration.set(visualRanges, true);
      }
    },
    {
      decorations: (v) => v.decorations,
      provide: (extension) => {
        // ArrowLeft (Shift extends; word-left too) from a body row's text
        // start goes on to the row above: see hiddenPrefixLeftTarget.
        const leftOverPrefix = (view: EditorView, extend: boolean) => {
          if (view.composing || view.state.selection.ranges.length !== 1) return false;
          const range = view.state.selection.main;
          if (!extend && !range.empty) return false;
          const zones = view.plugin(extension)?.zones;
          if (!zones || zones.length === 0) return false;
          const target = hiddenPrefixLeftTarget(view.state.doc, range.head, zones);
          if (target == null) return false;
          view.dispatch({
            selection: extend
              ? EditorSelection.range(range.anchor, target)
              : EditorSelection.cursor(target),
            scrollIntoView: true,
            userEvent: "select",
          });
          return true;
        };
        return [
          EditorView.atomicRanges.of(
            (view) => view.plugin(extension)?.hidden ?? Decoration.none
          ),
          EditorState.transactionFilter.of(hiddenRowsSelectionFilter),
          Prec.highest(
            keymap.of([
              {
                key: "ArrowLeft",
                run: (view: EditorView) => leftOverPrefix(view, false),
                shift: (view: EditorView) => leftOverPrefix(view, true),
              },
              {
                key: "Ctrl-ArrowLeft",
                mac: "Alt-ArrowLeft",
                run: (view: EditorView) => leftOverPrefix(view, false),
                shift: (view: EditorView) => leftOverPrefix(view, true),
              },
            ])
          ),
        ];
      },
    }
  );
}


  return {
    hiddenPrefixZones,
    calloutRangeFromHeader,
    selectionLineSpans,
    selectionTouchesLines,
    codeOpenerAfter,
    fenceRowTextStart,
    calloutEditBlocks,
    visualAnalysisWindow,
    selectionEntersSpan,
    VisualCalloutLeadWidget,
    fenceVisualTokenRange,
    CODE_LANGUAGES,
    fenceLanguageSpan,
    fenceLanguagePlan,
    measureCalloutMetrics,
    sameMetrics,
    stepOverHiddenRows,
    hiddenRowsSelectionFilter,
    snapOutOfHiddenPrefix,
    hiddenPrefixLeftTarget,
    makeCalloutEditPlugin,
    VisualBlockCaptionWidget,
    VisualCodeFenceWidget,
    VisualCodeFenceEndWidget,
    VisualCaptionLeadWidget,
    VisualStructureGapWidget,
    ToggleMarkWidget,
  };
}
