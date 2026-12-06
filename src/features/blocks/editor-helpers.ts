import { StateEffect, StateField, Text, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import type { KeyBinding } from "@codemirror/view";
import type { BlockRange } from "./model";

export const blockCaretAwayEffect = StateEffect.define<boolean>();
export const blockCaretAwayField = StateField.define<boolean>({
  create: () => false,
  update: (value, transaction) => {
    for (const effect of transaction.effects) {
      if (effect.is(blockCaretAwayEffect)) return effect.value;
    }
    return value && (transaction.docChanged || transaction.selection) ? false : value;
  },
});

export const CARET_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

export const MODIFIER_KEYS = new Set([
  "Shift",
  "Meta",
  "Control",
  "Alt",
  "AltGraph",
  "CapsLock",
  "Fn",
]);

export function caretBlockEscapeKeymap(
  run: (view: EditorView) => boolean,
  of: (bindings: readonly KeyBinding[]) => Extension = (bindings) => keymap.of(bindings)
): Extension {
  return Prec.lowest(of([{ key: "Escape", run }]));
}

export function mergeSelectionRects(
  rects: ReadonlyArray<{ top: number; bottom: number }>,
  blankBetween: readonly boolean[]
): Array<{ top: number; bottom: number }> {
  const groups: Array<{ top: number; bottom: number }> = [];
  rects.forEach((rect, index) => {
    const last = groups[groups.length - 1];
    if (last && (rect.top - last.bottom <= 4 || blankBetween[index - 1] === true)) {
      last.bottom = Math.max(last.bottom, rect.bottom);
    } else {
      groups.push({ top: rect.top, bottom: rect.bottom });
    }
  });
  return groups;
}

export function sourceTextRows(
  source: HTMLElement,
  count: number,
  fallbackLineHeight: number
): Array<{ top: number; bottom: number; firstVisual?: { top: number; bottom: number } }> | null {
  const owner = source.ownerDocument;
  const walker = owner.createTreeWalker(source, 4 /* SHOW_TEXT */);
  const nodes: Array<{ node: Node; length: number }> = [];
  let combined = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.textContent ?? "";
    nodes.push({ node, length: value.length });
    combined += value;
  }
  if (nodes.length === 0) return null;

  const pointAt = (rawOffset: number): { node: Node; offset: number } => {
    const offset = Math.max(0, Math.min(combined.length, rawOffset));
    let seen = 0;
    for (const entry of nodes) {
      if (offset <= seen + entry.length) return { node: entry.node, offset: offset - seen };
      seen += entry.length;
    }
    const last = nodes[nodes.length - 1];
    return { node: last.node, offset: last.length };
  };

  const starts = [0];
  for (let index = 0; index < combined.length; index++) {
    if (combined[index] === "\n") starts.push(index + 1);
  }
  const rows: Array<{ top: number; bottom: number; firstVisual?: { top: number; bottom: number } } | null> = [];
  for (let index = 0; index < count; index++) {
    const start = starts[index] ?? combined.length;
    const end = Math.max(
      start,
      index + 1 < starts.length ? starts[index + 1] - 1 : combined.length
    );
    const from = pointAt(start);
    const to = pointAt(end);
    const range = owner.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    const fragments = Array.from(range.getClientRects()).filter((rect) => rect.height > 0);
    const collapsed = fragments.length === 0 ? range.getBoundingClientRect() : null;
    if (collapsed && collapsed.height > 0) fragments.push(collapsed);
    const firstFragment = fragments.reduce<DOMRect | null>(
      (first, rect) => !first || rect.top < first.top ? rect : first,
      null
    );
    const firstLineFragments = firstFragment
      ? fragments.filter((rect) =>
          rect === firstFragment ||
          rect.top < firstFragment.bottom - 1 && rect.bottom > firstFragment.top + 1
        )
      : [];
    rows.push(
      fragments.length > 0
        ? {
            top: Math.min(...fragments.map((rect) => rect.top)),
            bottom: Math.max(...fragments.map((rect) => rect.bottom)),
            firstVisual: {
              top: Math.min(...firstLineFragments.map((rect) => rect.top)),
              bottom: Math.max(...firstLineFragments.map((rect) => rect.bottom)),
            },
          }
        : null
    );
  }

  const box = source.getBoundingClientRect();
  const cssLineHeight = Number.parseFloat(owner.defaultView?.getComputedStyle(source).lineHeight ?? "");
  const lineHeight = Number.isFinite(cssLineHeight) ? cssLineHeight : fallbackLineHeight;
  let index = 0;
  while (index < rows.length) {
    if (rows[index]) {
      index++;
      continue;
    }
    const first = index;
    while (index < rows.length && !rows[index]) index++;
    const missing = index - first;
    const previous = first > 0 ? rows[first - 1]?.bottom ?? box.top : box.top;
    const next = index < rows.length ? rows[index]?.top ?? box.bottom : box.bottom;
    const available = next - previous;
    const step = available >= missing ? available / missing : lineHeight;
    const runTop = first === 0 && index < rows.length
      ? Math.max(box.top, next - step * missing)
      : previous;
    for (let offset = 0; offset < missing; offset++) {
      const top = runTop + step * offset;
      rows[first + offset] = { top, bottom: top + step };
    }
  }
  return rows as Array<{ top: number; bottom: number; firstVisual?: { top: number; bottom: number } }>;
}

export function createBlockEditorHelpers(deps: Record<string, any>) {
  const {
    RE_BLANK,
    RE_LEADING_WS,
    RE_LIST,
    RE_QUOTE,
    effectiveBlockIndent,
    indentWidth,
    isTableRow,
    listContentIndent,
    parseCalloutHeader,
    quoteMarkerPrefix,
    quotePrefixDepth,
    seamRowBetween,
    splitQuoteMarkers,
  } = deps;

  function blockInsertAbovePlan(
    doc: Text,
    block: BlockRange
  ): { from: number; insert: string; caret: number } {
    const from = doc.line(block.startLine).from;
    const firstText = doc.line(block.startLine).text;
    const quotePrefix = block.quotePrefix ?? "";
    const content = firstText.slice(quotePrefix ? quoteMarkerPrefix(firstText)?.length ?? 0 : 0);
    const containerIndent = quotePrefix ? firstText.match(RE_LEADING_WS)?.[0] ?? "" : "";
    const prefix = containerIndent + quotePrefix + " ".repeat(indentWidth(content));
    const seam = RE_LIST.test(content)
      ? null
      : seamRowBetween(prefix + "x", firstText, containerIndent + quotePrefix, "style");
    const insert = prefix + "\n" + (seam == null ? "" : seam + "\n");
    return { from, insert, caret: from + prefix.length };
  }

  function listSiblingInsert(
    doc: Text,
    block: BlockRange
  ): { from: number; insert: string; caret: number } | null {
    const firstText = doc.line(block.startLine).text;
    const quotePrefix = block.quotePrefix ?? "";
    const content = splitQuoteMarkers(firstText, quotePrefixDepth(quotePrefix)).rest;
    if (listContentIndent(content) == null) return null;
    const match = content.match(/^([ \t]*)([-*+]|(\d+)([.)]))[ \t]+(\[.\](?:[ \t]|$))?/);
    if (!match) return null;
    const marker = (match[3] != null ? `${Number(match[3]) + 1}${match[4]} ` : `${match[2]} `) +
      (match[5] ? "[ ] " : "");
    const containerIndent = quotePrefix ? firstText.match(RE_LEADING_WS)?.[0] ?? "" : "";
    const from = doc.line(block.endLine).to;
    const insert = "\n" + containerIndent + quotePrefix + match[1] + marker;
    return { from, insert, caret: from + insert.length };
  }

  function listSiblingAboveInsert(
    doc: Text,
    block: BlockRange
  ): { from: number; insert: string; caret: number } | null {
    const firstText = doc.line(block.startLine).text;
    if (parseCalloutHeader(firstText)) return null;
    const quotePrefix = block.quotePrefix ?? "";
    const content = firstText.slice(quotePrefix ? quoteMarkerPrefix(firstText)?.length ?? 0 : 0);
    if (listContentIndent(content) == null) return null;
    const match = content.match(/^([ \t]*)([-*+]|(\d+)([.)]))[ \t]+(\[.\](?:[ \t]|$))?/);
    if (!match) return null;
    const marker = (match[3] != null ? `${match[3]}${match[4]} ` : `${match[2]} `) +
      (match[5] ? "[ ] " : "");
    const containerIndent = quotePrefix ? firstText.match(RE_LEADING_WS)?.[0] ?? "" : "";
    const from = doc.line(block.startLine).from;
    const row = containerIndent + quotePrefix + match[1] + marker;
    return { from, insert: row + "\n", caret: from + row.length };
  }

  function openSlashSuggest(view: EditorView): void {
    const ownerWindow = view.dom.ownerDocument.defaultView ?? window;
    ownerWindow.setTimeout(() => {
      const head = view.state.selection.main.head;
      view.dispatch({
        changes: { from: head, insert: "/" },
        selection: { anchor: head + 1 },
        userEvent: "input.type",
      });
    }, 0);
  }

  function insertBlockAbove(view: EditorView, block: BlockRange, openSlashMenu: boolean): void {
    const plan = listSiblingAboveInsert(view.state.doc, block) ?? blockInsertAbovePlan(view.state.doc, block);
    view.dispatch({
      changes: { from: plan.from, insert: plan.insert },
      selection: { anchor: plan.caret },
      userEvent: "input",
    });
    view.focus();
    if (openSlashMenu) openSlashSuggest(view);
  }

  function insertBlockBelow(view: EditorView, block: BlockRange, openSlashMenu: boolean): void {
    const doc = view.state.doc;
    const sibling = listSiblingInsert(doc, block);
    if (sibling) {
      view.dispatch({
        changes: { from: sibling.from, insert: sibling.insert },
        selection: { anchor: sibling.caret },
        userEvent: "input",
      });
      view.focus();
      if (openSlashMenu) openSlashSuggest(view);
      return;
    }
    const end = doc.line(block.endLine).to;
    const firstText = doc.line(block.startLine).text;
    const quotePrefix = block.quotePrefix ?? "";
    const depth = quotePrefixDepth(quotePrefix);
    const content = splitQuoteMarkers(firstText, depth).rest;
    const contentIndent = listContentIndent(content);
    const indent = quotePrefix
      ? contentIndent ?? indentWidth(content)
      : contentIndent ?? effectiveBlockIndent(doc, block.startLine);
    const containerIndent = quotePrefix ? firstText.match(RE_LEADING_WS)?.[0] ?? "" : "";
    const scopePrefix = containerIndent + quotePrefix;
    const prefix = scopePrefix + " ".repeat(indent);
    const tail = splitQuoteMarkers(doc.line(block.endLine).text, depth).rest;
    const needsSeam = !RE_BLANK.test(tail) &&
      (RE_QUOTE.test(content) || RE_QUOTE.test(tail) || isTableRow(tail));
    const insert = "\n" + (needsSeam ? scopePrefix.trimEnd() + "\n" : "") + prefix;
    view.dispatch({
      changes: { from: end, insert },
      selection: { anchor: end + insert.length },
      userEvent: "input",
    });
    view.focus();
    if (openSlashMenu) openSlashSuggest(view);
  }

  return {
    blockInsertAbovePlan,
    listSiblingInsert,
    listSiblingAboveInsert,
    insertBlockAbove,
    insertBlockBelow,
  };
}
