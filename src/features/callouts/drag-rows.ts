import { Text } from "@codemirror/state";
import type { BlockRange } from "../blocks/model";
import type { FenceRange } from "../columns/types";

export interface CalloutRowElement {
  tagName: string;
  classList: { contains(token: string): boolean };
  children: ArrayLike<CalloutRowElement>;
  textContent?: string | null;
}

export interface CalloutDomRow<E extends CalloutRowElement> {
  block: BlockRange;
  element: E;
  textOffsets?: { from: number; to: number };
}

export interface NestedCalloutRepair {
  from: number;
  to: number;
  insert: string;
  targetIndent: number;
}

export function createCalloutDragHelpers(deps: Record<string, any>) {
  const {
    cachedFences,
    fenceAt,
    getBlockRange,
    indentWidth,
    isPlainBlockLine,
    listContentIndent,
    quoteGroupStart,
    quoteInnerBlocks,
    quotePrefixDepth,
    quoteProjection,
    RE_QUOTE,
    splitQuoteMarkers,
  } = deps;

  function childWithClass<E extends CalloutRowElement>(parent: E, cls: string): E | null {
    for (const child of Array.from(parent.children)) {
      if (child.classList.contains(cls)) return child as E;
    }
    return null;
  }

  function renderedCalloutRoot<E extends CalloutRowElement>(widget: E): E | null {
    const direct = childWithClass(widget, "callout");
    if (direct) return direct;
    const rendered = childWithClass(widget, "markdown-rendered");
    return rendered ? childWithClass(rendered, "callout") : null;
  }

  function calloutRowsFromDom<E extends CalloutRowElement>(
    root: E,
    info: { startLine: number; endLine: number },
    doc: Text,
    fences: FenceRange[] = cachedFences(doc)
  ): CalloutDomRow<E>[] | null {
    const title = childWithClass(root, "callout-title");
    if (!title) return null;
    const group: BlockRange = { startLine: info.startLine, endLine: info.endLine };
    const rows: CalloutDomRow<E>[] = [
      { block: { startLine: group.startLine, endLine: group.startLine }, element: title },
    ];
    const content = childWithClass(root, "callout-content");
    const inner: BlockRange[] = quoteInnerBlocks(doc, group, fences).filter((block: BlockRange) =>
      block.startLine <= group.endLine
    );
    if (root.classList.contains("is-collapsed")) return rows;
    if (!content) return inner.length === 0 ? rows : null;
    const elements = (Array.from(content.children) as E[]).flatMap((child) => {
      const tag = child.tagName.toUpperCase();
      return tag === "UL" || tag === "OL"
        ? (Array.from(child.children) as E[]).filter((li) => li.tagName.toUpperCase() === "LI")
        : [child];
    });
    if (elements.length > inner.length) return null;

    const appendRow = (block: BlockRange, element: E) => {
      if (element.classList.contains("callout") && block.endLine > block.startLine) {
        const projection = quoteProjection(doc, group);
        const lines = {
          startLine: block.startLine - group.startLine + 1,
          endLine: block.endLine - group.startLine + 1,
        };
        const nestedRows = calloutRowsFromDom(element, lines, projection.doc, projection.fences);
        if (nestedRows) {
          rows.push({ block, element: nestedRows[0].element });
          for (const row of nestedRows.slice(1)) {
            rows.push({
              ...row,
              block: {
                startLine: row.block.startLine + group.startLine - 1,
                endLine: row.block.endLine + group.startLine - 1,
                quotePrefix: (block.quotePrefix ?? "") + (row.block.quotePrefix ?? ""),
              },
            });
          }
          return;
        }
      }
      rows.push({ block, element });
    };

    let next = 0;
    for (let index = 0; index < elements.length; index++) {
      const element = elements[index];
      const block = inner[next++];
      if (!block) return null;
      const spare = inner.length - next - (elements.length - index - 1);
      const words = element.tagName === "P" && spare > 0
        ? Array.from((element.textContent ?? "").matchAll(/\S+/g))
        : [];
      const parts: CalloutDomRow<E>[] = [];
      let cursor = 0;
      for (let offset = 0; words.length && offset <= spare && next - 1 + offset < inner.length; offset++) {
        const part = inner[next - 1 + offset];
        if (part.startLine !== part.endLine || part.startLine !== block.startLine + offset) break;
        const text = splitQuoteMarkers(
          doc.line(part.startLine).text,
          quotePrefixDepth(part.quotePrefix)
        ).rest;
        if (!isPlainBlockLine(text)) break;
        const tokens = text.match(/\S+/g) ?? [];
        if (!tokens.length || tokens.some((token: string, tokenIndex: number) =>
          token !== words[cursor + tokenIndex]?.[0]
        )) break;
        const from = words[cursor].index!;
        cursor += tokens.length;
        const to = words[cursor - 1].index! + words[cursor - 1][0].length;
        parts.push({ block: part, element, textOffsets: { from, to } });
        if (cursor === words.length) break;
      }
      if (parts.length > 1 && cursor === words.length) {
        rows.push(...parts);
        next += parts.length - 1;
      } else {
        appendRow(block, element);
      }
    }
    return next === inner.length ? rows : null;
  }

  function nestedCalloutRepair(
    doc: Text,
    lineNo: number,
    fences: FenceRange[] = cachedFences(doc)
  ): NestedCalloutRepair | null {
    if (lineNo < 1 || lineNo > doc.lines) return null;
    if (!RE_QUOTE.test(doc.line(lineNo).text) || fenceAt(fences, lineNo)) return null;
    const start = quoteGroupStart(doc, lineNo);
    const head = doc.line(start).text;
    if (!/^\s*>\s*\[![^\]\r\n]+\][+-]?/.test(head)) return null;
    const sourceIndent = indentWidth(head);
    let end = start;
    while (
      end < doc.lines &&
      RE_QUOTE.test(doc.line(end + 1).text) &&
      indentWidth(doc.line(end + 1).text) === sourceIndent
    ) end++;

    let targetIndent: number | null = null;
    for (let line = start - 1; line >= 1; line--) {
      const contentIndent = listContentIndent(doc.line(line).text);
      if (contentIndent == null) continue;
      const parent = getBlockRange(doc, line, fences);
      if (parent?.startLine === line && parent.endLine >= end) {
        targetIndent = contentIndent;
        break;
      }
    }
    if (targetIndent == null) return null;

    const missingMarkerSpace = /^\s*>\[!/.test(head);
    const overIndented = sourceIndent > targetIndent;
    if (!overIndented && !missingMarkerSpace) return null;
    const lines: string[] = [];
    for (let line = start; line <= end; line++) {
      const original = doc.line(line).text;
      const leading = original.match(/^\s*/)?.[0] ?? "";
      const prefix = overIndented ? " ".repeat(targetIndent) : leading;
      let content = original.slice(leading.length);
      if (line === start) content = content.replace(/^>\s*(?=\[!)/, "> ");
      lines.push(prefix + content);
    }
    return {
      from: doc.line(start).from,
      to: doc.line(end).to,
      insert: lines.join("\n"),
      targetIndent,
    };
  }

  return { renderedCalloutRoot, calloutRowsFromDom, nestedCalloutRepair };
}
