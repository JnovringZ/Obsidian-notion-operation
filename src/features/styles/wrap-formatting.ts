import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/** How the current selection relates to a marker pair. */
export function getWrapState(
  state: EditorState,
  marker: string,
  endMarker?: string
): "inside" | "outside" | "none" {
  const end = endMarker ?? marker;
  const sel = state.selection.main;
  if (sel.empty) return "none";
  const doc = state.doc;
  const selected = doc.sliceString(sel.from, sel.to);

  if (
    selected.startsWith(marker) &&
    selected.endsWith(end) &&
    selected.length >= marker.length + end.length
  ) {
    if (marker.length !== 1 || end !== marker) return "inside";
    const ch = marker[0];
    let l = 0;
    while (l < selected.length && selected[l] === ch) l++;
    let r = 0;
    while (r < selected.length && selected[selected.length - 1 - r] === ch) r++;
    if (l % 2 === 1 && r % 2 === 1) return "inside";
  }

  const before = doc.sliceString(Math.max(0, sel.from - marker.length), sel.from);
  const after = doc.sliceString(sel.to, Math.min(doc.length, sel.to + end.length));
  if (before !== marker || after !== end) return "none";

  if (marker.length === 1) {
    const ch = marker[0];
    let rb = 0;
    for (let p = sel.from - 1; p >= 0 && doc.sliceString(p, p + 1) === ch; p--) rb++;
    let ra = 0;
    for (let p = sel.to; p < doc.length && doc.sliceString(p, p + 1) === ch; p++) ra++;
    if (rb === 2 && ra === 2) return "none";
  }
  return "outside";
}

export function toggleWrap(
  view: EditorView,
  marker: string,
  endMarker: string | undefined,
  formatAcrossLines: (
    view: EditorView,
    isActive: ((state: EditorState) => boolean) | null,
    act: (view: EditorView) => void
  ) => boolean
): void {
  const across = formatAcrossLines(
    view,
    (state) => getWrapState(state, marker, endMarker) !== "none",
    (next) => toggleWrap(next, marker, endMarker, formatAcrossLines)
  );
  if (across) return;
  const end = endMarker ?? marker;
  const sel = view.state.selection.main;
  if (sel.empty) return;
  const doc = view.state.doc;
  const state = getWrapState(view.state, marker, endMarker);

  if (state === "inside") {
    const selected = doc.sliceString(sel.from, sel.to);
    const inner = selected.slice(marker.length, selected.length - end.length);
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: inner },
      selection: { anchor: sel.from, head: sel.from + inner.length },
    });
    return;
  }

  if (state === "outside") {
    view.dispatch({
      changes: [
        { from: sel.from - marker.length, to: sel.from },
        { from: sel.to, to: sel.to + end.length },
      ],
      selection: {
        anchor: sel.from - marker.length,
        head: sel.to - marker.length,
      },
    });
    return;
  }

  view.dispatch({
    changes: [
      { from: sel.from, insert: marker },
      { from: sel.to, insert: end },
    ],
    selection: {
      anchor: sel.from + marker.length,
      head: sel.to + marker.length,
    },
  });
}
