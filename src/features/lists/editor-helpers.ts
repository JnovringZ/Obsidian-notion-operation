import { Text } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import type {
  ListFence,
  ListLineStyle,
  ListRenderingData,
  ListStylePhase,
  OrderedListMarker,
} from "./rendering";

export function createListEditorHelpers(deps: Record<string, any>) {
  const {
    cachedFences,
    fenceAt,
    quoteDepth,
    quoteMarkerPrefix,
    createListMarkerExtension,
    listStylePhase,
    formatOrderedListMarker,
    collectSourceListRendering,
    collectOrderedListMarkers,
    collectListLineStyles,
    annotateReadingListPhases,
  } = deps;

  function makeListMarkerExtension() {
    return createListMarkerExtension({
      fences: (doc: Text) => cachedFences(doc),
      fenceAt: (items: ListFence[], line: number) => fenceAt(items, line),
      quoteDepth,
    });
  }

  function inlineListQuoteMarker(text: string): { from: number; to: number } | null {
    const match = text.match(/^(\s*)(?:[-*+]|\d+[.)])([ \t]+)>/);
    if (!match) return null;
    const from = match[0].length - 1;
    return { from, to: from + 1 };
  }

  function quotedListMarker(
    text: string
  ): { from: number; to: number; ordered: boolean } | null {
    const prefix = quoteMarkerPrefix(text);
    if (!prefix) return null;
    const rest = text.slice(prefix.length);
    const match = rest.match(/^([ \t]*)([-*+]|\d{1,9}[.)])(?=[ \t])/);
    if (!match) return null;
    const marker = match[2];
    const from = prefix.length + match[1].length;
    return { from, to: from + marker.length, ordered: !/^[-*+]$/.test(marker) };
  }

  function visibleLineNumbers(
    doc: Text,
    ranges: readonly { from: number; to: number }[]
  ): number[] {
    const numbers: number[] = [];
    let last = 0;
    for (const range of ranges) {
      let pos = range.from;
      while (pos <= range.to) {
        const line = doc.lineAt(pos);
        pos = line.to + 1;
        if (line.number <= last) continue;
        last = line.number;
        numbers.push(line.number);
      }
    }
    return numbers;
  }

  function collectSourceRendering(doc: Text): ListRenderingData {
    const fences = cachedFences(doc) as ListFence[];
    return collectSourceListRendering(doc, fences, (items: ListFence[], line: number) => fenceAt(items, line));
  }

  function collectOrderedMarkers(tree: Tree, doc: Text): OrderedListMarker[] {
    const fences = cachedFences(doc) as ListFence[];
    return collectOrderedListMarkers(tree, doc, fences, (items: ListFence[], line: number) => fenceAt(items, line));
  }

  function collectLineStyles(tree: Tree, doc: Text): ListLineStyle[] {
    const fences = cachedFences(doc) as ListFence[];
    return collectListLineStyles(tree, doc, fences, (items: ListFence[], line: number) => fenceAt(items, line));
  }

  return {
    makeListMarkerExtension,
    inlineListQuoteMarker,
    quotedListMarker,
    visibleLineNumbers,
    listStylePhase: (depth: number): ListStylePhase => listStylePhase(depth),
    formatOrderedListMarker,
    collectSourceRendering,
    collectOrderedMarkers,
    collectLineStyles,
    annotateReadingListPhases,
  };
}
