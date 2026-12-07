import { Menu, type App, type MenuItem } from "obsidian";
import type { EditorOperationScope } from "../../shared/editor/operation-scope";
import type { EditorView } from "@codemirror/view";
import type { BlockRange } from "./model";
import type { BlockWrapKind } from "./operations";
import { fenceLineParts } from "../code-blocks/fence-model";
export type PaletteColor = string;
export type ColumnAlign = "left" | "center" | "right" | "none";
export type TableEditRecipe = { edit: (text: string, row: number, col: number) => string; target: (row: number, col: number, oldText: string, newText: string) => {row:number;col:number} };
export type FenceRange = { startLine:number; endLine:number; indent:number; closed:boolean; marker:string; bodyPrefix:string; quotePrefix:string; quoteDepth:number; markerOpener:boolean };

export function openBlockMenu(
  deps: Record<string, any>,
  app: App,
  view: EditorView,
  block: BlockRange,
  fences: FenceRange[],
  /** The pointer event that asked for the menu, or a screen point for
   *  the keyboard, the context menu and the selection toolbar. `left`
   *  opens the menu leftwards from the point (into the margin beside the
   *  handle); Obsidian falls back rightwards when there is no room. */
  anchor: MouseEvent | { x: number; y: number; left?: boolean },
  slashCommandsEnabled: boolean,
  columnsEnabled = false,
  toggleEnabled = false,
  /** Re-selects a block after Move up/down lands it, the way a drop
   *  does; without it the caret alone follows the block. */
  land?: (landed: number, spanLines: number, inside?: boolean) => void,
  /** Runs once when the menu closes, after the menu's own cleanup. */
  onHide?: () => void,
  /** The plugin's operation scope: Turn into page leaves the block alone
   *  when the note changes while the new page is written. */
  operations?: EditorOperationScope,
  factionColorsEnabled = false
) {
  const doc = view.state.doc;
  const blockText = doc.sliceString(
    doc.line(block.startLine).from,
    doc.line(block.endLine).to
  );
  const ownerDoc = view.dom.ownerDocument;
  const menuHost = ownerDoc.body.createDiv({ cls: "nf-block-menu-anchor" });
  const menu: Menu = deps.trackMenu(
    deps.tagBlockMenu(new Menu()).setUseNativeMenu(false).setParentElement(menuHost),
    () => {
      menuHost.remove();
      if (!ownerDoc.querySelector(".nf-block-menu-anchor")) {
        ownerDoc.body.classList.remove(deps.BLOCK_MENU_OPEN_CLASS);
      }
      onHide?.();
    }
  );
  // Some Obsidian versions mount the menu outside its requested parent.
  (menu as unknown as { dom?: HTMLElement }).dom?.classList.add("nf-handle-menu");

  // The table toolbar and the handle menu are alternative controls for the
  // same block. Broadcast before showing so every editor in the leaf hides
  // its toolbar, including the nested editor that owns a rendered cell.
  ownerDoc.body.classList.add(deps.BLOCK_MENU_OPEN_CLASS);
  const OwnerEvent = ownerDoc.defaultView?.Event ?? Event;
  ownerDoc.dispatchEvent(new OwnerEvent(deps.BLOCK_MENU_OPEN_EVENT));

  const addLabel = (title: string) =>
    menu.addItem((item: MenuItem) => item.setTitle(deps.t(title)).setIsLabel(true));

  const blockFence = deps.fenceAt(fences, block.startLine);
  const isFence = blockFence != null;
  const isTabs = deps.isMultitabsFence(doc, blockFence);
  const quotePrefix = block.quotePrefix ?? "";
  const firstText = doc.line(block.startLine).text;
  const { rest: firstContent } = deps.splitQuoteMarkers(firstText, deps.quotePrefixDepth(quotePrefix));
  const isQuote = !isFence && deps.RE_QUOTE.test(firstContent);
  const headerType = isQuote && deps.quoteDepth(firstContent) === 1 ? deps.calloutHeaderAt(doc, block.startLine)?.type : undefined;
  const isColumns = headerType === deps.COLS_TYPE || headerType === deps.COL_TYPE;
  const isToggle = toggleEnabled && headerType === deps.TOGGLE_TYPE;
  if (isQuote && !isColumns) addLabel(isToggle ? "Toggle" : headerType ? "Callout" : "Quote");
  const isTable = !isFence && !isQuote && deps.isTableRow(firstText);
  const isImage = !isFence && deps.isImageBlockLine(firstContent);

  // The block reaches past the table when a caption row trails it, and a
  // caption is not a row any table transform may see. Every rewrite below
  // therefore addresses the table's own range.
  const tableRange = isTable ? deps.getTableRange(doc, block.startLine, fences) : null;
  const tableText = tableRange
    ? doc.sliceString(
        doc.line(tableRange.startLine).from,
        doc.line(tableRange.endLine).to
      )
    : blockText;
  if (isTable && tableRange) {
    addLabel("Table");
    const replaceTable = (make: (s: string) => string) =>
      view.dispatch({
        changes: {
          from: doc.line(tableRange.startLine).from,
          to: doc.line(tableRange.endLine).to,
          insert: make(tableText),
        },
        userEvent: "input",
      });
    menu.addItem((item: MenuItem) =>
      item
        .setTitle(deps.t("Add row at top"))
        .setIcon("arrow-up-to-line")
        .onClick(() => replaceTable(deps.tableAddRowTop))
    );
    menu.addItem((item: MenuItem) =>
      item
        .setTitle(deps.t("Add row at bottom"))
        .setIcon("arrow-down-to-line")
        .onClick(() => replaceTable(deps.tableAddRow))
    );
    menu.addItem((item: MenuItem) =>
      item
        .setTitle(deps.t("Add column on left"))
        .setIcon("arrow-left-to-line")
        .onClick(() => replaceTable((text) => deps.tableInsertColumn(text, 0, "left")))
    );
    menu.addItem((item: MenuItem) =>
      item
        .setTitle(deps.t("Add column on right"))
        .setIcon("arrow-right-to-line")
        .onClick(() => replaceTable(deps.tableAddColumn))
    );
    const tableSubmenu = (
      title: string,
      icon: string,
      populate: (submenu: Menu) => void
    ) =>
      menu.addItem((item: MenuItem) => {
        item.setTitle(deps.t(title)).setIcon(icon);
        const withSub = item as unknown as { setSubmenu?: () => Menu };
        if (typeof withSub.setSubmenu === "function") populate(deps.tagBlockMenu(withSub.setSubmenu()));
      });
    tableSubmenu("Table alignment", "align-horizontal-distribute-center", (submenu) => {
      const alignmentItems: { value: ColumnAlign; title: string; icon: string }[] = [
        { value: "none", title: "Default alignment", icon: "align-justify" },
        { value: "left", title: "Align left", icon: "align-left" },
        { value: "center", title: "Align center", icon: "align-center" },
        { value: "right", title: "Align right", icon: "align-right" },
      ];
      for (const alignment of alignmentItems) {
        submenu.addItem((item: MenuItem) =>
          item
            .setTitle(deps.t(alignment.title))
            .setIcon(alignment.icon)
            .onClick(() => replaceTable((text) => deps.tableSetAllAlignment(text, alignment.value)))
        );
      }
    });
    tableSubmenu("Table background", "paint-bucket", (submenu) => {
      const current = deps.tableBgColor(tableText);
      for (const color of deps.PALETTE_COLORS) {
        submenu.addItem((item: MenuItem) =>
          item
            .setTitle(deps.t(deps.COLOR_LABELS[color]))
            .setIcon("circle")
            .setChecked(current === color)
            .onClick(() => replaceTable((text) => deps.tableWithBg(text, color)))
        );
      }
      submenu.addSeparator();
      submenu.addItem((item: MenuItem) =>
        item
          .setTitle(deps.t("Remove color"))
          .setIcon("ban")
          .setChecked(current == null)
          .onClick(() => replaceTable((text) => deps.tableWithBg(text, null)))
      );
    });
    menu.addItem((item: MenuItem) =>
      item
        .setTitle(deps.t("Format table"))
        .setIcon("wand-2")
        .onClick(() => replaceTable(deps.formatTable))
    );
    menu.addSeparator();
  }

  if (isTable && tableRange) {
    const meta = deps.tableCaptionMeta(doc, tableRange.endLine);
    menu.addItem((item: MenuItem) =>
      item
        .setTitle(deps.t(meta?.caption ? "Edit caption" : "Add caption"))
        .setIcon("captions")
        .onClick(() =>
          deps.editBlockCaption(view, "table", tableRange.startLine)
        )
    );
    menu.addSeparator();
  }

  if (blockFence) {
    const meta = deps.codeCaptionMeta(doc, blockFence);
    const isHtmlEmbed = /^html-embed(?:[ \t]|$)/i.test(fenceLineParts(firstText)?.info.trimStart() ?? "");
    addLabel(isTabs ? "Tabs" : isHtmlEmbed ? "HTML" : "Code block");
    if (!isTabs && !isHtmlEmbed) menu.addItem((item: MenuItem) =>
      item
        .setTitle(deps.t(meta?.collapsed ? "Expand code block" : "Collapse code block"))
        .setIcon(meta?.collapsed ? "chevron-down" : "chevron-right")
        .onClick(() =>
          deps.codeFoldClick(
            view,
            blockFence.startLine,
            meta?.caption ?? "",
            !(meta?.collapsed ?? false)
          )
        )
    );
    menu.addItem((item: MenuItem) =>
      item
        .setTitle(deps.t(meta?.caption ? "Edit caption" : "Add caption"))
        .setIcon("captions")
        .setDisabled(isTabs && !blockFence.closed)
        .onClick(() =>
          deps.editBlockCaption(view, "code", blockFence.startLine)
        )
    );
    menu.addSeparator();
  } else if (isImage) {
    const meta = deps.imageCaptionMeta(doc, block.startLine);
    addLabel("Image");
    menu.addItem((item: MenuItem) => {
      item.setTitle(deps.t("Image size")).setIcon("scaling");
      const withSub = item as unknown as { setSubmenu?: () => Menu };
      // Without submenus the row becomes the label and the sizes follow.
      if (typeof withSub.setSubmenu === "function") {
        deps.addImageSizeItems(deps.styleHandleSubmenu(withSub.setSubmenu()).setNoIcon(), view, block.startLine);
      } else {
        item.setDisabled(true);
        deps.addImageSizeItems(menu, view, block.startLine);
      }
    });
    menu.addItem((item: MenuItem) => {
      item.setTitle(deps.t("Image alignment")).setIcon("align-center");
      const withSub = item as unknown as { setSubmenu?: () => Menu };
      if (typeof withSub.setSubmenu === "function") {
        deps.addImageAlignItems(deps.styleHandleSubmenu(withSub.setSubmenu()), view, block.startLine);
      } else {
        item.setDisabled(true);
        deps.addImageAlignItems(menu, view, block.startLine);
      }
    });
    menu.addItem((item: MenuItem) =>
      item
        .setTitle(deps.t(meta?.caption ? "Edit caption" : "Add caption"))
        .setIcon("captions")
        .onClick(() =>
          deps.editBlockCaption(view, "image", block.startLine)
        )
    );
    menu.addSeparator();
  }

  const calloutRepair = deps.nestedCalloutRepair(doc, block.startLine, fences);
  if (calloutRepair) {
    menu.addItem((item: MenuItem) =>
      item
        .setTitle(deps.t("Repair nested Callout"))
        .setIcon("wand-2")
        .onClick(() =>
          view.dispatch({
            changes: {
              from: calloutRepair.from,
              to: calloutRepair.to,
              insert: calloutRepair.insert,
            },
            userEvent: "input.repair-callout",
          })
        )
    );
    menu.addSeparator();
  }

  // Quote/Callout controls: pick (or assign) the Callout type and toggle
  // the fold marker. Downgrading one to a plain quote is the Turn-into
  // submenu's Quote row.
  // Column scaffolding is structure, not a Callout — retyping it would
  // shatter the layout, so nf-cols/nf-col blocks get the Columns section
  // instead.
  if (isToggle) {
    deps.addToggleStateItem(menu, view, block.startLine);
    // Every toggle and foldable Callout in the note at once, as the
    // "Collapse all toggles" / "Expand all toggles" commands do.
    const foldOptions = { toggles: toggleEnabled, skipLine: (n: number) => deps.fenceAt(fences, n) != null };
    for (const [mode, title, icon] of [
      ["collapse", deps.t("Collapse all in note"), "chevrons-down-up"],
      ["expand", deps.t("Expand all in note"), "chevrons-up-down"],
    ] as const) {
      const changes = deps.planToggleFold(doc, mode, foldOptions);
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(title)
          .setIcon(icon)
          .setDisabled(changes.length === 0)
          .onClick(() => {
            if (changes.length && view.state.doc === doc) {
              view.dispatch({ changes, userEvent: deps.TOGGLE_FOLD_USER_EVENT });
            }
          })
      );
    }
    menu.addSeparator();
  } else if (isQuote && !isColumns) {
    if (headerType || !deps.parseCalloutHeader(firstText)) {
      menu.addItem((item: MenuItem) => {
        item.setTitle(deps.t("Callout type")).setIcon("megaphone");
        const withSub = item as unknown as { setSubmenu?: () => Menu };
        if (typeof withSub.setSubmenu === "function") {
          deps.addCalloutTypeItems(
            deps.styleHandleSubmenu(withSub.setSubmenu()),
            view,
            block.startLine
          );
        }
      });
    }
    if (headerType) {
      menu.addItem((item: MenuItem) => {
        item.setTitle(deps.t("Callout color")).setIcon("palette");
        const withSub = item as unknown as { setSubmenu?: () => Menu };
        if (typeof withSub.setSubmenu === "function") {
          deps.addCalloutColorItems(
            deps.styleHandleSubmenu(withSub.setSubmenu()),
            view,
            block.startLine
          );
        }
      });
    }
    if (headerType && headerType !== deps.TOGGLE_TYPE) {
      // The card opens beside the Callout's own icon, or where the menu was.
      const at = "clientX" in anchor ? { x: anchor.clientX, y: anchor.clientY } : anchor;
      menu.addItem((item: MenuItem) =>
        item
          .setTitle(deps.t("Icon…"))
          .setIcon("smile")
          .onClick(() =>
            deps.openCalloutIconPicker(
              app,
              view,
              block.startLine,
              deps.calloutIconRect(view, block.startLine) ?? new DOMRect(at.x, at.y, 0, 0)
            )
          )
      );
    }
    if (headerType) deps.addCalloutFoldItem(menu, view, block.startLine);
    menu.addSeparator();
  }

  // Retype the block, or wrap it in a container: a Callout keeps the text
  // as its content, a toggle keeps the first line as its title, a fence
  // takes the whole thing as code. Which blocks can be retyped is
  // deps.canTurnBlockInto's call and what each container refuses is
  // deps.canWrapBlockInto's, so the menu and the commands agree.
  const turnable = deps.canTurnBlockInto(doc, block, fences);
  const wraps = (deps.WRAP_INTO as {kind: BlockWrapKind}[]).map((entry: {kind: BlockWrapKind}) => entry.kind).filter(
    (kind: BlockWrapKind) =>
      (kind !== "toggle" || toggleEnabled) && deps.canWrapBlockInto(doc, block, fences, kind)
  );
  // With toggles switched off an nf-toggle is shown as the Callout it is.
  const currentType = turnable ? deps.blockTypeAt(doc, block) : null;
  const onTurn: (entry: {prefix: string}) => void = (entry) => deps.turnBlockInto(view, block, entry.prefix, fences);
  const onWrap: (kind: BlockWrapKind) => void = (kind) => deps.wrapBlockInto(view, block, kind, fences);
  deps.addTurnIntoSection(menu, ownerDoc, app, {
    current: currentType === "toggle" && !toggleEnabled ? "callout" : currentType,
    turnable,
    wraps,
    onTurn,
    onWrap,
  });
  // Block color: the whole block's text colour or background, beside Turn
  // into (not offered where the block takes neither, headings included).
  const colorTarget = deps.blockColorTarget(doc, block, fences);
  const colored = colorTarget.text || colorTarget.background;
  if (colored) {
    const apply = (kind: "text" | "bg", color: PaletteColor | null) => {
      const now = view.state.doc;
      const changes = deps.blockColorChanges(now, block, deps.cachedFences(now), kind, color);
      if (changes?.length) view.dispatch({ changes, userEvent: "input.block-color" });
    };
    const current = deps.blockColorValues(doc, block);
    let inline = false;
    menu.addItem((item: MenuItem) => {
      item.setTitle(deps.t("Color")).setIcon("nf-block-color");
      const withSub = item as unknown as { setSubmenu?: () => Menu };
      if (typeof withSub.setSubmenu === "function") {
        deps.addBlockColorItems(deps.styleHandleSubmenu(withSub.setSubmenu()), current, colorTarget, apply, factionColorsEnabled);
      } else {
        // No submenus: the row becomes the label, the colours follow.
        item.setIsLabel(true);
        inline = true;
      }
    });
    if (inline) deps.addBlockColorItems(menu, current, colorTarget, apply, factionColorsEnabled);
  }
  // Existing column rows retain their own structural controls; converting
  // an ordinary block to columns is available from the slash menu and drag.
  const blockIsBlank = deps.RE_BLANK.test(doc.line(block.startLine).text);
  if (columnsEnabled && headerType === deps.COLS_TYPE && !quotePrefix &&
      deps.indentWidth(doc.line(block.startLine).text) === 0) {
    addLabel("Columns");
    deps.addColumnsMenuItems(menu, view, block);
  }

  menu.addItem((item: MenuItem) =>
    item
      .setTitle(deps.t("Insert block above"))
      .setIcon("plus")
      .onClick(() => deps.insertBlockAbove(view, block, slashCommandsEnabled))
  );
  menu.addItem((item: MenuItem) =>
    item
      .setTitle(deps.t("Insert block below"))
      .setIcon("plus")
      .onClick(() => deps.insertBlockBelow(view, block, slashCommandsEnabled))
  );
  menu.addItem((item: MenuItem) =>
    item
      .setTitle(deps.t("Duplicate"))
      .setIcon("copy-plus")
      .onClick(() => {
        const copy = deps.duplicateBlockChange(doc, { ...block, quotePrefix });
        view.dispatch({
          changes: { from: copy.from, insert: copy.insert },
          // Caret on the copy, the way the Duplicate command lands there.
          selection: { anchor: copy.from + copy.copyOffset },
          userEvent: "input.duplicate",
        });
        // The copy is selected and flashes where it landed, like a moved
        // block; without a lander the caret alone marks it.
        land?.(copy.copyLine, block.endLine - block.startLine + 1, Boolean(quotePrefix));
      })
  );
  // A link to the block: headings link by their text, anything else gets
  // (or reuses) an Obsidian block id. A row inside a Callout has no id of
  // its own — the Callout is the block Obsidian can address — so the rows
  // stay out of its menu.
  if (deps.blockLinkable(doc, block, fences)) {
    menu.addItem((item: MenuItem) =>
      item
        .setTitle(deps.t("Copy link to block"))
        .setIcon("link")
        .onClick(() => deps.copyBlockLink(app, view, block, fences, false))
    );
    menu.addItem((item: MenuItem) =>
      item
        .setTitle(deps.t("Copy embed"))
        .setIcon("file-input")
        .onClick(() => deps.copyBlockLink(app, view, block, fences, true))
    );
  }
  // Across notes: move the block with Note composer, or make it a page of
  // its own and leave a link behind.
  if (!blockIsBlank) deps.addPageActionItems(menu, app, view, block, fences, operations);
  menu.addItem((item: MenuItem) =>
    item
      .setTitle(deps.t("Delete block"))
      .setIcon("trash-2")
      .setWarning(true)
      .onClick(() => {
        const { from, to } = deps.protectedBlockRemovalRange(doc, block);
        view.dispatch({ changes: { from, to }, userEvent: "delete.block" });
      })
  );

  if (!isImage) {
    const stats = deps.blockStats(blockText);
    const statsTitle = ownerDoc.createDocumentFragment();
    const statsBox = ownerDoc.createElement("span");
    statsBox.className = "nf-block-menu-stats";
    const words = ownerDoc.createElement("span");
    words.textContent = `${stats.words} ${stats.words === 1 ? "word" : "words"}`;
    const characters = ownerDoc.createElement("span");
    characters.textContent = `${stats.characters} ${stats.characters === 1 ? "character" : "characters"}`;
    statsBox.append(words, characters);
    statsTitle.appendChild(statsBox);
    menu.addItem((item: MenuItem) => item.setTitle(statsTitle).setIsLabel(true));
  }

  // Duck-typed rather than instanceof: a popout window's MouseEvent is
  // not the main window's MouseEvent.
  if ("clientX" in anchor) menu.showAtMouseEvent(anchor);
  else menu.showAtPosition(anchor, ownerDoc);
}
