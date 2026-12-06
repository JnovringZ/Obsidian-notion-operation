import { Menu, type MenuItem } from "obsidian";
import { EditorView } from "@codemirror/view";
import type { BlockRange } from "../blocks/model";

export function createColumnMenus(deps: Record<string, any>) {
  const {
    COLS_TYPE, COL_TYPE, insertColumnAt, moveColumnTo, removeColumnAt,
    parseColumnsSource, unwrapColumnsLines, countColumns, dispatchColumnWidths,
    columnsAwareBlockRange, cachedFences, parseCalloutHeader, trackMenu,
    styleHandleSubmenu, needsProtectedSeam, t,
  } = deps;
function addColumnsMenuItems(menu: Menu, view: EditorView, block: BlockRange) {
  const doc = view.state.doc;
  const blockLines = () => {
    const from = doc.line(block.startLine).from;
    const to = doc.line(block.endLine).to;
    return { from, to, lines: doc.sliceString(from, to).split("\n") };
  };
  const replaceBlock = (next: string[], userEvent: string) => {
    const { from, to } = blockLines();
    view.dispatch({
      changes: { from, to, insert: next.join("\n") },
      userEvent,
    });
  };
  menu.addItem((item) =>
    item
      .setTitle(t("Add column"))
      .setIcon("columns-3")
      .onClick(() => {
        const end = doc.line(block.endLine).to;
        const insert = "\n>\n> > [!" + COL_TYPE + "]\n> > ";
        view.dispatch({
          changes: { from: end, to: end, insert },
          selection: { anchor: end + insert.length },
          scrollIntoView: true,
          userEvent: "input.columns",
        });
      })
  );
  // Width presets for the common two-column case; more columns get the
  // equal-split reset. Custom values stay a "[!nf-col|N]" edit.
  menu.addItem((item) => {
    item.setTitle(t("Column widths")).setIcon("ruler");
    const withSub = item as unknown as { setSubmenu?: () => Menu };
    if (typeof withSub.setSubmenu !== "function") return;
    const sub = styleHandleSubmenu(withSub.setSubmenu());
    const cols = countColumns(blockLines().lines);
    const presets: [string, (number | null)[]][] =
      cols === 2
        ? [
            [t("Equal widths"), [null, null]],
            [t("Narrow left (30%)"), [30, null]],
            [t("Narrow right (30%)"), [null, 30]],
          ]
        : [[t("Equal widths"), Array<number | null>(cols).fill(null)]];
    for (const [label, widths] of presets) {
      sub.addItem((entry: MenuItem) =>
        entry.setTitle(label).onClick(() => {
          dispatchColumnWidths(view, block, widths, "input.columns");
        })
      );
    }
  });
  menu.addItem((item) =>
    item
      .setTitle(t("Unwrap columns"))
      .setIcon("rows-3")
      .onClick(() => {
        const { lines } = blockLines();
        const flat = unwrapColumnsLines(lines);
        if (!flat) return;
        // The flattened content is ordinary blocks now — keep blank
        // seams so neighbors don't absorb the first/last of them.
        const above = block.startLine > 1 ? doc.line(block.startLine - 1).text : "";
        const below = block.endLine < doc.lines ? doc.line(block.endLine + 1).text : "";
        if (needsProtectedSeam(above, flat[0])) flat.unshift("");
        if (needsProtectedSeam(flat[flat.length - 1], below)) flat.push("");
        replaceBlock(flat, "input.columns");
      })
  );
}

/** Open the columns menu for the row whose injected ⋯ button was clicked.
 * The button lives inside rendered widget DOM, so the owning editor is
 * recovered from the DOM itself; outside an editor (Reading view, hover
 * previews) this quietly does nothing. */
function openColumnsMenuFromDOM(btn: HTMLElement, evt: MouseEvent) {
  const editorEl = btn.closest(".cm-editor");
  if (!(editorEl instanceof HTMLElement)) return;
  const view = EditorView.findFromDOM(editorEl);
  if (!view) return;
  try {
    const doc = view.state.doc;
    const lineNo = doc.lineAt(view.posAtDOM(btn)).number;
    const block = columnsAwareBlockRange(doc, lineNo, cachedFences(doc));
    if (!block) return;
    if (parseCalloutHeader(doc.line(block.startLine).text)?.type !== COLS_TYPE) {
      return;
    }
    const menu = trackMenu(new Menu().setUseNativeMenu(false));
    addColumnsMenuItems(menu, view, block);
    menu.showAtMouseEvent(evt);
  } catch {
    // The widget was detached between click and lookup — nothing to do.
  }
}

/** Context menu for one visual column. Structural edits reuse the parsed
 * source model and replace the complete row in one outer-editor transaction. */
function openColumnMenuFromDOM(
  btn: HTMLElement,
  evt: MouseEvent,
  plugin: { app: any }
) {
  const ctx = deps.renderedColumnsContext(btn);
  const index = Number(btn.dataset.nfColumnIndex);
  if (!ctx || !Number.isInteger(index) || index < 0 || index >= ctx.columns.length) {
    return;
  }
  const sourceLines = ctx.text.split("\n");
  const replace = (next: string[] | null, userEvent: string) => {
    if (!next) return;
    const insert = next.join("\n");
    if (insert === ctx.text) return;
    ctx.view.dispatch({
      changes: { from: ctx.from, to: ctx.to, insert },
      userEvent,
    });
  };
  const menu = trackMenu(new Menu().setUseNativeMenu(false));
  menu.addItem((item: MenuItem) =>
    item
      .setTitle(t("Add column left"))
      .setIcon("panel-left-open")
      .onClick(() => replace(insertColumnAt(sourceLines, index), "input.columns"))
  );
  menu.addItem((item: MenuItem) =>
    item
      .setTitle(t("Add column right"))
      .setIcon("panel-right-open")
      .onClick(() => replace(insertColumnAt(sourceLines, index + 1), "input.columns"))
  );
  menu.addSeparator();
  menu.addItem((item: MenuItem) => {
    item
      .setTitle(t("Move column left"))
      .setIcon("arrow-left")
      .setDisabled(index === 0);
    if (index > 0) {
      item.onClick(() =>
        replace(moveColumnTo(sourceLines, index, index - 1), "move.columns")
      );
    }
  });
  menu.addItem((item: MenuItem) => {
    item
      .setTitle(t("Move column right"))
      .setIcon("arrow-right")
      .setDisabled(index === ctx.columns.length - 1);
    if (index < ctx.columns.length - 1) {
      item.onClick(() =>
        replace(moveColumnTo(sourceLines, index, index + 1), "move.columns")
      );
    }
  });
  menu.addSeparator();
  menu.addItem((item: MenuItem) =>
    item
      .setTitle(t("Delete this column"))
      .setIcon("trash-2")
      .setWarning(true)
      .onClick(() => {
        const layout = parseColumnsSource(sourceLines);
        const segment = layout?.columns[index];
        const hasContent = !!segment?.lines
          .slice(1)
          .some((line: string) => /[^>\s]/.test(line));
        const remove = () =>
          replace(removeColumnAt(sourceLines, index), "delete.columns");
        if (!hasContent) {
          remove();
          return;
        }
        deps.confirmModal(
          plugin.app,
          t("Delete column"),
          t("Delete this column and all of its content?"),
          t("Delete this column"),
          remove
        ).open();
      })
  );
  menu.showAtMouseEvent(evt);
}

/**
 * How a row's ">" levels divide up, given the Callouts it sits in.
 *
 * A count alone cannot say where the extra levels are: `> > text` is a plain
 * quote INSIDE a Callout when the Callout's header reads `> [!note]`, and a
 * Callout inside a plain quote when it reads `> > [!note]`. The two want
 * opposite treatment — an outer level indents the Callout box, an inner one
 * has to be indented BY it, with a quote bar of its own — so the header's own
 * depth is what settles it.
 */

  return { addColumnsMenuItems, openColumnsMenuFromDOM, openColumnMenuFromDOM };
}
