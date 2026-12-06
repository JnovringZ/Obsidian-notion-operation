import { Text, findClusterBreak } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";

export interface InlineSyntaxGroup {
  from: number;
  to: number;
  markers: { from: number; to: number }[];
}

const INLINE_SYNTAX_MARKERS: Record<string, string> = {
  Emphasis: "EmphasisMark",
  StrongEmphasis: "EmphasisMark",
  Strikethrough: "StrikethroughMark",
  InlineCode: "CodeMark",
  Highlight: "HighlightMark",
};

function directChildren(node: SyntaxNode): SyntaxNode[] {
  const children: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    children.push(child);
  }
  return children;
}

/** Parsed marker groups for the supported inline formats. Markdown links are
 * deliberately excluded so both their label and destination remain directly
 * editable in Live Preview. */
export function collectInlineSyntaxGroups(
  tree: Tree,
  source: Text,
  from = 0,
  to = tree.length
): InlineSyntaxGroup[] {
  const groups = new Map<string, InlineSyntaxGroup>();
  tree.iterate({
    from,
    to,
    enter(ref) {
      const node = ref.node;
      let markers: { from: number; to: number }[] = [];
      const markerName = INLINE_SYNTAX_MARKERS[node.name];
      if (markerName) {
        markers = directChildren(node)
          .filter((child) => child.name === markerName)
          .map((child) => ({ from: child.from, to: child.to }));
        // An incomplete format is editable source, not something to hide.
        if (markers.length < 2) return;
      } else {
        // Obsidian's HyperMD tree exposes formatting leaves directly under
        // Document rather than nesting them below StrongEmphasis/Link. Match
        // those stable name fragments, then verify the exact source token.
        const name = node.name;
        const text = source.sliceString(node.from, node.to);
        const flatMarker =
          (name.includes("formatting-strong") && (text === "**" || text === "__")) ||
          (name.includes("formatting-em") && (text === "*" || text === "_")) ||
          (name.includes("formatting-strikethrough") && text === "~~") ||
          (name.includes("formatting-code") &&
            name.includes("inline-code") &&
            /^`+$/.test(text)) ||
          (name.includes("formatting-highlight") && text === "==");
        if (flatMarker) {
          markers = [{ from: node.from, to: node.to }];
        } else {
          return;
        }
      }
      markers = markers.filter((marker) => marker.from < marker.to);
      if (markers.length === 0) return;
      groups.set(`${node.name}:${node.from}:${node.to}`, {
        from: node.from,
        to: node.to,
        markers,
      });
    },
  });
  return [...groups.values()].sort((a, b) => a.from - b.from || a.to - b.to);
}

/** Reveal a group only when the user is directly editing one of its hidden
 * ranges. A non-empty selection always keeps markers concealed, even when
 * CodeMirror expands its source endpoints across an atomic marker. */
export function isInlineSyntaxGroupBeingEdited(
  group: InlineSyntaxGroup,
  selections: readonly { from: number; to: number }[]
): boolean {
  return selections.some(
    (selection) =>
      selection.from === selection.to &&
      group.markers.some(
        (marker) =>
          selection.from > marker.from && selection.from < marker.to
      )
  );
}

export interface ConcealedBoundaryDeletePlan {
  from: number;
  to: number;
  anchor: number;
}

export function graphemeBoundary(doc: Text, pos: number, direction: -1 | 1): number {
  if (direction < 0) {
    if (pos <= 0) return 0;
    const line = doc.lineAt(pos);
    return pos > line.from
      ? line.from + findClusterBreak(line.text, pos - line.from, false)
      : pos - 1; // The line break before this line.
  }
  if (pos >= doc.length) return doc.length;
  const line = doc.lineAt(pos);
  return pos < line.to
    ? line.from + findClusterBreak(line.text, pos - line.from, true)
    : pos + 1; // The line break after this line.
}

/** Plan a deletion at an atomic-conceal boundary. The concealed ranges are
 * skipped, then one adjacent visible grapheme is deleted. At the document
 * edge the key is deliberately swallowed instead of deleting source syntax. */
export function planConcealedBoundaryDelete(
  doc: Text,
  head: number,
  direction: -1 | 1,
  concealedRanges: readonly { from: number; to: number }[]
): ConcealedBoundaryDeletePlan | null {
  const sorted = concealedRanges
    .map((range) => ({
      from: Math.max(0, Math.min(doc.length, range.from)),
      to: Math.max(0, Math.min(doc.length, range.to)),
    }))
    .filter((range) => range.from < range.to)
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const ranges: { from: number; to: number }[] = [];
  for (const range of sorted) {
    const previous = ranges[ranges.length - 1];
    if (previous && range.from < previous.to) {
      previous.to = Math.max(previous.to, range.to);
    } else {
      ranges.push({ ...range });
    }
  }
  let edge = head;
  let skipped = false;
  while (true) {
    let adjacent: { from: number; to: number } | undefined;
    if (direction < 0) {
      for (let i = ranges.length - 1; i >= 0; i--) {
        if (ranges[i].to === edge) {
          adjacent = ranges[i];
          break;
        }
      }
    } else {
      adjacent = ranges.find((range) => range.from === edge);
    }
    if (!adjacent) break;
    edge = direction < 0 ? adjacent.from : adjacent.to;
    skipped = true;
  }
  if (!skipped) return null;
  const target = graphemeBoundary(doc, edge, direction);
  if (target === edge) return { from: edge, to: edge, anchor: head };
  return direction < 0
    ? { from: target, to: edge, anchor: head - (edge - target) }
    : { from: edge, to: target, anchor: head };
}

