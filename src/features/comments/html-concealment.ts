import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { Range } from "@codemirror/state";
import type { TagPair } from "../../shared/markdown/inline-tags";

type OperationLikePlugin = any;
export function createInlineHtmlConcealment(deps: Record<string, any>) {
  const { cachedColorTagPairs, shouldConcealTagPair, concealedTagPairs,
    decodeCommentAttr, sourceOffsetFromVisibleOffset, clampRangeOutOfTags,
    collectInlineSyntaxGroups, isInlineSyntaxGroupBeingEdited, syntaxTree,
    setCommentTooltip, COMMENT_TIP_ATTR, guard, selectionLineKey } = deps;
interface ConcealedPair {
  openFrom: number;
  openTo: number;
  closeFrom: number;
  closeTo: number;
}

function strayConcealSelectionAction(i: {
  domFrom: number;
  domTo: number;
  selFrom: number;
  selTo: number;
  fresh: boolean;
  detail: number;
  inEmbed: boolean;
  /** The selection spans the whole element, tags included — the shape
   *  Obsidian's widget selects on a click, which CodeMirror has usually
   *  mirrored by the time the DOM reports it. */
  whole?: boolean;
}): "keep" | "caret" | "word" {
  if (i.domFrom === i.selFrom && i.domTo === i.selTo && !i.whole) return "keep";
  if (!i.fresh || !i.inEmbed) return "keep";
  if (i.detail === 1) return "caret";
  if (i.detail === 2) return "word";
  return "keep";
}

/**
 * Mark spec for the inner text of a concealed tag pair on the caret line.
 * A highlight (`background:…`) also gets `nf-hl`, so the look's highlight
 * shape (marker, underline band) matches the `<mark>` Live Preview renders
 * on inactive lines and Reading view renders; other styles stay classless.
 */
function concealMarkSpec(style: string): { class?: string; attributes: { style: string } } {
  return /^background/.test(style)
    ? { class: "nf-hl", attributes: { style } }
    : { attributes: { style } };
}

function makeConcealPlugin(plugin: OperationLikePlugin) {
  return ViewPlugin.fromClass(
    class ConcealView {
      view: EditorView;
      ownerDocument: Document;
      ownerWindow: Window & typeof globalThis;
      decorations: DecorationSet = Decoration.none;
      /** Replace decorations only — the atomic ranges the cursor skips. */
      hidden: DecorationSet = Decoration.none;
      /** Concealed pairs (absolute positions) for the click handler. */
      pairs: ConcealedPair[] = [];

      mouseButtonDown = false;
      lastClick = { x: 0, y: 0, time: 0, detail: 0, inEmbed: false };
      onMouseDown = () => {
        this.mouseButtonDown = true;
      };
      onMouseUp = () => {
        this.mouseButtonDown = false;
      };
      /** A key press starts something new: the click before it no longer
       *  explains the selection that follows (Shift+Arrow, say). */
      onKeyDown = () => {
        this.lastClick.time = 0;
      };
      onClick = (e: MouseEvent) => {
        const target = e.target as Element | null;
        const embed = target?.closest?.(".cm-html-embed") ?? null;
        this.lastClick = {
          x: e.clientX,
          y: e.clientY,
          time: Date.now(),
          detail: e.detail,
          inEmbed: !!embed,
        };
        // A double-click on an inactive line's widget: the widget swallows
        // it — the editor keeps its old selection and loses focus — and no
        // pairs exist for a range CodeMirror has handed to a widget (it is
        // outside visibleRanges). Select the clicked word in the source.
        if (e.detail === 2 && embed && embed.closest(".cm-editor") === this.view.dom) {
          const pair = this.embedPair(embed);
          if (pair) {
            this.lastClick.time = 0;
            this.selectAtClick(pair, "word");
          }
        }
      };

      /** Clicking Obsidian's rendered inline-HTML widget selects (some
       *  ~150ms later) the whole element, tags included — the next
       *  keystroke would wipe the entire markup. Watch the selection and
       *  turn that stray full-element selection into a caret at the
       *  clicked character, so a click edits colored text exactly like
       *  plain text. Real selections (keyboard, toolbar, drags) are never
       *  touched — see strayConcealSelectionAction. */
      onSelChange = () => {
        if (this.mouseButtonDown || this.pairs.length === 0) return;
        const fresh = Date.now() - this.lastClick.time < 1200;
        const dom = this.ownerDocument.getSelection();
        if (!dom || dom.isCollapsed || dom.rangeCount === 0) return;
        const range = dom.getRangeAt(0);
        if (
          !this.view.dom.contains(range.startContainer) ||
          !this.view.dom.contains(range.endContainer)
        )
          return;
        let from: number;
        let to: number;
        try {
          from = this.view.posAtDOM(range.startContainer, range.startOffset);
          to = this.view.posAtDOM(range.endContainer, range.endOffset);
        } catch {
          return;
        }
        // Both endpoints inside ONE of this plugin's concealed pairs —
        // anything wider is a legitimate selection and stays.
        const pair = this.pairs.find(
          (p) => from >= p.openFrom && from <= p.closeTo && to >= p.openFrom && to <= p.closeTo
        );
        if (!pair) return;
        const main = this.view.state.selection.main;
        const action = strayConcealSelectionAction({
          domFrom: from,
          domTo: to,
          selFrom: main.from,
          selTo: main.to,
          fresh,
          detail: this.lastClick.detail,
          inEmbed: this.lastClick.inEmbed,
          whole: from === pair.openFrom && to === pair.closeTo,
        });
        if (action === "keep") return;
        // Consumed: the selectionchange our own dispatch causes must not
        // come back through here.
        this.lastClick.time = 0;
        this.selectAtClick(pair, action);
      };

      /** The outermost concealed pair an inline-HTML widget renders. */
      embedPair(embed: Element): ConcealedPair | null {
        let at: number;
        try {
          at = this.view.posAtDOM(embed, 0);
        } catch {
          return null;
        }
        let best: TagPair | null = null;
        for (const pair of cachedColorTagPairs(this.view.state.doc)) {
          if (pair.open.from !== at || !shouldConcealTagPair(pair, plugin.settings)) continue;
          if (!best || pair.close.to > best.close.to) best = pair;
        }
        return best
          ? { openFrom: best.open.from, openTo: best.open.to, closeFrom: best.close.from, closeTo: best.close.to }
          : null;
      }

      /** Put the editor selection where the last click landed in `pair`'s
       *  rendered text: a caret at the clicked character, or the clicked
       *  word. */
      selectAtClick(pair: ConcealedPair, mode: "caret" | "word") {
        // Character-precise caret: the click offset inside the rendered
        // widget text mirrors the offset in the source inner text.
        let anchor = pair.closeFrom;
        const caret = this.ownerDocument.caretRangeFromPoint?.(
          this.lastClick.x,
          this.lastClick.y
        );
        if (caret) {
          let root: Node | null =
            caret.startContainer instanceof this.ownerWindow.Element
              ? caret.startContainer
              : caret.startContainer.parentElement;
          while (
            root instanceof this.ownerWindow.Element &&
            root.parentElement &&
            !root.parentElement.classList.contains("cm-line")
          ) {
            root = root.parentElement;
          }
          if (
            root instanceof this.ownerWindow.Element &&
            root.contains(caret.startContainer)
          ) {
            const walker = this.ownerDocument.createTreeWalker(
              root,
              this.ownerWindow.NodeFilter.SHOW_TEXT
            );
            let off = 0;
            for (let n = walker.nextNode(); n; n = walker.nextNode()) {
              if (n === caret.startContainer) {
                off += caret.startOffset;
                break;
              }
              off += n.textContent?.length ?? 0;
            }
            // Tags nested in the run never show; Markdown markers only hide
            // on a live line — a rendered widget shows them literally.
            const hidden: { from: number; to: number }[] = [];
            for (const inner of cachedColorTagPairs(this.view.state.doc)) {
              if (inner.open.from >= pair.openTo && inner.close.to <= pair.closeFrom) {
                hidden.push(inner.open, inner.close);
              }
            }
            if (plugin.settings.concealMarkdown && !root.classList.contains("cm-html-embed")) {
              const groups = collectInlineSyntaxGroups(
                syntaxTree(this.view.state),
                this.view.state.doc,
                pair.openTo,
                pair.closeFrom
              );
              hidden.push(
                ...groups
                  .filter(
                    (group: any) =>
                      !isInlineSyntaxGroupBeingEdited(
                        group,
                        this.view.state.selection.ranges
                      )
                  )
                  .flatMap((group: any) => group.markers)
              );
            }
            anchor = sourceOffsetFromVisibleOffset(
              pair.openTo,
              pair.closeFrom,
              off,
              hidden
            );
          }
        }
        anchor = Math.min(Math.max(anchor, pair.openTo), pair.closeFrom);
        if (mode === "word") {
          const word = this.view.state.wordAt(anchor);
          const range = word
            ? clampRangeOutOfTags(
                cachedColorTagPairs(this.view.state.doc),
                Math.max(word.from, pair.openTo),
                Math.min(word.to, pair.closeFrom)
              )
            : null;
          if (range) {
            this.view.dispatch({ selection: { anchor: range.from, head: range.to } });
            this.view.focus();
            return;
          }
        }
        this.view.dispatch({ selection: { anchor } });
        this.view.focus();
      }

      constructor(view: EditorView) {
        this.view = view;
        this.ownerDocument = view.dom.ownerDocument;
        this.ownerWindow = (this.ownerDocument.defaultView ?? window) as Window &
          typeof globalThis;
        this.guardedBuild(view);
        this.scheduleCommentTitles(view);
        this.detachHover = plugin.comments.attachHover(view);
        view.dom.addEventListener("mousedown", this.onMouseDown, true);
        view.dom.addEventListener("click", this.onClick, true);
        view.dom.addEventListener("keydown", this.onKeyDown, true);
        this.ownerDocument.addEventListener("mouseup", this.onMouseUp, true);
        this.ownerDocument.addEventListener("selectionchange", this.onSelChange);
      }

      /** Removes the comment hover-card listeners (see CommentController). */
      detachHover: () => void = () => {};

      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) this.guardedBuild(update.view);
        // Inactive lines render comment spans as Obsidian's own inline-HTML
        // widgets, which carry no tooltip. Widgets (re)mount after this
        // update — including when the caret merely leaves the line — so
        // top up the title attributes a frame later.
        // Widgets only swap when the set of lines the selection touches
        // changes (Live Preview reveals source for every line of every
        // range, so collapsing, extending or adding a cursor re-mounts the
        // widgets of the lines that leave it); a caret sliding along one
        // row leaves them alone, and so does this.
        const selLinesChanged =
          update.selectionSet &&
          selectionLineKey(update.startState) !== selectionLineKey(update.state);
        if (update.docChanged || update.viewportChanged || selLinesChanged) {
          this.scheduleCommentTitles(update.view);
        }
      }

      /** The one pending title pass; scheduling again replaces it. */
      titleFrame: number | null = null;

      scheduleCommentTitles(view: EditorView) {
        if (!plugin.settings.commenting) return;
        // The hover card reads the note straight from the element, so the
        // tooltip pass is only the fallback for when the card is off.
        if (plugin.settings.commentHoverCard) return;
        const win = view.dom.ownerDocument.defaultView ?? window;
        if (this.titleFrame != null) win.cancelAnimationFrame(this.titleFrame);
        this.titleFrame = win.requestAnimationFrame(() => {
          this.titleFrame = null;
          for (const el of Array.from(
            view.contentDOM.querySelectorAll<HTMLElement>(
              `span.nf-cmt[data-nf-cmt]:not([title]):not([${COMMENT_TIP_ATTR}])`
            )
          )) {
            setCommentTooltip(el, decodeCommentAttr(el.getAttribute("data-nf-cmt") ?? ""));
          }
        });
      }

      destroy() {
        if (this.titleFrame != null) {
          this.ownerWindow.cancelAnimationFrame(this.titleFrame);
          this.titleFrame = null;
        }
        this.detachHover();
        this.view.dom.removeEventListener("mousedown", this.onMouseDown, true);
        this.view.dom.removeEventListener("click", this.onClick, true);
        this.view.dom.removeEventListener("keydown", this.onKeyDown, true);
        this.ownerDocument.removeEventListener("mouseup", this.onMouseUp, true);
        this.ownerDocument.removeEventListener("selectionchange", this.onSelChange);
      }

      /** build() behind the error boundary: a throw mid-scan leaves the
       * sets it had already reset, so nothing half-built is published. */
      guardedBuild(view: EditorView) {
        guard(
          "html conceal",
          () => {
            this.decorations = Decoration.none;
            this.hidden = Decoration.none;
            this.pairs = [];
          },
          () => this.build(view)
        );
      }

      build(view: EditorView) {
        this.decorations = Decoration.none;
        this.hidden = Decoration.none;
        this.pairs = [];
        // Comment anchors render under their own setting, independent of
        // the generic HTML-tag concealment.
        if (!plugin.settings.concealHtml && !plugin.settings.commenting) return;
        // Source mode shows source; conceal only in Live Preview (this
        // also covers editors embedded in Live Preview table cells).
        const mode = view.dom.closest(".markdown-source-view");
        if (mode && !mode.classList.contains("is-live-preview")) return;
        const marks: Range<Decoration>[] = [];
        const hide: Range<Decoration>[] = [];
        for (const range of view.visibleRanges) {
          const text = view.state.doc.sliceString(range.from, range.to);
          for (const pair of concealedTagPairs(text, plugin.settings)) {
            const isComment = pair.comment != null;
            const open = { from: range.from + pair.open.from, to: range.from + pair.open.to };
            const close = { from: range.from + pair.close.from, to: range.from + pair.close.to };
            hide.push(Decoration.replace({}).range(open.from, open.to));
            if (isComment) {
              // The closing tag becomes the 💬 marker; the anchored text
              // itself gets the Notion-style highlight and a tooltip.
              const note = decodeCommentAttr(pair.comment ?? "");
              hide.push(
                Decoration.replace({
                  widget: new deps.CommentIconWidget(note, plugin.comments),
                }).range(close.from, close.to)
              );
              if (open.to < close.from) {
                // With the hover card on, the note is read from the
                // document when the pointer arrives; a title attribute
                // would only add a second, plain tooltip.
                marks.push(
                  Decoration.mark({
                    class: "nf-cmt-anchor",
                    ...(plugin.settings.commentHoverCard ? {} : { attributes: { title: note } }),
                  }).range(open.to, close.from)
                );
              }
            } else {
              hide.push(Decoration.replace({}).range(close.from, close.to));
              if (pair.style && open.to < close.from) {
                marks.push(Decoration.mark(concealMarkSpec(pair.style)).range(open.to, close.from));
              }
            }
            this.pairs.push({
              openFrom: open.from,
              openTo: open.to,
              closeFrom: close.from,
              closeTo: close.to,
            });
          }
        }
        this.hidden = Decoration.set(hide, true);
        this.decorations = Decoration.set([...marks, ...hide], true);
      }
    },
    {
      decorations: (v) => v.decorations,
      provide: (p) =>
        EditorView.atomicRanges.of((view) => view.plugin(p)?.hidden ?? Decoration.none),
    }
  );
}


  return { strayConcealSelectionAction, concealMarkSpec, makeConcealPlugin };
}
