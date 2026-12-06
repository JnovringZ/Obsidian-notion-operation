import type { Editor, Hotkey } from "obsidian";
import { Notice } from "obsidian";
import type { EditorView } from "@codemirror/view";
import type OperationLikePlugin from "./plugin";
import type { TableStructureEdit } from "../features/tables";

export function createPluginCommandRegistrar(deps: Record<string, any>) {
  const {
    pluginDefaultHotkeys, TURN_INTO, WRAP_INTO, t, delimitedTextToTable,
    nestedCalloutRepair, cachedFences, RE_HTTP_URL, preferTsvOverHtml,
    tsvToMarkdownTable, formatTable, buildQuotedPasteForSelection, buildQuotedPaste,
    htmlToMarkdown, applyKeyPlan, fenceExitPlan, inFenceBody, openLinkPopover,
    registerToggleFoldCommands, fenceAt, findTocBlocks, applyTocRefresh,
    scanHeadings, registerCommentsList, registerPageStyle, clearInlineFormatting,
    toggleUnderline, TOOLBAR_HANDLES, tableInsertRow, tableInsertRowIndex,
    tableInsertColumn, tableDeleteRow, tableDeleteColumn, nearestTableDataRow,
    parseRow, tableEditRecipe, selectedUrlPaste, urlPasteAllowed,
  } = deps;
  return function registerCommands(plugin: OperationLikePlugin): void {
    // Every default chord comes from one list, which the tests check
    // against core Obsidian's own defaults.
    const defaultHotkeys = new Map<string, Hotkey[]>();
    for (const { id, hotkey } of pluginDefaultHotkeys()) {
      defaultHotkeys.set(id, [...(defaultHotkeys.get(id) ?? []), hotkey]);
    }
    const hotkeysFor = (id: string): Hotkey[] => defaultHotkeys.get(id) ?? [];

    // Turn-into without the pointer. The handle menu is the discoverable
    // path; these are the one-chord path for someone already typing, which
    // is the only time the conversion is actually wanted.
    for (const entry of TURN_INTO) {
      plugin.addCommand({
        id: `turn-into-${entry.id}`,
        name: entry.command,
        icon: entry.icon,
        hotkeys: hotkeysFor(`turn-into-${entry.id}`),
        editorCallback: (editor) => plugin.turnBlockAtCaret(editor, entry.prefix),
      });
    }

    for (const entry of WRAP_INTO) {
      plugin.addCommand({
        id: `wrap-into-${entry.kind}`,
        name: entry.command,
        icon: entry.icon,
        hotkeys: hotkeysFor(`wrap-into-${entry.kind}`),
        editorCheckCallback: (checking, editor) => {
          if (entry.kind === "toggle" && !plugin.settings.toggleBlocks) return false;
          if (!checking) plugin.wrapBlockAtCaret(editor, entry.kind);
          return true;
        },
      });
    }

    plugin.addCommand({
      id: "paste-as-table",
      name: t("Table: paste clipboard as table"),
      icon: "table",
      editorCallback: async (editor) => {
        let text = "";
        try {
          text = await navigator.clipboard.readText();
        } catch {
          text = "";
        }
        const md = delimitedTextToTable(text);
        if (!md) {
          new Notice(t("Nothing to paste as a table"));
          return;
        }
        plugin.insertTableAtCaret(editor, md);
      },
    });
    plugin.addCommand({
      id: "open-block-menu",
      name: t("Open block menu"),
      icon: "grip-vertical",
      hotkeys: hotkeysFor("open-block-menu"),
      editorCallback: (editor) => plugin.openBlockMenuAtCaret(editor),
    });
    plugin.addCommand({
      id: "insert-block-below",
      name: t("Insert block below"),
      icon: "plus",
      hotkeys: hotkeysFor("insert-block-below"),
      editorCallback: (editor) => plugin.insertBlockAtCaret(editor, 1),
    });
    plugin.addCommand({
      id: "insert-block-above",
      name: t("Insert block above"),
      icon: "plus",
      hotkeys: hotkeysFor("insert-block-above"),
      editorCallback: (editor) => plugin.insertBlockAtCaret(editor, -1),
    });
    plugin.addCommand({
      id: "move-block-up",
      name: t("Move block up"),
      hotkeys: hotkeysFor("move-block-up"),
      editorCallback: (editor) => plugin.moveBlockVert(editor, -1),
    });
    plugin.addCommand({
      id: "move-block-down",
      name: t("Move block down"),
      hotkeys: hotkeysFor("move-block-down"),
      editorCallback: (editor) => plugin.moveBlockVert(editor, 1),
    });
    plugin.addCommand({
      id: "duplicate-block",
      name: t("Duplicate block"),
      hotkeys: hotkeysFor("duplicate-block"),
      editorCallback: (editor) => plugin.duplicateBlock(editor),
    });
    plugin.addCommand({
      id: "exit-code-block",
      name: t("Exit code block"),
      // Mod+Enter alone is taken by Obsidian's toggle-checkbox hotkey.
      hotkeys: hotkeysFor("exit-code-block"),
      editorCallback: (editor) => {
        const view = plugin.editorView(editor);
        if (!view) return;
        const sel = view.state.selection.main;
        applyKeyPlan(view, fenceExitPlan(view.state.doc, sel.head), "input");
      },
    });
    plugin.addCommand({
      id: "insert-link",
      name: t("Insert or edit link"),
      editorCallback: (editor) => {
        const view = plugin.focusedNestedView(editor) ?? plugin.editorView(editor);
        if (view && !inFenceBody(view.state)) openLinkPopover(view, plugin);
      },
    });
    plugin.addCommand({
      id: "open-shortcut-guide",
      name: t("Open shortcut guide"),
      icon: "keyboard",
      callback: () => plugin.openShortcutGuide(),
    });
    // Collapse, expand, or flip every toggle and foldable Callout in the
    // note (⌘⌥T on macOS), in one undoable edit of the fold markers.
    registerToggleFoldCommands(plugin, {
      view: (editor: Editor) => plugin.focusedNestedView(editor) ?? plugin.editorView(editor),
      options: (view: EditorView) => {
        const fences = cachedFences(view.state.doc);
        return { toggles: plugin.settings.toggleBlocks !== false, skipLine: (n: number) => fenceAt(fences, n) != null };
      },
    });
    // Rewrite every /toc list from the note's current headings; offered
    // only in a note that has one.
    plugin.addCommand({
      id: "refresh-toc",
      name: t("Refresh table of contents"),
      icon: "refresh-cw",
      editorCheckCallback: (checking, editor) => {
        const view = plugin.editorView(editor);
        if (!view) return false;
        const opts = plugin.tocOptions(view);
        if (!findTocBlocks(view.state.doc, opts).length) return false;
        if (!checking) applyTocRefresh(view, scanHeadings(view.state.doc, opts), opts);
        return true;
      },
    });
    // "Show comments in this note": every comment as a list (Enter jumps,
    // ⌘↵ resolves); hidden while commenting is off.
    registerCommentsList(plugin, {
      resolve: (view: EditorView, pos: number) => plugin.comments.resolve(view, pos),
      enabled: () => !plugin.unloaded && plugin.settings.commenting,
    });
    // ⋯ → Page style (font, small text, full width) and its commands.
    registerPageStyle(plugin);
    // The emoji icon and cover above a note's title; saveSettings refreshes
    // it when "Page icon and cover" changes.
    plugin.addCommand({
      id: "clear-formatting",
      name: t("Clear formatting"),
      // Notion's own clear-formatting chord.
      hotkeys: hotkeysFor("clear-formatting"),
      editorCallback: (editor) => {
        const view = plugin.focusedNestedView(editor) ?? plugin.editorView(editor);
        if (view) clearInlineFormatting(view);
      },
    });
    plugin.addCommand({
      id: "add-comment",
      name: t("Add comment"),
      hotkeys: hotkeysFor("add-comment"),
      editorCallback: (editor) => {
        const view = plugin.editorView(editor);
        if (view) plugin.comments.add(view);
      },
    });
    plugin.addCommand({
      id: "toggle-underline",
      name: t("Toggle underline"),
      icon: "underline",
      hotkeys: hotkeysFor("toggle-underline"),
      editorCallback: (editor) => {
        const view = plugin.focusedNestedView(editor, { cells: true }) ?? plugin.editorView(editor);
        if (!view || view.composing) return;
        // A bare caret underlines the word it sits inside, as ⌘B does.
        if (view.state.selection.main.empty) {
          const head = view.state.selection.main.head;
          const word = view.state.wordAt(head);
          if (!word || !(word.from < head && head < word.to)) return;
          view.dispatch({ selection: { anchor: word.from, head: word.to } });
        }
        toggleUnderline(view);
      },
    });
    // The toolbar's colour rows, opened on the selection with the first
    // swatch focused: arrows pick, Enter applies. No default chords.
    const colorRowCommand = (id: string, name: string, icon: string, mode: "color" | "bg") =>
      plugin.addCommand({
        id,
        name,
        icon,
        editorCheckCallback: (checking, editor) => {
          if (!plugin.settings.floatingToolbar) return false;
          const view = plugin.focusedNestedView(editor, { cells: true }) ?? plugin.editorView(editor);
          if (!view || view.state.selection.main.empty) return false;
          if (checking) return true;
          // After the command palette has closed and handed focus back.
          const win = view.dom.ownerDocument.defaultView ?? window;
          win.setTimeout(() => {
            if (view.dom.isConnected) TOOLBAR_HANDLES.get(view)?.openPalette(mode);
          }, 0);
          return true;
        },
      });
    colorRowCommand("open-text-color", t("Text color…"), "baseline", "color");
    colorRowCommand("open-highlight-color", t("Highlight color…"), "highlighter", "bg");
    plugin.addCommand({
      id: "apply-last-text-color",
      name: t("Apply last used text color"),
      icon: "baseline",
      editorCallback: (editor) => {
        const view = plugin.focusedNestedView(editor) ?? plugin.editorView(editor);
        if (view) plugin.applyLastColor(view, "color");
      },
    });
    plugin.addCommand({
      id: "apply-last-highlight-color",
      name: t("Apply last used highlight"),
      icon: "highlighter",
      hotkeys: hotkeysFor("apply-last-highlight-color"),
      editorCallback: (editor) => {
        const view = plugin.focusedNestedView(editor) ?? plugin.editorView(editor);
        if (view) plugin.applyLastColor(view, "bg");
      },
    });
    plugin.addCommand({
      id: "repair-nested-callout",
      name: t("Repair nested Callout"),
      editorCallback: (editor) => {
        const view = plugin.editorView(editor);
        if (!view) return;
        const repair = nestedCalloutRepair(
          view.state.doc,
          editor.getCursor().line + 1,
          cachedFences(view.state.doc)
        );
        if (!repair) return;
        view.dispatch({
          changes: { from: repair.from, to: repair.to, insert: repair.insert },
          userEvent: "input.repair-callout",
        });
      },
    });
    plugin.addCommand({
      id: "format-table",
      name: t("Table: format"),
      editorCallback: (editor) => plugin.withTable(editor, formatTable),
    });
    plugin.addCommand({
      id: "table-insert-row-below",
      name: t("Table: insert row below"),
      editorCallback: (editor) =>
        plugin.editTable(editor, (t, r) => tableInsertRow(t, r, "below"), (r, c, oldText) => ({
          row: tableInsertRowIndex(oldText, r, "below"),
          col: c,
        })),
    });
    plugin.addCommand({
      id: "table-insert-row-above",
      name: t("Table: insert row above"),
      editorCallback: (editor) =>
        plugin.editTable(editor, (t, r) => tableInsertRow(t, r, "above"), (r, c, oldText) => ({
          row: tableInsertRowIndex(oldText, r, "above"),
          col: c,
        })),
    });
    plugin.addCommand({
      id: "table-insert-column-right",
      name: t("Table: insert column right"),
      editorCallback: (editor) =>
        plugin.editTable(editor, (t, _r, c) => tableInsertColumn(t, c, "right"), (r, c) => ({ row: r, col: c + 1 })),
    });
    plugin.addCommand({
      id: "table-insert-column-left",
      name: t("Table: insert column left"),
      editorCallback: (editor) =>
        plugin.editTable(editor, (t, _r, c) => tableInsertColumn(t, c, "left"), (r, c) => ({ row: r, col: c })),
    });
    plugin.addCommand({
      id: "table-delete-row",
      name: t("Table: delete row"),
      editorCallback: (editor) =>
        plugin.editTable(editor, (t, r) => tableDeleteRow(t, r), (r, c, _oldText, newText) => ({
          row: nearestTableDataRow(newText, r),
          col: c,
        })),
    });
    plugin.addCommand({
      id: "table-delete-column",
      name: t("Table: delete column"),
      editorCallback: (editor) =>
        plugin.editTable(editor, (t, _r, c) => tableDeleteColumn(t, c), (r, c, _oldText, newText) => ({
          row: r,
          col: Math.min(c, Math.max(0, ...newText.split("\n").map((line) => parseRow(line).length - 1))),
        })),
    });
    const structureCommands: { id: string; name: string; kind: TableStructureEdit }[] = [
      { id: "table-move-row-up", name: "Table: move row up", kind: "move-row-up" },
      { id: "table-move-row-down", name: "Table: move row down", kind: "move-row-down" },
      { id: "table-move-column-left", name: "Table: move column left", kind: "move-column-left" },
      { id: "table-move-column-right", name: "Table: move column right", kind: "move-column-right" },
      { id: "table-duplicate-row", name: "Table: duplicate row", kind: "duplicate-row" },
      { id: "table-sort-column-asc", name: "Table: sort column ascending", kind: "sort-asc" },
      { id: "table-sort-column-desc", name: "Table: sort column descending", kind: "sort-desc" },
    ];
    for (const { id, name, kind } of structureCommands) {
      plugin.addCommand({
        id,
        name: t(name),
        editorCallback: (editor) => {
          const recipe = tableEditRecipe(kind);
          plugin.editTable(editor, recipe.edit, recipe.target);
        },
      });
    }

    // Right-click inside a table (source mode / mid-creation) → cell ops.
    plugin.registerEvent(
      plugin.app.workspace.on("editor-menu", (menu, editor) => {
        if (plugin.settings.tableEditing) plugin.addTableMenu(menu, editor);
        // The handle's menu without the handle: the block under the caret.
        if (plugin.settings.dragHandles) {
          menu.addItem((item) =>
            item
              .setTitle(t("Block menu…"))
              .setIcon("grip-vertical")
              .onClick(() => plugin.openBlockMenuAtCaret(editor))
          );
        }
      })
    );

    // Paste a URL over selected text → [text](url), like Notion.
    plugin.registerEvent(
      plugin.app.workspace.on("editor-paste", (evt, editor) => {
        if (!plugin.settings.pasteUrlLinks || evt.defaultPrevented) return;
        const clip = evt.clipboardData?.getData("text/plain") ?? "";
        const view = plugin.editorView(editor);
        if (!view) return;
        const replacement = selectedUrlPaste(view.state, clip);
        if (!replacement) return;
        evt.preventDefault();
        editor.replaceSelection(replacement);
      })
    );

    // Paste a bare URL with nothing selected → insert it immediately, then
    // fetch the page title in the background and upgrade the raw URL to
    // [Title](url), like Notion. Code contexts and link destinations keep
    // the plain URL; so does any page that cannot be reached in time.
    plugin.registerEvent(
      plugin.app.workspace.on("editor-paste", (evt, editor) => {
        if (!plugin.settings.pasteUrlTitles || evt.defaultPrevented) return;
        const clip = (evt.clipboardData?.getData("text/plain") ?? "").trim();
        if (!RE_HTTP_URL.test(clip) || editor.getSelection()) return;
        const cur = editor.getCursor();
        const view = plugin.editorView(editor);
        if (!view || view.state.readOnly || view.state.selection.ranges.length !== 1) return;
        const fetchTitle = urlPasteAllowed(view.state);
        evt.preventDefault();
        editor.replaceSelection(clip);
        if (fetchTitle) void plugin.linkifyPastedUrl(editor, clip, cur);
      })
    );

    // Spreadsheet cells (tab-separated text) pasted on an empty line become
    // a Markdown table, also when the app adds its header-less HTML grid.
    // Other rich tables keep Obsidian's own HTML conversion (see
    // preferTsvOverHtml); code blocks and table rows paste as is.
    plugin.registerEvent(
      plugin.app.workspace.on("editor-paste", (evt, editor) => {
        if (!plugin.settings.pasteTableFromTsv || evt.defaultPrevented) return;
        const data = evt.clipboardData;
        if (!data || data.files.length > 0) return;
        const plain = data.getData("text/plain");
        if (!preferTsvOverHtml(data.getData("text/html"), plain) || !plugin.pasteTableAllowed(editor)) return;
        const md = tsvToMarkdownTable(plain, { format: formatTable });
        if (!md) return;
        evt.preventDefault();
        plugin.insertTableAtCaret(editor, md);
      })
    );

    // Multi-line pastes inside a quote/Callout keep every line in the block.
    // Rich text goes through Obsidian's own HTML → Markdown conversion first,
    // so browser/Word content still pastes as Markdown, just prefixed. File
    // pastes (images, attachments) keep Obsidian's pipeline untouched.
    plugin.registerEvent(
      plugin.app.workspace.on("editor-paste", (evt, editor) => {
        if (!plugin.settings.calloutEditing || evt.defaultPrevented) return;
        const data = evt.clipboardData;
        if (!data || data.files.length > 0) return;
        const html = data.getData("text/html");
        const clip = html ? htmlToMarkdown(html) : data.getData("text/plain");
        const from = editor.getCursor("from");
        const to = editor.getCursor("to");
        const view = plugin.editorView(editor);
        const selection = view?.state.selection;
        const replacement = view && selection?.ranges.length === 1
          ? buildQuotedPasteForSelection(
              view.state.doc,
              selection.main.from,
              selection.main.to,
              clip,
              cachedFences(view.state.doc)
            )
          : from.line === to.line
            ? buildQuotedPaste(editor.getLine(from.line), from.ch, clip)
            : null;
        if (replacement == null) return;
        evt.preventDefault();
        editor.replaceSelection(replacement);
      })
    );

  };
}
