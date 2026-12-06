import { Notice, TFile, normalizePath, Menu, type MenuItem, type App } from "obsidian";
import { EditorView } from "@codemirror/view";
import type { Text } from "@codemirror/state";
import type { BlockRange } from "../blocks/model";
import type { EditorOperationScope } from "../../shared/editor/operation-scope";
import type { BlockHue as PaletteColor } from "./color";
import { FACTION_COLORS } from "../styles/faction-colors";
import type { FenceRange } from "../columns/types";
import { installColorMenuPointerScroll } from "./color-menu-scroll";

export function createBlockPageActions(deps: Record<string, any>) {
  const { RE_BLANK, RE_LIST_MARKER, PALETTE_COLORS,
    COLOR_LABEL_KEYS, paletteTextColor, paletteForCss,
    fenceAt, isTableRow, parseCalloutHeader, blockColorSupport, currentBlockColors,
    blockTextColorChanges, setBlockBgMarker, findBlockBgMarker, innerBlockAt,
    t, inColumnEditor, toggleTitleFromLine, dedentLines, sourcePathForEditorView, cachedFences,
  } = deps;
function frontmatterEndLine(doc: Text): number {
  if (doc.lines < 2 || !/^---[ \t]*$/.test(doc.line(1).text)) return 0;
  for (let n = 2; n <= doc.lines; n++) {
    if (/^(?:---|\.\.\.)[ \t]*$/.test(doc.line(n).text)) return n;
  }
  return 0;
}

/**
 * Which colours `block` can take. The line rules are block-color.ts's
 * (blockColorSupport, given the raw first row and the row below it, so a
 * setext heading is seen); on top of them: frontmatter, fences, tables and
 * Callout / toggle / column headers (which carry their own colour) take
 * none, and neither does a heading — a colour span in a heading leaks into
 * its [[#heading]] links and the outline.
 */
function blockColorTarget(
  doc: Text,
  block: BlockRange,
  fences: FenceRange[]
): { text: boolean; background: boolean } {
  const none = { text: false, background: false };
  if (block.startLine < 1 || block.startLine > doc.lines) return none;
  if (block.startLine <= frontmatterEndLine(doc) || fenceAt(fences, block.startLine)) return none;
  const first = doc.line(block.startLine).text;
  if (isTableRow(first) || parseCalloutHeader(first)) return none;
  const next = block.startLine < doc.lines ? doc.line(block.startLine + 1).text : null;
  const support = blockColorSupport(first, next);
  // Text only is what a heading gets from the module (ATX or setext).
  return support.background ? support : none;
}

/** The block's colours as the menus check them: palette names or null. */
function blockColorValues(
  doc: Text,
  block: BlockRange
): { text: PaletteColor | null; bg: PaletteColor | null } {
  const current = currentBlockColors(doc, block);
  return {
    text: current.text ? paletteForCss(current.text) : null,
    bg: current.background,
  };
}

/**
 * The edits that give `block` the colour `color` (null: back to default)
 * of `kind`: text wraps each content row in the toolbar's colour span, a
 * background is one marker at the end of the first row. [] when nothing
 * changes; null when the block cannot take that kind of colour at all.
 */
function blockColorChanges(
  doc: Text,
  block: BlockRange,
  fences: FenceRange[],
  kind: "text" | "bg",
  color: PaletteColor | null
): { from: number; to: number; insert: string }[] | null {
  const target = blockColorTarget(doc, block, fences);
  if (kind === "text") {
    if (!target.text) return null;
    const changes = blockTextColorChanges(doc, block, color ? paletteTextColor(color) : null) as { from: number; to: number; insert: string }[];
    return changes.filter((change) => change.insert !== doc.sliceString(change.from, change.to));
  }
  if (!target.background) return null;
  const first = doc.line(block.startLine);
  const next = block.startLine < doc.lines ? doc.line(block.startLine + 1).text : null;
  const text = setBlockBgMarker(first.text, color, next);
  if (text == null) return null;
  return text === first.text ? [] : [{ from: first.from, to: first.to, insert: text }];
}

/** Populate a shared two-column palette for block and text selection menus. */
function addBlockColorItems(
  menu: Menu,
  current: { text: string | null; bg: string | null },
  target: { text: boolean; background: boolean },
  apply: (kind: "text" | "bg", color: PaletteColor | null) => void,
  showFactionColors = false,
  defaultHighlight?: () => void
) {
  const root = (menu as unknown as { dom?: HTMLElement }).dom;
  root?.classList.add("nf-color-menu");
  if (root) installColorMenuPointerScroll(root);
  const twoColumns = target.text && target.background;
  const section = (kind: "text" | "bg") => {
    const bg = kind === "bg";
    const column = twoColumns && bg ? 2 : 1;
    let row = 1;
    const place = (item: MenuItem, factionStart = false) => {
      // Separate sections become separate menu-group elements when Obsidian
      // sorts the menu, giving each column its own scroll container.
      item.setSection(bg ? "nf-color-background" : "nf-color-text");
      const internal = item as unknown as { dom?: HTMLElement; iconEl?: HTMLElement };
      const element = internal.dom ?? internal.iconEl?.closest<HTMLElement>(".menu-item");
      if (!element) return;
      element.classList.add("nf-color-menu-item");
      if (bg) element.classList.add("is-background-column");
      if (factionStart) element.classList.add("is-faction-start");
      element.style.gridColumn = String(column);
      element.style.gridRow = String(row);
    };
    menu.addItem((item) => {
      item.setTitle(t(bg ? "Background color" : "Text color")).setIsLabel(true);
      place(item);
    });
    row++;
    const colorItem = (color: PaletteColor, name: string, css: string, factionStart = false) => {
      menu.addItem((item) => {
        item.setTitle(name)
          .setIcon(bg ? "square" : "baseline")
          .setChecked(current[kind] === color)
          .onClick(() => apply(kind, color));
        const icon = (item as unknown as { iconEl?: HTMLElement }).iconEl;
        if (icon) {
          icon.style.color = css;
          icon.classList.add("nf-menu-swatch", bg ? "is-bg" : "is-text");
        }
        place(item, factionStart);
      });
      row++;
    };
    for (const color of PALETTE_COLORS as readonly PaletteColor[]) {
      colorItem(color, t(COLOR_LABEL_KEYS[color]), bg ? `rgb(var(--nf-${color}-rgb))` : paletteTextColor(color));
    }
    if (showFactionColors) {
      FACTION_COLORS.forEach((color, index) => colorItem(color.id, color.name, color.hex, index === 0));
    }
    menu.addItem((item) => {
      item.setTitle(t("Default")).setIcon("ban")
        .setChecked(current[kind] == null)
        .onClick(() => apply(kind, null));
      place(item);
    });
    if (bg && defaultHighlight) {
      row++;
      menu.addItem((item) => {
        item.setTitle(t("Default highlight (==)")).setIcon("highlighter")
          .setChecked(current.bg === "default").onClick(defaultHighlight);
        place(item);
      });
    }
  };
  if (target.text) section("text");
  if (target.background) section("bg");
}

/**
 * What a slash colour entry does to the block holding row `lineNo`, the
 * query already gone and the caret at `caret`: the changes, and where the
 * caret goes (null: where the edit maps it). A background rewrites the
 * block's first row, so its caret is placed explicitly: at the same column
 * when text follows it, else at the end of the content — before the marker,
 * never after it (text typed after the marker leaves it mid-row, where it
 * no longer counts), and past the marker's space when the writer had typed
 * one before the "/". A notice instead when the block takes no colour of
 * that kind.
 */
function slashBlockColorPlan(
  doc: Text,
  lineNo: number,
  kind: "text" | "bg",
  color: PaletteColor,
  fences: FenceRange[] = cachedFences(doc),
  caret: number | null = null
): { changes: { from: number; to: number; insert: string }[]; caret: number | null } | { notice: string } {
  const nothing = { notice: t("Nothing to color in this block") };
  const block = innerBlockAt(doc, lineNo, fences);
  if (!block) return nothing;
  const changes = blockColorChanges(doc, block, fences, kind, color);
  if (changes == null) return nothing;
  if (kind === "text") return changes.length ? { changes, caret: null } : nothing;
  const first = doc.line(block.startLine);
  const text = changes[0]?.insert ?? first.text;
  const marker = findBlockBgMarker(text);
  if (!marker) return { changes, caret: null };
  if (caret == null || caret < first.from || caret > first.to) {
    // The caret is on another row of the block: the edit maps it.
    return { changes, caret: caret == null ? first.from + marker.from : null };
  }
  const col = caret - first.from;
  const after = first.text.slice(col);
  if (after.trim() !== "" && col <= marker.from) return { changes, caret };
  const spaced = /\s$/.test(first.text.slice(0, col)) && text[marker.from] === " ";
  return { changes, caret: first.from + marker.from + (spaced ? 1 : 0) };
}

/** Core Note composer, whose "Extract current selection…" moves text to
 *  another note; its command acts on the active editor's selection. */
function noteComposerEnabled(app: App): boolean {
  const plugins = (app as unknown as {
    internalPlugins?: { getEnabledPluginById?(id: string): unknown };
  }).internalPlugins;
  return !!plugins?.getEnabledPluginById?.("note-composer");
}

/** Select rows `startLine`…`endLine` whole and hand them to Note
 *  composer's split-file, which asks for the note to move them into. */
function moveBlockToNote(app: App, view: EditorView, startLine: number, endLine: number) {
  const doc = view.state.doc;
  if (startLine < 1 || endLine > doc.lines) return;
  view.dispatch({ selection: { anchor: doc.line(startLine).from, head: doc.line(endLine).to } });
  view.focus();
  (app as unknown as { commands: { executeCommandById(id: string): boolean } }).commands.executeCommandById(
    "note-composer:split-file"
  );
}

const RE_PAGE_TITLE_DROP = /[\\/:*?"<>|#^[\]]/g;

/**
 * "Turn into page": the new note's title and content, and the rows the
 * link replaces. The title is the first row's text (its Markdown prefix,
 * HTML tags, a block id and the characters a file name cannot hold taken
 * out), at most 100 characters, "Untitled" when nothing is left. The
 * content is the block, dedented. A list or to-do item keeps its marker
 * (not the box) in front of the link. Null for what is no page: code,
 * tables, containers, rows inside one, and blank blocks.
 */
function turnIntoPagePlan(
  doc: Text,
  block: BlockRange,
  fences: FenceRange[]
): { title: string; content: string; from: number; to: number; keepPrefix: string } | null {
  if (block.startLine < 1 || block.endLine > doc.lines || block.startLine > block.endLine) return null;
  if (block.quotePrefix || fenceAt(fences, block.startLine)) return null;
  const first = doc.line(block.startLine).text;
  if (RE_BLANK.test(first) || isTableRow(first) || parseCalloutHeader(first)) return null;
  const lines: string[] = [];
  for (let n = block.startLine; n <= block.endLine; n++) lines.push(doc.line(n).text);
  const title =
    toggleTitleFromLine(first)
      .replace(/\s+\^[A-Za-z0-9-]+\s*$/, "")
      .replace(/<[^<>]*>/g, "")
      .replace(RE_PAGE_TITLE_DROP, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100)
      .trim() || t("Untitled");
  const list = RE_LIST_MARKER.exec(first);
  return {
    title,
    content: dedentLines(lines).join("\n"),
    from: doc.line(block.startLine).from,
    to: doc.line(block.endLine).to,
    keepPrefix: list ? `${list[1]}${list[2]} ` : "",
  };
}

/** Write the block into a new note beside this one (Obsidian's new-note
 *  location) and put a link to it where the block was, in one edit. The
 *  note changing meanwhile leaves the block where it is. */
async function turnBlockIntoPage(
  app: App,
  view: EditorView,
  block: BlockRange,
  fences: FenceRange[],
  operations?: EditorOperationScope
) {
  const plan = turnIntoPagePlan(view.state.doc, block, fences);
  const srcPath = sourcePathForEditorView(app.workspace, view);
  const src = srcPath ? app.vault.getAbstractFileByPath(srcPath) : null;
  if (!plan || !(src instanceof TFile)) return;
  const doc = view.state.doc;
  const op = operations?.capture(view, () => sourcePathForEditorView(app.workspace, view)) ?? null;
  const current = () => (op ? op.isCurrent() : view.state.doc === doc);
  try {
    const parent = app.fileManager.getNewFileParent(src.path);
    const dir = !parent || parent.path === "/" || parent.path === "" ? "" : `${parent.path}/`;
    let path = normalizePath(`${dir}${plan.title}.md`);
    for (let i = 1; app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${dir}${plan.title} ${i}.md`);
    const file = await app.vault.create(path, plan.content);
    if (!current()) {
      new Notice(t("The note changed, so the block was left in place."));
      return;
    }
    view.dispatch({
      changes: {
        from: plan.from,
        to: plan.to,
        insert: plan.keepPrefix + app.fileManager.generateMarkdownLink(file, src.path),
      },
      userEvent: "input.turn-into-page",
    });
  } catch (error) {
    console.error("Notion Operation: turning a block into a page failed", error);
    new Notice(t("Could not create the page."));
  } finally {
    op?.finish();
  }
}

/** "Move to…" (with Note composer on) and "Turn into page" for rows
 *  `span`: the handle menu's block, or a contiguous block selection. */
function addPageActionItems(
  menu: Menu,
  app: App,
  view: EditorView,
  span: BlockRange,
  fences: FenceRange[],
  operations?: EditorOperationScope
): boolean {
  const doc = view.state.doc;
  let added = false;
  const blank = RE_BLANK.test(doc.line(span.startLine).text);
  if (noteComposerEnabled(app) && !span.quotePrefix && !inColumnEditor(view) && !blank) {
    menu.addItem((item) =>
      item
        .setTitle(t("Move to…"))
        .setIcon("folder-input")
        .onClick(() => moveBlockToNote(app, view, span.startLine, span.endLine))
    );
    added = true;
  }
  if (!inColumnEditor(view) && turnIntoPagePlan(doc, span, fences)) {
    menu.addItem((item) =>
      item
        .setTitle(t("Turn into page"))
        .setIcon("file-plus")
        .onClick(() => void turnBlockIntoPage(app, view, span, fences, operations))
    );
    added = true;
  }
  return added;
}

/** Blocks that sit one after another with only blank rows between them,
 *  at one level, as one span; null otherwise. */
function contiguousBlockSpan(doc: Text, blocks: readonly BlockRange[]): BlockRange | null {
  if (blocks.length === 0) return null;
  const sorted = [...blocks].sort((a, b) => a.startLine - b.startLine);
  const prefix = sorted[0].quotePrefix;
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const next = sorted[i];
    if (next.quotePrefix !== prefix || next.startLine <= prev.endLine) return null;
    for (let n = prev.endLine + 1; n < next.startLine; n++) {
      if (!RE_BLANK.test(doc.line(n).text)) return null;
    }
  }
  return {
    startLine: sorted[0].startLine,
    endLine: sorted[sorted.length - 1].endLine,
    ...(prefix ? { quotePrefix: prefix } : {}),
  };
}


  return { frontmatterEndLine, blockColorTarget, blockColorValues, blockColorChanges,
    addBlockColorItems, slashBlockColorPlan, noteComposerEnabled, moveBlockToNote,
    turnIntoPagePlan, turnBlockIntoPage, addPageActionItems, contiguousBlockSpan };
}
