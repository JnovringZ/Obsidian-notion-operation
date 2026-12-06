import { ChangeSet, EditorSelection, EditorState, type Text, type TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { TagPair } from "../../shared/markdown/inline-tags";
import type { FenceRange } from "../columns/types";

export function createSelectionFormatting(deps: Record<string, any>) {
  const { cachedFences, fenceAt, cachedColorTagPairs,
    inlineFormatSpan, isTableRow, RE_HR, carryFences } = deps;
/** Markdown emphasis markers a line segment sheds at an edge the selection
 *  did not pick itself, longest first so `***` peels as `**` then `*`. */
const SEGMENT_EDGE_MARKERS = ["**", "__", "~~", "==", "*", "_", "`"];

/** A fence body line's code, past the fence's quote markers and the
 *  line's indentation, trailing spaces excluded; null when blank. */
function fenceLineSpan(text: string, fence: FenceRange): { from: number; to: number } | null {
  const quote =
    fence.quoteDepth > 0
      ? new RegExp(`^(?:[ \\t]*>[ \\t]?){0,${fence.quoteDepth}}`).exec(text)?.[0] ?? ""
      : "";
  const rest = text.slice(quote.length);
  const lead = rest.length - rest.trimStart().length;
  const end = rest.trimEnd().length;
  return end > lead ? { from: quote.length + lead, to: quote.length + end } : null;
}

/**
 * Shrink one line's piece of a multi-line selection to the text a person
 * would have picked. `startFree` / `endFree` say which ends are the line's
 * own content bounds rather than the selection's: only those move. A free
 * end sheds a tag or marker whose mate sits just past the other end (the
 * run the selection starts or ends inside), and a piece that is exactly
 * one plugin tag pair steps inside it — the tags are hidden in Live
 * Preview, so the words are what was meant.
 */
function hugLineSegment(
  doc: Text,
  pairs: readonly TagPair[],
  from: number,
  to: number,
  startFree: boolean,
  endFree: boolean,
  markdown: boolean
): { from: number; to: number } | null {
  // Where the shed openers (left) and closers (right) begin.
  let outerFrom = from;
  let outerTo = to;
  for (let changed = true, rounds = 0; changed && from < to && rounds < 16; rounds++) {
    changed = false;
    for (const pair of pairs) {
      if ((startFree || endFree) && pair.open.from === from && pair.close.to === to) {
        from = outerFrom = pair.open.to;
        to = outerTo = pair.close.from;
      } else if (endFree && pair.open.to === outerFrom && pair.close.to === to) {
        to = pair.close.from;
        outerFrom = pair.open.from;
      } else if (startFree && pair.open.from === from && pair.close.from === outerTo) {
        from = pair.open.to;
        outerTo = pair.close.to;
      } else continue;
      changed = true;
      break;
    }
    if (changed || !markdown) continue;
    for (const marker of SEGMENT_EDGE_MARKERS) {
      const n = marker.length;
      if (to - from <= n) continue;
      if (
        endFree &&
        doc.sliceString(Math.max(0, outerFrom - n), outerFrom) === marker &&
        doc.sliceString(to - n, to) === marker
      ) {
        to -= n;
        outerFrom -= n;
      } else if (
        startFree &&
        doc.sliceString(from, from + n) === marker &&
        doc.sliceString(outerTo, Math.min(doc.length, outerTo + n)) === marker
      ) {
        from += n;
        outerTo += n;
      } else continue;
      changed = true;
      break;
    }
  }
  return from < to ? { from, to } : null;
}

/** A piece that is nothing but markup — emphasis markers or bare tags, as
 *  when a selection ends just after an opening `**` — has no words to
 *  format: wrapping it only piles markers onto markers. */
const RE_MARKUP_ONLY = /^(?:[*_~=`]|<\/?[A-Za-z][^<>]*>)+$/;

/**
 * The emphasis runs (`**`, `__`, `~~`, `==`, `*`, `_`) of the document
 * text from `start` to `end`, paired roughly the way a Markdown parser
 * pairs them: a marker opens when a non-space follows it and closes when
 * a non-space precedes it (an `_` inside a word does neither), onto the
 * nearest open marker of its kind, and `***` splits into `**` and `*`.
 * Code spans and backslash escapes are skipped.
 */
function emphasisRuns(
  doc: Text,
  start: number,
  end: number
): EmphasisRun[] {
  const text = doc.sliceString(start, end);
  const runs: EmphasisRun[] = [];
  const stack: { ch: string; pos: number; len: number }[] = [];
  const space = (c: string | undefined) => c === undefined || /\s/.test(c);
  const word = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  for (let i = 0; i < text.length; ) {
    const ch = text[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    let k = 1;
    while (text[i + k] === ch) k++;
    if (ch === "`") {
      // A code span: to the next backtick run of the same length.
      let j = text.indexOf("`", i + k);
      while (j >= 0) {
        let m = 1;
        while (text[j + m] === "`") m++;
        if (m === k) break;
        j = text.indexOf("`", j + m);
      }
      i = j >= 0 ? j + k : i + k;
      continue;
    }
    if (!(ch === "*" || ch === "_" || ((ch === "~" || ch === "=") && k === 2))) {
      i += k;
      continue;
    }
    const prev = text[i - 1];
    const next = text[i + k];
    const canOpen = !space(next) && !(ch === "_" && word(prev));
    const canClose = !space(prev) && !(ch === "_" && word(next));
    let pos = i;
    let len = k;
    for (let s = stack.length - 1; canClose && s >= 0 && len > 0; s--) {
      const o = stack[s];
      if (o.ch !== ch) continue;
      const n = o.len >= 2 && len >= 2 ? 2 : 1;
      runs.push({
        open: { from: start + o.pos + o.len - n, to: start + o.pos + o.len },
        close: { from: start + pos, to: start + pos + n },
      });
      o.len -= n;
      pos += n;
      len -= n;
      // Openers above this one stay unmatched; one with markers left
      // pairs again.
      stack.length = o.len > 0 ? s + 1 : s;
      if (o.len > 0) s++;
    }
    if (len > 0 && canOpen) stack.push({ ch, pos, len });
    i += k;
  }
  return runs;
}

/** An emphasis run: its opening and its closing markers. */
interface EmphasisRun {
  open: { from: number; to: number };
  close: { from: number; to: number };
}

/**
 * The emphasis runs (`**…**`, `*…*`, `~~…~~`, `==…==`, `__…__`, `_…_`)
 * that hold [from, to], a range running across rows, when soft line breaks
 * wrap them: from, to and every row between them in one paragraph, each
 * run opening at or before from and closing at or after to. Empty when
 * none does. `**line one\nline two**` is valid Markdown — v1.5.0's toolbar
 * wrote it for a two-line selection, and hard-wrapped Markdown is full of
 * it. Cut into one piece per row its halves each read as unformatted, so a
 * toggle would wrap them again instead of removing the run: such a
 * selection toggles as a unit (softRunSelection).
 */
function softWrappedRunsAround(doc: Text, from: number, to: number): EmphasisRun[] {
  const first = doc.lineAt(from).number;
  const last = doc.lineAt(to).number;
  if (first === last || last - first > 200) return [];
  const fences = cachedFences(doc);
  const math = cachedMathBlockLines(doc);
  // A paragraph row: its inline text span and quote depth, and whether its
  // block prefix is only quote markers and indentation.
  const row = (n: number) => {
    if (n < 1 || n > doc.lines || fenceAt(fences, n)) return null;
    if (math.some(([a, b]) => a <= n && n <= b)) return null;
    const text = doc.line(n).text;
    if (isTableRow(text) || RE_HR.test(text)) return null;
    const span = inlineFormatSpan(text);
    if (!span) return null;
    const prefix = text.slice(0, span.from);
    return {
      span,
      depth: (prefix.match(/>/g) ?? []).length,
      plain: /^[\s>]*$/.test(prefix),
      heading: /^[\s>]*#{1,6}\s/.test(text),
    };
  };
  const head = row(first);
  if (!head || head.heading) return [];
  // Row n carries on the paragraph of the row above it.
  const continues = (n: number) => {
    const r = row(n);
    return r != null && r.plain && (r.depth === head.depth || r.depth === 0);
  };
  for (let n = first + 1; n <= last; n++) if (!continues(n)) return [];
  // The whole paragraph, so a run opened above from's row or closed below
  // to's row pairs as the parser pairs it.
  let top = first;
  while (first - top < 50 && continues(top)) {
    const above = row(top - 1);
    if (!above || above.heading) break;
    top--;
  }
  let bottom = last;
  while (bottom - last < 50 && continues(bottom + 1)) bottom++;
  const topSpan = top === first ? head.span : row(top)?.span;
  if (!topSpan) return [];
  return emphasisRuns(doc, doc.line(top).from + topSpan.from, doc.line(bottom).to).filter(
    (r) =>
      (from === r.open.from || (r.open.to <= from && from <= r.close.from)) &&
      (to === r.close.to || (r.open.to <= to && to <= r.close.from))
  );
}

/**
 * How a toggle takes a selection whose ranges across rows each lie inside
 * a soft-wrapped emphasis run (softWrappedRunsAround): as one range per
 * selection range, on the single-range path, which reads and removes a
 * run as a whole. Null when some range across rows is not inside one: it
 * is cut into one piece per row. `moved` says a range was changed: a drag
 * over such a run in Live Preview stops short of the closer's markers
 * (opener to just before the closer), or starts past the opener's — the
 * whole run all the same, so the range becomes the run's words.
 */
function softRunSelection(state: EditorState): { ranges: { from: number; to: number }[]; moved: boolean } | null {
  if (softRunCache.has(state)) return softRunCache.get(state) ?? null;
  const doc = state.doc;
  const ranges: { from: number; to: number }[] = [];
  let across = false;
  let moved = false;
  let result: { ranges: { from: number; to: number }[]; moved: boolean } | null = null;
  for (const r of state.selection.ranges) {
    if (r.empty) continue;
    if (doc.lineAt(r.from).number === doc.lineAt(r.to).number) {
      ranges.push({ from: r.from, to: r.to });
      continue;
    }
    const runs = softWrappedRunsAround(doc, r.from, r.to);
    if (!runs.length) {
      across = false;
      break;
    }
    across = true;
    const lopsided = runs.find(
      (run) =>
        (r.from === run.open.from && r.to === run.close.from) ||
        (r.from === run.open.to && r.to === run.close.to)
    );
    if (lopsided) moved = true;
    ranges.push(lopsided ? { from: lopsided.open.to, to: lopsided.close.from } : { from: r.from, to: r.to });
  }
  if (across) result = { ranges, moved };
  softRunCache.set(state, result);
  return result;
}
const softRunCache = new WeakMap<EditorState, { ranges: { from: number; to: number }[]; moved: boolean } | null>();

/** First and last line of each display-math block (`$$` on a line of its
 *  own up to the line that closes it, or `$$…$$` alone on one line),
 *  outside code fences; memoised per document like cachedFences. */
const mathBlockCache = new WeakMap<Text, [number, number][]>();
function cachedMathBlockLines(doc: Text): [number, number][] {
  let blocks = mathBlockCache.get(doc);
  if (blocks) return blocks;
  blocks = [];
  const fences = cachedFences(doc);
  let open = 0;
  for (let n = 1; n <= doc.lines; n++) {
    if (fenceAt(fences, n)) continue;
    const text = doc.line(n).text.replace(/^[\s>]*/, "");
    if (open) {
      if (text.includes("$$")) {
        blocks.push([open, n]);
        open = 0;
      }
    } else if (text.startsWith("$$")) {
      if (text.slice(2).includes("$$")) blocks.push([n, n]);
      else open = n;
    }
  }
  mathBlockCache.set(doc, blocks);
  return blocks;
}

/**
 * The per-line pieces a selection across lines is formatted as, the way
 * Obsidian's own ⌘B and Notion do it: one piece per line, after the line's
 * block prefix (heading, list, quote, task), so no pair ever spans a
 * block boundary. Blank lines, rules, table rows, Callout headers, fence
 * delimiters and display-math blocks are skipped; in a code fence a piece
 * is the code without its indentation. Null when every non-empty range
 * lies on one line: that selection keeps the single-range path.
 */
function lineFormatSegments(state: EditorState): { from: number; to: number }[] | null {
  // The toolbar asks once per button on every selection change; states are
  // immutable, so one answer per state serves them all.
  if (segmentCache.has(state)) return segmentCache.get(state) ?? null;
  const segments = computeLineFormatSegments(state);
  segmentCache.set(state, segments);
  return segments;
}
const segmentCache = new WeakMap<EditorState, { from: number; to: number }[] | null>();

function computeLineFormatSegments(state: EditorState): { from: number; to: number }[] | null {
  const doc = state.doc;
  const ranges = state.selection.ranges.filter((r) => !r.empty);
  if (ranges.every((r) => doc.lineAt(r.from).number === doc.lineAt(r.to).number)) return null;
  const fences = cachedFences(doc);
  const mathBlocks = cachedMathBlockLines(doc);
  // The one-line tag pairs inside the selection, by line: a piece only
  // ever sheds a pair on its own line, so each looks at a handful.
  const pairsByLine = new Map<number, TagPair[]>();
  const selFrom = ranges[0].from;
  const selTo = ranges[ranges.length - 1].to;
  for (const pair of cachedColorTagPairs(doc)) {
    if (pair.close.to < selFrom || pair.open.from > selTo) continue;
    const n = doc.lineAt(pair.open.from).number;
    if (doc.lineAt(pair.close.to).number !== n) continue;
    const list = pairsByLine.get(n);
    if (list) list.push(pair);
    else pairsByLine.set(n, [pair]);
  }
  const out: { from: number; to: number }[] = [];
  for (const r of ranges) {
    const last = doc.lineAt(r.to).number;
    for (let n = doc.lineAt(r.from).number; n <= last; n++) {
      const line = doc.line(n);
      const fence = fenceAt(fences, n);
      let span: { from: number; to: number } | null;
      if (fence) {
        if (n === fence.startLine || (fence.closed && n === fence.endLine)) continue;
        span = fenceLineSpan(line.text, fence);
      } else {
        if (isTableRow(line.text) || RE_HR.test(line.text)) continue;
        if (mathBlocks.some(([a, b]) => a <= n && n <= b)) continue;
        span = inlineFormatSpan(line.text);
      }
      if (!span) continue;
      const lo = line.from + span.from;
      const hi = line.from + span.to;
      const from = Math.max(lo, r.from);
      const to = Math.min(hi, r.to);
      if (from >= to) continue;
      const seg = hugLineSegment(doc, pairsByLine.get(n) ?? [], from, to, r.from <= lo, r.to >= hi, !fence);
      if (seg && (fence || !RE_MARKUP_ONLY.test(doc.sliceString(seg.from, seg.to)))) out.push(seg);
    }
  }
  return out;
}

/** `state` with the selection set to one segment. */
function stateWithSelection(state: EditorState, seg: { from: number; to: number }): EditorState {
  return state.update({ selection: EditorSelection.single(seg.from, seg.to) }).state;
}

/** Whether a format is on across the selection: on every line piece of a
 *  selection across lines (see lineFormatSegments), else — and inside a
 *  run soft line breaks wrap (softRunSelection) — as `isActive` says for
 *  the selection itself. */
function segmentsActive(state: EditorState, isActive: (s: EditorState) => boolean): boolean {
  const soft = softRunSelection(state);
  if (soft?.moved) return soft.ranges.every((r) => isActive(stateWithSelection(state, r)));
  const segments = lineFormatSegments(state);
  if (!segments || soft) return isActive(state);
  return segments.length > 0 && segments.every((seg) => isActive(stateWithSelection(state, seg)));
}

/**
 * Apply an inline format line by line when the selection crosses lines:
 * `act` runs once per piece (lineFormatSegments), bottom-up, against a
 * staged view whose selection is that piece, and everything lands as one
 * transaction — one undo. With `isActive`, a toggle whose format is on in
 * every piece turns off everywhere; otherwise only the pieces without it
 * gain it, so a mixed selection never flips line by line. The selection
 * afterwards runs from the first piece's start to the last piece's end
 * of each range. False when the selection lies on one line, or when a
 * toggle's selection lies inside an emphasis run that soft line breaks
 * wrap (softRunSelection): the caller formats it as before, as one range
 * (a lopsided range over such a run runs here, as the run's words). A
 * colour is not a toggle and keeps its pieces there — a span per row nests
 * inside the run, one across the break would not render.
 */
function formatAcrossLines(
  view: EditorView,
  isActive: ((s: EditorState) => boolean) | null,
  act: (v: EditorView) => void
): boolean {
  const start = view.state;
  const soft = isActive ? softRunSelection(start) : null;
  if (soft && !soft.moved) return false;
  const segments = soft ? soft.ranges : lineFormatSegments(start);
  if (!segments) return false;
  // The start state with each piece selected, made once: every state
  // update runs the editor's whole configuration, so the format check and
  // the piece's own run share it.
  const selected = new Map<{ from: number; to: number }, EditorState>();
  const selectedState = (seg: { from: number; to: number }) => {
    let state = selected.get(seg);
    if (!state) selected.set(seg, (state = stateWithSelection(start, seg)));
    return state;
  };
  const on = (seg: { from: number; to: number }) => isActive != null && isActive(selectedState(seg));
  const allActive = isActive != null && segments.length > 0 && segments.every(on);
  const pieces = [...segments].reverse();
  // A piece only ever rewrites its own row. So with one piece per row, and
  // no plugin tag pairing across rows in the selection (a piece could
  // then change what a row above it reads), every piece can run against
  // the START state: its positions and its changes are start-document
  // positions, and the pieces' changes are gathered into one change set at
  // the end. That keeps a select-all in a long note linear: staging each
  // piece on the previous one's document re-scanned the note (fences, tag
  // pairs) and mapped through a change set that grew with every piece,
  // which was quadratic (seconds at a few thousand rows). Anything else
  // takes that staged, composed path.
  const selFrom = segments.length ? segments[0].from : 0;
  const selTo = segments.length ? segments[segments.length - 1].to : 0;
  const independent =
    pieces.every(
      (seg, i) => i === 0 || start.doc.lineAt(seg.to).number < start.doc.lineAt(pieces[i - 1].from).number
    ) &&
    !cachedColorTagPairs(start.doc).some(
      (pair: TagPair) =>
        pair.close.to >= selFrom &&
        pair.open.from <= selTo &&
        start.doc.lineAt(pair.open.from).number !== start.doc.lineAt(pair.close.to).number
    );
  let state = start;
  // Everything dispatched so far (composed path), and this piece's own
  // changes: a primitive may dispatch more than once, so a piece's changes
  // are composed among themselves before they are read back.
  let composed = ChangeSet.empty(start.doc.length);
  let piece = composed;
  const specs: { from: number; to: number; insert: string }[] = [];
  // The primitives only read `state` and call `dispatch`, so a stand-in
  // that records each dispatch's changes runs them unchanged.
  const staged = {
    get state() {
      return state;
    },
    dispatch(spec: TransactionSpec) {
      const tr = state.update(spec);
      piece = piece.compose(tr.changes);
      if (tr.docChanged) carryFences(state.doc, tr.state.doc, tr.changes);
      state = tr.state;
    },
  } as unknown as EditorView;
  for (const seg of pieces) {
    if (isActive && !allActive && on(seg)) continue;
    const from = independent ? seg.from : composed.mapPos(seg.from, 1);
    const to = independent ? seg.to : composed.mapPos(seg.to, -1);
    if (from >= to) continue;
    if (independent) state = selectedState(seg);
    piece = ChangeSet.empty(state.doc.length);
    if (!independent) staged.dispatch({ selection: EditorSelection.single(from, to) });
    act(staged);
    if (independent) {
      piece.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        specs.push({ from: fromA, to: toA, insert: inserted.toString() });
      });
    } else {
      composed = composed.compose(piece);
    }
  }
  // Ascending, so ChangeSet.of takes them in one pass.
  const changes = independent
    ? start.changes(specs.sort((a, b) => a.from - b.from || a.to - b.to))
    : composed;
  if (changes.empty) return true;
  const ranges = start.selection.ranges.map((r) => {
    const own = segments.filter((seg) => r.from <= seg.from && seg.to <= r.to);
    if (!own.length) return r.map(changes);
    const from = changes.mapPos(own[0].from, 1);
    const to = Math.max(from, changes.mapPos(own[own.length - 1].to, -1));
    return r.head < r.anchor ? EditorSelection.range(to, from) : EditorSelection.range(from, to);
  });
  view.dispatch({
    changes,
    selection: EditorSelection.create(ranges, start.selection.mainIndex),
    userEvent: "input.format",
  });
  return true;
}


  return { lineFormatSegments, segmentsActive, formatAcrossLines, cachedMathBlockLines };
}
