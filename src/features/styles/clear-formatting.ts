import { EditorView } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { collectInlineSyntaxGroups } from "./inline-syntax";
import { findColorTagPairs } from "../../shared/markdown/inline-tags";

export function intersectingTagRanges(
  text: string,
  selFrom: number,
  selTo: number
): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (const pair of findColorTagPairs(text)) {
    if (pair.comment != null) continue;
    if (pair.open.from < selTo && pair.close.to > selFrom) {
      out.push({ from: pair.open.from, to: pair.open.to });
      out.push({ from: pair.close.from, to: pair.close.to });
    }
  }
  return out;
}

export function createClearInlineFormatting(deps: Record<string, any>) {
  const { cachedMathRanges, fenceBodyRange, withMathColorClass } = deps;

  return function clearInlineFormatting(view: EditorView): void {
    const state = view.state;
    const doc = state.doc;
    const seen = new Set<string>();
    const ranges: { from: number; to: number }[] = [];
    const mathEdits: { from: number; to: number; insert: string }[] = [];
    const maths = cachedMathRanges(doc);
    const push = (from: number, to: number) => {
      if (to <= from) return;
      const key = `${from}:${to}`;
      if (seen.has(key)) return;
      seen.add(key);
      ranges.push({ from, to });
    };
    const markerText = /^(?:\*{1,3}|_{1,3}|~~|==|`+)$/;

    for (const sel of state.selection.ranges) {
      if (sel.empty) continue;
      if (!fenceBodyRange(doc, sel.from, sel.to)) {
        for (const group of collectInlineSyntaxGroups(syntaxTree(state), doc, sel.from, sel.to)) {
          if (group.from < sel.to && group.to > sel.from) {
            for (const marker of group.markers) {
              if (markerText.test(doc.sliceString(marker.from, marker.to))) {
                push(marker.from, marker.to);
              }
            }
          }
        }
      }

      const fromLine = doc.lineAt(sel.from).number;
      const toLine = doc.lineAt(sel.to).number;
      for (let n = fromLine; n <= toLine; n++) {
        const line = doc.line(n);
        for (const range of intersectingTagRanges(
          line.text,
          Math.max(0, sel.from - line.from),
          Math.min(line.length, sel.to - line.from)
        )) {
          push(line.from + range.from, line.from + range.to);
        }
      }

      for (const math of maths.filter((item: { from: number; to: number }) =>
        item.from < sel.to && item.to > sel.from
      )) {
        const body = doc.sliceString(math.bodyFrom, math.bodyTo);
        const bare = withMathColorClass(
          withMathColorClass(body, "color", null),
          "bg",
          null
        );
        if (bare !== body) mathEdits.push({ from: math.bodyFrom, to: math.bodyTo, insert: bare });
      }
    }

    const kept = ranges.filter(
      (range) => !mathEdits.some((edit: { from: number; to: number }) =>
        range.from < edit.to && range.to > edit.from
      )
    );
    const changes = [...kept, ...mathEdits].sort((a, b) => a.from - b.from);
    if (changes.length === 0) return;
    view.dispatch({
      changes,
      scrollIntoView: true,
      userEvent: "delete.format",
    });
  };
}
