import { Text } from "@codemirror/state";
import { buildLineDepthIndexRange } from "../../shared/markdown/line-depth-index";
import type { FenceRange } from "../columns/types";
import type { BlockRange } from "../blocks/model";

interface ListDepthSegment {
  from: number;
  to: number;
  depths: Int32Array;
}

export function createListNestingTools(deps: Record<string, any>) {
  const {
    cachedFences,
    fenceAt,
    getBlockRange,
    indentWidth,
    listContentIndent,
    RE_BLANK,
    RE_LIST,
    RE_QUOTE,
  } = deps;
  const listDepthCache = new WeakMap<Text, WeakMap<FenceRange[], ListDepthSegment[]>>();

  function quoteGroupStart(doc: Text, lineNo: number): number {
    const indent = indentWidth(doc.line(lineNo).text);
    let start = lineNo;
    while (
      start > 1 &&
      RE_QUOTE.test(doc.line(start - 1).text) &&
      indentWidth(doc.line(start - 1).text) === indent
    ) {
      start--;
    }
    return start;
  }

  function attachedListParent(
    doc: Text,
    lineNo: number
  ): { lineNo: number; contentIndent: number } | null {
    if (!RE_QUOTE.test(doc.line(lineNo).text)) return null;
    const start = quoteGroupStart(doc, lineNo);
    if (start <= 1) return null;
    const quoteIndent = indentWidth(doc.line(start).text);
    const parentText = doc.line(start - 1).text;
    const contentIndent = listContentIndent(parentText);
    if (contentIndent == null || indentWidth(parentText) !== quoteIndent) return null;
    return { lineNo: start - 1, contentIndent };
  }

  function isListBoundary(doc: Text, lineNo: number, fences: FenceRange[]): boolean {
    const text = doc.line(lineNo).text;
    if (RE_BLANK.test(text) || indentWidth(text) !== 0 || RE_LIST.test(text) || RE_QUOTE.test(text)) {
      return false;
    }
    if (fenceAt(fences, lineNo)) return false;
    return lineNo === 1 || RE_BLANK.test(doc.line(lineNo - 1).text);
  }

  function listNestingDepth(
    doc: Text,
    lineNo: number,
    fences: FenceRange[] = cachedFences(doc)
  ): number {
    if (lineNo < 1 || lineNo > doc.lines) return 0;
    let byFences = listDepthCache.get(doc);
    if (!byFences) listDepthCache.set(doc, byFences = new WeakMap());
    let segments = byFences.get(fences);
    if (!segments) byFences.set(fences, segments = []);
    let lo = 0;
    let hi = segments.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const segment = segments[mid];
      if (lineNo < segment.from) hi = mid - 1;
      else if (lineNo >= segment.to) lo = mid + 1;
      else return segment.depths[lineNo - segment.from];
    }

    let from = lineNo;
    while (from > 1 && !isListBoundary(doc, from, fences)) from--;
    let to = lineNo + 1;
    while (to <= doc.lines && !isListBoundary(doc, to, fences)) to++;
    function* ancestors() {
      for (let n = from; n < to; n++) {
        if (!RE_LIST.test(doc.line(n).text)) continue;
        const range: BlockRange | null = getBlockRange(doc, n, fences);
        if (range?.startLine === n) yield range;
      }
    }
    const depths = buildLineDepthIndexRange(from, to, ancestors());
    segments.splice(lo, 0, { from, to, depths });
    return depths[lineNo - from];
  }

  function effectiveBlockIndent(doc: Text, lineNo: number): number {
    return attachedListParent(doc, lineNo)?.contentIndent ?? indentWidth(doc.line(lineNo).text);
  }

  return { quoteGroupStart, listNestingDepth, effectiveBlockIndent };
}
