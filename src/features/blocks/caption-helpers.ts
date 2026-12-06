import { Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { BlockCaptionKind, BlockCaptionMeta } from "./captions";
import type { FenceRange } from "../columns/types";

export function createCaptionHelpers(deps: Record<string, any>) {
  const { quoteMarkerPrefix, RE_LEADING_WS, cachedFences, fenceAt,
    isMultitabsFence, getTableRange, codeCaptionMeta, tableCaptionMeta,
    imageCaptionMeta, buildBlockCaption, parseBlockCaption, selectionTouchesLines,
    selectionLineSpans, codeFoldExitPlan, structuralContentPrefix,
    isTableRow, isImageBlockLine, calloutRangeFromHeader, quoteContainerRange,
    t, setIcon } = deps;
function captionPrefixForImage(text: string): string {
  return (
    quoteMarkerPrefix(text) ??
    text.match(RE_LEADING_WS)?.[0] ??
    ""
  );
}

/** Insert, rewrite, or remove the metadata row owned by a code/image
 * block. The metadata is one transaction so undo restores both caption
 * and fold state together. */
function setBlockCaptionMeta(
  view: EditorView,
  kind: BlockCaptionKind,
  ownerLine: number,
  caption: string,
  collapsed = false,
  focusOwner = false
) {
  const doc = view.state.doc;
  const fences = cachedFences(doc);
  const fence = kind === "code" ? fenceAt(fences, ownerLine) : null;
  if (kind === "code" && (!fence || isMultitabsFence(doc, fence))) return;
  // A table owner is given by its first row but ends several rows later.
  const table = kind === "table" ? getTableRange(doc, ownerLine, fences) : null;
  if (kind === "table" && !table) return;
  const ownerEnd = fence?.endLine ?? table?.endLine ?? ownerLine;
  const current =
    kind === "code"
      ? codeCaptionMeta(doc, fence!)
      : kind === "table"
        ? tableCaptionMeta(doc, table!.endLine)
        : imageCaptionMeta(doc, ownerLine);
  const prefix =
    current?.prefix ??
    (kind === "code"
      ? fence!.bodyPrefix
      : captionPrefixForImage(doc.line(ownerLine).text));
  const next = buildBlockCaption(kind, caption, collapsed, prefix);
  let changes:
    | { from: number; to?: number; insert?: string }
    | null = null;
  if (current) {
    const line = doc.line(current.lineNo);
    changes = next
      ? { from: line.from, to: line.to, insert: next }
      : {
          // Keep the following row's existing newline, removing only the
          // metadata row and the newline immediately before it.
          from: doc.line(current.lineNo - 1).to,
          to: line.to,
          insert: "",
        };
  } else if (next) {
    changes = {
      from: doc.line(ownerEnd).to,
      insert: "\n" + next,
    };
  }
  if (!changes) return;
  // Folding is the one direction that takes rows away. The fold button acts
  // from wherever the caret happens to be, and a caret already inside the
  // block would be swallowed by a fold triggered from anywhere else, so both
  // routes have to hand the caret out of the block before its rows go dark.
  const foldingAwayCaret =
    kind === "code" &&
    collapsed &&
    (focusOwner ||
      selectionTouchesLines(
        selectionLineSpans(doc, view.state.selection.ranges),
        fence!.startLine,
        fence!.endLine
      ));
  let anchor: number | null = focusOwner
    ? doc.line(fence?.startLine ?? ownerLine).to
    : null;
  if (foldingAwayCaret) {
    const exit = codeFoldExitPlan(doc, fence!, current?.lineNo ?? ownerEnd);
    if (exit.append) {
      // One combined insert: a separate change at the same position would
      // leave the two rows' order down to how the ChangeSet sorts them.
      changes = { ...changes, insert: (changes.insert ?? "") + exit.append };
    }
    const mapped = view.state.changes(changes);
    anchor = exit.pos == null ? mapped.newLength : mapped.mapPos(exit.pos, 1);
  }
  view.dispatch({
    changes,
    ...(anchor == null
      ? {}
      : { selection: { anchor }, scrollIntoView: true }),
    userEvent: "input.block-caption",
  });
  if (focusOwner) view.focus();
}

/** A fold or unfold click on a code block: a view action, so the caret
 * stays where it is — it only moves (out below the block) when the rows it
 * sits on are about to fold away. Every fold control goes through here;
 * only caption editing hands the caret to the block. */
function codeFoldClick(
  view: EditorView,
  ownerLine: number,
  caption: string,
  collapse: boolean
): void {
  setBlockCaptionMeta(view, "code", ownerLine, caption, collapse, false);
}

/** Put the caret in a block's caption, adding an empty caption row when the
 * block has none. Captions are edited in place — this is a caret move, not a
 * dialog — so the menu item and the keyboard route land in the same place a
 * click on the caption itself would. */
function editBlockCaption(
  view: EditorView,
  kind: BlockCaptionKind,
  ownerLine: number,
  /** Characters into the caption text to put the caret at. Omitted, the
   * caret lands at the end — the block menu has no place to aim at. */
  offset?: number
) {
  const doc = view.state.doc;
  const fences = cachedFences(doc);
  const fence = kind === "code" ? fenceAt(fences, ownerLine) : null;
  if (kind === "code" && !fence) return;
  const table = kind === "table" ? getTableRange(doc, ownerLine, fences) : null;
  if (kind === "table" && !table) return;
  const current =
    kind === "code"
      ? codeCaptionMeta(doc, fence!)
      : kind === "table"
        ? tableCaptionMeta(doc, table!.endLine)
        : imageCaptionMeta(doc, ownerLine);
  if (current) {
    const line = doc.line(current.lineNo);
    const length = current.bodyTo - current.bodyFrom;
    // A click offset counts characters of the RENDERED caption. It only
    // maps onto the source when the two are the same string; an entity
    // ("&amp;") makes the source longer, so there the caret goes to the
    // end rather than to a place computed from a different length.
    const into =
      offset != null && length === current.caption.length
        ? Math.max(0, Math.min(length, offset))
        : length;
    view.dispatch({
      selection: { anchor: line.from + current.bodyFrom + into },
      scrollIntoView: true,
    });
    view.focus();
    return;
  }
  const ownerEnd = fence?.endLine ?? table?.endLine ?? ownerLine;
  const prefix =
    kind === "code"
      ? fence!.bodyPrefix
      : captionPrefixForImage(doc.line(ownerLine).text);
  const row = buildBlockCaption(kind, "", false, prefix, true);
  if (!row) return;
  const at = doc.line(ownerEnd).to;
  view.dispatch({
    changes: { from: at, insert: "\n" + row },
    // Between the tags: the row ends with the closing tag, so the empty
    // caption text begins exactly that many characters before its end.
    selection: { anchor: at + 1 + row.length - "</small>".length },
    scrollIntoView: true,
    userEvent: "input.block-caption",
  });
  view.focus();
}

/** Elements matching `selector` in `doc`, or none for a document that can
 *  no longer be queried (a window in teardown, a minimal stand-in). */
function queryAllIn<E extends Element = Element>(doc: Document, selector: string): E[] {
  return typeof doc.querySelectorAll === "function" ? Array.from(doc.querySelectorAll<E>(selector)) : [];
}

/** Resolve caption ownership before any rendering or automatic edit. A row
 * inside code, an orphan, or a row belonging to another container is text. */
function ownedBlockCaption(
  doc: Text,
  lineNo: number,
  fencesArg?: FenceRange[]
): (BlockCaptionMeta & { ownerLine: number }) | null {
  if (lineNo <= 1 || lineNo > doc.lines) return null;
  // The cheap parse first: the caption keymap asks on every keystroke, and
  // an ordinary row must not pay for a fence scan of a changed document.
  const meta = parseBlockCaption(doc.line(lineNo).text);
  if (!meta) return null;
  const fences = fencesArg ?? cachedFences(doc);
  if (fenceAt(fences, lineNo)) return null;
  const previousLine = lineNo - 1;
  const previousText = doc.line(previousLine).text;
  if (meta.kind === "code") {
    const fence = fenceAt(fences, previousLine);
    // Closing fences may legally have extra indentation. Captions use the
    // opener's body prefix, which is also what the caption command writes.
    return fence?.closed && fence.endLine === previousLine && meta.prefix === fence.bodyPrefix
      ? { ...meta, collapsed: isMultitabsFence(doc, fence) ? false : meta.collapsed, ownerLine: fence.startLine } : null;
  }
  if (meta.prefix !== structuralContentPrefix(previousText)) return null;
  if (meta.kind === "table") {
    const table = isTableRow(previousText) ? getTableRange(doc, previousLine, fences) : null;
    return table?.endLine === previousLine ? { ...meta, ownerLine: table.startLine } : null;
  }
  return isImageBlockLine(previousText.slice(meta.prefix.length))
    ? { ...meta, ownerLine: previousLine } : null;
}

/** The block a caption on row `lineNo` belongs to, by the same owner
 *  rules the caption row itself follows (a code caption right after its
 *  closer, a table caption after the table, an image caption after the
 *  image row), or null when that row is no caption of `kind`. */
function captionRowOwner(
  doc: Text,
  lineNo: number,
  kind: string | undefined
): { kind: BlockCaptionKind; ownerLine: number } | null {
  const meta = parseBlockCaption(doc.line(lineNo).text);
  if (!meta || meta.kind !== kind || lineNo < 2) return null;
  if (meta.kind === "code") {
    const fence = fenceAt(cachedFences(doc), lineNo - 1);
    return fence?.closed && fence.endLine === lineNo - 1
      ? { kind: meta.kind, ownerLine: fence.startLine }
      : null;
  }
  if (meta.kind === "table") {
    const table = isTableRow(doc.line(lineNo - 1).text)
      ? getTableRange(doc, lineNo - 1, cachedFences(doc))
      : null;
    return table ? { kind: meta.kind, ownerLine: table.startLine } : null;
  }
  return { kind: meta.kind, ownerLine: lineNo - 1 };
}

/**
 * The caption row behind a caption drawn inside a block widget — a rendered
 * Callout in Live Preview. posAtDOM finds only the widget's first row, and a
 * caption can sit anywhere in the box, so a search near that row misses the
 * deeper ones (and may take a shallower caption for them). The widget's
 * source block is resolved instead, and the caption is matched by its place
 * among the widget's captions of the same kind: the rendered order is the
 * source order. Undefined when the widget's block cannot be resolved (the
 * caller then searches near the widget's row); null when it can but holds no
 * matching row.
 */
function widgetCaptionLine(
  view: EditorView,
  widget: HTMLElement,
  caption: HTMLElement,
  kind: string | undefined
): number | null | undefined {
  // Only a rendered Callout spans rows of its own: any other block widget
  // (an HTML row Obsidian embeds) stands for the caption's row itself.
  if (!widget.matches(".cm-callout")) return undefined;
  const doc = view.state.doc;
  const fences = cachedFences(doc);
  const first = doc.lineAt(view.posAtDOM(widget, 0)).number;
  const range =
    calloutRangeFromHeader(doc, first, fences) ??
    quoteContainerRange(doc, first, fences);
  if (!range) return undefined;
  // A caption inside an embedded note is that note's, not this block's.
  const own = (el: Element) => {
    const embed = el.closest(".markdown-embed, .internal-embed");
    return !embed || !widget.contains(embed);
  };
  if (!own(caption)) return null;
  const drawn = Array.from(
    widget.querySelectorAll<HTMLElement>("small.nf-caption")
  ).filter((el) => el.dataset.nfKind === kind && own(el));
  const index = drawn.indexOf(caption);
  if (index < 0) return null;
  const rows: number[] = [];
  for (let n = range.startLine; n <= range.endLine; n++) {
    const fence = fenceAt(fences, n);
    if (fence) {
      // Code text is never a caption, whatever it looks like.
      n = fence.endLine;
      continue;
    }
    if (parseBlockCaption(doc.line(n).text)?.kind === kind) rows.push(n);
  }
  return rows[index] ?? null;
}

/** The editor and owner line behind a rendered caption, for the controls
 * that write its row back (Live Preview, rendered Callouts). Null in
 * Reading view, which has no editor to reach. Exported for tests. */
function captionSourceTarget(
  caption: HTMLElement
): { view: EditorView; kind: BlockCaptionKind; ownerLine: number } | null {
  const editorEl = caption.closest<HTMLElement>(".cm-editor");
  const view = editorEl ? EditorView.findFromDOM(editorEl) : null;
  if (!view) return null;
  const kind = caption.dataset.nfKind;
  const widget = caption.closest<HTMLElement>(".cm-embed-block");
  if (widget && view.contentDOM.contains(widget)) {
    try {
      const lineNo = widgetCaptionLine(view, widget, caption, kind);
      if (lineNo === null) return null;
      if (lineNo !== undefined) {
        const owner = captionRowOwner(view.state.doc, lineNo, kind);
        return owner ? { view, ...owner } : null;
      }
    } catch {
      // Fall back to the search near the widget's row below.
    }
  }
  // A caption on its own row: its row, or one close by.
  const anchors = [
    caption,
    widget,
    caption.closest<HTMLElement>(".cm-line"),
  ].filter((candidate): candidate is HTMLElement => !!candidate);
  for (const anchor of anchors) {
    try {
      const near = view.state.doc.lineAt(view.posAtDOM(anchor, 0)).number;
      for (
        let lineNo = Math.max(1, near - 2);
        lineNo <= Math.min(view.state.doc.lines, near + 2);
        lineNo++
      ) {
        const owner = captionRowOwner(view.state.doc, lineNo, kind);
        if (owner) return { view, ...owner };
      }
    } catch {
      // Try the next DOM anchor; inline HTML widgets vary between
      // Live Preview and rendered Callouts.
    }
  }
  return null;
}

/** A rendered table, bare or inside a scroll wrapper (ours, or the one a
 * theme or Obsidian adds). */
const CAPTION_TABLE_OWNER =
  ":scope > table, :scope > .nf-table-scroll > table, :scope > .table-wrapper > table";

/**
 * The rendered block a caption describes. `captionBlock` is the caption's
 * paragraph (or the caption itself). An image can share that paragraph or
 * sit in the preceding rendered section; a table or code block is before it.
 * In Reading view a caption that opens its section
 * (`section`) looks into the section before that one instead. Null while
 * the owner is not in the document yet.
 */
function captionOwnerIn(
  captionBlock: Element,
  kind: string | undefined,
  section: Element | null = null
): Element | null {
  const previous = captionBlock.previousElementSibling;
  if (kind === "image") {
    const sameBlock = captionBlock.querySelector(".image-embed img, img");
    if (sameBlock) return sameBlock;
    const seam = previous ?? (section && (captionBlock === section || captionBlock.parentElement === section)
      ? section.previousElementSibling : null);
    if (!seam) return null;
    if (seam.tagName === "IMG") return seam;
    if (seam.matches(".image-embed")) return seam.querySelector("img");
    return seam.querySelector(
      ":scope > img, :scope > .image-embed img, :scope > p > img, :scope > p > .image-embed img"
    );
  }
  const seam =
    previous ??
    (section && (captionBlock === section || captionBlock.parentElement === section)
      ? section.previousElementSibling
      : null);
  if (!seam) return null;
  if (kind === "table") {
    return seam.tagName === "TABLE" ? seam : seam.querySelector(CAPTION_TABLE_OWNER);
  }
  if (kind === "code") {
    const tabs = seam.matches(".multitabs, .block-language-multitabs")
      ? seam
      : seam.querySelector(":scope > .multitabs, :scope > .block-language-multitabs, :scope > .block-language-multitabs > .multitabs");
    if (tabs) return tabs;
    if (seam.tagName === "PRE") return seam;
    return previous ? null : seam.querySelector(":scope > pre");
  }
  return null;
}

/**
 * Whether the caption row at 0-based `lineStart` of a note's source
 * belongs to the block above it (ownedBlockCaption). Reading view hands
 * over the file as it is on disk, so a CRLF note (Windows tools, Git's
 * autocrlf) keeps a "\r" on every line: split as Obsidian's parser counts
 * lines — CRLF, CR or LF each end one — so the row parses and `lineStart`
 * stays aligned.
 */
function captionOwnedInSource(text: string, lineStart: number): boolean {
  return ownedBlockCaption(Text.of(text.split(/\r\n?|\n/)), lineStart + 1) != null;
}

/** Show a rendered code block's fold state: the block's collapsed class,
 *  and its chevron's look, aria-expanded and label. */
function syncCodeFold(pre: HTMLElement, fold: HTMLElement, collapsed: boolean): void {
  pre.classList.toggle("nf-rendered-code-collapsed", collapsed);
  fold.classList.toggle("is-collapsed", collapsed);
  fold.setAttribute("aria-expanded", String(!collapsed));
  fold.setAttribute("aria-label", t(collapsed ? "Expand code block" : "Collapse code block"));
}

/**
 * Pair a rendered caption with its block: the classes that close the gap
 * between them, and for code the fold button that honours the caption's
 * saved collapsed state. Safe to call again for the same pair, and again
 * with a newer caption: the block takes that caption's state.
 */
function bindCaptionOwner(
  caption: HTMLElement,
  captionBlock: HTMLElement,
  owner: Element | null
): void {
  const kind = caption.dataset.nfKind;
  if (kind === "code" && owner?.matches(".multitabs, .block-language-multitabs")) {
    caption.classList.add("nf-tabs-caption");
    caption.classList.remove("nf-inline-code-caption-collapsed");
    caption.querySelectorAll(":scope > .nf-inline-caption-fold, :scope > .nf-inline-caption-code").forEach((el) => el.remove());
    captionBlock.classList.add("nf-image-caption-block");
    return;
  }
  if (kind === "image") {
    owner?.classList.add("nf-captioned-image");
    captionBlock.classList.add("nf-image-caption-block");
    return;
  }
  if (kind === "table") {
    owner?.classList.add("nf-captioned-table");
    captionBlock.classList.add("nf-table-caption-block");
    return;
  }
  if (kind !== "code" || owner?.tagName !== "PRE") return;
  const pre = owner as HTMLPreElement;
  const collapsed = caption.dataset.nfCollapsed === "true";
  pre.classList.add("nf-captioned-code");
  captionBlock.classList.add("nf-code-caption-block");
  // Reading view keeps an unchanged section's DOM: folding in Live Preview
  // rewrites only the caption row, so only the caption's section renders
  // again and binds to the <pre> kept from before. The block follows the
  // caption's state, not the one it was drawn with.
  const bound = pre.querySelector<HTMLElement>(":scope > .nf-rendered-code-fold");
  if (bound) {
    syncCodeFold(pre, bound, collapsed);
    return;
  }
  const fold = pre.createEl("button", { cls: "nf-rendered-code-fold", attr: { type: "button" } });
  syncCodeFold(pre, fold, collapsed);
  setIcon(fold, "chevron-down");
  fold.addEventListener("click", (evt) => {
    evt.preventDefault();
    evt.stopPropagation();
    const nextCollapsed = !pre.classList.contains("nf-rendered-code-collapsed");
    // This postprocessor also renders Callout bodies inside Live
    // Preview, where an editor does exist. There the caption row is
    // the single source of truth, so write the state back instead of
    // styling the DOM: a class alone would be discarded the moment
    // the Callout re-rendered. Reading view has no editor to reach,
    // and folding stays a view-local affordance there.
    const target = captionSourceTarget(caption);
    if (target?.kind === "code") {
      const doc = target.view.state.doc;
      const fence = fenceAt(cachedFences(doc), target.ownerLine);
      if (fence) {
        // Folding is a view action: moving the caret into the block
        // would open the surrounding Callout as a side effect.
        codeFoldClick(
          target.view,
          fence.startLine,
          codeCaptionMeta(doc, fence)?.caption ?? "",
          nextCollapsed
        );
        return;
      }
    }
    syncCodeFold(pre, fold, nextCollapsed);
  });
}

/** The image, code or table caption that opens a Reading-view section. */
function sectionLeadCaption(
  section: Element | null
): { caption: HTMLElement; captionBlock: HTMLElement } | null {
  const first = (section?.matches('small.nf-caption') ? section : section?.firstElementChild) as HTMLElement | null | undefined;
  if (!first) return null;
  const caption =
    first.tagName === "P" ? (first.firstElementChild as HTMLElement | null) : first;
  if (
    !caption?.matches?.(
      'small.nf-caption[data-nf-kind="code"], small.nf-caption[data-nf-kind="image"], small.nf-caption[data-nf-kind="table"]'
    )
  ) {
    return null;
  }
  return { caption, captionBlock: first };
}


  return { codeFoldClick, editBlockCaption, ownedBlockCaption, captionSourceTarget,
    captionOwnerIn, captionOwnedInSource, bindCaptionOwner, sectionLeadCaption, queryAllIn };
}
