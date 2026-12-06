import { EditorState, type Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { findColorTagPairs, cachedColorTagPairs, clampRangeOutOfTags } from "../../shared/markdown/inline-tags";
import type { TagPair } from "../../shared/markdown/inline-tags";

export function createHtmlFormattingTools(deps: Record<string, any>) {
  const { formatAcrossLines, getWrapState, toggleWrap } = deps;
function rangeTouchesHtmlPairIn(
  source: string,
  from: number,
  to: number
): boolean {
  return rangeTouchesPairs(findColorTagPairs(source), from, to);
}

function rangeTouchesPairs(pairs: TagPair[], from: number, to: number): boolean {
  return pairs.some((pair) => pair.open.from < to && pair.close.to > from);
}

/** rangeTouchesHtmlPairIn over the document's memoised pair scan: toolbar
 * state and hotkeys ask on every keystroke, and serialising the whole
 * text each time is what made long notes stutter. */
function selectionTouchesHtmlPair(state: EditorState): boolean {
  const sel = state.selection.main;
  if (sel.empty) return false;
  return rangeTouchesPairs(cachedColorTagPairs(state.doc), sel.from, sel.to);
}

/** The smallest pair written with exactly these tags whose inner text
 * contains [from, to]. Finds wrappers even when other formats sit between
 * the text and the tag, e.g. the `<u>` around `<u><b>text</b></u>`. */
function enclosingTagPairIn(
  source: string,
  from: number,
  to: number,
  open: string,
  close: string
): TagPair | null {
  return pickEnclosingPair(
    findColorTagPairs(source),
    (a, b) => source.slice(a, b),
    from,
    to,
    open,
    close
  );
}

/** enclosingTagPairIn over a document, reading the memoised pair scan
 * (cachedColorTagPairs) instead of serialising the text on every call. */
function enclosingTagPairInDoc(
  doc: Text,
  from: number,
  to: number,
  open: string,
  close: string
): TagPair | null {
  return pickEnclosingPair(
    cachedColorTagPairs(doc),
    (a, b) => doc.sliceString(a, b),
    from,
    to,
    open,
    close
  );
}

function pickEnclosingPair(
  pairs: TagPair[],
  slice: (from: number, to: number) => string,
  from: number,
  to: number,
  open: string,
  close: string
): TagPair | null {
  return (
    pairs
      .filter(
        (pair) =>
          slice(pair.open.from, pair.open.to) === open &&
          slice(pair.close.from, pair.close.to) === close &&
          pair.open.to <= from &&
          to <= pair.close.from
      )
      .sort(
        (a, b) =>
          a.close.to - a.open.from - (b.close.to - b.open.from)
      )[0] ?? null
  );
}

function enclosingTagPair(
  state: EditorState,
  open: string,
  close: string
): TagPair | null {
  const sel = state.selection.main;
  if (sel.empty) return null;
  return enclosingTagPairInDoc(state.doc, sel.from, sel.to, open, close);
}

/** Delete a pair's two tags, keeping the selection on the same text. */
function removeTagPair(view: EditorView, pair: TagPair) {
  const sel = view.state.selection.main;
  const openingLength = pair.open.to - pair.open.from;
  view.dispatch({
    changes: [
      { from: pair.open.from, to: pair.open.to },
      { from: pair.close.from, to: pair.close.to },
    ],
    selection: {
      anchor: sel.anchor - openingLength,
      head: sel.head - openingLength,
    },
  });
}

/** Markdown marker layers convertible to HTML equivalents, longest first
 * so a `***` run peels as `**` then `*`. */
const MD_LAYER_TAGS: [marker: string, open: string, close: string][] = [
  ["**", "<b>", "</b>"],
  ["__", "<b>", "</b>"],
  ["~~", "<s>", "</s>"],
  [
    "==",
    '<mark style="background:var(--text-highlight-bg);color:inherit">',
    "</mark>",
  ],
  ["*", "<i>", "</i>"],
  ["_", "<i>", "</i>"],
];

/** Rewrite Markdown emphasis layers sitting immediately around the
 * selection (`**`, `*`, `~~`, `==`, `_`) into their HTML tag equivalents,
 * innermost outward, so that an HTML format applied next never leaves
 * Markdown wrapped around an HTML element. No-op without such layers. */
function convertAdjacentMarkersToTags(view: EditorView) {
  const sel = view.state.selection.main;
  if (sel.empty) return;
  const doc = view.state.doc;
  const lineFrom = doc.lineAt(sel.from).from;
  const lineTo = doc.lineAt(sel.to).to;
  let outerFrom = sel.from;
  let outerTo = sel.to;
  const layers: [string, string][] = [];
  for (;;) {
    let matched = false;
    for (const [marker, open, close] of MD_LAYER_TAGS) {
      if (
        outerFrom - marker.length < lineFrom ||
        outerTo + marker.length > lineTo
      ) continue;
      if (
        doc.sliceString(outerFrom - marker.length, outerFrom) === marker &&
        doc.sliceString(outerTo, outerTo + marker.length) === marker
      ) {
        layers.push([open, close]);
        outerFrom -= marker.length;
        outerTo += marker.length;
        matched = true;
        break;
      }
    }
    if (!matched) break;
  }
  if (layers.length === 0) return;
  const prefix = layers.map(([open]) => open).reverse().join("");
  const suffix = layers.map(([, close]) => close).join("");
  view.dispatch({
    changes: [
      { from: outerFrom, to: sel.from, insert: prefix },
      { from: sel.to, to: outerTo, insert: suffix },
    ],
    selection: {
      anchor: outerFrom + prefix.length,
      head: outerFrom + prefix.length + (sel.to - sel.from),
    },
    userEvent: "input",
  });
}

/** Toggle an HTML tag pair without nesting a duplicate inside an already
 * wrapped region and without leaving Markdown markers around HTML. */
function toggleHtmlWrap(view: EditorView, open: string, close: string) {
  const across = formatAcrossLines(
    view,
    (s: EditorState) => getWrapState(s, open, close) !== "none" || enclosingTagPair(s, open, close) !== null,
    (v: EditorView) => toggleHtmlWrap(v, open, close)
  );
  if (across) return;
  if (view.state.selection.main.empty || !selectionOutOfTags(view)) return;

  // A Source-mode selection may include both tags, or sit right between
  // them. The generic helper unwraps both shapes.
  if (getWrapState(view.state, open, close) !== "none") {
    toggleWrap(view, open, close);
    return;
  }

  const pair = enclosingTagPair(view.state, open, close);
  if (pair) {
    removeTagPair(view, pair);
    return;
  }

  convertAdjacentMarkersToTags(view);
  toggleWrap(view, open, close);
}

/** Pull the main selection's ends out of any plugin tag they sit inside
 * (see clampRangeOutOfTags), dispatching the smaller selection when it
 * changed. False when no text is left to format. */
function selectionOutOfTags(view: EditorView): boolean {
  const sel = view.state.selection.main;
  const range = clampRangeOutOfTags(cachedColorTagPairs(view.state.doc), sel.from, sel.to);
  if (!range) return false;
  if (range.from !== sel.from || range.to !== sel.to) {
    const forward = sel.head >= sel.anchor;
    view.dispatch({
      selection: forward
        ? { anchor: range.from, head: range.to }
        : { anchor: range.to, head: range.from },
    });
  }
  return true;
}

/** Whether the selection itself or any smallest enclosing HTML pair is
 * underlined. Kept shared with toggleUnderline so button state and action
 * cannot disagree when another inline format sits between text and `<u>`. */
function isUnderlineActive(state: EditorState): boolean {
  return (
    getWrapState(state, "<u>", "</u>") !== "none" ||
    enclosingTagPair(state, "<u>", "</u>") !== null
  );
}

/** Toggle portable HTML underline without nesting a second `<u>` inside an
 * existing underlined region. */
function toggleUnderline(view: EditorView) {
  toggleHtmlWrap(view, "<u>", "</u>");
}


  return { rangeTouchesHtmlPairIn, rangeTouchesPairs, selectionTouchesHtmlPair,
    enclosingTagPairIn, enclosingTagPairInDoc, enclosingTagPair, removeTagPair,
    convertAdjacentMarkersToTags, toggleHtmlWrap, selectionOutOfTags,
    isUnderlineActive, toggleUnderline };
}
