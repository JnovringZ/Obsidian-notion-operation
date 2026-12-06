import { ChangeSet, type Range, type Text } from "@codemirror/state";
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode, Tree } from "@lezer/common";
import { guard } from "../../shared/editor/safe-build";
import { indentWidth } from "../../shared/markdown/indentation";
import { quoteMarkerPrefix } from "../../shared/markdown/structure";
import { listContentIndent } from "./indent";

const RE_LIST = /^(\s*)(?:[-*+]|\d+[.)])([ \t]+)/;
const RE_LIST_MARKER = /^(\s*)([-*+] |\d+[.)])([ \t]+)/;
const RE_BLANK = /^\s*$/;
const RE_FENCE_MARKER = /^([ \t]*)((?:[-*+]\s+|\d+[.)]\s+)?)((?:`{3,}|~{3,}))(.*)$/;

/** Shared three-step list-style cycle. `depth` is zero-based. */
export type ListStylePhase = 0 | 1 | 2;

export function listStylePhase(depth: number): ListStylePhase {
  const normalized = Math.max(0, Math.floor(depth) || 0);
  return (normalized % 3) as ListStylePhase;
}

function alphabeticCounter(value: number): string | null {
  if (!Number.isSafeInteger(value) || value < 1) return null;
  let out = "";
  while (value > 0) {
    value--;
    out = String.fromCharCode(97 + (value % 26)) + out;
    value = Math.floor(value / 26);
  }
  return out;
}

function romanCounter(value: number): string | null {
  if (!Number.isSafeInteger(value) || value < 1 || value > 3999) return null;
  const numerals: Array<[number, string]> = [
    [1000, "m"], [900, "cm"], [500, "d"], [400, "cd"],
    [100, "c"], [90, "xc"], [50, "l"], [40, "xl"],
    [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"],
  ];
  let out = "";
  for (const [amount, glyph] of numerals) {
    while (value >= amount) {
      out += glyph;
      value -= amount;
    }
  }
  return out;
}

/** Marker shown by the Live Preview decoration for one ordered-list item. */
export function formatOrderedListMarker(
  value: number,
  phase: ListStylePhase | number,
  delimiter: "." | ")" = "."
): string {
  const normalized = Number.isSafeInteger(value) ? value : 1;
  const style = listStylePhase(phase);
  const counter = style === 1
    ? alphabeticCounter(normalized)
    : style === 2
      ? romanCounter(normalized)
      : null;
  return `${counter ?? normalized}${delimiter}`;
}

export interface OrderedListMarker {
  from: number;
  to: number;
  value: number;
  phase: ListStylePhase;
  label: string;
}

export interface ListLineStyle {
  from: number;
  phase: ListStylePhase;
}

export interface ListRenderingData {
  markers: OrderedListMarker[];
  lines: ListLineStyle[];
}

/**
 * Obsidian Live Preview uses a HyperMD line-oriented syntax tree rather than
 * the nested OrderedList/BulletList nodes exposed by @lezer/markdown. Build
 * the same rendering model directly from source so the editor runtime and
 * parser-based tests share identical depth/counter semantics.
 */
export interface ListFence {
  startLine: number;
  endLine: number;
  indent: number;
  markerOpener: boolean;
}

export type ListFenceAt = (fences: ListFence[], line: number) => ListFence | null;

export function collectSourceListRendering(
  doc: Text,
  fences: ListFence[],
  fenceAtLine: ListFenceAt
): ListRenderingData {
  interface ItemContext {
    id: number;
    contentIndent: number;
  }
  interface CounterContext {
    parentId: number;
    ordered: boolean;
    value: number;
  }

  const markers: OrderedListMarker[] = [];
  const lines: ListLineStyle[] = [];
  const stack: ItemContext[] = [];
  const counters: Array<CounterContext | undefined> = [];
  let nextItemId = 1;
  let rootSequence = 0;

  const leaveItemsShallowerThan = (indent: number): boolean => {
    const before = stack.length;
    while (
      stack.length > 0 &&
      indent < stack[stack.length - 1].contentIndent
    ) stack.pop();
    return before > 0 && stack.length === 0;
  };

  for (let lineNo = 1; lineNo <= doc.lines; lineNo++) {
    const line = doc.line(lineNo);
    const fence = fenceAtLine(fences, lineNo);
    // A fence opening right on a list-marker line ("- ```js") still IS a
    // list item — let it fall through to normal marker handling.
    if (fence && !(lineNo === fence.startLine && fence.markerOpener)) {
      // Only the opener determines whether this fence is still inside the
      // current list item. Body rows may intentionally have no indentation.
      if (lineNo === fence.startLine && leaveItemsShallowerThan(fence.indent)) {
        rootSequence++;
        counters.length = 0;
      }
      continue;
    }

    const match = line.text.match(RE_LIST_MARKER);
    if (match) {
      const markerIndent = indentWidth(match[1]);
      leaveItemsShallowerThan(markerIndent);
      const depth = stack.length;
      const phase = listStylePhase(depth);
      const markerText = match[2];
      const ordered = /^\d/.test(markerText);
      const parentId = stack[stack.length - 1]?.id ?? -1 - rootSequence;
      const previous = counters[depth];
      const sameContainer = !!previous &&
        previous.parentId === parentId &&
        previous.ordered === ordered;
      let value = ordered
        ? Number.parseInt(markerText, 10)
        : 0;
      if (ordered && sameContainer) value = previous.value + 1;

      lines.push({ from: line.from, phase });
      if (ordered && Number.isSafeInteger(value)) {
        const delimiter = markerText.endsWith(")") ? ")" : ".";
        const from = line.from + match[1].length;
        markers.push({
          from,
          to: from + markerText.length,
          value,
          phase,
          label: formatOrderedListMarker(value, phase, delimiter),
        });
      }

      counters.length = depth + 1;
      counters[depth] = { parentId, ordered, value };
      stack.push({
        id: nextItemId++,
        contentIndent: listContentIndent(line.text) ?? markerIndent,
      });
      continue;
    }

    if (RE_BLANK.test(line.text)) continue;
    if (leaveItemsShallowerThan(indentWidth(line.text))) {
      rootSequence++;
      counters.length = 0;
    }
  }

  return { markers, lines };
}

/** collectSourceListRendering per document version. The list-marker
 * plugin rebuilds on every edit and the source walk covers the whole
 * document, so the result is memoised on the immutable Text (as
 * cachedFences is) and shared by split panes showing the same note. */
const sourceListRenderingCache = new WeakMap<Text, ListRenderingData>();
function cachedSourceListRendering(doc: Text, fences: ListFence[], fenceAtLine: ListFenceAt): ListRenderingData {
  let rendering = sourceListRenderingCache.get(doc);
  if (!rendering) {
    rendering = collectSourceListRendering(doc, fences, fenceAtLine);
    sourceListRenderingCache.set(doc, rendering);
  }
  return rendering;
}

/** Whether a syntax tree carries semantic list containers at all, decided
 * once per tree. Obsidian's HyperMD tree never does, so the full walk in
 * collectListRendering would visit every node only to fall back to the
 * source model; this probe enters just the block containers that can hold
 * a list (the document root and blockquotes) and stops at the first one. */
const treeListContainers = new WeakMap<Tree, boolean>();
function hasListContainers(tree: Tree): boolean {
  const known = treeListContainers.get(tree);
  if (known !== undefined) return known;
  const probe = (node: SyntaxNode): boolean => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === "OrderedList" || child.name === "BulletList") return true;
      if (child.name === "Blockquote" && probe(child)) return true;
    }
    return false;
  };
  const found = probe(tree.topNode);
  treeListContainers.set(tree, found);
  return found;
}

/** One syntax-tree walk shared by Live Preview bullets and ordered labels. */
export function collectListRendering(tree: Tree, doc: Text, fences: ListFence[], fenceAtLine: ListFenceAt): ListRenderingData {
  if (!hasListContainers(tree)) return cachedSourceListRendering(doc, fences, fenceAtLine);
  const markers: OrderedListMarker[] = [];
  const lines = new Map<number, ListStylePhase>();

  const visitChildren = (node: SyntaxNode, listDepth: number) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      visit(child, listDepth);
    }
  };

  const visit = (node: SyntaxNode, listDepth: number): void => {
    if (node.name === "OrderedList" || node.name === "BulletList") {
      const phase = listStylePhase(listDepth);
      let value: number | null = null;
      for (let item = node.firstChild; item; item = item.nextSibling) {
        if (item.name !== "ListItem") continue;
        let mark = item.firstChild;
        while (mark && mark.name !== "ListMark") mark = mark.nextSibling;
        if (!mark) continue;
        lines.set(doc.lineAt(mark.from).from, phase);
        if (node.name !== "OrderedList") continue;
        const raw = doc.sliceString(mark.from, mark.to);
        const match = raw.match(/^(\d+)([.)])$/);
        if (!match) continue;
        if (value == null) value = Number.parseInt(match[1], 10);
        else value++;
        if (!Number.isSafeInteger(value)) continue;
        const delimiter = match[2] as "." | ")";
        markers.push({
          from: mark.from,
          to: mark.to,
          value,
          phase,
          label: formatOrderedListMarker(value, phase, delimiter),
        });
      }
      visitChildren(node, listDepth + 1);
      return;
    }
    visitChildren(node, listDepth);
  };

  visit(tree.topNode, 0);
  const rendering = {
    markers: markers.sort((a, b) => a.from - b.from),
    lines: [...lines].map(([from, phase]) => ({ from, phase }))
      .sort((a, b) => a.from - b.from),
  };
  // Obsidian 1.12+ exposes HyperMD-list-line-* nodes instead of semantic
  // list containers. The source model is intentionally independent of tree
  // dialect and therefore remains stable across Live Preview versions.
  return rendering.lines.length > 0
    ? rendering
    : cachedSourceListRendering(doc, fences, fenceAtLine);
}

/**
 * Read ordered markers from the Markdown syntax tree. The first source
 * number starts each list; following items increment like Reading view,
 * even when the Markdown intentionally repeats `1.` for every item.
 */
export function collectOrderedListMarkers(
  tree: Tree,
  doc: Text,
  fences: ListFence[],
  fenceAtLine: ListFenceAt
): OrderedListMarker[] {
  return collectListRendering(tree, doc, fences, fenceAtLine).markers;
}

/** Source-line phases for both ordered and unordered Live Preview lists. */
export function collectListLineStyles(tree: Tree, doc: Text, fences: ListFence[], fenceAtLine: ListFenceAt): ListLineStyle[] {
  return collectListRendering(tree, doc, fences, fenceAtLine).lines;
}

/** Add the same depth phase to Reading-view UL and OL containers. */
export function annotateReadingListPhases(root: HTMLElement): void {
  const lists: HTMLElement[] = [
    ...(root.matches("ul, ol") ? [root] : []),
    ...Array.from(root.querySelectorAll<HTMLElement>("ul, ol")),
  ];
  for (const list of lists) {
    let depth = 0;
    let parent = list.parentElement?.closest<HTMLElement>("ul, ol") ?? null;
    while (parent) {
      depth++;
      parent = parent.parentElement?.closest<HTMLElement>("ul, ol") ?? null;
    }
    list.dataset.nfListPhase = String(listStylePhase(depth));
  }
}



/** Skip a full source walk when an edit is plain prose outside list structure. */
export function listRenderingUnaffected(
  before: Text,
  after: Text,
  changes: ChangeSet,
  quoteDepth: (text: string) => number
): boolean {
  let checked = 0;
  const listLike = (text: string): boolean => {
    if (indentWidth(text) !== 0 || RE_LIST.test(text) || RE_FENCE_MARKER.test(text)) return true;
    const quote = quoteMarkerPrefix(text);
    if (!quote) return false;
    const rest = text.slice(quote.length);
    return RE_LIST.test(rest) || RE_FENCE_MARKER.test(rest);
  };
  const plain = (doc: Text, from: number, to: number, depth: { value: number | null }): boolean => {
    const first = doc.lineAt(from).number;
    const last = doc.lineAt(to).number;
    for (let line = first; line <= last; line++) {
      if (++checked > 200) return false;
      const text = doc.line(line).text;
      if (RE_BLANK.test(text) || listLike(text)) return false;
      const currentDepth = quoteDepth(text);
      if (depth.value == null) depth.value = currentDepth;
      else if (currentDepth !== depth.value) return false;
    }
    for (const line of [first - 1, last + 1]) {
      if (line < 1 || line > doc.lines) continue;
      const text = doc.line(line).text;
      if (!RE_BLANK.test(text) && listLike(text)) return false;
    }
    return true;
  };
  let unaffected = true;
  changes.iterChangedRanges((fromBefore, toBefore, fromAfter, toAfter) => {
    if (!unaffected) return;
    const depth = { value: null as number | null };
    if (!(plain(before, fromBefore, toBefore, depth) && plain(after, fromAfter, toAfter, depth))) {
      unaffected = false;
    }
  });
  return unaffected;
}

export interface ListMarkerExtensionDependencies {
  fences(doc: Text): ListFence[];
  fenceAt(fences: ListFence[], line: number): ListFence | null;
  quoteDepth(text: string): number;
}

/** Decorations for nesting phases and ordered list labels in Live Preview. */
export function createListMarkerExtension(dependencies: ListMarkerExtensionDependencies) {
  return ViewPlugin.fromClass(
    class ListMarkerView {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = guard("list markers", () => Decoration.none, () => this.build(view));
      }

      update(update: ViewUpdate) {
        if (!update.docChanged) return;
        this.decorations = guard(
          "list markers",
          () => this.decorations.map(update.changes),
          () => listRenderingUnaffected(
            update.startState.doc, update.state.doc, update.changes, dependencies.quoteDepth
          )
            ? this.decorations.map(update.changes)
            : this.build(update.view)
        );
      }

      build(view: EditorView): DecorationSet {
        const ranges: Range<Decoration>[] = [];
        const tree = syntaxTree(view.state);
        const doc = view.state.doc;
        const fences = dependencies.fences(doc);
        const rendering = collectListRendering(tree, doc, fences, dependencies.fenceAt);
        for (const line of rendering.lines) {
          ranges.push(Decoration.line({
            attributes: { "data-nf-list-phase": String(line.phase) },
          }).range(line.from));
        }
        for (const marker of rendering.markers) {
          ranges.push(Decoration.mark({
            class: "nf-ordered-list-marker",
            attributes: { "data-nf-marker": marker.label },
          }).range(marker.from, marker.to));
        }
        return Decoration.set(ranges, true);
      }
    },
    { decorations: (view) => view.decorations }
  );
}
