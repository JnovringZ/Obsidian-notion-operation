import { App, Menu, Notice, Platform, TFile } from "obsidian";
import type { Hotkey } from "obsidian";
import { EditorView } from "@codemirror/view";
import type { Text } from "@codemirror/state";
import type { BlockRange } from "./model";
import type { BlockTextChange, BlockWrapKind } from "./operations";
import type { FenceRange } from "../columns/types";
import type { OperationLikeSettings } from "../../app/settings";
import type { HelpRow, HelpSection } from "../../shared/ui/help-sections";
import { t } from "../../shared/i18n";

export type BlockType =
  | "text" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "todo" | "bullet" | "number" | "quote"
  | "callout" | "toggle";

type BlockActionId =
  | "open-block-menu"
  | "insert-block-below"
  | "insert-block-above"
  | "move-block-up"
  | "move-block-down"
  | "duplicate-block";

interface TurnIntoEntry {
  id: string;
  title: string;
  command: string;
  icon: string;
  prefix: string;
  digit?: string;
}

interface WrapIntoEntry {
  kind: BlockWrapKind;
  title: string;
  command: string;
  icon: string;
  key?: string;
}

interface BlockMenuCommandDependencies extends Record<string, any> {
  TURN_INTO: TurnIntoEntry[];
  WRAP_INTO: WrapIntoEntry[];
  TURN_INTO_MODIFIERS: ("Mod" | "Alt" | "Shift")[];
  BLOCK_ACTION_CHORDS: Record<BlockActionId, Hotkey | null>;
}

export function createBlockMenuCommands(deps: BlockMenuCommandDependencies) {
    const {
      TURN_INTO, WRAP_INTO, TURN_INTO_MODIFIERS, BLOCK_ACTION_CHORDS,
      blockActionChord, commandShortcut, pluginDefaultHotkeys,
      RE_LINE_PREFIX, RE_BLOCK_ID_ROW, RE_BLOCK_ID_TAIL, RE_HEADING, RE_HR,
      RE_LIST, RE_BLANK, RE_QUOTE, fenceAt, isTableRow,
      opensQuote, parseToggleHeader, parseCalloutHeader, isScaffoldCallout,
      quotePrefixDepth, splitQuoteMarkers, parseBlockCaption, turnBlockChange,
      lineContentSpan, sourcePathForEditorView, styleHandleSubmenu,
      chordLabel,
    } = deps;

    const BLOCK_ACTION_LABELS: Record<BlockActionId, string> = {
      "open-block-menu": "Open block menu",
      "insert-block-below": "Insert block below",
      "insert-block-above": "Insert block above",
      "move-block-up": "Move block up",
      "move-block-down": "Move block down",
      "duplicate-block": "Duplicate block",
    };

    function chordText(modifiers: readonly string[], key: string): string {
      return chordLabel([...modifiers], key);
    }

    function commandChord(app: App | null, id: string, fallback: Hotkey | null): string | null {
      return commandShortcut(app, `notion-operation:${id}`, fallback);
    }

  function editorHelpSections(
    settings: OperationLikeSettings,
    app: App | null = null
  ): HelpSection[] {
    const cmd = (id: string, fallback: Hotkey | null) => commandChord(app, id, fallback);
    const appCmd = (id: string, fallback: string | null) => commandShortcut(app, id, fallback);
    const key = (modifiers: readonly string[], k: string) => chordText(modifiers, k);
    /** A row for each chord that exists; a row with none is left out. */
    const rowsOf = (rows: { keys: (string | null)[]; desc: string }[]): HelpRow[] =>
      rows.flatMap((row) =>
        row.keys.every((k): k is string => k != null) ? [{ keys: row.keys, desc: row.desc }] : []
      );

    const turnInto: HelpRow[] = rowsOf([
      ...TURN_INTO.map((entry) => ({
        keys: [cmd(`turn-into-${entry.id}`, entry.digit ? { modifiers: TURN_INTO_MODIFIERS, key: entry.digit } : null)],
        desc: entry.title,
      })),
      ...WRAP_INTO.filter((entry) => entry.kind !== "toggle" || settings.toggleBlocks).map((entry) => ({
        keys: [cmd(`wrap-into-${entry.kind}`, entry.key ? { modifiers: TURN_INTO_MODIFIERS, key: entry.key } : null)],
        desc: entry.title,
      })),
    ]);

    const blocks: HelpRow[] = rowsOf([
      ...(Object.keys(BLOCK_ACTION_CHORDS) as BlockActionId[]).map((id) => ({
        keys: [commandChord(app, id, blockActionChord(id))],
        desc: BLOCK_ACTION_LABELS[id],
      })),
      { keys: [cmd("clear-formatting", { modifiers: ["Mod"], key: "\\" })], desc: "Clear formatting" },
      { keys: [cmd("add-comment", { modifiers: ["Mod", "Shift"], key: "M" })], desc: "Add comment" },
      {
        keys: [cmd("apply-last-highlight-color", { modifiers: ["Mod", "Shift"], key: "H" })],
        desc: "Apply last used highlight",
      },
      { keys: [cmd("exit-code-block", { modifiers: ["Mod", "Shift"], key: "Enter" })], desc: "Exit code block" },
      // Only where it is bound: ⌘⌥T by default on macOS, nothing elsewhere.
      {
        keys: [appCmd("notion-operation:toggle-all-toggles", Platform.isMacOS ? "Mod+Alt+T" : null)],
        desc: "Collapse or expand all toggles",
      },
    ]);

    const selection: HelpRow[] = [
      ...(settings.blockSelectKey
        ? [{ keys: [key([], "Escape")], desc: "Select the block holding the caret" }]
        : []),
      { keys: [key([], "ArrowUp"), key([], "ArrowDown")], desc: "Select the block above or below" },
      { keys: [key(["Shift"], "ArrowUp"), key(["Shift"], "ArrowDown")], desc: "Extend the selection" },
      { keys: [key([], "Enter")], desc: "Return to writing after the selection" },
      { keys: [key(["Mod"], "A")], desc: "Select all blocks" },
      {
        keys: [key(["Mod"], "C"), key(["Mod"], "X"), key(["Mod"], "V")],
        desc: "Copy, cut, or paste over the selected blocks",
      },
      { keys: [key(["Mod"], "D")], desc: "Duplicate block" },
      { keys: [key([], "Backspace"), key([], "Delete")], desc: "Delete block" },
      {
        keys: [key(["Mod"], "B"), key(["Mod"], "I"), key(["Mod"], "U")],
        desc: "Bold, italic, or underline the selected text",
      },
      { keys: [key(["Mod"], "Enter")], desc: "Add or tick to-do boxes" },
      { keys: [key(["Alt"], "ArrowUp"), key(["Alt"], "ArrowDown")], desc: "Move the selected blocks" },
      { keys: [key([], "Tab"), key(["Shift"], "Tab")], desc: "Indent or outdent the selected blocks" },
    ];

    const toolbar: HelpRow[] = rowsOf([
      { keys: [key(["Alt"], "F10")], desc: "Focus the formatting toolbar" },
      { keys: [key([], "ArrowLeft"), key([], "ArrowRight")], desc: "Move between toolbar buttons" },
      { keys: [key([], "Escape")], desc: "Return to the text" },
      { keys: [appCmd("editor:toggle-bold", "Mod+B")], desc: "Bold" },
      { keys: [appCmd("editor:toggle-italics", "Mod+I")], desc: "Italic" },
      { keys: [appCmd("notion-operation:toggle-underline", "Mod+U")], desc: "Underline" },
      { keys: [appCmd("editor:toggle-strikethrough", null)], desc: "Strikethrough" },
      { keys: [appCmd("editor:toggle-code", null)], desc: "Inline code" },
      { keys: [appCmd("editor:insert-link", "Mod+K")], desc: "Insert or edit link" },
      { keys: [appCmd("notion-operation:open-text-color", null)], desc: "Text color" },
      { keys: [appCmd("notion-operation:open-highlight-color", null)], desc: "Highlight color" },
    ]);

    const shorthand: HelpRow[] = [
      ...(settings.slashCommands ? [{ keys: ["/"], desc: "Slash commands" }] : []),
      ...(settings.inputRules
        ? [
            {
              keys: [">!", "Space"],
              desc: 'Callout; ">!tip" picks the type, a trailing + or - makes it foldable',
            },
            { keys: ["[]", "Space"], desc: "To-do" },
          ]
        : []),
      { keys: ["#", "Space"], desc: "Heading 1" },
      { keys: ["##", "Space"], desc: "Heading 2" },
      { keys: ["-", "Space"], desc: "Bulleted list" },
      { keys: ["1.", "Space"], desc: "Numbered list" },
      { keys: [">", "Space"], desc: "Quote" },
      { keys: ["```"], desc: "Code block" },
    ];

    const sections: HelpSection[] = [
      { title: "Turn into", rows: turnInto },
      { title: "Blocks", rows: blocks },
      { title: "Block selection", rows: selection },
    ];
    if (settings.floatingToolbar) sections.push({ title: "Formatting toolbar", rows: toolbar });
    sections.push({ title: "Markdown shorthand", rows: shorthand });
    return sections;
  }

  /**
   * A menu row title with a faint chord hint at its right edge, the way
   * Notion's block menu teaches its shortcuts. MenuItem.setTitle takes a
   * DocumentFragment, so the hint is a real span (`.nf-menu-hint`) the
   * stylesheet can push to the edge; without a hint the plain title is
   * returned.
   */
  function menuTitleWithHint(
    ownerDoc: Document,
    title: string,
    hint: string | null
  ): string | DocumentFragment {
    if (!hint) return title;
    const fragment = ownerDoc.createDocumentFragment();
    fragment.createSpan({ cls: "nf-menu-title", text: title });
    // A plain space keeps an unstyled row readable ("Move up ⌥↑").
    fragment.appendChild(ownerDoc.createTextNode(" "));
    fragment.createSpan({ cls: "nf-menu-hint", text: hint });
    return fragment;
  }

  /**
   * Which of the turn-into types a block already is, read off its first
   * row's prefix (the quote markers of the containers the block sits in are
   * skipped, as is list nesting indentation). A Callout or toggle header is
   * that container, not a quote; the columns scaffolding, and anything else
   * the menu cannot retype into — such as a table row — reads as
   * text.
   */
  function blockTypeAt(doc: Text, block: BlockRange): BlockType {
    const text = doc.line(block.startLine).text;
    const content = splitQuoteMarkers(
      text,
      quotePrefixDepth(block.quotePrefix ?? "")
    ).rest;
    // A "[!type]" row in the middle of a quote is its text (see opensQuote).
    const opens = opensQuote(doc, block.startLine);
    if (opens && parseToggleHeader(content)) return "toggle";
    const callout = opens ? parseCalloutHeader(content) : null;
    if (callout) return isScaffoldCallout(callout.type) ? "text" : "callout";
    const m = content.replace(/^[ \t]+/, "").match(RE_LINE_PREFIX);
    if (!m) return "text";
    const prefix = m[1];
    if (prefix.startsWith("#")) {
      const level = prefix.trimEnd().length;
      return level >= 1 && level <= 6 ? `h${level}` as BlockType : "text";
    }
    if (prefix.startsWith(">")) return "quote";
    if (/\[.\]\s$/.test(prefix)) return "todo";
    return /^\d/.test(prefix) ? "number" : "bullet";
  }

  /**
   * The Turn-into rows shared by the handle menu and the block-selection
   * menu: every TURN_INTO entry with the block's current type checked, a
   * separator, then the containers the block may be wrapped into — each
   * row carrying its chord. In the handle menu they sit behind one
   * "Turn into · <current>" row when Obsidian offers submenus (a label plus
   * the same rows inline when it does not); `inline` puts them straight
   * into a menu that is nothing but this section. A Callout or toggle reads
   * as itself ("Turn into · Callout"), its own container row ticked.
   */
  function addTurnIntoSection(
    menu: Menu,
    ownerDoc: Document,
    app: App | null,
    options: {
      current: BlockType | null;
      turnable: boolean;
      wraps: BlockWrapKind[];
      inline?: boolean;
      onTurn: (entry: (typeof TURN_INTO)[number]) => void;
      onWrap: (kind: BlockWrapKind) => void;
    }
  ): boolean {
    const { current, turnable, wraps, onTurn, onWrap } = options;
    // A Callout or toggle is already its container: that row is listed,
    // ticked and inert, even though wrapping it again is not on offer.
    const isCurrentWrap = (kind: BlockWrapKind) =>
      (kind === "callout" || kind === "toggle") && current === kind;
    const listedWraps = WRAP_INTO.filter(
      (entry) => wraps.includes(entry.kind) || isCurrentWrap(entry.kind)
    );
    if (!turnable && listedWraps.length === 0) return false;
    const populate = (target: Menu, showHints = true) => {
      const addWrap = (entry: WrapIntoEntry) => {
        const isCurrent = isCurrentWrap(entry.kind);
        target.addItem((item) =>
          item
            .setTitle(showHints ? menuTitleWithHint(ownerDoc, entry.title, commandChord(
              app,
              `wrap-into-${entry.kind}`,
              entry.key ? { modifiers: TURN_INTO_MODIFIERS, key: entry.key } : null
            )) : entry.title)
            .setIcon(entry.icon)
            .setChecked(isCurrent)
            .onClick(() => {
              if (!isCurrent) onWrap(entry.kind);
            })
        );
      };
      const equation = listedWraps.find((entry) => entry.kind === "equation");
      if (turnable) {
        for (const entry of TURN_INTO) {
          target.addItem((item) =>
            item
              .setTitle(showHints ? menuTitleWithHint(ownerDoc, entry.title, commandChord(
                app,
                `turn-into-${entry.id}`,
                entry.digit ? { modifiers: TURN_INTO_MODIFIERS, key: entry.digit } : null
              )) : entry.title)
              .setIcon(entry.icon)
              .setChecked(current === entry.id)
              .onClick(() => onTurn(entry))
          );
          if (entry.id === "h6" && equation) addWrap(equation);
        }
        if (listedWraps.some((entry) => entry.kind !== "equation")) target.addSeparator();
      }
      for (const entry of listedWraps) {
        if (!turnable || entry.kind !== "equation") addWrap(entry);
      }
    };
    if (options.inline) {
      populate(menu);
      return true;
    }
    const label = !current
      ? null
      : current === "callout"
        ? t("Callout")
        : current === "toggle"
          ? t("Toggle")
          : turnable
            ? TURN_INTO.find((entry) => entry.id === current)?.title ?? null
            : null;
    let placed = false;
    menu.addItem((item) => {
      item.setTitle(label ? `${t("Turn into")} · ${label}` : t("Turn into")).setIcon("nf-turn-into");
      const withSub = item as unknown as { setSubmenu?: () => Menu };
      if (typeof withSub.setSubmenu === "function") {
        populate(styleHandleSubmenu(withSub.setSubmenu()), false);
        placed = true;
      } else {
        // No submenu support: the row becomes the section's label and the
        // rows follow it inline, as the menu always listed them.
        item.setTitle(t("Turn into")).setIsLabel(true);
      }
    });
    if (!placed) populate(menu);
    return true;
  }

  /**
   * Whether a line prefix can retype this block.
   *
   * A fenced code block or a table is a structure the prefix would corrupt.
   * A multi-line quote or Callout cannot be retyped one line at a time —
   * that would leave every remaining ">" row behind and split the block — so
   * it goes through the whole-block transform instead, which the scaffolding
   * types (columns) are excluded from: they own "Unwrap columns".
   */
  function canTurnBlockInto(
    doc: Text,
    block: BlockRange,
    fences: FenceRange[]
  ): boolean {
    if (fenceAt(fences, block.startLine)) return false;
    const first = doc.line(block.startLine).text;
    if (isTableRow(first)) return false;
    if (!isMultiLineQuoteBlock(doc, block)) return true;
    return !isScaffoldCallout(parseCalloutHeader(first)?.type);
  }

  /** A quote or Callout spanning more than its own first row. Only the
   *  levels of the containers the block sits in are skipped: a Callout
   *  nested in another keeps its own ">" and is a quote block too. */
  function isMultiLineQuoteBlock(doc: Text, block: BlockRange): boolean {
    if (block.endLine <= block.startLine) return false;
    const text = doc.line(block.startLine).text;
    return RE_QUOTE.test(
      splitQuoteMarkers(text, quotePrefixDepth(block.quotePrefix ?? "")).rest
    );
  }

  /**
   * The single edit behind "Turn into <type>". Shared by the block handle
   * menu and the turn-into commands so the pointer and the keyboard retype a
   * block identically. Returns false — dispatching nothing — for a block
   * `canTurnBlockInto` rejects, which is how the commands stay inert inside
   * a code fence or a table instead of damaging one.
   */
  function turnBlockInto(
    view: EditorView,
    block: BlockRange,
    prefix: string,
    fences: FenceRange[]
  ): boolean {
    const doc = view.state.doc;
    const change = turnBlockChange(doc, block, prefix, fences);
    if (!change) return false;
    view.dispatch({
      changes: change,
      selection: turnCaret(doc, view.state.selection.main, change),
      userEvent: "input.turninto",
    });
    return true;
  }

  /**
   * Where the caret lands after a turn-into rewrite.
   *
   * Only a line's leading prefix changes, so the text under the caret keeps
   * its distance from the end of its own line — CodeMirror's own mapping
   * would collapse a caret inside the replaced range to the range's start,
   * dropping the writer at the margin on every conversion. Returns undefined
   * when the caret sits outside the rewrite, where that mapping is right.
   */
  function turnCaret(
    doc: Text,
    caret: { head: number; empty: boolean },
    change: BlockTextChange
  ): { anchor: number } | undefined {
    if (!caret.empty) return undefined;
    if (caret.head < change.from || caret.head > change.to) return undefined;
    const caretLine = doc.lineAt(caret.head);
    const tail = caretLine.to - caret.head;
    const rows = change.insert.split("\n");
    // A title-less Callout header leaves no row behind, so the block can end
    // up one row shorter than it started; clamp rather than run off the end.
    let index = Math.min(
      caretLine.number - doc.lineAt(change.from).number,
      rows.length - 1
    );
    // A container retyped by its title gains a blank row under the title,
    // which moves every body row down by one: follow the caret's own text.
    const after = caretLine.text.slice(caret.head - caretLine.from);
    if (after && !rows[index].endsWith(after) && rows[index + 1]?.endsWith(after)) index++;
    let start = change.from;
    for (let n = 0; n < index; n++) start += rows[n].length + 1;
    const end = start + rows[index].length;
    // A caret parked inside the old marker has no text to keep its distance
    // from, so it would fall out at the row start. The content it was about
    // to be typing in front of begins after the new prefix.
    const content = start + (lineContentSpan(rows[index])?.from ?? 0);
  return { anchor: Math.max(Math.min(content, end), end - tail) };
}

/** Six base-36 characters, the shape Obsidian's own generated ids take. */
  function newBlockId(): string {
    let id = "";
    while (id.length < 6) id += Math.floor(Math.random() * 36).toString(36);
    return id;
  }

  /** A `$$` row on its own: the opener or closer of a display equation. */
  const RE_MATH_FENCE_ROW = /^\s*\$\$\s*$/;

  /**
   * Where a block's id lives, or where one goes. A paragraph or image
   * carries `^id` at the end of its last row; a list item carries it at the
   * end of its own first row (Obsidian's convention — the id then addresses
   * the item together with its children, never a child in its place). A
   * block whose last row cannot end that way — a table row, a fence closer,
   * a quote row, a `$$` closer or a caption — takes Obsidian's other
   * convention, a `^id` row after a blank seam (after the caption, when
   * there is one). `existing` is the id already there, in which case
   * nothing is to be inserted. Null for what cannot take an id: a heading
   * (which links by its text), a blank row, a divider (which stops being
   * one with anything after it) and a row inside a Callout — the Callout is
   * the block Obsidian addresses, not its rows.
   */
  function blockIdPlacement(
    doc: Text,
    block: BlockRange,
    fences: FenceRange[],
    id: string = newBlockId()
  ): { line: number; existing: string | null; insertAt: number; insertText: string; id: string } | null {
    if (block.quotePrefix) return null;
    const firstLine = doc.line(block.startLine);
    const first = firstLine.text;
    if (RE_HEADING.test(first)) return null;
    if (RE_HR.test(first)) return null;
    if (block.startLine === block.endLine && RE_BLANK.test(first)) return null;
    const last = doc.line(block.endLine);
    const own = last.text.match(RE_BLOCK_ID_ROW);
    if (own) {
      return { line: block.endLine, existing: own[1], insertAt: last.to, insertText: "", id: own[1] };
    }
    if (RE_LIST.test(first) && !fenceAt(fences, block.startLine)) {
      const tail = first.match(RE_BLOCK_ID_TAIL);
      if (tail) {
        return { line: block.startLine, existing: tail[1], insertAt: firstLine.to, insertText: "", id: tail[1] };
      }
      return { line: block.startLine, existing: null, insertAt: firstLine.to, insertText: ` ^${id}`, id };
    }
    // The seam form is decided by the block's last row: that is the row
    // a trailing id would otherwise land on.
    const container =
      fenceAt(fences, block.startLine) != null ||
      fenceAt(fences, block.endLine) != null ||
      isTableRow(last.text) ||
      RE_QUOTE.test(last.text) ||
      RE_MATH_FENCE_ROW.test(last.text) ||
      parseBlockCaption(last.text) != null;
    if (container) {
      return { line: block.endLine + 2, existing: null, insertAt: last.to, insertText: `\n\n^${id}`, id };
    }
    const tail = last.text.match(RE_BLOCK_ID_TAIL);
    if (tail) {
      return { line: block.endLine, existing: tail[1], insertAt: last.to, insertText: "", id: tail[1] };
    }
    return { line: block.endLine, existing: null, insertAt: last.to, insertText: ` ^${id}`, id };
  }

  /** Whether "Copy link" has anything to copy for this block. */
  function blockLinkable(doc: Text, block: BlockRange, fences: FenceRange[]): boolean {
    if (block.quotePrefix) return false;
    const first = doc.line(block.startLine).text;
    if (RE_HEADING.test(first)) return true;
    return blockIdPlacement(doc, block, fences, "x") != null;
  }

  /** A heading's text as an Obsidian link subpath spells it. */
  function headingLinkText(text: string): string {
    return text
      .replace(/^#{1,6}\s+/, "")
      .replace(/\s+#+\s*$/, "")
      .replace(/[#|^[\]]/g, "")
      .trim();
  }

  /**
   * Put a link to the block (or an embed of it) on the clipboard, writing a
   * block id into the note first when the block has none. Headings need no
   * id. The link is spelled the way the vault's link settings ask, so it
   * matches what Obsidian's own "Copy link" would produce.
   */
  function copyBlockLink(
    app: App,
    view: EditorView,
    block: BlockRange,
    fences: FenceRange[],
    embed: boolean
  ): void {
    const doc = view.state.doc;
    const path = sourcePathForEditorView(app.workspace, view);
    const file = path ? app.vault.getAbstractFileByPath(path) : null;
    if (!(file instanceof TFile)) return;
    const first = doc.line(block.startLine).text;
    let subpath: string;
    if (RE_HEADING.test(first)) {
      subpath = `#${headingLinkText(first)}`;
    } else {
      const placement = blockIdPlacement(doc, block, fences);
      if (!placement) return;
      if (!placement.existing) {
        view.dispatch({
          changes: { from: placement.insertAt, insert: placement.insertText },
          userEvent: "input.block-id",
        });
      }
      subpath = `#^${placement.id}`;
    }
    // An empty source path spells the link from outside the note
    // ("[[note#^id]]"): it is copied to be pasted somewhere else, and the
    // note's own path would shorten it to a same-note "[[#^id]]".
    const link = app.fileManager.generateMarkdownLink(file, "", subpath);
    void navigator.clipboard.writeText(embed ? `!${link}` : link);
    new Notice(t("Link copied"));
  }

  /** Where a handle opens its block menu: leftwards from just outside the
   *  handle, top-aligned with it, so the menu sits in the margin and covers
   *  none of the block's text. (Obsidian adds 2 px on each axis and opens
   *  rightwards instead when the margin is too narrow.) */
  function blockMenuAnchor(handle: { left: number; top: number }): {
    x: number;
    y: number;
    left: true;
  } {
    return { x: handle.left - 6, y: handle.top, left: true };
  }

  /** The chords a drag handle stands for, as a note after the row's
   *  description: "⌘⌥= Insert block below · ⌥↑ Move block up · …". */
  function blockChordNote(app: App): string {
    const ids: BlockActionId[] = [
      "insert-block-below",
      "move-block-up",
      "move-block-down",
      "duplicate-block",
    ];
    return ids
      .flatMap((id) => {
        const chord = commandChord(app, id, blockActionChord(id));
        return chord ? [`${chord} ${t(BLOCK_ACTION_LABELS[id])}`] : [];
      })
      .join(" · ");
  }

  /** The block chords the settings row lists, in its order: the chord
   *  Obsidian currently has for each command (the plugin's default while
   *  nothing is bound), then the command's name. The toggle row goes with
   *  the toggle feature. */
  function blockChordRows(
    app: App | null,
    settings: OperationLikeSettings
  ): { chord: string; label: string }[] {
    const defaults = new Map<string, Hotkey>();
    for (const { id, hotkey } of pluginDefaultHotkeys()) defaults.set(id, hotkey);
    const row = (id: string, label: string) => {
      const fallback = defaults.get(id);
      return { chord: commandChord(app, id, fallback ?? null) ?? "", label };
    };
    const rows: { chord: string; label: string }[] = [];
    for (const entry of TURN_INTO) rows.push(row(`turn-into-${entry.id}`, entry.title));
    for (const entry of WRAP_INTO) {
      if (entry.kind === "toggle" && !settings.toggleBlocks) continue;
      rows.push(row(`wrap-into-${entry.kind}`, entry.title));
    }
    for (const id of Object.keys(BLOCK_ACTION_CHORDS) as BlockActionId[]) {
      rows.push(row(id, t(BLOCK_ACTION_LABELS[id])));
    }
    return rows;
  }

  return {
    editorHelpSections,
    menuTitleWithHint,
    blockTypeAt,
    addTurnIntoSection,
    canTurnBlockInto,
    isMultiLineQuoteBlock,
    turnBlockInto,
    newBlockId,
    blockIdPlacement,
    blockLinkable,
    copyBlockLink,
    blockMenuAnchor,
    blockChordNote,
    blockChordRows,
    chordText,
    commandChord,
  };
}
