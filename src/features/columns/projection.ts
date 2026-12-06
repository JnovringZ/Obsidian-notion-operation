import type { ColumnInnerSource, ColumnsSourceLayout } from "./types";

export interface ColumnProjectionDependencies {
  parseColumnsSource(lines: string[]): ColumnsSourceLayout | null;
  columnInnerSource(layout: ColumnsSourceLayout, index: number): ColumnInnerSource | null;
  mapColumnInnerOffset(inner: ColumnInnerSource, pos: number): number | null;
  lineContentSpan(line: string): { from: number; to: number } | null;
}

export interface ProjectedTextChange { from: number; to: number; insert: string }

/** Maps edits and rendered carets between a clean column view and its Markdown source. */
export function createColumnProjectionTools(deps: ColumnProjectionDependencies) {
  function diffText(oldText: string, newText: string): ProjectedTextChange | null {
    if (oldText === newText) return null;
    let from = 0;
    const min = Math.min(oldText.length, newText.length);
    while (from < min && oldText.charCodeAt(from) === newText.charCodeAt(from)) from++;
    let oldTo = oldText.length;
    let newTo = newText.length;
    while (oldTo > from && newTo > from && oldText.charCodeAt(oldTo - 1) === newText.charCodeAt(newTo - 1)) {
      oldTo--;
      newTo--;
    }
    return { from, to: oldTo, insert: newText.slice(from, newTo) };
  }

  function projectColumnTextChange(
    blockText: string,
    columnIndex: number,
    oldText: string,
    newText: string
  ): ProjectedTextChange | null {
    const diff = diffText(oldText, newText);
    if (!diff) return null;
    const layout = deps.parseColumnsSource(blockText.split("\n"));
    const projection = layout ? deps.columnInnerSource(layout, columnIndex) : null;
    if (!layout || !projection || projection.doc.toString() !== oldText) return null;
    const from = deps.mapColumnInnerOffset(projection, diff.from);
    const to = deps.mapColumnInnerOffset(projection, diff.to);
    if (from == null || to == null) return null;
    const innerLine = projection.doc.lineAt(diff.from);
    const origin = projection.origins[innerLine.number - 1];
    if (!origin) return null;
    const sourceLine = layout.lines[origin.blockLineIndex];
    const prefix = sourceLine.slice(0, origin.sourceCh);
    return { from, to, insert: diff.insert.replace(/\n/g, "\n" + prefix) };
  }

  function markdownCursorForRenderedOffset(
    lineText: string,
    renderedText: string,
    renderedOffset: number
  ): number | null {
    if (!renderedText) return null;
    const span = deps.lineContentSpan(lineText) ?? { from: 0, to: lineText.length };
    const source = lineText.slice(span.from, span.to);
    const positions = new Array<number>(renderedText.length + 1);
    positions[0] = span.from;
    let sourceOffset = 0;
    let rendered = 0;
    while (rendered < renderedText.length) {
      if (/\s/.test(renderedText[rendered])) {
        const start = rendered;
        while (rendered < renderedText.length && /\s/.test(renderedText[rendered])) rendered++;
        let found = sourceOffset;
        while (found < source.length && !/\s/.test(source[found])) found++;
        if (found >= source.length) return null;
        while (found < source.length && /\s/.test(source[found])) found++;
        sourceOffset = found;
        for (let i = start + 1; i <= rendered; i++) positions[i] = span.from + sourceOffset;
        continue;
      }
      const found = source.indexOf(renderedText[rendered], sourceOffset);
      if (found < 0) return null;
      sourceOffset = found + 1;
      rendered++;
      positions[rendered] = span.from + sourceOffset;
    }
    const offset = Math.max(0, Math.min(renderedText.length, renderedOffset));
    return positions[offset] ?? span.from + sourceOffset;
  }

  return { diffText, projectColumnTextChange, markdownCursorForRenderedOffset };
}
