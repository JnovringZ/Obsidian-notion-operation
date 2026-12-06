import type { Component } from "obsidian";
import { Decoration, DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { Text, RangeSetBuilder } from "@codemirror/state";
import type { BlockRange } from "../blocks/model";
import type { FenceRange } from "../columns/types";
import type { CodeTokenSpan } from "../code-blocks/quoted-highlighting";

type OperationLikePlugin = any;

export function createNestedIndentPluginFeature(deps: Record<string, any>) {
  const { cachedFences, fenceAt, getBlockRange, RE_QUOTE, inlineListQuoteMarker, listNestingDepth, indentCharsForColumns, fenceMeasureLines, indentWidth, quotePrefixDepth, quoteMarkerPrefix, sourcePathForEditorView, stripIndentColumns, legacyCodeMirror, resolveLegacyMode, tokenizeCodeLines, commitStagedRender, Component, MarkdownRenderer, fenceLanguageSpan, guard, visibleLineNumbers, sourceTextRows, quotedListMarker } = deps;
function visualNestCss(depth: number): string {
  if (depth <= 1) return "var(--list-indent)";
  return `calc(${Array(depth).fill("var(--list-indent)").join(" + ")})`;
}

/** Whether a caret move between two rows of ONE document can make Live
 *  Preview swap a rendered widget for its source (or back): the rows sit
 *  in different fences, or in different blocks of which at least one is a
 *  quote/Callout (top-level, quoted, or `- > quote` inside a list item).
 *  A move inside one block, or between plain paragraphs, leaves the widget
 *  layer as it was, so the nested-indent sync has nothing to redo. */
function caretMoveSwapsWidgets(
  doc: Text,
  oldLine: number,
  newLine: number,
  fences: FenceRange[] = cachedFences(doc)
): boolean {
  if (oldLine === newLine) return false;
  if (fenceAt(fences, oldLine) !== fenceAt(fences, newLine)) return true;
  const a = getBlockRange(doc, oldLine, fences);
  const b = getBlockRange(doc, newLine, fences);
  if (!a || !b) return true;
  if (a.startLine === b.startLine && a.endLine === b.endLine) return false;
  const quoted = (block: BlockRange) => {
    if (block.quotePrefix != null) return true;
    const head = doc.line(block.startLine).text;
    return RE_QUOTE.test(head) || inlineListQuoteMarker(head) != null;
  };
  return quoted(a) || quoted(b);
}

/** One line's measured layer offsets, read in the measure phase and
 *  written afterwards. `null` leaves a property as it is; `""` for the
 *  quote continuation removes it. */
interface LineLayerPlan {
  el: HTMLElement;
  nest: string | null;
  cont: string | null;
  inlineQuoteLeft: string | null;
}

/** What a rendered widget should carry, computed from the document once
 *  per doc version and diffed against the DOM before any write. */
interface WidgetPlan {
  widget: HTMLElement;
  nested: boolean;
  nest: string;
  mixed: boolean;
  cut: string | null;
  render: { block: BlockRange; indent: number } | null;
}

/** Document-derived facts about one widget element. Valid while the
 *  document and the widget's rendered/source state are unchanged: the
 *  element cannot move to other rows without the document changing. */
interface WidgetFacts {
  doc: Text;
  hasSource: boolean;
  startLine: number;
  endLine: number;
  depth: number;
  mixed: boolean;
  primary: BlockRange | null;
  isCallout: boolean;
}

function makeNestedIndentPlugin(plugin: OperationLikePlugin) {
  return ViewPlugin.fromClass(
    class NestedIndentView {
      view: EditorView;
      decorations: DecorationSet;
      fences: FenceRange[];
      frame: number | null = null;
      styleWatch: MutationObserver;
      /** Token spans per quoted fence, keyed by its opening line. Cleared
       * whenever the document changes; scrolling reuses them. */
      codeSpans = new Map<number, Map<number, CodeTokenSpan[]>>();
      calloutRenders = new Map<
        HTMLElement,
        { component: Component; signature: string; container: HTMLElement }
      >();
      calloutRenderRequests = new Map<
        HTMLElement,
        { component: Component; signature: string; container: HTMLElement }
      >();
      /** Per-widget facts, keyed on the element so a widget Obsidian keeps
       * across caret moves is not re-resolved (posAtDOM, lineBlockAt, list
       * depth) on every pass. Entries expire with the document. */
      widgetFacts = new WeakMap<Element, WidgetFacts>();
      destroyed = false;
      /** One measure request for both layers: every DOM read (coords,
       * rects, line elements) happens in `read`, every style/class write
       * in `write`, so a pass never interleaves the two. Keyed on the
       * plugin so repeated requests before the measure phase coalesce. */
      measureRequest = {
        key: this,
        read: (): { widgets: WidgetPlan[]; lines: LineLayerPlan[] } | null =>
          this.destroyed
            ? null
            : { widgets: this.readWidgets(), lines: this.readLineLayers() },
        write: (
          plan: { widgets: WidgetPlan[]; lines: LineLayerPlan[] } | null
        ) => {
          if (!plan || this.destroyed) return;
          this.writeWidgets(plan.widgets);
          this.writeLineLayers(plan.lines);
        },
      };

      constructor(view: EditorView) {
        this.view = view;
        this.fences = cachedFences(view.state.doc);
        this.decorations = guard(
          "nested indent",
          () => Decoration.none,
          () => this.build(view)
        );
        // The measured layer offsets live in each line's style attribute,
        // which CM and Obsidian's own indent styling rewrite on their own
        // schedule (decoration redraws, async font/metric passes). Losing
        // the race leaves nested lines on the coarse estimate — visibly so
        // for --nf-quote-cont, whose fallback is 0. A measured --nf-nest is
        // always a px value, so a nested line whose --nf-nest still holds
        // the var()-based estimate marks a clobbered style: re-measure.
        this.styleWatch = new MutationObserver((mutations) => {
          for (const mutation of mutations) {
            const el = mutation.target as HTMLElement;
            if (!el.classList?.contains("nf-nested-block")) continue;
            const nest = el.style.getPropertyValue("--nf-nest");
            if (!nest || nest.includes("var(")) {
              this.scheduleWidgetSyncFrame();
              return;
            }
          }
        });
        this.styleWatch.observe(view.contentDOM, {
          attributes: true,
          attributeFilter: ["style"],
          subtree: true,
        });
        // Late font loading changes glyph metrics without any CM update.
        view.dom.ownerDocument.fonts?.ready
          ?.then(() => this.scheduleWidgetSync())
          .catch(() => {});
        this.scheduleWidgetSync();
      }

      update(update: ViewUpdate) {
        if (update.docChanged) {
          this.fences = cachedFences(update.state.doc);
          this.codeSpans.clear();
        }
        if (update.docChanged || update.viewportChanged || update.geometryChanged) {
          this.decorations = guard(
            "nested indent",
            () => this.decorations.map(update.changes),
            () => this.build(update.view)
          );
          this.scheduleWidgetSync();
          return;
        }
        // A caret move can swap a rendered Callout or code block for its
        // source (or back) without changing the document or viewport; a
        // move that stays inside one block, or between plain paragraphs,
        // cannot, and schedules nothing.
        if (update.selectionSet) {
          const doc = update.state.doc;
          const oldLine = doc.lineAt(update.startState.selection.main.head).number;
          const newLine = doc.lineAt(update.state.selection.main.head).number;
          if (caretMoveSwapsWidgets(doc, oldLine, newLine, this.fences)) {
            this.scheduleWidgetSync();
          }
        }
      }

      /** Queue one read/write pass in CodeMirror's measure phase. */
      scheduleWidgetSync() {
        if (this.destroyed) return;
        this.view.requestMeasure(this.measureRequest);
      }

      /** The MutationObserver path: a style attribute is being rewritten
       * right now (by CodeMirror or Obsidian), so wait for the next frame
       * before queueing the measure rather than reacting mid-write. */
      scheduleWidgetSyncFrame() {
        if (this.destroyed) return;
        const win = this.view.dom.ownerDocument.defaultView ?? window;
        if (this.frame != null) win.cancelAnimationFrame(this.frame);
        this.frame = win.requestAnimationFrame(() => {
          this.frame = null;
          this.scheduleWidgetSync();
        });
      }

      lineElement(pos: number): HTMLElement | null {
        try {
          const mapped = this.view.domAtPos(pos).node;
          const element = mapped.nodeType === 1
            ? (mapped as Element)
            : mapped.parentElement;
          return element?.closest<HTMLElement>(".cm-line") ?? null;
        } catch {
          return null;
        }
      }

      /** Rendered x of the first content column at `from + columns`. */
      measureTextLeft(
        from: number,
        text: string,
        columns: number
      ): number | null {
        try {
          const chars = indentCharsForColumns(text, columns);
          const coords = this.view.coordsAtPos(from + chars, 1);
          return coords ? coords.left : null;
        } catch {
          return null;
        }
      }

      /** Painted-layer x for a nested fence: the outermost measured code
       * column across its body rows, so no row's text sticks out of the
       * background. */
      measureFenceTextLeft(fence: FenceRange): number | null {
        const doc = this.view.state.doc;
        let left: number | null = null;
        for (const n of fenceMeasureLines(doc, fence)) {
          const line = doc.line(n);
          const x = this.measureTextLeft(line.from, line.text, fence.indent);
          if (x != null && (left == null || x < left)) left = x;
        }
        return left;
      }

      /** The decoration's `--nf-nest` is an estimate: depth × --list-indent
       * ems resolved against each line's own font. The text column instead
       * comes from literal indent chunks (`.cm-indent` spans, tab stops,
       * monospace vs text font sizes), so the two drift apart — a
       * spaces-indented fence under a tab-indented list paints its
       * background past the first characters. After layout, replace the
       * estimate with the measured text position; background, quote rule,
       * hover highlight, and handle anchor then share one x.
       *
       * This is the read half: every coordsAtPos/getBoundingClientRect
       * happens here, in the measure phase, and nothing is written. */
      readLineLayers(): LineLayerPlan[] {
        const view = this.view;
        const doc = view.state.doc;
        const plans: LineLayerPlan[] = [];
        const fenceLefts = new Map<number, number | null>();
        // HyperMD only gives the FIRST line of a quote nested in a list the
        // list-line hanging indent (later lines' leading whitespace becomes
        // hmd-indent-in-quote before the list continuation branch runs), so
        // every following line of the block renders one list level too far
        // left. Measure each line's ">" column relative to its own box —
        // margin-invariant, so repeated syncs stay stable — and push
        // continuation lines right by the deficit via --nf-quote-cont.
        let prevQuote: {
          lineNo: number;
          indent: number;
          headOffset: number;
        } | null = null;
        for (const n of visibleLineNumbers(doc, view.visibleRanges)) {
          const line = doc.line(n);
          const fence = fenceAt(this.fences, line.number);
          const quote = !fence && RE_QUOTE.test(line.text);
          const inlineQuote = !fence
            ? inlineListQuoteMarker(line.text)
            : null;
          if (!quote && !inlineQuote && !(fence && fence.indent > 0)) continue;
          if (inlineQuote) {
            try {
              const start = this.view.coordsAtPos(
                line.from + inlineQuote.from,
                1
              );
              const el = this.lineElement(line.from);
              if (start && el) {
                const offset = start.left - el.getBoundingClientRect().left;
                if (Number.isFinite(offset) && offset >= 0) {
                  plans.push({
                    el,
                    nest: null,
                    cont: null,
                    inlineQuoteLeft: `${offset}px`,
                  });
                }
              }
            } catch {
              // The visible line was replaced between the viewport walk
              // and measurement. The next pass recalculates it.
            }
            continue;
          }

          const anchorLine = fence ? fence.startLine : line.number;
          if (listNestingDepth(doc, anchorLine, this.fences) === 0) continue;
          let left: number | null;
          if (fence) {
            if (!fenceLefts.has(fence.startLine)) {
              fenceLefts.set(
                fence.startLine,
                this.measureFenceTextLeft(fence)
              );
            }
            left = fenceLefts.get(fence.startLine) ?? null;
          } else {
            left = this.measureTextLeft(
              line.from,
              line.text,
              indentWidth(line.text)
            );
          }
          if (left == null) continue;
          const el = this.lineElement(line.from);
          if (!el) continue;
          const offset = left - el.getBoundingClientRect().left;
          const plan: LineLayerPlan = {
            el,
            nest: null,
            cont: null,
            inlineQuoteLeft: null,
          };
          if (Number.isFinite(offset) && offset >= 0) {
            plan.nest = `${offset}px`;
          }
          if (quote && Number.isFinite(offset)) {
            const indent = indentWidth(line.text);
            if (
              prevQuote &&
              prevQuote.lineNo === line.number - 1 &&
              prevQuote.indent === indent
            ) {
              const delta = prevQuote.headOffset - offset;
              plan.cont = delta > 0.5 ? `${delta}px` : "";
              prevQuote = {
                lineNo: line.number,
                indent,
                headOffset: prevQuote.headOffset,
              };
            } else {
              plan.cont = "";
              prevQuote = { lineNo: line.number, indent, headOffset: offset };
            }
          }
          if (plan.nest != null || plan.cont != null) plans.push(plan);
        }
        return plans;
      }

      /** The write half. Each property is compared with the line's live
       * inline style, not a shadow copy: CodeMirror and Obsidian rewrite
       * the style attribute on their own schedule (the MutationObserver
       * above exists for that), and a stale shadow would skip the very
       * rewrite that repairs a clobbered line. */
      writeLineLayers(plans: LineLayerPlan[]) {
        for (const plan of plans) {
          const style = plan.el.style;
          if (
            plan.inlineQuoteLeft != null &&
            style.getPropertyValue("--nf-inline-quote-left") !==
              plan.inlineQuoteLeft
          ) {
            style.setProperty("--nf-inline-quote-left", plan.inlineQuoteLeft);
          }
          if (
            plan.nest != null &&
            style.getPropertyValue("--nf-nest") !== plan.nest
          ) {
            style.setProperty("--nf-nest", plan.nest);
          }
          if (plan.cont != null) {
            const current = style.getPropertyValue("--nf-quote-cont");
            if (plan.cont === "") {
              if (current !== "") style.removeProperty("--nf-quote-cont");
            } else if (current !== plan.cont) {
              style.setProperty("--nf-quote-cont", plan.cont);
            }
          }
        }
      }

      releaseCalloutRender(widget: HTMLElement) {
        const rendered = this.calloutRenders.get(widget);
        if (rendered) {
          this.calloutRenders.delete(widget);
          plugin.removeChild(rendered.component);
        }
        const pending = this.calloutRenderRequests.get(widget);
        if (pending) {
          this.calloutRenderRequests.delete(widget);
          plugin.removeChild(pending.component);
        }
      }

      renderNestedCallout(
        widget: HTMLElement,
        block: BlockRange,
        indent: number
      ) {
        const doc = this.view.state.doc;
        const source = Array.from(
          { length: block.endLine - block.startLine + 1 },
          (_, index) => stripIndentColumns(
            doc.line(block.startLine + index).text,
            indent
          )
        ).join("\n");
        if (!/^>\s*\[![^\]\r\n]+\]/.test(source)) return;

        const container = widget.querySelector<HTMLElement>(
          ":scope > .markdown-rendered"
        );
        if (!container) return;
        const sourcePath = sourcePathForEditorView(
          plugin.app.workspace,
          this.view
        );
        const signature = `${sourcePath}\u0000${block.startLine}:${block.endLine}:${source}`;
        const existing = this.calloutRenders.get(widget);
        const pending = this.calloutRenderRequests.get(widget);
        if (
          pending?.signature === signature &&
          pending.container === container
        ) return;
        if (pending) {
          this.calloutRenderRequests.delete(widget);
          plugin.removeChild(pending.component);
        }
        if (existing?.container !== container) {
          this.calloutRenders.delete(widget);
          if (existing) plugin.removeChild(existing.component);
        } else if (existing.signature === signature) {
          widget.classList.remove("nf-repairing-callout");
          return;
        }

        const component = plugin.addChild(new Component());
        const record = { component, signature, container };
        this.calloutRenderRequests.set(widget, record);
        widget.classList.add("nf-repairing-callout");
        void commitStagedRender(
          container,
          (staging: HTMLElement) => MarkdownRenderer.render(
            plugin.app,
            source,
            staging,
            sourcePath,
            component
          ),
          {
            shouldCommit: () =>
              this.calloutRenderRequests.get(widget) === record &&
              widget.isConnected &&
              widget.contains(container),
            validate: (staging: HTMLElement) => !!staging.querySelector(".callout"),
          }
        ).then((committed: boolean) => {
          if (this.calloutRenderRequests.get(widget) !== record) return;
          this.calloutRenderRequests.delete(widget);
          if (!committed) {
            plugin.removeChild(component);
            widget.classList.remove("nf-repairing-callout");
            if (!this.calloutRenders.has(widget)) {
              widget.classList.remove("nf-repaired-callout");
            }
            return;
          }
          const previous = this.calloutRenders.get(widget);
          if (previous) plugin.removeChild(previous.component);
          this.calloutRenders.set(widget, record);
          widget.classList.remove("nf-repairing-callout");
          widget.classList.add("nf-repaired-callout");
        });
      }

      /** Document-derived facts about a widget, resolved once per document
       * version (and per rendered/source state) and memoised on the
       * element: a widget Obsidian keeps across caret moves keeps its rows.
       * Throws (like posAtDOM) when the element has left the editor; the
       * caller's try/catch skips that widget for the pass. */
      widgetFactsFor(
        widget: HTMLElement,
        doc: Text,
        isCallout: boolean,
        hasSource: boolean
      ): WidgetFacts {
        const cached = this.widgetFacts.get(widget);
        if (cached && cached.doc === doc && cached.hasSource === hasSource) {
          return cached;
        }
        const pos = this.view.posAtDOM(widget, 0);
        const layout = this.view.lineBlockAt(pos);
        const startLine = doc.lineAt(layout.from).number;
        const endLine = doc.lineAt(
          Math.max(layout.from, layout.to > layout.from ? layout.to - 1 : layout.to)
        ).number;
        const fence = fenceAt(this.fences, startLine);
        let facts: WidgetFacts;
        if (!isCallout && !fence) {
          facts = {
            doc,
            hasSource,
            startLine,
            endLine,
            depth: 0,
            mixed: false,
            primary: null,
            isCallout,
          };
        } else {
          const primary = getBlockRange(doc, startLine, this.fences);
          const mixed = hasSource && !!primary && primary.endLine < endLine;
          const depth = fence
            ? listNestingDepth(doc, fence.startLine, this.fences)
            : mixed
              ? (() => {
                  let shallowest = Infinity;
                  for (let n = startLine; n <= endLine; n++) {
                    shallowest = Math.min(
                      shallowest,
                      listNestingDepth(doc, n, this.fences)
                    );
                    if (shallowest === 0) break;
                  }
                  return Number.isFinite(shallowest) ? shallowest : 0;
                })()
              : listNestingDepth(doc, startLine, this.fences);
          facts = {
            doc,
            hasSource,
            startLine,
            endLine,
            depth,
            mixed,
            primary,
            isCallout,
          };
        }
        this.widgetFacts.set(widget, facts);
        return facts;
      }

      /** Read half of the widget sync: decide what every rendered Callout
       * and code-block widget should carry. Only the mixed-widget cut
       * needs layout (text-row rects); everything else is document state. */
      readWidgets(): WidgetPlan[] {
        const content = this.view.contentDOM;
        const doc = this.view.state.doc;
        const plans: WidgetPlan[] = [];
        const seen = new Set<Element>();
        const bare = (widget: HTMLElement): WidgetPlan => ({
          widget,
          nested: false,
          nest: "",
          mixed: false,
          cut: null,
          render: null,
        });
        for (const widget of Array.from(
          content.querySelectorAll<HTMLElement>(
            ":scope > .cm-embed-block.cm-callout, " +
              ":scope > .cm-embed-block.cm-preview-code-block"
          )
        )) {
          seen.add(widget);
          try {
            const isCallout = widget.classList.contains("cm-callout");
            const source = isCallout && !widget.querySelector(".callout")
              ? widget.querySelector<HTMLElement>("pre code") ??
                widget.querySelector<HTMLElement>("pre")
              : null;
            const facts = this.widgetFactsFor(widget, doc, isCallout, !!source);
            const { primary, depth, mixed } = facts;
            const plan = bare(widget);
            plan.nested = depth > 0;
            plan.nest = depth > 0 ? visualNestCss(depth) : "";
            plan.mixed = mixed;
            if (isCallout && source && primary && !mixed && depth > 0) {
              plan.render = {
                block: primary,
                indent: indentWidth(doc.line(primary.startLine).text),
              };
            }
            if (mixed && source && primary) {
              const rows = sourceTextRows(
                source,
                facts.endLine - facts.startLine + 1,
                this.view.defaultLineHeight
              );
              const lastPrimaryRow = primary.endLine - facts.startLine;
              const pre = source.closest<HTMLElement>("pre") ?? source;
              const row = rows?.[lastPrimaryRow];
              if (row) {
                const cut = Math.max(0, row.bottom - pre.getBoundingClientRect().top);
                plan.cut = `${cut}px`;
              }
            }
            plans.push(plan);
          } catch {
            // A widget can be replaced between scheduling and measurement;
            // the next view update annotates its replacement.
          }
        }
        // A widget that still carries the plugin's classes but is no longer
        // a Callout or code-block widget sheds them in the write pass.
        for (const widget of Array.from(
          content.querySelectorAll<HTMLElement>(
            ":scope > .cm-embed-block.nf-nested-widget, :scope > .cm-embed-block.nf-mixed-widget"
          )
        )) {
          if (!seen.has(widget)) plans.push(bare(widget));
        }
        return plans;
      }

      /** Write half: release renders whose widgets left the editor, then
       * apply each plan, touching a class or property only when the DOM
       * does not already hold it. */
      writeWidgets(plans: WidgetPlan[]) {
        const content = this.view.contentDOM;
        const renderedWidgets = new Set([
          ...this.calloutRenders.keys(),
          ...this.calloutRenderRequests.keys(),
        ]);
        for (const widget of renderedWidgets) {
          if (!widget.isConnected || !content.contains(widget)) {
            this.releaseCalloutRender(widget);
          }
        }
        const setOrRemove = (
          style: CSSStyleDeclaration,
          name: string,
          value: string
        ) => {
          const current = style.getPropertyValue(name);
          if (value === "") {
            if (current !== "") style.removeProperty(name);
          } else if (current !== value) {
            style.setProperty(name, value);
          }
        };
        for (const plan of plans) {
          const { widget } = plan;
          if (plan.render) {
            this.renderNestedCallout(
              widget,
              plan.render.block,
              plan.render.indent
            );
          }
          if (widget.classList.contains("nf-mixed-widget") !== plan.mixed) {
            widget.classList.toggle("nf-mixed-widget", plan.mixed);
          }
          setOrRemove(widget.style, "--nf-mixed-cut", plan.mixed ? plan.cut ?? "" : "");
          if (widget.classList.contains("nf-nested-widget") !== plan.nested) {
            widget.classList.toggle("nf-nested-widget", plan.nested);
          }
          setOrRemove(widget.style, "--nf-nest", plan.nested ? plan.nest : "");
        }
      }

      /** Token spans for one quoted fence, keyed by source line. The whole
       * body is tokenized at once even when only part of it is on screen:
       * a mode's state is what makes row N's colour correct, so starting
       * at the viewport would paint a scrolled-into-view string as code. */
      quotedCodeSpans(
        doc: Text,
        fence: FenceRange
      ): Map<number, CodeTokenSpan[]> | null {
        const cached = this.codeSpans.get(fence.startLine);
        if (cached) return cached;
        const spans = new Map<number, CodeTokenSpan[]>();
        this.codeSpans.set(fence.startLine, spans);
        // A popout window is a separate global; Obsidian publishes the shim
        // on the main one, so that is the fallback.
        const cm =
          legacyCodeMirror(this.view.dom.ownerDocument.defaultView) ??
          legacyCodeMirror(typeof window === "undefined" ? null : window);
        if (!cm) return spans;
        const language = fenceLanguageSpan(doc, fence.startLine)?.language ?? "";
        const mode = resolveLegacyMode(cm, language);
        if (!mode) return spans;
        const lastLine = fence.closed ? fence.endLine - 1 : fence.endLine;
        const numbers: number[] = [];
        const texts: string[] = [];
        for (let n = fence.startLine + 1; n <= lastLine; n++) {
          const line = doc.line(n);
          const prefix = quoteMarkerPrefix(line.text);
          // A row that lost its quote markers has left the block; the rows
          // below it are no longer this fence's code.
          if (prefix == null) break;
          numbers.push(n);
          texts.push(line.text.slice(prefix.length));
        }
        const rows = tokenizeCodeLines(cm, mode, texts);
        for (let i = 0; i < numbers.length; i++) {
          if (rows[i]?.length) spans.set(numbers[i], rows[i]);
        }
        return spans;
      }

      build(view: EditorView): DecorationSet {
        const builder = new RangeSetBuilder<Decoration>();
        const doc = view.state.doc;
        for (const n of visibleLineNumbers(doc, view.visibleRanges)) {
          const line = doc.line(n);
          const f = fenceAt(this.fences, line.number);
          const quote = !f && RE_QUOTE.test(line.text);
          const inlineQuote = !f
            ? inlineListQuoteMarker(line.text)
            : null;
          const code = !!f && f.indent > 0;
          // A fence's body may contain empty or deliberately unindented
          // source lines. They still belong to the opener's list level,
          // so every painted code-background row uses the opener depth.
          const depth = quote
            ? listNestingDepth(doc, line.number, this.fences)
            : code
              ? listNestingDepth(doc, f.startLine, this.fences)
              : 0;
          if (depth > 0) {
            builder.add(
              line.from,
              line.from,
              Decoration.line({
                attributes: {
                  class: quote
                    ? "nf-nested-block nf-nested-quote"
                    : "nf-nested-block",
                  style: `--nf-nest:${visualNestCss(depth)};`,
                },
              })
            );
          }
          // A fence or a list living inside a blockquote: HyperMD leaves
          // those rows as plain quote text, so the plugin supplies the
          // code-block chrome and the list bullet itself.
          // An unclosed fence runs to the end of the document, but a
          // quoted one really ends where its blockquote does — without
          // this the rows below an in-progress ``` would all be painted
          // as code while the user is still typing the opener.
          const quotedFence =
            f && f.quoteDepth > 0 && RE_QUOTE.test(line.text) ? f : null;
          const quotedList =
            !f && !inlineQuote ? quotedListMarker(line.text) : null;
          if (quotedFence) {
            const classes = ["nf-qcode"];
            if (line.number === quotedFence.startLine) {
              classes.push("nf-qcode-begin");
            }
            if (quotedFence.closed && line.number === quotedFence.endLine) {
              classes.push("nf-qcode-end");
            }
            builder.add(
              line.from,
              line.from,
              Decoration.line({
                attributes: {
                  class: classes.join(" "),
                  // The gap widget that stands in for the ">" markers sizes
                  // itself from this depth. Publishing it on the line too
                  // lets a wrapped row resume at the same text column —
                  // the widget is inline, so the wrap cannot see its width.
                  style: `--nf-prefix-depth:${quotePrefixDepth(
                    quoteMarkerPrefix(line.text) ?? ""
                  )};`,
                },
              })
            );
          }
          if (quotedList) {
            builder.add(
              line.from,
              line.from,
              Decoration.line({
                attributes: {
                  class:
                    (quotedList.ordered
                      ? "nf-qlist nf-qlist-ol"
                      : "nf-qlist nf-qlist-ul") +
                    // A to-do's checkbox sits after the lead and keeps its
                    // own column, so the lead's floor must spare it.
                    (/^[ \t]+\[.\](?=[ \t]|$)/.test(line.text.slice(quotedList.to))
                      ? " nf-qlist-task"
                      : ""),
                },
              })
            );
          }
          if (inlineQuote) {
            builder.add(
              line.from,
              line.from,
              Decoration.line({
                attributes: { class: "nf-inline-list-quote" },
              })
            );
            builder.add(
              line.from + inlineQuote.from,
              line.from + inlineQuote.to,
              Decoration.mark({ class: "nf-inline-list-quote-marker" })
            );
            if (line.from + inlineQuote.to < line.to) {
              builder.add(
                line.from + inlineQuote.to,
                line.to,
                Decoration.mark({ class: "nf-inline-list-quote-content" })
              );
            }
          }
          if (quotedList) {
            // The marker and the spaces after it, as one element: the
            // bullet alone cannot floor the text at the list's column
            // (--nf-list-col), since the space that follows it is plain
            // text. Added before the marker at the same position and
            // ending later, so CodeMirror draws it around the marker.
            const gap = line.text.slice(quotedList.to).match(/^[ \t]*/)?.[0].length ?? 0;
            builder.add(
              line.from + quotedList.from,
              line.from + quotedList.to + gap,
              Decoration.mark({ class: "nf-qlist-lead" })
            );
            // Obsidian's own .list-bullet paints the dot, so a quoted
            // bullet is the same glyph, size, and color as every other
            // one in the vault — including themes that restyle it.
            builder.add(
              line.from + quotedList.from,
              line.from + quotedList.to,
              Decoration.mark({
                class: quotedList.ordered
                  ? "nf-qlist-marker"
                  : "nf-qlist-marker list-bullet",
              })
            );
          }
          // Colour the code Obsidian left plain. Added last on the row so
          // the builder still receives strictly increasing positions: the
          // line decorations above all sit at line.from, these never do.
          if (quotedFence && line.number > quotedFence.startLine) {
            const spans = this.quotedCodeSpans(doc, quotedFence)?.get(
              line.number
            );
            if (spans) {
              const prefix = quoteMarkerPrefix(line.text)?.length ?? 0;
              const limit = line.to - line.from - prefix;
              for (const span of spans) {
                const from = Math.min(span.from, limit);
                const to = Math.min(span.to, limit);
                if (to <= from) continue;
                builder.add(
                  line.from + prefix + from,
                  line.from + prefix + to,
                  Decoration.mark({ class: span.cls })
                );
              }
            }
          }
        }
        return builder.finish();
      }

      destroy() {
        this.destroyed = true;
        const win = this.view.dom.ownerDocument.defaultView ?? window;
        if (this.frame != null) win.cancelAnimationFrame(this.frame);
        this.styleWatch.disconnect();
        const renderedWidgets = new Set([
          ...this.calloutRenders.keys(),
          ...this.calloutRenderRequests.keys(),
        ]);
        for (const widget of renderedWidgets) {
          this.releaseCalloutRender(widget);
        }
        for (const widget of Array.from(
          this.view.contentDOM.querySelectorAll<HTMLElement>(
            ":scope > .cm-embed-block.nf-nested-widget, :scope > .cm-embed-block.nf-mixed-widget"
          )
        )) {
          widget.classList.remove(
            "nf-nested-widget",
            "nf-mixed-widget"
          );
          widget.style.removeProperty("--nf-nest");
          widget.style.removeProperty("--nf-mixed-cut");
        }
      }
    },
    { decorations: (v) => v.decorations }
  );
}


  return { caretMoveSwapsWidgets, makeNestedIndentPlugin };
}
