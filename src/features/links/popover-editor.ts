import { App } from "obsidian";
import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView } from "@codemirror/view";
import { linkCardTarget, unwrapLinkDest, wikiLinkFields } from "./markdown-links";
import { LinkPopover } from "./ui/popover";
import {
  linkSavePlan,
  linkUnlinkChange,
  wikiLinkUnlinkChange,
  wikiTargetResolves,
  vaultUsesMarkdownLinks,
} from "./editor-model";

export const linkPendingEffect = StateEffect.define<{ from: number; to: number } | null>();
let linkPendingState: StateField<DecorationSet> | null = null;

export function linkPendingField(): StateField<DecorationSet> {
  return (linkPendingState ??= StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(marks, tr) {
      for (const effect of tr.effects) {
        if (!effect.is(linkPendingEffect)) continue;
        const range = effect.value;
        return range && range.to > range.from
          ? Decoration.set([Decoration.mark({ class: "nf-link-pending" }).range(range.from, range.to)])
          : Decoration.none;
      }
      return tr.docChanged ? marks.map(tr.changes) : marks;
    },
    provide: (field) => EditorView.decorations.from(field),
  }));
}

export function createLinkPopoverEditor(deps: Record<string, any>) {
  const {
    sourcePathForEditorView,
    isTableRow,
    RE_HTTP_URL,
    tintOwnerByView,
    reshowToolbarAfterEscape,
    toolbarHandles,
    LinkPopover: LinkPopoverClass = LinkPopover,
  } = deps;

  function openLinkPopover(view: EditorView, plugin: {
    app: App;
    operations: { capture: (...args: any[]) => any };
  }): void {
    const state = view.state;
    const sel = state.selection.main;
    const line = state.doc.lineAt(sel.from);
    if (sel.to > line.to) {
      const text = state.doc.sliceString(sel.from, sel.to);
      const insert = `[${text}]()`;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert },
        selection: { anchor: sel.from + insert.length - 1 },
      });
      view.focus();
      return;
    }

    const target = linkCardTarget(line.text, sel.from - line.from, sel.to - line.from);
    const link = target.kind === "markdown" ? target.link : null;
    const wiki = target.kind === "wiki" ? target.link : null;
    const wikiFields = wiki ? wikiLinkFields(wiki) : null;
    const lineFrom = line.from;
    const lineText = line.text;
    const inTable = isTableRow(lineText);
    const span = target.kind === "text"
      ? { from: lineFrom + target.from, to: lineFrom + target.to }
      : { from: sel.from, to: sel.to };
    const tinted = link ?? wiki;
    const pending = tinted
      ? { from: lineFrom + tinted.start, to: lineFrom + tinted.end }
      : span;
    const anchorPos = target.kind === "text" ? span.from : sel.from;
    const sourcePath = sourcePathForEditorView(plugin.app.workspace, view);
    const win = view.dom.ownerDocument.defaultView ?? window;
    const anchor = () => {
      try {
        const c = view.coordsAtPos(Math.min(anchorPos, view.state.doc.length));
        return c ? { left: c.left, top: c.top, bottom: c.bottom } : null;
      } catch {
        return null;
      }
    };
    let popover: { close: (...args: any[]) => void; isOpen: boolean; open: () => void } | null = null;
    const operation = plugin.operations.capture(
      view,
      () => sourcePathForEditorView(plugin.app.workspace, view),
      { onCancel: () => popover?.close() }
    );
    const settle = (change: { from: number; to: number; insert: string; caret: number }, selectText: boolean) => {
      view.dispatch({
        changes: { from: change.from, to: change.to, insert: change.insert },
        selection: selectText
          ? { anchor: change.from, head: change.caret }
          : { anchor: change.caret },
        userEvent: "input",
      });
      view.focus();
    };
    const tintOwner = {};
    const tint = (range: { from: number; to: number } | null) => {
      if (range) tintOwnerByView.set(view, tintOwner);
      else if (tintOwnerByView.get(view) === tintOwner) tintOwnerByView.delete(view);
      else return;
      try {
        view.dispatch({ effects: linkPendingEffect.of(range) });
      } catch (error) {
        console.error("Notion Operation: tinting the linked words failed", error);
      }
    };
    const later = (run: () => void, ms: number) =>
      typeof win.setTimeout === "function" ? win.setTimeout(run, ms) : setTimeout(run, ms);

    const activePopover = new LinkPopoverClass({
      doc: view.dom.ownerDocument,
      anchor,
      text: link?.text ?? wikiFields?.text ?? (target.kind === "text" ? target.text : ""),
      dest: link?.dest ?? wikiFields?.dest ?? "",
      hasLink: link != null || wiki != null,
      kind: wiki ? "wiki" : "markdown",
      app: plugin.app,
      sourcePath,
      bounds: () => (view.dom.closest(".view-content") as HTMLElement | null)?.getBoundingClientRect() ?? null,
      onSave: (text: string, dest: string) => {
        if (!operation.isCurrent()) return;
        const change = linkSavePlan({
          lineText,
          lineFrom,
          sel: span,
          md: link,
          wiki,
          text,
          dest,
          resolves: wiki != null && wikiTargetResolves(plugin.app, unwrapLinkDest(dest), sourcePath),
          useMarkdownLinks: wiki != null && vaultUsesMarkdownLinks(plugin.app),
          inTable,
        });
        if (change) settle(change, false);
      },
      onOpen: (dest: string) => {
        const target = dest.replace(/^<(.*)>$/, "$1");
        if (RE_HTTP_URL.test(target)) {
          win.open(target, "_blank");
          return;
        }
        void plugin.app.workspace.openLinkText(
          target,
          sourcePathForEditorView(plugin.app.workspace, view)
        );
      },
      onUnlink: link
        ? () => {
            if (!operation.isCurrent()) return;
            settle(linkUnlinkChange(lineFrom, lineText, link), true);
          }
        : wiki
          ? () => {
              if (!operation.isCurrent()) return;
              settle(wikiLinkUnlinkChange(lineFrom, lineText, wiki), true);
            }
          : undefined,
      onClose: (reason: string) => {
        operation.finish();
        later(() => {
          if (view.dom.isConnected) tint(null);
        }, 0);
        const active = view.dom.ownerDocument.activeElement;
        if ((!active || active === view.dom.ownerDocument.body) && view.dom.isConnected) {
          view.focus();
        }
        if (reason === "escape") {
          reshowToolbarAfterEscape.add(view);
          later(() => {
            if (reshowToolbarAfterEscape.delete(view)) toolbarHandles.get(view)?.show();
          }, 300);
        }
      },
    });
    popover = activePopover;
    activePopover.open();
    if (activePopover.isOpen && pending.to > pending.from) tint(pending);
  }

  return { openLinkPopover };
}
