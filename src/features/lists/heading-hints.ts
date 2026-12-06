import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { Prec, StateEffect, type Text } from "@codemirror/state";
import type { Range } from "@codemirror/state";
import type { BlockTextChange } from "../blocks/operations";
import type { FenceRange } from "../columns/types";
import type { Editor } from "obsidian";

export interface HeadingPrefix { from: number; to: number }
export type EmptyHintKind = "text" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "bullet" | "number" | "todo" | "quote" | "callout";
export interface EmptyBlockHint { lineNo: number; kind: EmptyHintKind; markerFrom?: number; markerTo?: number }

export function createHeadingHints(deps: Record<string, any>) {
  const {
    cachedFences, fenceAt, quoteMarkerPrefix, RE_BLANK, RE_QUOTE_PREFIX,
    quoteDepth, calloutHeaderAt, RE_LIST_MARKER,
    parseCalloutHeader, isScaffoldCallout, listMarkerBackspacePlan,
    isTableRow, frontmatterEndLine, cachedMathBlockLines, isLivePreviewEditor,
    blockCaretAwayField, guard, t,
  } = deps;
  type Settings = { emptyLineHint: boolean; slashCommands: boolean; concealHeadings: boolean; markerBackspace: boolean };
  type Host = { settings: Settings };
/* ------------------------------------------------------------------ */
/* Heading markers on the active line                                  */
/*                                                                     */
/* Obsidian hides "## " once the caret leaves the row and shows it     */
/* again on the active one, which is why a heading you are still       */
/* writing does not look like a heading yet. Notion has no such state: */
/* the marker is consumed the moment it is typed. The Markdown must    */
/* keep it, so the marker is concealed instead — and revealed again    */
/* the moment the caret steps in front of it, which is the one place   */
/* it can still be read and deleted.                                   */
/* ------------------------------------------------------------------ */

const RE_HEADING_PREFIX = /^(#{1,6})([ \t]+)(?=\S)/;

/**
 * Concealable heading markers on the lines touching [from, to].
 *
 * A marker with no heading text after it is left alone: a lone "#" is a
 * heading being typed, and hiding it would make the row look empty and the
 * next keystroke unexplainable. Fenced code has no headings, and a heading
 * inside a quote or Callout keeps its container's markers — only the "#"
 * run belongs to the heading itself.
 */
function collectHeadingPrefixes(
  doc: Text,
  from: number,
  to: number,
  fences: FenceRange[] = cachedFences(doc)
): HeadingPrefix[] {
  const prefixes: HeadingPrefix[] = [];
  const firstLine = doc.lineAt(Math.max(0, Math.min(from, doc.length))).number;
  const lastLine = doc.lineAt(Math.max(0, Math.min(to, doc.length))).number;
  for (let n = firstLine; n <= lastLine; n++) {
    if (fenceAt(fences, n)) continue;
    const line = doc.line(n);
    const quote = quoteMarkerPrefix(line.text) ?? "";
    const rest = line.text.slice(quote.length);
    // Leading spaces are the row's own indentation, not the marker's.
    const indent = rest.match(/^[ \t]{0,3}/)?.[0] ?? "";
    const match = RE_HEADING_PREFIX.exec(rest.slice(indent.length));
    if (!match) continue;
    const start = line.from + quote.length + indent.length;
    prefixes.push({ from: start, to: start + match[0].length });
  }
  return prefixes;
}

/**
 * Whether a heading marker stays hidden for this selection. Revealed when
 * a selection reaches into it or sits in front of it — a caret exactly at
 * the heading text, which is where typing "## " leaves it, is past the
 * marker and keeps it hidden.
 */
function headingPrefixHidden(
  prefix: HeadingPrefix,
  selections: readonly { from: number; to: number }[]
): boolean {
  return !selections.some(
    (selection) => selection.from < prefix.to && selection.to >= prefix.from
  );
}

/**
 * Backspace at a heading's text start removes the whole marker, the way it
 * already removes a whole ">" in a quote. Concealed, this is the only way
 * back to a paragraph; and taking one "#" of the run instead would leave a
 * heading a level down that nobody asked for.
 */
function headingMarkerDeletePlan(
  doc: Text,
  head: number,
  fences: FenceRange[] = cachedFences(doc)
): BlockTextChange | null {
  const line = doc.lineAt(head);
  const [prefix] = collectHeadingPrefixes(doc, line.from, line.from, fences);
  if (prefix) return prefix.to === head ? { from: prefix.from, to: prefix.to, insert: "" } : null;
  // An empty heading ("## " and nothing after it) is concealed under its
  // placeholder while the caret sits at its end: Backspace there takes the
  // whole marker, back to an empty paragraph.
  const empty = emptyHeadingMarker(doc, line.number, fences);
  if (!empty || empty.to !== head) return null;
  return { from: empty.from, to: empty.to, insert: "" };
}

/** An empty heading line's "#…# " run and the whitespace after it, inside
 *  its container's quote markers: `## ` or `> ### `. Null for anything
 *  else, and inside fenced code. */
const RE_EMPTY_HEADING = /^([ \t]{0,3})(#{1,6})[ \t]+$/;
function emptyHeadingMarker(
  doc: Text,
  lineNo: number,
  fences: FenceRange[]
): (HeadingPrefix & { level: number }) | null {
  const line = doc.line(lineNo);
  const quote = quoteMarkerPrefix(line.text) ?? "";
  const match = RE_EMPTY_HEADING.exec(line.text.slice(quote.length));
  if (!match || fenceAt(fences, lineNo)) return null;
  const from = line.from + quote.length + match[1].length;
  return { from, to: line.to, level: match[2].length };
}

/**
 * Whether the line holding a single caret is an empty block waiting for
 * content — the one place a hint about the "/" menu belongs.
 *
 * Empty INSIDE its container: a blank row in a Callout is as empty as one
 * at the top level, and its markers are the container's, not content. A
 * blank row inside a fence is code, so it is left alone.
 */
function emptyHintLine(
  doc: Text,
  selection: { ranges: readonly { empty: boolean; head: number }[] },
  fences: FenceRange[] = cachedFences(doc)
): number | null {
  if (selection.ranges.length !== 1 || !selection.ranges[0].empty) return null;
  const line = doc.lineAt(selection.ranges[0].head);
  if (!RE_BLANK.test(line.text.replace(RE_QUOTE_PREFIX, ""))) return null;
  if (fenceAt(fences, line.number)) return null;
  return line.number;
}

/** An unchecked to-do with nothing after its box. A checked one gets no
 *  placeholder: Obsidian strikes the row through, and the hint with it. */
const RE_EMPTY_TODO = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[ \][ \t]+$/;

/**
 * Whether quoted row `lineNo` sits inside a Callout (or toggle, or columns
 * box): some header above it opens a Callout whose depth every row in
 * between keeps. Walks up the quote only — the one place the answer can
 * come from — and gives up (a plain quote) after `limit` rows.
 */
function quotedRowInCallout(doc: Text, lineNo: number, limit = 400): boolean {
  let min = quoteDepth(doc.line(lineNo).text);
  for (let n = lineNo - 1; n >= 1 && lineNo - n <= limit; n--) {
    const depth = quoteDepth(doc.line(n).text);
    if (depth === 0) return false;
    if (depth <= min && calloutHeaderAt(doc, n)) return true;
    min = Math.min(min, depth);
  }
  return false;
}

/**
 * The empty block holding a single caret, and what kind of block it is —
 * the line Notion's placeholders label ("Heading 2", "List", "To-do",
 * "Quote"). A blank row keeps
 * emptyHintLine's rule (the caret anywhere on it); a typed marker needs the
 * caret at the line end, where the block's text would start. Inside a
 * Callout a blank row is plain "text" and a marker row gets nothing: the
 * Callout's editing rows draw their own card, which a per-type placeholder
 * would sit on. Reads only the caret's line, plus a short walk up a quote.
 */
function emptyBlockHint(
  doc: Text,
  selection: { ranges: readonly { empty: boolean; head: number }[] },
  fences: FenceRange[] = cachedFences(doc)
): EmptyBlockHint | null {
  if (selection.ranges.length !== 1 || !selection.ranges[0].empty) return null;
  const head = selection.ranges[0].head;
  const line = doc.lineAt(head);
  const quote = quoteMarkerPrefix(line.text) ?? "";
  const content = line.text.slice(quote.length);
  const lineNo = line.number;
  if (fenceAt(fences, lineNo) || lineNo <= frontmatterEndLine(doc) ||
      cachedMathBlockLines(doc).some(([start, end]: [number, number]) => start <= lineNo && lineNo <= end)) return null;
  if (RE_BLANK.test(content)) {
    if (!quote) return { lineNo, kind: "text" };
    if (head < line.from + quote.trimEnd().length) return null;
    return { lineNo, kind: quotedRowInCallout(doc, lineNo) ? "callout" : "quote" };
  }
  const callout = quote && calloutHeaderAt(doc, lineNo);
  if (callout) {
    const prefixEnd = callout.foldAt + callout.fold.length;
    if (head >= line.from + prefixEnd && RE_BLANK.test(line.text.slice(prefixEnd))) return { lineNo, kind: "callout" };
  }
  const heading = emptyHeadingMarker(doc, lineNo, fences);
  if (heading) {
    const kind = `h${heading.level}` as EmptyHintKind;
    return { lineNo, kind, markerFrom: heading.from, markerTo: heading.to };
  }
  if (RE_EMPTY_TODO.test(content)) return { lineNo, kind: "todo" };
  const list = RE_LIST_MARKER.exec(content);
  if (!list || list[0].length !== content.length || head <= line.from + quote.length + list[1].length + list[2].length) return null;
  return { lineNo, kind: /\d/.test(list[2]) ? "number" : "bullet" };
}

/** Whether a placeholder kind shows under these settings. A heading's placeholder
 *  is on whenever headings are concealed, since the concealed marker would
 *  otherwise leave the row looking blank. */
function emptyHintEnabled(
  kind: EmptyHintKind,
  settings: { emptyLineHint: boolean; slashCommands: boolean; concealHeadings: boolean }
): boolean {
  if (kind === "text" || kind === "callout" || kind === "quote") return false;
  if (kind.startsWith("h")) return settings.concealHeadings || settings.emptyLineHint;
  return settings.emptyLineHint;
}

/** The placeholder text for a kind; null when no placeholder is shown. */
function emptyHintLabel(kind: EmptyHintKind): string | null {
  switch (kind) {
    case "h1": return t("Heading 1");
    case "h2": return t("Heading 2");
    case "h3": return t("Heading 3");
    case "h4": return t("Heading 4");
    case "h5": return t("Heading 5");
    case "h6": return t("Heading 6");
    case "bullet":
    case "number": return t("List");
    case "todo": return t("To-do");
    case "quote": return t("Quote");
    default: return null;
  }
}

function visibleEmptyHeadings(view: EditorView): Array<HeadingPrefix & { level: number; lineNo: number }> {
  const doc = view.state.doc;
  const fences = cachedFences(doc);
  const firstBodyLine = frontmatterEndLine(doc) + 1;
  const math = cachedMathBlockLines(doc);
  const headings: Array<HeadingPrefix & { level: number; lineNo: number }> = [];
  let lastChecked = firstBodyLine - 1;
  for (const { from, to } of view.visibleRanges) {
    const end = doc.lineAt(to).number;
    for (let n = Math.max(lastChecked + 1, doc.lineAt(from).number); n <= end; n++) {
      const heading = emptyHeadingMarker(doc, n, fences);
      if (heading && !math.some(([start, finish]: [number, number]) => start <= n && n <= finish)) headings.push({ ...heading, lineNo: n });
    }
    lastChecked = Math.max(lastChecked, end);
  }
  return headings;
}

/** The placeholder Live Preview shows in `view` right now, or null. Shared
 *  by the hint and the heading-conceal plugins, so an empty heading marker
 *  is concealed exactly while its placeholder stands in for it. */
function activeEmptyHint(view: EditorView, settings: Settings): EmptyBlockHint | null {
  if (!isLivePreviewEditor(view)) return null;
  // The caret waits beside a selected block: no hint invites typing.
  if (view.state.field(blockCaretAwayField, false)) return null;
  // A table cell runs its own editor: an empty cell is a cell, not an
  // empty block, and the slash menu does not open there.
  if (view.dom.parentElement?.closest(".cm-editor")) return null;
  const hint = emptyBlockHint(view.state.doc, view.state.selection);
  return hint && emptyHintEnabled(hint.kind, settings) ? hint : null;
}

const suppressSlashHintEffect = StateEffect.define<null>();
function suppressSlashHint(editor: Editor): void {
  (editor as unknown as { cm?: EditorView }).cm?.dispatch({ effects: suppressSlashHintEffect.of(null) });
}
class EmptyCaretHintWidget extends WidgetType {
  constructor(private label: string) { super(); }
  eq(other: EmptyCaretHintWidget): boolean { return this.label === other.label; }
  toDOM(view: EditorView): HTMLElement {
    const anchor = view.dom.ownerDocument.createElement("span");
    anchor.className = "nf-caret-hint-anchor";
    anchor.setAttribute("aria-hidden", "true");
    const text = anchor.appendChild(anchor.ownerDocument.createElement("span"));
    text.className = "nf-caret-hint-text";
    text.textContent = this.label;
    return anchor;
  }
}
function makeEmptyHintPlugin(plugin: Host) {
  return ViewPlugin.fromClass(class EmptyHintView {
    decorations: DecorationSet = Decoration.none;
    suppressedRow: number | null = null;
    constructor(view: EditorView) { this.build(view); }
    update(update: ViewUpdate) {
      const { state } = update;
      const line = state.doc.lineAt(state.selection.main.head).from;
      const suppress = update.transactions.some((tr) => tr.effects.some((effect) => effect.is(suppressSlashHintEffect)));
      if (suppress) this.suppressedRow = line;
      else if (this.suppressedRow != null) {
        const mapped = update.changes.mapPos(this.suppressedRow, -1);
        this.suppressedRow = line === mapped ? mapped : null;
      }
      if (suppress || update.docChanged || update.viewportChanged || update.selectionSet ||
          update.startState.field(blockCaretAwayField, false) !== state.field(blockCaretAwayField, false)) this.build(update.view);
    }
    build(view: EditorView) {
      this.decorations = guard("empty hint", () => Decoration.none, () => {
        const hint = activeEmptyHint(view, plugin.settings);
        const doc = view.state.doc;
        const marks: Range<Decoration>[] = [];
        if (isLivePreviewEditor(view) && !view.dom.parentElement?.closest(".cm-editor") && emptyHintEnabled("h1", plugin.settings)) {
          for (const { level, lineNo } of visibleEmptyHeadings(view)) {
            marks.push(Decoration.line({
              class: `nf-empty-heading nf-empty-heading-${level}${plugin.settings.concealHeadings ? " nf-empty-heading-concealed" : ""}`,
              attributes: { "data-nf-hint": emptyHintLabel(`h${level}` as EmptyHintKind) ?? "" }
            }).range(doc.line(lineNo).from));
          }
        }
        if (hint && !hint.kind.startsWith("h")) {
          const row = doc.line(hint.lineNo).from;
          if (hint.kind !== "text" || row !== this.suppressedRow) {
            const label = emptyHintLabel(hint.kind);
            if (label) marks.push(Decoration.widget({ widget: new EmptyCaretHintWidget(label), side: 1 }).range(view.state.selection.main.head));
          }
        }
        return Decoration.set(marks, true);
      });
    }
  }, { decorations: (view) => view.decorations });
}

function makeHeadingConcealPlugin(plugin: Host) {
  const headingView = ViewPlugin.fromClass(
    class HeadingConcealView {
      decorations: DecorationSet = Decoration.none;
      hidden: DecorationSet = Decoration.none;

      constructor(view: EditorView) {
        this.build(view);
      }

      update(update: ViewUpdate) {
        if (
          update.docChanged ||
          update.viewportChanged ||
          update.selectionSet ||
          update.startState.field(blockCaretAwayField, false) !==
            update.state.field(blockCaretAwayField, false)
        ) {
          this.build(update.view);
        }
      }

      build(view: EditorView) {
        this.hidden = guard("heading conceal", () => Decoration.none, () => {
          if (!plugin.settings.concealHeadings) return Decoration.none;
          if (!isLivePreviewEditor(view)) return Decoration.none;
          if (view.visibleRanges.length === 0) return Decoration.none;
          const doc = view.state.doc;
          const first = view.visibleRanges[0];
          const last = view.visibleRanges[view.visibleRanges.length - 1];
          const selections = view.state.selection.ranges;
          const hidden: Range<Decoration>[] = [];
          for (const prefix of collectHeadingPrefixes(doc, first.from, last.to)) {
            if (!headingPrefixHidden(prefix, selections)) continue;
            hidden.push(Decoration.replace({}).range(prefix.from, prefix.to));
          }
          for (const { from, to } of visibleEmptyHeadings(view)) {
            hidden.push(Decoration.replace({}).range(from, to));
          }
          return Decoration.set(hidden, true);
        });
        this.decorations = this.hidden;
      }
    },
    {
      decorations: (view) => view.decorations,
      // Atomic, so arrowing left off the heading text lands in front of the
      // marker rather than inside it — which is also what reveals it.
      provide: (extension) =>
        EditorView.atomicRanges.of(
          (view) => view.plugin(extension)?.hidden ?? Decoration.none
        ),
    }
  );
  return [headingView, makeMarkerBackspaceKeymap(plugin, { headingMarkers: true })];
}

/**
 * What Backspace at `head` does to a heading marker: removes it whole, or
 * nothing (null). A concealed marker is taken whole — it is the only way
 * back to a paragraph — and so is a visible one while the markers setting
 * is on: "## " then goes in one step, as a list marker does, where core
 * would leave "##Title". With both settings off Backspace stays core's.
 */
function backspaceMarkerPlan(
  settings: { markerBackspace: boolean; concealHeadings: boolean },
  doc: Text,
  head: number
): BlockTextChange | null {
  return settings.concealHeadings || settings.markerBackspace
    ? headingMarkerDeletePlan(doc, head)
    : null;
}

/**
 * Backspace at the start of a block's text. Above the quote keymap's
 * Backspace: inside "> # Title" both have an answer for the text start,
 * and the heading marker is the inner one. The list marker rule sits in
 * the same binding: with the markers setting on, Backspace at the start
 * of a list item or to-do takes the whole marker in one step, Notion's
 * ladder back to text — and the markers setting takes a visible heading
 * marker whole too, the same step (see backspaceMarkerPlan). A concealed
 * heading marker goes whole whatever that setting says. A column's child
 * editor never conceals headings (`headingMarkers: false`), so there only
 * the markers setting decides.
 */
function makeMarkerBackspaceKeymap(
  plugin: Host,
  opts: { headingMarkers: boolean }
) {
  return Prec.highest(
    keymap.of([
      {
        key: "Backspace",
        run: (view) => {
          const { markerBackspace } = plugin.settings;
          const concealHeadings = opts.headingMarkers && plugin.settings.concealHeadings;
          if (!markerBackspace && !concealHeadings) return false;
          const selection = view.state.selection;
          if (selection.ranges.length !== 1 || !selection.main.empty) {
            return false;
          }
          const plan = backspaceMarkerPlan(
            { markerBackspace, concealHeadings },
            view.state.doc,
            selection.main.head
          );
          if (plan) {
            view.dispatch({
              changes: plan,
              selection: { anchor: plan.from },
              scrollIntoView: true,
              userEvent: "delete.backward",
            });
            return true;
          }
          return markerBackspace && listMarkerBackspace(view);
        },
      },
    ])
  );
}

/**
 * Backspace directly after a list or task marker: the marker goes and the
 * text stays where it is, at its depth — Notion's one-step return to
 * plain text, where core merges the item into the line above. Code,
 * table rows and column scaffolding are not lists whatever they spell.
 * Returns false, touching nothing, when the caret is anywhere else.
 */
function listMarkerBackspace(view: EditorView): boolean {
  const selection = view.state.selection;
  if (selection.ranges.length !== 1 || !selection.main.empty) return false;
  const doc = view.state.doc;
  const head = selection.main.head;
  const line = doc.lineAt(head);
  if (fenceAt(cachedFences(doc), line.number)) return false;
  if (isTableRow(line.text)) return false;
  if (isScaffoldCallout(parseCalloutHeader(line.text)?.type)) return false;
  const plan = listMarkerBackspacePlan(line.text, head - line.from);
  if (!plan) return false;
  view.dispatch({
    changes: { from: line.from + plan.from, to: line.from + plan.to },
    selection: { anchor: line.from + plan.from },
    userEvent: "delete",
  });
  return true;
}


  return { collectHeadingPrefixes, headingPrefixHidden, headingMarkerDeletePlan,
    emptyHintLine, emptyBlockHint, emptyHintEnabled, backspaceMarkerPlan,
    makeMarkerBackspaceKeymap, listMarkerBackspace, makeEmptyHintPlugin,
    makeHeadingConcealPlugin, suppressSlashHint };
}
