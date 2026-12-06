import { App, Menu } from "obsidian";
import { EditorSelection } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import type { BlockRange } from "../blocks/model";
import type { IconChoice } from "./ui/icon-picker";

interface CalloutInteractionHost {
  app: App;
  settings: any;
}

interface RenderedTextCaret {
  text: string;
  offset: number;
  /** Screen-space center of the rendered caret row. */
  targetY: number;
}

interface PendingCalloutCaret {
  x: number;
  y: number;
  from: number;
  to: number;
  /** Stable source anchor captured before opening the rendered widget. */
  sourcePos: number | null;
  /** Where that text row sat before the widget changed height. */
  targetY: number;
}

export function createCalloutInteractions(deps: Record<string, any>) {
  const {
    CALLOUT_TYPES,
    COLOR_LABELS,
    PALETTE_COLORS,
    TOGGLE_TYPE,
    COLS_TYPE,
    NOTE_EMOJI,
    NOTE_EMOJI_RECENT_KEY,
    t,
    parseCalloutHeader,
    setCalloutType,
    quoteToCallout,
    calloutMetaColor,
    setCalloutMetaToken,
    parseToggleHeader,
    toggleCalloutFold,
    setToggleCollapsed,
    getBlockRange,
    cachedFences,
    calloutIconFromMeta,
    openIconPicker,
    currentCalloutIcon,
    setCalloutIconToken,
    trackMenu,
    calloutSourceTextAnchor,
    calloutActivationCursor,
    columnsAwareBlockRange,
    hasImageEmbed,
    applyImageWidth,
    calloutEditBlocks,
    columnToggleBodyPlan,
    setVisualColumnEffect,
    emptyToggleBodyPlan,
    isLivePreviewEditor,
    addColumnsMenuItems,
    renderedColumnIndex,
    activateRenderedColumn,
  } = deps;

  function addCalloutTypeItems(menu: Menu, view: EditorView, lineNo: number) {
    const current = parseCalloutHeader(view.state.doc.line(lineNo).text)?.type;
    const hiddenTypes = new Set(["abstract", "todo", "tip", "success", "failure", "bug", "quote"]);
    for (const entry of CALLOUT_TYPES) {
      if (hiddenTypes.has(entry.type)) continue;
      menu.addItem((item) =>
        item
          .setTitle(t(entry.label))
          .setIcon(entry.icon)
          .setChecked(current === entry.type)
          .onClick(() => {
            const line = view.state.doc.line(lineNo);
            const next = parseCalloutHeader(line.text)
              ? setCalloutType(line.text, entry.type)
              : quoteToCallout(line.text, entry.type);
            if (next == null || next === line.text) return;
            view.dispatch({
              changes: { from: line.from, to: line.to, insert: next },
              userEvent: "input.callout-type",
            });
          })
      );
    }
  }

  /** Items that colour the Callout at `lineNo` independently of its type:
   * nine palette swatches and Default, written as an "nf-<colour>" metadata
   * token that other Markdown apps ignore. */
  function addCalloutColorItems(menu: Menu, view: EditorView, lineNo: number) {
    const header = parseCalloutHeader(view.state.doc.line(lineNo).text);
    if (!header) return;
    const current = calloutMetaColor(header.metadata);
    const write = (value: string | null) => {
      const line = view.state.doc.line(lineNo);
      const next = setCalloutMetaToken(line.text, "nf-", value);
      if (next == null || next === line.text) return;
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: next },
        userEvent: "input.callout-color",
      });
    };
    for (const color of PALETTE_COLORS) {
      menu.addItem((item) => {
        item
          .setTitle(t(COLOR_LABELS[color]))
          .setIcon("circle")
          .setChecked(current === color)
          .onClick(() => write(`nf-${color}`));
        // The icon element is not in the public typings; tint it when
        // present, and styles.css fills the circle (a swatch, not a ring).
        const iconEl = (item as unknown as { iconEl?: HTMLElement }).iconEl;
        if (iconEl) {
          iconEl.style.color = `rgb(var(--nf-${color}-rgb))`;
          iconEl.classList.add("nf-menu-swatch");
        }
      });
    }
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle(t("Default"))
        .setIcon("ban")
        .setChecked(current == null)
        .onClick(() => write(null))
    );
  }

  function addCalloutFoldItem(menu: Menu, view: EditorView, lineNo: number) {
    const header = parseCalloutHeader(view.state.doc.line(lineNo).text);
    if (!header) return;
    menu.addItem((item) =>
      item
        .setTitle(t("Foldable"))
        .setIcon("chevron-down")
        .setChecked(header.fold !== "")
        .onClick(() => {
          const line = view.state.doc.line(lineNo);
          const next = toggleCalloutFold(line.text);
          if (next == null) return;
          view.dispatch({
            changes: { from: line.from, to: line.to, insert: next },
            userEvent: "input.callout-fold",
          });
        })
    );
  }

  /** Collapse/expand a toggle by rewriting its fold marker — the same edit
   * Obsidian makes when the triangle is clicked, reachable from the menu
   * (and from the keyboard) while the block is collapsed. */
  function addToggleStateItem(menu: Menu, view: EditorView, lineNo: number) {
    const header = parseToggleHeader(view.state.doc.line(lineNo).text);
    if (!header) return;
    menu.addItem((item) =>
      item
        .setTitle(t(header.collapsed ? "Expand" : "Collapse"))
        .setIcon(header.collapsed ? "chevron-down" : "chevron-right")
        .onClick(() => {
          const line = view.state.doc.line(lineNo);
          const next = setToggleCollapsed(line.text, !header.collapsed);
          if (next == null) return;
          view.dispatch({
            changes: { from: line.from, to: line.to, insert: next },
            userEvent: "input.toggle-fold",
          });
          if (header.collapsed) markToggleFoldMotion(view, lineNo);
        })
    );
  }

  /** Mark the freshly rebuilt widget of the toggle whose header is
   * `foldLine` with `nf-fold-motion`, so styles.css can ease its body open.
   * Only a fold click may call this — CodeMirror rebuilds the Callout widget
   * synchronously inside the dispatch that rewrote the ± marker, so the new
   * DOM is already in place; the class is dropped with the next rebuild.
   * The widget is the last `.cm-embed-block.cm-callout` starting at or
   * before the header, and inside it the nth toggle in pre-order, counted
   * the same way toggleFoldLine maps a triangle back to its header line. */
  function markToggleFoldMotion(view: EditorView, foldLine: number) {
    try {
      const doc = view.state.doc;
      if (foldLine < 1 || foldLine > doc.lines) return;
      const pos = doc.line(foldLine).from;
      let widget: HTMLElement | null = null;
      let widgetStart = -1;
      for (const embed of Array.from(
        view.contentDOM.querySelectorAll<HTMLElement>(".cm-embed-block.cm-callout")
      )) {
        let start: number;
        try {
          start = view.posAtDOM(embed, 0);
        } catch {
          continue;
        }
        if (pos < start) continue;
        if (start >= widgetStart) {
          widget = embed;
          widgetStart = start;
        }
      }
      if (!widget || widgetStart < 0) return;
      const startLine = doc.lineAt(widgetStart).number;
      const block = getBlockRange(doc, startLine, cachedFences(doc));
      if (foldLine > (block?.endLine ?? startLine)) return;
      let index = 0;
      for (let n = startLine; n < foldLine; n++) {
        if (parseToggleHeader(doc.line(n).text)) index++;
      }
      const toggles = Array.from(
        widget.querySelectorAll<HTMLElement>(".callout[data-callout]")
      ).filter((el) => el.dataset.callout?.toLowerCase() === TOGGLE_TYPE);
      const callout = pos === widgetStart ? widget.querySelector<HTMLElement>(".callout") : toggles[index];
      callout?.classList.add("nf-fold-motion");
    } catch {
      // The widget may not be rendered for this row; nothing to animate.
    }
  }

  /** The icon a Callout header's metadata picks: a Lucide name from the
   * icon card's list, "emoji" (the title's first character is the icon),
   * or null for the type's own icon — also for a name this version lacks,
   * which setIcon could not draw. */
  function calloutIconFromMetadata(metadata: readonly string[]): string | null {
    const icon = calloutIconFromMeta(metadata);
    return icon == null ? null : icon.kind === "emoji" ? "emoji" : icon.name;
  }

  /** The icon card for the Callout whose header is row `lineNo`, beside
   * `anchor`: a Lucide icon writes `nfi-<name>`, an emoji writes `nfi-emoji`
   * and puts the emoji at the title's start, Default icon removes the token,
   * and closing the card (Esc, a click outside) changes nothing. */
  function openCalloutIconPicker(app: App, view: EditorView, lineNo: number, anchor: DOMRect) {
    const doc = view.state.doc;
    if (lineNo < 1 || lineNo > doc.lines) return;
    const header = doc.line(lineNo).text;
    if (!parseCalloutHeader(header)) return;
    openIconPicker({
      doc: view.dom.ownerDocument,
      anchor,
      lucide: true,
      emoji: NOTE_EMOJI,
      current: currentCalloutIcon(header),
      defaultLabel: t("Default icon"),
      placeholder: t("Search icons"),
      recent: {
        load: () => app.loadLocalStorage(NOTE_EMOJI_RECENT_KEY),
        save: (list: string[]) => app.saveLocalStorage(NOTE_EMOJI_RECENT_KEY, list),
      },
      bounds: () => view.dom.getBoundingClientRect(),
      onPick: (choice: IconChoice | null) => {
        // Only the header the card was opened for: when the note changed
        // under the card, the row is found again by its text or left alone.
        const now = view.state.doc;
        const row = lineNo <= now.lines && now.line(lineNo).text === header ? now.line(lineNo) : null;
        if (!row) return;
        const next = setCalloutIconToken(row.text, choice);
        if (next == null || next === row.text) return;
        view.dispatch({ changes: { from: row.from, to: row.to, insert: next }, userEvent: "input.callout-icon" });
      },
      onClose: () => view.focus(),
    });
  }

  /** The on-screen box of the icon of the Callout whose header is row
   * `lineNo`: the in-place editor's lead when the caret is inside, else the
   * rendered widget's own icon — or, for an emoji icon (the title's first
   * character; no icon is drawn), the header row or title. Null when the
   * header is not on screen. */
  function calloutIconRect(view: EditorView, lineNo: number): DOMRect | null {
    const doc = view.state.doc;
    if (lineNo < 1 || lineNo > doc.lines) return null;
    const lineOf = (el: Element) => {
      try {
        return doc.lineAt(view.posAtDOM(el, 0)).number;
      } catch {
        return -1;
      }
    };
    const shown = (el: Element | null | undefined) => {
      const box = el?.getBoundingClientRect();
      return box && box.width > 0 ? box : null;
    };
    for (const lead of Array.from(view.contentDOM.querySelectorAll<HTMLElement>(".nf-visual-callout-lead"))) {
      const row = lead.closest<HTMLElement>(".cm-line");
      if (row && lineOf(row) === lineNo) return shown(lead.querySelector(":scope > .callout-icon")) ?? shown(row);
    }
    for (const widget of Array.from(
      view.contentDOM.querySelectorAll<HTMLElement>(".cm-embed-block.cm-callout")
    )) {
      if (lineOf(widget) !== lineNo) continue;
      const title = widget.querySelector<HTMLElement>(":scope .callout > .callout-title");
      return shown(title?.querySelector(":scope > .callout-icon")) ?? shown(title);
    }
    return null;
  }

  /** Browser caret hit-testing, scoped to one rendered Callout widget. The
   * standards API is caretPositionFromPoint; Chromium/WebKit still expose the
   * older Range-shaped caretRangeFromPoint, so support both in the widget's
   * own DOM realm. */
  function renderedTextCaretAtPoint(
    widget: HTMLElement,
    x: number,
    y: number
  ): RenderedTextCaret | null {
    type PointDocument = Document & {
      caretRangeFromPoint?: (
        x: number,
        y: number
      ) => { startContainer: Node; startOffset: number } | null;
      caretPositionFromPoint?: (
        x: number,
        y: number
      ) => { offsetNode: Node; offset: number } | null;
    };
    const owner = widget.ownerDocument as PointDocument;
    let node: Node | null = null;
    let offset = 0;
    try {
      const range = owner.caretRangeFromPoint?.(x, y) ?? null;
      if (range) {
        node = range.startContainer;
        offset = range.startOffset;
      } else {
        const position = owner.caretPositionFromPoint?.(x, y) ?? null;
        if (position) {
          node = position.offsetNode;
          offset = position.offset;
        }
      }
    } catch {
      return null;
    }
    if (!node || node.nodeType !== 3 || !widget.contains(node)) return null;
    const text = node.nodeValue ?? "";
    offset = Math.max(0, Math.min(text.length, offset));

    // caret*FromPoint may snap vertical padding to the nearest text node. Keep
    // that genuinely blank click on the old coordinate fallback path instead
    // of pretending it hit the last visible row.
    let targetY = y;
    try {
      const probe = owner.createRange();
      probe.setStart(node, offset);
      probe.collapse(true);
      const rect = probe.getBoundingClientRect();
      if (Number.isFinite(rect.top) && Number.isFinite(rect.bottom) && rect.bottom > rect.top) {
        const tolerance = Math.max(4, rect.height * 0.25);
        if (y < rect.top - tolerance || y > rect.bottom + tolerance) return null;
        targetY = (rect.top + rect.bottom) / 2;
      }
    } catch {
      // The text fragment is still useful when a DOM implementation cannot
      // produce a collapsed Range rect (some embedded WebViews do this).
    }
  return { text, offset, targetY };
}

  function expectedCalloutSourcePos(
    from: number,
    to: number,
    widget: HTMLElement,
    renderedY: number
  ): number {
    const rect = widget.getBoundingClientRect();
    if (!Number.isFinite(rect.top) || !Number.isFinite(rect.height) || rect.height <= 0) {
      return from + Math.floor((to - from) / 2);
    }
    const ratio = Math.max(0, Math.min(1, (renderedY - rect.top) / rect.height));
    return Math.round(from + (to - from) * ratio);
  }

  /** Live Preview mouse behavior for rendered Callout widgets:
   *  - clicking converts Obsidian's native "select the whole
   *    embed" into a caret at the click point, so one click starts editing,
   *    Notion-style (a drag keeps the native block selection).
   *  The widget handles mouse events itself before they bubble to the
   *  editor, so every listener must run in the capture phase. */
  function makeCalloutIconMenu(plugin: CalloutInteractionHost) {
    return ViewPlugin.fromClass(
      class CalloutIconMenuView {
        view: EditorView;
        /** Click-to-caret candidate remembered from mousedown. */
        pendingCaret: PendingCalloutCaret | null = null;

        constructor(view: EditorView) {
          this.view = view;
          view.dom.addEventListener("mousedown", this.onMouseDown, true);
          view.dom.addEventListener("click", this.onClick, true);
          view.contentDOM.addEventListener("pointerdown", this.onCornerPointerDown, true);
        }

        /** The source line of the toggle whose triangle this event hit.
         * Obsidian's own Callout fold is view-only in Live Preview — it
         * flips the rendered widget and forgets on reload. A Notion toggle
         * remembers, so the plugin takes the click and rewrites the +/-
         * marker; the widget then re-renders from the note. */
        toggleFoldLine = (evt: Event): number | null => {
          if (!plugin.settings.toggleBlocks) return null;
          const target = evt.target as Element | null;
          // The source-view stand-in sits on the header row itself, so its
          // position resolves directly.
          const mark = target?.closest?.(".nf-toggle-mark");
          if (mark && this.view.contentDOM.contains(mark)) {
            try {
              const doc = this.view.state.doc;
              const lineNo = doc.lineAt(this.view.posAtDOM(mark, 0)).number;
              return parseToggleHeader(doc.line(lineNo).text) ? lineNo : null;
            } catch {
              return null;
            }
          }
          const fold = target?.closest?.(".callout-fold");
          if (!fold || !this.view.contentDOM.contains(fold)) return null;
          const callout = fold.closest<HTMLElement>(".callout");
          if (callout?.dataset.callout?.toLowerCase() !== TOGGLE_TYPE) return null;
          if (!callout) return null;
          const widget = fold.closest<HTMLElement>(".cm-embed-block.cm-callout");
          return widget ? this.toggleHeaderLine(widget, callout) : null;
        };

        /** The source line of a rendered toggle inside a Callout widget. */
        toggleHeaderLine = (widget: HTMLElement, callout: HTMLElement): number | null => {
          try {
            const doc = this.view.state.doc;
            // One widget can hold several toggles (a toggle inside a
            // toggle). DOM order and source order are both pre-order, so
            // the clicked toggle's index picks its header line.
            const toggles = Array.from(
              widget.querySelectorAll<HTMLElement>(".callout[data-callout]")
            ).filter((el) => el.dataset.callout?.toLowerCase() === TOGGLE_TYPE);
            const index = toggles.indexOf(callout);
            if (index < 0) return null;
            const start = doc.lineAt(this.view.posAtDOM(widget, 0)).number;
            const block = getBlockRange(doc, start, cachedFences(doc));
            let seen = 0;
            for (let n = start; n <= (block?.endLine ?? start); n++) {
              if (!parseToggleHeader(doc.line(n).text)) continue;
              if (seen === index) return n;
              seen++;
            }
            return null;
          } catch {
            return null;
          }
        };

        /** The header line of the empty toggle whose "Click to add content"
         * hint this event hit. The hint is drawn on the Callout itself, below
         * its title, only while the toggle is open and has no content. */
        emptyToggleHintLine = (evt: MouseEvent): number | null => {
          if (!plugin.settings.toggleBlocks) return null;
          const target = evt.target as Element | null;
          const callout = target?.closest?.<HTMLElement>(".callout");
          if (!callout || callout.dataset.callout?.toLowerCase() !== TOGGLE_TYPE) return null;
          if (
            callout.classList.contains("is-collapsed") ||
            callout.dataset.calloutFold === "-" ||
            callout.querySelector(":scope > .callout-content")
          ) {
            return null;
          }
          const title = callout.querySelector<HTMLElement>(":scope > .callout-title");
          if (!title || evt.clientY <= title.getBoundingClientRect().bottom) return null;
          const widget = callout.closest<HTMLElement>(".cm-embed-block.cm-callout");
          if (!widget || !this.view.contentDOM.contains(widget)) return null;
          return this.toggleHeaderLine(widget, callout);
        };

        /** The columns row whose hover ⋯ button this event hit, or null. */
        colsButtonBlock = (evt: Event): BlockRange | null => {
          if (!plugin.settings.columnLayout) return null;
          const target = evt.target as Element | null;
          const btn = target?.closest?.(".nf-cols-menu");
          if (!btn || !this.view.contentDOM.contains(btn)) return null;
          const widget = btn.closest<HTMLElement>(".cm-embed-block.cm-callout");
          if (!widget) return null;
          try {
            const doc = this.view.state.doc;
            const lineNo = doc.lineAt(this.view.posAtDOM(widget, 0)).number;
            const block = columnsAwareBlockRange(doc, lineNo, cachedFences(doc));
            if (!block) return null;
            const header = parseCalloutHeader(doc.line(block.startLine).text);
            return header?.type === COLS_TYPE ? block : null;
          } catch {
            return null;
          }
        };

        /** Tears down a drag-to-resize in progress (null when idle). */
        imageResize: ((commit: boolean) => void) | null = null;

        /** A press within 8px of a rendered image's right edge starts a
         * drag-to-resize: the width previews on the element itself and is
         * written back as Obsidian's native `|N` suffix on release. */
        startImageResize = (evt: MouseEvent): boolean => {
          const img = evt.target as HTMLElement | null;
          if (!img || typeof img.matches !== "function" || !img.matches(".image-embed img")) {
            return false;
          }
          const embed = img.closest<HTMLElement>(".image-embed");
          if (!embed || !this.view.contentDOM.contains(embed) || this.view.state.readOnly) {
            return false;
          }
          const rect = img.getBoundingClientRect();
          // An aligned row (styles.css, by the alt's left / center / right)
          // moves the edges differently: a centred image grows on both sides,
          // so the right edge follows the pointer at twice the width change;
          // a right-aligned one keeps its right edge and is resized from the
          // left edge instead.
          const lineEl = embed.closest<HTMLElement>(".cm-line");
          const rowAlign = lineEl ? getComputedStyle(lineEl).textAlign : "";
          const fromLeft = rowAlign === "right" || rowAlign === "end";
          const growth = rowAlign === "center" ? 2 : 1;
          const edge = fromLeft ? rect.left : rect.right;
          const near = fromLeft
            ? evt.clientX >= edge - 2 && evt.clientX <= edge + 8
            : evt.clientX >= edge - 8 && evt.clientX <= edge + 2;
          if (!(rect.width > 0) || !near) return false;
          let lineNo: number;
          let at: number;
          try {
            const doc = this.view.state.doc;
            const pos = this.view.posAtDOM(embed, 0);
            const line = doc.lineAt(pos);
            lineNo = line.number;
            at = pos - line.from;
            if (!hasImageEmbed(line.text, at)) return false;
          } catch {
            return false;
          }
          evt.preventDefault();
          evt.stopPropagation();
          this.imageResize?.(false);
          const ownerDoc = this.view.dom.ownerDocument;
          const startX = evt.clientX;
          const startWidth = Math.round(rect.width);
          let width = startWidth;
          const readout = ownerDoc.createElement("div");
          readout.className = "nf-image-resize-readout";
          embed.classList.add("nf-image-resizing");
          // The badge is position: fixed on the body and rides beside the
          // pointer in viewport pixels, so the widget's own overflow
          // clipping never hides it.
          ownerDoc.body.appendChild(readout);
          let pointerX = evt.clientX;
          let pointerY = evt.clientY;
          const show = () => {
            readout.textContent = `${width} px`;
            readout.style.left = `${Math.round(pointerX + 12)}px`;
            readout.style.top = `${Math.round(pointerY - 28)}px`;
            img.style.width = `${width}px`;
          };
          const move = (e: PointerEvent) => {
            const dx = fromLeft ? startX - e.clientX : e.clientX - startX;
            width = Math.max(40, Math.round(startWidth + growth * dx));
            pointerX = e.clientX;
            pointerY = e.clientY;
            show();
          };
          const up = () => this.imageResize?.(true);
          const cancel = () => this.imageResize?.(false);
          const key = (e: KeyboardEvent) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            cancel();
          };
          this.imageResize = (commit: boolean) => {
            this.imageResize = null;
            ownerDoc.removeEventListener("pointermove", move, true);
            ownerDoc.removeEventListener("pointerup", up, true);
            ownerDoc.removeEventListener("pointercancel", cancel, true);
            ownerDoc.removeEventListener("keydown", key, true);
            readout.remove();
            embed.classList.remove("nf-image-resizing");
            img.style.width = "";
            if (commit && width !== startWidth) applyImageWidth(this.view, lineNo, width, at);
          };
          ownerDoc.addEventListener("pointermove", move, true);
          ownerDoc.addEventListener("pointerup", up, true);
          ownerDoc.addEventListener("pointercancel", cancel, true);
          ownerDoc.addEventListener("keydown", key, true);
          show();
          return true;
        };

        /** Ends the feedback of a native corner drag in progress. */
        cornerFeedback: (() => void) | null = null;

        /**
         * Obsidian's own resize corner (`.image-resize-corner`, bottom right)
         * gets the edge drag's feedback: the accent outline and a live "N px"
         * readout. Obsidian's handler calls preventDefault on pointerdown and
         * captures the pointer, so no mousedown ever arrives: this listens in
         * the capture phase, prevents nothing, and only watches. Obsidian
         * writes the width itself on release.
         */
        onCornerPointerDown = (evt: PointerEvent) => {
          if (evt.button !== 0 || !evt.isPrimary) return;
          const corner = (evt.target as Element | null)?.closest?.(".image-resize-corner");
          if (!corner || !this.view.contentDOM.contains(corner)) return;
          const embed = corner.closest<HTMLElement>(".image-embed") ?? corner.parentElement;
          const img = embed?.querySelector<HTMLImageElement>("img");
          if (!embed || !img) return;
          this.cornerFeedback?.();
          const ownerDoc = this.view.dom.ownerDocument;
          const win = ownerDoc.defaultView ?? window;
          const readout = ownerDoc.createElement("div");
          readout.className = "nf-image-resize-readout";
          embed.classList.add("nf-image-resizing", "is-corner");
          ownerDoc.body.appendChild(readout);
          let pointerX = evt.clientX;
          let pointerY = evt.clientY;
          let frame = 0;
          let shown = -1;
          // Obsidian sets the width in its own animation frame, after this
          // listener's: repaint until the width settles, one frame late at most.
          const paint = () => {
            frame = 0;
            const width = Math.round(img.getBoundingClientRect().width);
            readout.textContent = `${width} px`;
            readout.style.left = `${Math.round(pointerX + 12)}px`;
            readout.style.top = `${Math.round(pointerY - 28)}px`;
            if (width !== shown) {
              shown = width;
              frame = win.requestAnimationFrame(paint);
            }
          };
          const move = (e: PointerEvent) => {
            if (e.pointerId !== evt.pointerId) return;
            pointerX = e.clientX;
            pointerY = e.clientY;
            if (!frame) frame = win.requestAnimationFrame(paint);
          };
          const end = (e: PointerEvent) => {
            if (e.pointerId === evt.pointerId) this.cornerFeedback?.();
          };
          this.cornerFeedback = () => {
            this.cornerFeedback = null;
            if (frame) win.cancelAnimationFrame(frame);
            ownerDoc.removeEventListener("pointermove", move, true);
            ownerDoc.removeEventListener("pointerup", end, true);
            ownerDoc.removeEventListener("pointercancel", end, true);
            ownerDoc.removeEventListener("lostpointercapture", end, true);
            readout.remove();
            embed.classList.remove("nf-image-resizing", "is-corner");
          };
          ownerDoc.addEventListener("pointermove", move, true);
          ownerDoc.addEventListener("pointerup", end, true);
          ownerDoc.addEventListener("pointercancel", end, true);
          ownerDoc.addEventListener("lostpointercapture", end, true);
          paint();
        };

        onMouseDown = (evt: MouseEvent) => {
          if (evt.button !== 0) return;
          const eventTarget = evt.target as Element | null;
          if (eventTarget?.closest?.(".nf-columns-editor")) {
            this.pendingCaret = null;
            return;
          }
          if (this.startImageResize(evt)) {
            this.pendingCaret = null;
            return;
          }
          // Pointerdown on a gutter already started the resize. Consume the
          // compatibility mousedown so Obsidian does not expand the widget.
          if (eventTarget?.closest?.(".nf-col-resizer")) {
            evt.preventDefault();
            evt.stopPropagation();
            return;
          }
          // Columns button / toggle triangle: swallow mousedown so
          // the widget never expands or selects itself; the row stays
          // rendered under the menu (or through the fold).
          if (
            this.colsButtonBlock(evt) ||
            this.toggleFoldLine(evt) != null ||
            this.emptyToggleHintLine(evt) != null
          ) {
            evt.preventDefault();
            evt.stopPropagation();
            this.pendingCaret = null;
            return;
          }
          if (
            plugin.settings.columnLayout &&
            !eventTarget?.closest?.(
              "a, button, input, textarea, select, .callout-fold, .nf-col-resizer"
            ) &&
            renderedColumnIndex(eventTarget, this.view, {
              x: evt.clientX,
              y: evt.clientY,
            })
          ) {
            // Keep Obsidian from expanding the whole Callout into linear
            // source. The click phase activates the one-column visual editor.
            evt.preventDefault();
            evt.stopPropagation();
            return;
          }
          // Elsewhere on the widget: let the native handling run, but
          // remember the press so a same-spot click can rewrite the block
          // selection into a caret. Fold chevrons, links, and embedded
          // controls keep their own click behavior.
          this.pendingCaret = null;
          if (!plugin.settings.calloutEditing || evt.detail > 1) return;
          const target = eventTarget;
          if (typeof target?.closest !== "function") return;
          if (
            target.closest(
              ".callout-fold, a, input, button, .nf-cols-menu, .nf-col-resizer"
            )
          ) return;
          const widget = target.closest<HTMLElement>(
            ".cm-embed-block.cm-callout"
          );
          if (!widget || !this.view.contentDOM.contains(widget)) return;
          try {
            const doc = this.view.state.doc;
            const widgetPos = this.view.posAtDOM(widget, 0);
            const lineNo = doc.lineAt(widgetPos).number;
            const block = calloutEditBlocks(
              doc,
              lineNo,
              lineNo,
              cachedFences(doc)
            )[0];
            if (!block) return;
            const from = doc.line(block.startLine).from;
            const to = doc.line(block.endLine).to;
            const renderedCaret = renderedTextCaretAtPoint(
              widget,
              evt.clientX,
              evt.clientY
            );
            const expected = expectedCalloutSourcePos(
              from,
              to,
              widget,
              evt.clientY
            );
            this.pendingCaret = {
              x: evt.clientX,
              y: evt.clientY,
              from,
              to,
              sourcePos: renderedCaret
                ? calloutSourceTextAnchor(
                    doc,
                    block.startLine,
                    block.endLine,
                    renderedCaret.text,
                    renderedCaret.offset,
                    expected
                  )
                : null,
              targetY: renderedCaret?.targetY ?? evt.clientY,
            };
          } catch {
            this.pendingCaret = null;
          }
        };

        /** If the press left Obsidian's whole-block selection in place,
         *  replace it with a caret at the click point. */
        resolvePendingCaret = (pending: PendingCalloutCaret): boolean => {
          const pos = this.view.posAtCoords({ x: pending.x, y: pending.y });
          if (pos == null || pos < pending.from || pos > pending.to) return false;
          // A rendered Callout is itself focusable. Merely moving the
          // CodeMirror selection leaves keyboard focus on that widget, so
          // the first typed character can still act on the atomic block.
          // Return focus to the editor before opening the visual source row.
          this.view.focus();
          this.view.dispatch({
            selection: { anchor: pos },
            scrollIntoView: true,
          });
          return true;
        };

        /** Opening source rows can make a table/list several hundred pixels
         * taller. Keep the directly anchored text under the pointer by paying
         * that layout delta in the editor's own scroll container. */
        alignDirectCaret = (pending: PendingCalloutCaret) => {
          const pos = pending.sourcePos;
          if (pos == null || pos > this.view.state.doc.length) return;
          try {
            const coords = this.view.coordsAtPos(pos, 1);
            if (!coords) return;
            const sourceY = (coords.top + coords.bottom) / 2;
            const delta = sourceY - pending.targetY;
            if (Number.isFinite(delta) && Math.abs(delta) >= 0.5) {
              this.view.scrollDOM.scrollTop += delta;
            }
          } catch {
            // A concurrent document replacement can invalidate the captured
            // position. The caret dispatch below already clamps it safely.
          }
        };

        onClick = (evt: MouseEvent) => {
          if (evt.button !== 0) return;
          const eventTarget = evt.target as Element | null;
          if (eventTarget?.closest?.(".nf-columns-editor")) {
            this.pendingCaret = null;
            return;
          }
          const foldLine = this.toggleFoldLine(evt);
          if (foldLine != null) {
            evt.preventDefault();
            evt.stopPropagation();
            this.pendingCaret = null;
            const line = this.view.state.doc.line(foldLine);
            const header = parseToggleHeader(line.text);
            const next =
              header && setToggleCollapsed(line.text, !header.collapsed);
            if (next) {
              this.view.dispatch({
                changes: { from: line.from, to: line.to, insert: next },
                userEvent: "input.toggle-fold",
              });
              // Opening: the rebuilt widget eases its body in (styles.css).
              if (header?.collapsed) markToggleFoldMotion(this.view, foldLine);
            }
            return;
          }
          // The empty toggle's hint: write into the toggle, never its title.
          const hintLine = this.emptyToggleHintLine(evt);
          if (hintLine != null) {
            evt.preventDefault();
            evt.stopPropagation();
            this.pendingCaret = null;
            // In a rendered column: write the row and open the column on it.
            const inColumn = plugin.settings.columnLayout && isLivePreviewEditor(this.view)
              ? columnToggleBodyPlan(this.view.state.doc, hintLine)
              : null;
            if (inColumn) {
              this.view.dispatch({
                changes: inColumn.changes,
                effects: setVisualColumnEffect.of({
                  from: inColumn.from,
                  to: inColumn.to,
                  column: inColumn.column,
                  cursor: inColumn.cursor,
                }),
                selection: { anchor: inColumn.from },
                userEvent: inColumn.changes.length ? "input.toggle-body" : "select",
              });
              return;
            }
            const plan = emptyToggleBodyPlan(this.view.state.doc, hintLine);
            if (plan) {
              this.view.dispatch({
                changes: plan.changes,
                selection: { anchor: plan.anchor },
                scrollIntoView: true,
                userEvent: plan.changes.length ? "input.toggle-body" : "select",
              });
            }
            this.view.focus();
            return;
          }
          const colsBlock = this.colsButtonBlock(evt);
          if (colsBlock) {
            evt.preventDefault();
            evt.stopPropagation();
      const menu = new Menu();
      menu.setUseNativeMenu(false);
      trackMenu(menu);
            addColumnsMenuItems(menu, this.view, colsBlock);
            menu.showAtMouseEvent(evt);
            return;
          }
          const clickTarget = eventTarget;
          if (
            plugin.settings.columnLayout &&
            !clickTarget?.closest?.(
              "a, button, input, textarea, select, .callout-fold, .nf-col-resizer"
            ) &&
            activateRenderedColumn(clickTarget, this.view, {
              x: evt.clientX,
              y: evt.clientY,
            })
          ) {
            evt.preventDefault();
            evt.stopPropagation();
            this.pendingCaret = null;
            return;
          }
          const pending = this.pendingCaret;
          this.pendingCaret = null;
          if (!pending) return;
          // A real drag keeps the native block selection.
          if (
            Math.abs(evt.clientX - pending.x) > 4 ||
            Math.abs(evt.clientY - pending.y) > 4
          ) {
            return;
          }
          // Take ownership before Obsidian's widget click handler can leave
          // the complete Callout selected. A fast first keystroke after such
          // a selection would otherwise replace the whole block. Text clicks
          // already have a stable source anchor; blank padding first expands
          // at a safe boundary and retains the older coordinate fallback.
          evt.preventDefault();
          evt.stopPropagation();
          const doc = this.view.state.doc;
          const win = this.view.dom.ownerDocument.defaultView ?? window;
          if (
            pending.sourcePos != null &&
            pending.sourcePos >= pending.from &&
            pending.sourcePos <= pending.to &&
            pending.sourcePos <= doc.length
          ) {
            // The rendered text node already identified the source character at
            // mousedown time. Do not ask posAtCoords to reinterpret the old
            // clientY after tables/lists expand and move that character away.
            this.view.focus();
            this.view.dispatch({
              selection: EditorSelection.cursor(pending.sourcePos, 1),
            });
            win.requestAnimationFrame(() => this.alignDirectCaret(pending));
            return;
          }

          // Blank padding has no text anchor. Preserve the coordinate fallback
          // for that case: open at a safe source point, then remap once its rows
          // exist in the DOM.
          const startLine = doc.lineAt(pending.from).number;
          const endLine = doc.lineAt(pending.to).number;
          const activation = calloutActivationCursor(doc, startLine, endLine);
          this.view.focus();
          this.view.dispatch({
            // A cursor inside `[!note]` remains clamped to Obsidian's atomic
            // embed. Multi-row blocks open on their first body row; a one-row
            // Callout opens on the visible side of its header token.
            selection: EditorSelection.cursor(
              activation.anchor,
              activation.assoc
            ),
            // This is only a temporary activation point. Scrolling it into
            // view would invalidate the clientX/clientY captured above before
            // the next frame gets a chance to resolve the real click target.
          });
          win.requestAnimationFrame(() => {
            if (this.resolvePendingCaret(pending)) return;
            win.setTimeout(() => this.resolvePendingCaret(pending), 80);
          });
        };

        destroy() {
          this.imageResize?.(false);
          this.cornerFeedback?.();
          this.view.dom.removeEventListener("mousedown", this.onMouseDown, true);
          this.view.dom.removeEventListener("click", this.onClick, true);
          this.view.contentDOM.removeEventListener("pointerdown", this.onCornerPointerDown, true);
        }
      }
    );
  }


  return {
    addCalloutTypeItems,
    addCalloutColorItems,
    addCalloutFoldItem,
    addToggleStateItem,
    markToggleFoldMotion,
    calloutIconFromMetadata,
    openCalloutIconPicker,
    calloutIconRect,
    makeCalloutIconMenu,
  };
}
