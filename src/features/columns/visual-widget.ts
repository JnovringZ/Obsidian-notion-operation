import { WidgetType, EditorView, keymap, runScopeHandlers, tooltips } from "@codemirror/view";
import { EditorState, Prec, Transaction } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";
import { autocompletion, type CompletionContext } from "@codemirror/autocomplete";
import type { Editor, EditorPosition } from "obsidian";
import type { ColumnsSourceLayout } from "./types";

type OperationLikePlugin = any;
interface VisualColumnRuntime {
  root: HTMLElement; model: any; outerView: EditorView; activeEditor: EditorView | null;
  activeColumn: number; previews: Map<number, any>; previewRequests: Map<number, any>;
  syncing: boolean; observer: ResizeObserver | null; animationFrame: number | null; disposed: boolean;
}

export function createVisualColumnWidget(deps: Record<string, any>) {
  const {
    columnInnerSource, parseColumnsSource, visualColumnRuntimes, cleanupVisualColumnRuntime,
    visualColumnRuntimeIsCurrent, syncVisualColumnChild, renderVisualColumnPreview,
    closeVisualColumnEditor, setVisualColumnEffect, diffText, projectColumnTextChange,
    authoritativeVisualColumnText, makeCalloutEditPlugin, makeCalloutIconMenu,
    makeCodeBlockKeymap, makeCodeMarkerRewriter, makeConcealPlugin, makeInputRuleFilter,
    makeListMarkerExtension, makeMarkdownConcealPlugin, makeMarkerBackspaceKeymap,
    makeNestedIndentPlugin, makeQuoteKeymap, makeTableKeymap, makeToolbarPlugin,
    makeTrailingClickPlugin, clearInlineFormatting, operationLifecycle, linkPendingField,
    quoteTypingSeam, t, setIcon, selectedUrlPaste, preferTsvOverHtml, blankPasteLine,
    isTableRow, fenceAt, cachedFences, tsvToMarkdownTable, formatTable, quoteMarkerPrefix,
    tablePasteLanding, htmlToMarkdown, buildQuotedPasteForSelection,
    slashCompletionRowParts, columnSlashCompletion, makeVisualColumnEditor,
  } = deps;
const VISUALLY_HIDDEN_STYLE =
  "position:absolute;width:1px;height:1px;overflow:hidden;" +
  "clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;pointer-events:none";
let columnShellLabelSeq = 0;

class VisualColumnWidget extends WidgetType {
  constructor(
    readonly plugin: OperationLikePlugin,
    readonly from: number,
    readonly to: number,
    readonly column: number,
    readonly text: string,
    readonly cursor = 0
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof VisualColumnWidget &&
      other.from === this.from &&
      other.to === this.to &&
      other.column === this.column &&
      other.text === this.text &&
      other.cursor === this.cursor
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const root = view.dom.ownerDocument.createElement("div");
    root.className = "nf-columns-editor";
    this.mount(root, view, true);
    return root;
  }

  updateDOM(root: HTMLElement, view: EditorView): boolean {
    return this.mount(root, view, false);
  }

  destroy(root: HTMLElement) {
    cleanupVisualColumnRuntime(root);
  }

  ignoreEvent(): boolean {
    return true;
  }

  private mount(root: HTMLElement, outerView: EditorView, focus: boolean): boolean {
    const lines = this.text.split("\n");
    const layout = parseColumnsSource(lines);
    if (!layout || layout.columns.length < 2 || this.column >= layout.columns.length) {
      return false;
    }
    const existing = visualColumnRuntimes.get(root);
    const rebuild =
      !existing ||
      existing.activeColumn !== this.column ||
      root.querySelectorAll(":scope > .nf-columns-editor-grid > .nf-column-editor").length !==
        layout.columns.length;
    if (rebuild) {
      cleanupVisualColumnRuntime(root);
      root.replaceChildren();
      root.className = "nf-columns-editor";
      const runtime: VisualColumnRuntime = {
        root,
        model: this,
        outerView,
        activeEditor: null,
        activeColumn: this.column,
        previews: new Map(),
        previewRequests: new Map(),
        syncing: false,
        observer: null,
        animationFrame: null,
        disposed: false,
      };
      visualColumnRuntimes.set(root, runtime);
      this.buildDOM(root, layout, runtime);
      const ownerWindow = root.ownerDocument.defaultView ?? window;
      const Observer = ownerWindow.ResizeObserver;
      if (Observer) {
        runtime.observer = new Observer(() => {
          if (visualColumnRuntimeIsCurrent(runtime)) outerView.requestMeasure();
        });
        runtime.observer.observe(root);
      }
      // The child editor was built before CodeMirror put the widget in the
      // page, outside the note's `.is-live-preview`, so the plugins that
      // draw only in Live Preview (Callout and toggle rows, code chips)
      // drew nothing: the column opened showing raw `> [!…]` and ``` rows
      // until the first key. Once attached, a placed selection has them
      // draw.
      let drawn = false;
      const drawLive = () => {
        const child = runtime.activeEditor;
        if (drawn || !child || !root.isConnected) return;
        drawn = true;
        child.dispatch({ selection: child.state.selection });
      };
      runtime.animationFrame = ownerWindow.requestAnimationFrame(() => {
        runtime.animationFrame = null;
        if (!visualColumnRuntimeIsCurrent(runtime)) return;
        drawLive();
        outerView.requestMeasure();
        if (focus || this.column !== existing?.activeColumn) {
          runtime.activeEditor?.focus();
        }
      });
      // Take focus as soon as CodeMirror has put the widget in the page,
      // not a frame later: a column opened from the keyboard (an arrow
      // into the row) must not leave the very next keystrokes to the outer
      // editor, whose caret waits on the row's hidden source.
      queueMicrotask(() => {
        if (!visualColumnRuntimeIsCurrent(runtime) || !root.isConnected) return;
        drawLive();
        if (focus || this.column !== existing?.activeColumn) {
          runtime.activeEditor?.focus();
        }
      });
      return true;
    }

    existing.model = this;
    existing.outerView = outerView;
    const inner = columnInnerSource(layout, this.column);
    if (!inner || !existing.activeEditor) return false;
    const authoritative = inner.doc.toString();
    syncVisualColumnChild(existing, existing.activeEditor, authoritative);
    for (let index = 0; index < layout.columns.length; index++) {
      const shell = root.querySelector<HTMLElement>(
        `:scope > .nf-columns-editor-grid > .nf-column-editor[data-nf-column-index="${index}"]`
      );
      if (!shell) return false;
      this.applyColumnWidth(shell, layout.columns[index].width);
      if (index === this.column) continue;
      const projected = columnInnerSource(layout, index);
      const container = shell.querySelector<HTMLElement>(":scope > .nf-column-preview");
      if (projected && container) {
        renderVisualColumnPreview(
          existing,
          index,
          projected.doc.toString(),
          container,
          this.plugin
        );
      }
    }
    outerView.requestMeasure();
    return true;
  }

  private buildDOM(
    root: HTMLElement,
    layout: ColumnsSourceLayout,
    runtime: VisualColumnRuntime
  ) {
    const ownerDocument = root.ownerDocument;
    const toolbar = ownerDocument.createElement("div");
    toolbar.className = "nf-columns-editor-toolbar";
    const sourceButton = ownerDocument.createElement("button");
    sourceButton.type = "button";
    sourceButton.className = "clickable-icon nf-columns-editor-action";
    sourceButton.setAttribute("aria-label", t("Edit column source"));
    sourceButton.title = t("Edit column source");
    setIcon(sourceButton, "code-2");
    sourceButton.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      closeVisualColumnEditor(runtime, "source", this.plugin);
    });
    const doneButton = ownerDocument.createElement("button");
    doneButton.type = "button";
    doneButton.className = "clickable-icon nf-columns-editor-action";
    doneButton.setAttribute("aria-label", t("Finish column editing"));
    doneButton.title = t("Finish column editing");
    setIcon(doneButton, "check");
    doneButton.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      closeVisualColumnEditor(runtime, "after", this.plugin);
    });
    toolbar.append(sourceButton, doneButton);
    root.appendChild(toolbar);

    const grid = ownerDocument.createElement("div");
    grid.className = "nf-columns-editor-grid";
    root.appendChild(grid);
    for (let index = 0; index < layout.columns.length; index++) {
      const shell = ownerDocument.createElement("section");
      shell.className = "nf-column-editor";
      shell.dataset.nfColumnIndex = String(index);
      this.applyColumnWidth(shell, layout.columns[index].width);
      const inner = columnInnerSource(layout, index);
      if (!inner) continue;
      if (index === this.column) {
        shell.classList.add("is-active");
        // Named through a visually hidden child, not aria-label: Obsidian
        // shows a tooltip for every aria-label under the pointer, and the
        // shell's outlived the editor it named.
        const label = ownerDocument.createElement("span");
        label.id = `nf-col-label-${++columnShellLabelSeq}`;
        label.textContent = t("Editing column");
        label.setAttribute("style", VISUALLY_HIDDEN_STYLE);
        shell.appendChild(label);
        shell.setAttribute("aria-labelledby", label.id);
        const host = ownerDocument.createElement("div");
        host.className = "nf-column-editor-host";
        shell.appendChild(host);
        this.createInnerEditor(host, inner.doc.toString(), runtime, index);
      } else {
        shell.classList.add("is-preview");
        const activate = () =>
          runtime.outerView.dispatch({
            effects: setVisualColumnEffect.of({
              from: runtime.model.from,
              to: runtime.model.to,
              column: index,
            }),
            selection: { anchor: runtime.model.from },
          });
        const editButton = ownerDocument.createElement("button");
        editButton.type = "button";
        editButton.className = "clickable-icon nf-column-preview-action";
        editButton.setAttribute("aria-label", t("Edit this column"));
        editButton.title = t("Edit this column");
        setIcon(editButton, "pencil");
        editButton.addEventListener("mousedown", (evt) => {
          evt.preventDefault();
          evt.stopPropagation();
        });
        editButton.addEventListener("click", (evt) => {
          evt.preventDefault();
          evt.stopPropagation();
          activate();
        });
        shell.appendChild(editButton);
        const preview = ownerDocument.createElement("div");
        preview.className = "nf-column-preview markdown-rendered";
        shell.appendChild(preview);
        shell.addEventListener("mousedown", (evt) => {
          const target = evt.target as Element | null;
          if (target?.closest?.("a, button, input, textarea, select")) return;
          evt.preventDefault();
          evt.stopPropagation();
        });
        shell.addEventListener("click", (evt) => {
          const target = evt.target as Element | null;
          if (target?.closest?.("a, button, input, textarea, select")) return;
          evt.preventDefault();
          evt.stopPropagation();
          activate();
        });
        renderVisualColumnPreview(
          runtime,
          index,
          inner.doc.toString(),
          preview,
          this.plugin
        );
      }
      grid.appendChild(shell);
    }
  }

  private applyColumnWidth(shell: HTMLElement, width: number | null) {
    shell.style.flex = width == null ? "1 1 0" : `0 1 ${width}%`;
  }

  private createInnerEditor(
    host: HTMLElement,
    text: string,
    runtime: VisualColumnRuntime,
    columnIndex: number
  ) {
    const plugin = this.plugin;
    let innerView: EditorView;
    // ⌘B, ⌘I and ⌘K never reach this keymap: Obsidian's hotkey scope runs
    // their commands first, on the OUTER editor. The plugin wraps those
    // commands instead (see routeEditorChords) so they act on this column.
    const visualInlineKeymap = keymap.of([
      {
        key: "Mod-\\",
        preventDefault: true,
        stopPropagation: true,
        run: (view) => {
          if (!view.state.selection.main.empty) clearInlineFormatting(view);
          return true;
        },
      },
    ]);
    const domHandlers = EditorView.domEventHandlers({
      keydown: (evt) => {
        if (evt.isComposing || evt.keyCode === 229) return false;
        if (evt.key === "Escape") {
          evt.preventDefault();
          evt.stopPropagation();
          closeVisualColumnEditor(runtime, "after", this.plugin);
          return true;
        }
        const mod = evt.metaKey || evt.ctrlKey;
        if (mod && !evt.altKey && (evt.key.toLowerCase() === "z" || evt.key.toLowerCase() === "y")) {
          runScopeHandlers(runtime.outerView, evt, "editor");
          evt.preventDefault();
          evt.stopPropagation();
          return true;
        }
        return false;
      },
    });
    // Embedded column editors do not pass through Obsidian's `editor-paste`
    // workspace event. Recreate the two structural paste affordances that
    // matter here so entering a column does not silently downgrade editing:
    // URL-over-selection still makes a link, and multi-line content pasted
    // inside a quote/Callout keeps every row in that container.
    const pasteHandlers = EditorView.domEventHandlers({
      paste: (evt, view) => {
        if (evt.defaultPrevented || view.state.readOnly) return false;
        const data = evt.clipboardData;
        if (!data || data.files.length > 0) return false;
        const selection = view.state.selection.main;
        const plain = data.getData("text/plain");
        if (plugin.settings.pasteUrlLinks) {
          const link = selectedUrlPaste(view.state, plain);
          if (link) {
            evt.preventDefault();
            view.dispatch({
              changes: { from: selection.from, to: selection.to, insert: link },
              selection: { anchor: selection.from + link.length },
              scrollIntoView: true,
              userEvent: "input.paste",
            });
            return true;
          }
        }
        const html = data.getData("text/html");
        if (
          plugin.settings.pasteTableFromTsv &&
          view.state.selection.ranges.length === 1 &&
          selection.empty &&
          preferTsvOverHtml(html, plain)
        ) {
          const doc = view.state.doc;
          const line = doc.lineAt(selection.head);
          const md =
            blankPasteLine(line.text) &&
            !isTableRow(line.text) &&
            !fenceAt(cachedFences(doc), line.number)
              ? tsvToMarkdownTable(plain, { format: formatTable })
              : null;
          if (md) {
            const prefixLength = quoteMarkerPrefix(line.text)?.length ?? 0;
            const textOf = (n: number) => (n >= 1 && n <= doc.lines ? doc.line(n).text : null);
            const landing = tablePasteLanding(line.text, textOf(line.number + 1), md, {
              previous: textOf(line.number - 1),
              following: textOf(line.number + 2),
            });
            const changes = view.state.changes({
              from: line.from + prefixLength,
              to: line.to,
              insert: landing.insert,
            });
            // The caret lands on the row after the table, outside it.
            const landed = changes.apply(doc).line(line.number + landing.caretLineOffset);
            evt.preventDefault();
            view.dispatch({
              changes,
              selection: { anchor: landed.from + landing.caretCh },
              scrollIntoView: true,
              userEvent: "input.paste",
            });
            return true;
          }
        }
        if (!plugin.settings.calloutEditing) return false;
        const clip = html ? htmlToMarkdown(html) : plain;
        if (view.state.selection.ranges.length !== 1) return false;
        const replacement = buildQuotedPasteForSelection(
          view.state.doc,
          selection.from,
          selection.to,
          clip,
          cachedFences(view.state.doc)
        );
        if (replacement == null) return false;
        evt.preventDefault();
        view.dispatch({
          changes: {
            from: selection.from,
            to: selection.to,
            insert: replacement,
          },
          selection: { anchor: selection.from + replacement.length },
          scrollIntoView: true,
          userEvent: "input.paste",
        });
        return true;
      },
    });
    const editorAdapter = (view: EditorView): Editor =>
      ({
        // As on Obsidian's own editor: the slash menu reads what this
        // view draws (a code opener's chip) to place its caret.
        cm: view,
        getLine(lineNo: number) {
          return lineNo >= 0 && lineNo < view.state.doc.lines
            ? view.state.doc.line(lineNo + 1).text
            : "";
        },
        replaceRange(
          replacement: string,
          from: EditorPosition,
          to: EditorPosition = from
        ) {
          const startLine = view.state.doc.line(
            Math.max(1, Math.min(view.state.doc.lines, from.line + 1))
          );
          const endLine = view.state.doc.line(
            Math.max(1, Math.min(view.state.doc.lines, to.line + 1))
          );
          const start = Math.min(startLine.to, startLine.from + from.ch);
          const end = Math.min(endLine.to, endLine.from + to.ch);
          view.dispatch({
            changes: { from: start, to: Math.max(start, end), insert: replacement },
            selection: { anchor: start + replacement.length },
            scrollIntoView: true,
            userEvent: "input.complete",
          });
        },
        setCursor(position: EditorPosition) {
          const line = view.state.doc.line(
            Math.max(1, Math.min(view.state.doc.lines, position.line + 1))
          );
          view.dispatch({
            selection: { anchor: Math.min(line.to, line.from + position.ch) },
            scrollIntoView: true,
          });
        },
      } as unknown as Editor);
    const slashCompletion = autocompletion({
      activateOnTyping: true,
      icons: false,
      maxRenderedOptions: 40,
      optionClass: () => "nf-slash-item",
      // The menu is mounted on <body> (see `tooltips` below), outside the
      // column scope, so the column's own look is keyed on this class.
      tooltipClass: () => "nf-column-slash",
      addToOptions: slashCompletionRowParts(),
      override: [
        (context: CompletionContext) => columnSlashCompletion(plugin, context, editorAdapter),
      ],
    });
    const state = EditorState.create({
      doc: text,
      selection: {
        anchor: Math.max(0, Math.min(text.length, runtime.model.cursor)),
      },
      extensions: [
        // A real Markdown language tree is the foundation for list markers,
        // syntax highlighting, formatting concealment, and structural
        // navigation. Without it the column looked like a plain textarea
        // even though the surrounding note was in Live Preview.
        markdown(),
        operationLifecycle(plugin.operations),
        EditorView.lineWrapping,
        // Obsidian paints `[contenteditable=false]` widgets with
        // `contain: paint`, which clipped the slash menu to a few pixels.
        // The (popout-safe) body is outside every such box.
        tooltips({ parent: host.ownerDocument.body }),
        domHandlers,
        pasteHandlers,
        slashCompletion,
        visualInlineKeymap,
        // The shorthands (`[] `, `>!tip `) and the marker Backspace ladder,
        // as in the note. The projected outer change carries userEvent
        // "input.inputrule", which the note's own filter ignores, so a
        // shorthand expands once. Headings are not concealed in here, so
        // only the markers setting takes a visible "## " whole.
        makeInputRuleFilter(plugin),
        EditorState.transactionFilter.of(quoteTypingSeam),
        makeMarkerBackspaceKeymap(plugin, { headingMarkers: false }),
        makeToolbarPlugin(plugin),
        linkPendingField(),
        makeListMarkerExtension(),
        makeNestedIndentPlugin(plugin),
        makeConcealPlugin(plugin),
        makeMarkdownConcealPlugin(plugin),
        makeTableKeymap(plugin),
        makeQuoteKeymap(plugin),
        makeCodeBlockKeymap(plugin),
        makeTrailingClickPlugin(),
        makeCodeMarkerRewriter(plugin),
        makeVisualColumnEditor(plugin),
        makeCalloutIconMenu(plugin),
        Prec.highest(makeCalloutEditPlugin(plugin)),
      ],
    });
    innerView = new EditorView({
      state,
      parent: host,
      dispatchTransactions: (transactions, target) => {
        const oldText = target.state.doc.toString();
        target.update(transactions);
        if (runtime.syncing || !transactions.some((tr) => tr.docChanged)) return;
        const newText = target.state.doc.toString();
        const diff = diffText(oldText, newText);
        if (!diff) return;
        const restoreChild = () => {
          syncVisualColumnChild(runtime, target, oldText);
        };
        const model = runtime.model;
        const outerDoc = runtime.outerView.state.doc;
        if (outerDoc.sliceString(model.from, model.to) !== model.text) {
          restoreChild();
          return;
        }
        const projected = projectColumnTextChange(
          model.text,
          columnIndex,
          oldText,
          newText
        );
        if (!projected) {
          restoreChild();
          return;
        }
        const userEvent =
          transactions
            .map((tr) => tr.annotation(Transaction.userEvent))
            .find((value): value is string => typeof value === "string") ?? "input";
        runtime.outerView.dispatch({
          changes: {
            from: model.from + projected.from,
            to: model.from + projected.to,
            insert: projected.insert,
          },
          userEvent,
        });
        // Transaction filters may reject or rewrite an outer change. Never
        // leave a plausible-looking child draft detached from the note:
        // immediately reconcile it with the source that actually committed.
        const authoritative = authoritativeVisualColumnText(runtime, columnIndex);
        if (authoritative != null) {
          syncVisualColumnChild(runtime, target, authoritative);
        }
      },
    });
    runtime.activeEditor = innerView;
  }

}


  return VisualColumnWidget;
}
