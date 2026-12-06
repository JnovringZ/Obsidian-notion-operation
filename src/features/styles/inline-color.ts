import { EditorState, type Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { cachedColorTagPairs, type TagPair } from "../../shared/markdown/inline-tags";
import type { SlashColor as PaletteColor } from "../slash-commands";

export interface MathRange { from: number; to: number; bodyFrom: number; bodyTo: number; display: boolean }

export interface InlineColorDependencies {
  paletteColors: readonly PaletteColor[];
  paletteTextColor(color: PaletteColor | string): string;
  paletteTint(color: PaletteColor | string, alpha: number): string;
  formatAcrossLines(view: EditorView, isActive: ((state: EditorState) => boolean) | null, act: (view: EditorView) => void): boolean;
  getWrapState(state: EditorState, marker: string, endMarker?: string): "inside" | "outside" | "none";
  toggleWrap(view: EditorView, marker: string, endMarker?: string): void;
  selectionTouchesHtmlPair(state: EditorState): boolean;
  convertAdjacentMarkersToTags(view: EditorView): void;
  selectionOutOfTags(view: EditorView): boolean;
}

export function createInlineColorTools(deps: InlineColorDependencies) {
  const { paletteColors: PALETTE_COLORS, paletteTextColor, paletteTint, formatAcrossLines,
    getWrapState, toggleWrap, selectionTouchesHtmlPair, convertAdjacentMarkersToTags,
    selectionOutOfTags } = deps;
const TEXT_COLORS = PALETTE_COLORS.map(paletteTextColor);
const BG_COLORS = PALETTE_COLORS.map((color) =>
  paletteTint(color, color === "yellow" ? 0.2 : 0.18)
);

/** CSS value → palette name, for the paths that need the name back (math). */
const PALETTE_BY_CSS = new Map<string, PaletteColor>();
PALETTE_COLORS.forEach((name, i) => {
  PALETTE_BY_CSS.set(TEXT_COLORS[i], name);
  PALETTE_BY_CSS.set(BG_COLORS[i], name);
});

/** A stored last-used colour that still names a palette entry (or, for
 *  highlights, the theme's own); anything else — an old palette name,
 *  say — is null. */
function paletteChoice(
  value: string | null | undefined,
  kind: "color" | "bg"
): PaletteColor | "default" | null {
  if (value === "default") return kind === "bg" ? "default" : null;
  return value && (PALETTE_COLORS as readonly string[]).includes(value)
    ? (value as PaletteColor)
    : null;
}

/** The CSS a current colour (see currentInlineColor) paints with. */
function currentColorCss(current: string | null, kind: "color" | "bg"): string | null {
  if (current == null) return null;
  if (current === "default") return "var(--text-highlight-bg)";
  const index = (PALETTE_COLORS as readonly string[]).indexOf(current);
  if (index < 0) return current;
  return kind === "color" ? TEXT_COLORS[index] : BG_COLORS[index];
}

function paletteForCss(css: string): PaletteColor | null {
  return PALETTE_BY_CSS.get(css) ?? null;
}

const spanOpen = (c: string) => `<span style="color:${c}">`;
const markOpen = (c: string) => `<mark style="background:${c};color:inherit">`;
const RE_SPAN_BEFORE = /<span style="color:[^"]*">$/;
const RE_MARK_BEFORE = /<mark style="background:[^"]*;color:inherit">$/;

/* ---------- LaTeX color ----------
 *
 * A formula cannot be colored the way text is. Wrapping `$e^{i\pi}$` in a
 * <span> breaks it: on inactive Live Preview lines Obsidian renders an
 * inline HTML element as one widget built from its RAW source, so the math
 * would show up as literal dollar signs. The color has to go INSIDE the
 * delimiters instead.
 *
 * Obsidian ships MathJax 3 (tex-chtml-full) with the `html` package, so
 * `\class{…}{…}` survives to the rendered element — and MathJax's `safe`
 * filter only lets through class names matching /^mjx-[-\w.]+$/, hence the
 * mjx- prefix. Styling by class (rather than a literal `\color{#hex}`)
 * keeps formulas on the same light/dark ink as colored text. */

const MATH_TEXT_CLASS = "mjx-nf-";
const MATH_BG_CLASS = "mjx-nfbg-";

/** Closing delimiter offset for a formula whose body starts at `from`, or
 * -1 when the run never closes. Inline math may not span a blank line, and
 * neither form may hug its delimiters with whitespace — that rules out
 * prose like "$5 and $7", which Obsidian does not typeset either. */
function mathCloseOffset(text: string, from: number, display: boolean): number {
  if (/\s/.test(text[from] ?? "")) return -1;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "\n" && !display && text[i + 1] === "\n") return -1;
    if (ch !== "$") continue;
    if (display && text[i + 1] !== "$") continue;
    return i > from && !/\s/.test(text[i - 1]) ? i : -1;
  }
  return -1;
}

/** Every `$…$` / `$$…$$` formula in `text`, skipping code fences and code
 * spans where dollar signs are literal. */
function findMathRanges(text: string): MathRange[] {
  const out: MathRange[] = [];
  let fence: string | null = null;
  let i = 0;
  while (i < text.length) {
    if (i === 0 || text[i - 1] === "\n") {
      const eol = text.indexOf("\n", i);
      const end = eol === -1 ? text.length : eol;
      const opener = /^\s{0,3}(`{3,}|~{3,})/.exec(text.slice(i, end));
      if (opener) {
        if (fence === null) fence = opener[1][0];
        else if (fence === opener[1][0]) fence = null;
        i = end + 1;
        continue;
      }
      if (fence !== null) {
        i = end + 1;
        continue;
      }
    }
    const ch = text[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "`") {
      let n = 1;
      while (text[i + n] === "`") n++;
      const close = text.indexOf("`".repeat(n), i + n);
      i = close === -1 ? i + n : close + n;
      continue;
    }
    if (ch === "$") {
      const display = text[i + 1] === "$";
      const width = display ? 2 : 1;
      const bodyFrom = i + width;
      const bodyTo = mathCloseOffset(text, bodyFrom, display);
      if (bodyTo >= 0) {
        out.push({ from: i, to: bodyTo + width, bodyFrom, bodyTo, display });
        i = bodyTo + width;
        continue;
      }
    }
    i++;
  }
  return out;
}

/** findMathRanges over the whole document, memoised per document version
 * (keyed by the immutable Text like cachedColorTagPairs), so the toolbar
 * and colour hotkeys stop re-serialising and re-scanning the note on
 * every selection change. */
const mathRangeCache = new WeakMap<Text, MathRange[]>();
function cachedMathRanges(doc: Text): MathRange[] {
  let ranges = mathRangeCache.get(doc);
  if (!ranges) {
    ranges = findMathRanges(doc.toString());
    mathRangeCache.set(doc, ranges);
  }
  return ranges;
}

/** Formulas overlapping [from, to). Touching one at all counts: a formula
 * is colored as a whole, never in halves. */
function mathRangesIn(state: EditorState, from: number, to: number): MathRange[] {
  return cachedMathRanges(state.doc).filter((m) => m.from < to && m.to > from);
}

/** A `\class{…}{…}` wrapping the WHOLE formula body, or null. */
function parseMathClass(body: string): { classes: string[]; inner: string } | null {
  const head = /^\s*\\class\{([-\w ]*)\}\{/.exec(body);
  if (!head) return null;
  const open = head[0].length - 1;
  let depth = 0;
  for (let i = open; i < body.length; i++) {
    const ch = body[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) {
      if (body.slice(i + 1).trim() !== "") return null;
      return {
        classes: head[1].split(/\s+/).filter(Boolean),
        inner: body.slice(open + 1, i),
      };
    }
  }
  return null;
}

/** Formula body with `kind`'s color set to `name` (or removed for null).
 * Classes the user wrote themselves are preserved. */
function withMathColorClass(
  body: string,
  kind: "color" | "bg",
  name: string | null
): string {
  const prefix = kind === "color" ? MATH_TEXT_CLASS : MATH_BG_CLASS;
  const wrapped = parseMathClass(body);
  const inner = wrapped ? wrapped.inner : body;
  const classes = (wrapped ? wrapped.classes : []).filter(
    (c) => !c.startsWith(prefix)
  );
  if (name) classes.push(prefix + name);
  return classes.length ? `\\class{${classes.join(" ")}}{${inner}}` : inner;
}

/**
 * Color a selection that contains at least one formula. The formulas take
 * the `\class` treatment and the prose between them keeps the ordinary
 * span/mark tags, because a tag spanning both would swallow the math.
 */
function applyColorAcrossMath(
  view: EditorView,
  maths: MathRange[],
  color: string | null,
  kind: "color" | "bg",
  reBefore: RegExp,
  open: (c: string) => string,
  close: string
) {
  const doc = view.state.doc;
  const sel = view.state.selection.main;
  const name = color === null ? null : PALETTE_BY_CSS.get(color) ?? null;
  const changes: { from: number; to?: number; insert?: string }[] = [];

  // A color outside the palette (the theme's own highlight, say) has no
  // class to map to — leave those formulas as they are.
  if (color === null || name) {
    for (const math of maths) {
      const body = doc.sliceString(math.bodyFrom, math.bodyTo);
      const next = withMathColorClass(body, kind, name);
      if (next !== body) {
        changes.push({ from: math.bodyFrom, to: math.bodyTo, insert: next });
      }
    }
  }

  let at = sel.from;
  const gaps: { from: number; to: number }[] = [];
  for (const math of maths) {
    if (math.from > at) gaps.push({ from: at, to: Math.min(math.from, sel.to) });
    at = Math.max(at, math.to);
  }
  if (at < sel.to) gaps.push({ from: at, to: sel.to });

  for (const gap of gaps) {
    const text = doc.sliceString(gap.from, gap.to);
    if (!/\S/.test(text)) continue;
    // Hug the words: the whitespace that only separates prose from a
    // formula does not need to carry the color.
    const from = gap.from + (/^\s*/.exec(text)?.[0].length ?? 0);
    const to = gap.to - (/\s*$/.exec(text)?.[0].length ?? 0);
    const pair = enclosingColorTags(doc, from, to, reBefore, close);
    if (pair && color === null) {
      changes.push(
        { from: pair.openFrom, to: from },
        { from: to, to: to + close.length }
      );
    } else if (pair && color !== null) {
      changes.push({ from: pair.openFrom, to: from, insert: open(color) });
    } else if (color !== null) {
      changes.push({ from, insert: open(color) }, { from: to, insert: close });
    }
  }

  if (!changes.length) return;
  // ChangeSet.of composes rather than sorts when a spec steps backwards,
  // which would read the later positions against the already-edited doc.
  changes.sort((a, b) => a.from - b.from);
  view.dispatch({ changes, userEvent: "input.format" });
}

/** The plugin's own color tags wrapping exactly [from, to), or null. */
function enclosingColorTags(
  doc: Text,
  from: number,
  to: number,
  reBefore: RegExp,
  close: string
): { openFrom: number } | null {
  const before = doc.sliceString(Math.max(0, from - 64), from);
  const after = doc.sliceString(to, Math.min(doc.length, to + close.length));
  const m = before.match(reBefore);
  return m && after === close ? { openFrom: from - m[0].length } : null;
}

/**
 * The innermost of the plugin's own single-line color pairs of `kind`
 * whose content contains [from, to] (tags excluded), or null. The pair
 * cache is per document version, so toolbar state and the hotkeys share
 * one scan.
 */
function enclosingColorPair(
  doc: Text,
  from: number,
  to: number,
  kind: "color" | "bg"
): TagPair | null {
  const prefix = kind === "color" ? "color:" : "background:";
  let best: TagPair | null = null;
  for (const pair of cachedColorTagPairs(doc)) {
    if (pair.comment != null || !pair.style || !pair.style.startsWith(prefix)) continue;
    if (pair.open.to > from || to > pair.close.from) continue;
    if (doc.lineAt(pair.open.from).number !== doc.lineAt(pair.close.to).number) continue;
    if (!best || pair.close.from - pair.open.to < best.close.from - best.open.to) best = pair;
  }
  return best;
}

/**
 * The text or highlight color already applied at the main selection: a
 * palette name, "default" for the theme's own highlight (`==` or the
 * `var(--text-highlight-bg)` mark the toolbar writes over HTML), the raw
 * CSS value for a color outside the palette, or null when the selection
 * is not inside a color run of `kind` or spans lines. Powers the lit
 * toolbar button, the pressed swatch and the current-color bar.
 */
function currentInlineColor(
  state: EditorState,
  kind: "color" | "bg"
): string | null {
  const sel = state.selection.main;
  const doc = state.doc;
  if (doc.lineAt(sel.from).number !== doc.lineAt(sel.to).number) return null;
  const pair = enclosingColorPair(doc, sel.from, sel.to, kind);
  if (pair && pair.style) {
    const css = pair.style.slice(kind === "color" ? "color:".length : "background:".length);
    if (css === "var(--text-highlight-bg)") return "default";
    return PALETTE_BY_CSS.get(css) ?? css;
  }
  if (kind === "bg" && getWrapState(state, "==") !== "none") return "default";
  return null;
}

function applyTagColor(
  view: EditorView,
  color: string | null,
  reBefore: RegExp,
  open: (c: string) => string,
  close: string,
  kind: "color" | "bg"
) {
  if (view.state.selection.main.empty || !selectionOutOfTags(view)) return;
  const sel = view.state.selection.main;
  const maths = mathRangesIn(view.state, sel.from, sel.to);
  if (maths.length) {
    applyColorAcrossMath(view, maths, color, kind, reBefore, open, close);
    return;
  }
  const doc = view.state.doc;
  const before = doc.sliceString(Math.max(0, sel.from - 64), sel.from);
  const after = doc.sliceString(sel.to, Math.min(doc.length, sel.to + close.length));
  const m = before.match(reBefore);

  if (m && after === close) {
    const openFrom = sel.from - m[0].length;
    if (color === null) {
      // Strip both tags.
      view.dispatch({
        changes: [
          { from: openFrom, to: sel.from },
          { from: sel.to, to: sel.to + close.length },
        ],
        selection: { anchor: openFrom, head: sel.to - m[0].length },
      });
    } else {
      // Recolor in place.
      const newOpen = open(color);
      view.dispatch({
        changes: { from: openFrom, to: sel.from, insert: newOpen },
        selection: {
          anchor: openFrom + newOpen.length,
          head: sel.to - m[0].length + newOpen.length,
        },
      });
    }
    return;
  }

  // Part of a run: `<c>aaa [bbb] ccc</c>`. Close the run before the
  // selection and reopen it after, so only the selected words change
  // (or lose) their color; a half that would enclose nothing is dropped,
  // which keeps a selection touching the run's edge from leaving an empty
  // `<c></c>` behind.
  const pair = enclosingColorPair(doc, sel.from, sel.to, kind);
  if (pair) {
    const origOpen = doc.sliceString(pair.open.from, pair.open.to);
    const leftEmpty = sel.from === pair.open.to;
    const rightEmpty = sel.to === pair.close.from;
    const changes: { from: number; to?: number; insert?: string }[] = [];
    let delta = 0;
    if (color === null) {
      if (leftEmpty) {
        changes.push({ from: pair.open.from, to: pair.open.to });
        delta = -(pair.open.to - pair.open.from);
      } else {
        changes.push({ from: sel.from, insert: close });
        delta = close.length;
      }
      if (rightEmpty) changes.push({ from: pair.close.from, to: pair.close.to });
      else changes.push({ from: sel.to, insert: origOpen });
    } else {
      const newOpen = open(color);
      if (leftEmpty) {
        changes.push({ from: pair.open.from, to: pair.open.to, insert: newOpen });
        delta = newOpen.length - (pair.open.to - pair.open.from);
      } else {
        changes.push({ from: sel.from, insert: close + newOpen });
        delta = close.length + newOpen.length;
      }
      if (!rightEmpty) changes.push({ from: sel.to, insert: close + origOpen });
    }
    view.dispatch({
      changes,
      selection: { anchor: sel.from + delta, head: sel.to + delta },
    });
    return;
  }
  if (color === null) return;

  // Markdown markers hugging the selection would end up wrapped around an
  // HTML element, which Live Preview cannot style. Convert them first.
  convertAdjacentMarkersToTags(view);
  const wrapSel = view.state.selection.main;
  const openTag = open(color);
  view.dispatch({
    changes: [
      { from: wrapSel.from, insert: openTag },
      { from: wrapSel.to, insert: close },
    ],
    selection: {
      anchor: wrapSel.from + openTag.length,
      head: wrapSel.to + openTag.length,
    },
  });
}

/* Across lines, a colour (or its removal) applies to every line's piece:
 * a span or mark never spans a block boundary (see formatAcrossLines). */
function applyTextColor(view: EditorView, color: string | null) {
  if (formatAcrossLines(view, null, (v) => applyTextColor(v, color))) return;
  applyTagColor(view, color, RE_SPAN_BEFORE, spanOpen, "</span>", "color");
}

function applyHighlightColor(view: EditorView, color: string | null) {
  if (formatAcrossLines(view, null, (v) => applyHighlightColor(v, color))) return;
  applyTagColor(view, color, RE_MARK_BEFORE, markOpen, "</mark>", "bg");
}

/** Remove any highlight from the selection: a coloured mark and the
 *  theme's own `==`, line by line across lines, as one change. */
function removeHighlight(view: EditorView) {
  if (formatAcrossLines(view, null, removeHighlight)) return;
  applyHighlightColor(view, null);
  if (getWrapState(view.state, "==") !== "none") toggleWrap(view, "==");
}

/** The theme's own highlight: `==` markers, unless the selection touches
 *  an HTML element (`==` cannot restyle one in Live Preview), where a mark
 *  with the theme's highlight colour keeps it in the HTML family. */
function applyDefaultHighlight(view: EditorView) {
  const across = formatAcrossLines(
    view,
    (s) => getWrapState(s, "==") !== "none",
    applyDefaultHighlight
  );
  if (across) return;
  if (selectionTouchesHtmlPair(view.state)) {
    applyHighlightColor(view, "var(--text-highlight-bg)");
  } else {
    toggleWrap(view, "==");
  }
}

/** Strip every inline format from the selection: markdown tokens,
 *  surrounding wrappers, and color span/mark tags. Inside a fenced code
 *  block only the plugin's HTML tags are removed — `*`, `` ` `` and the
 *  rest are literal code there, never formatting. */
/** Marker ranges of the plugin's HTML tag pairs that intersect
 * [selFrom, selTo] in one line's text (offsets line-local). A pair that
 * merely TOUCHES the selection loses both tags — never one orphaned half.
 * Comment anchors are content, not formatting, and stay untouched. */

  return { TEXT_COLORS, BG_COLORS, paletteChoice, currentColorCss,
    paletteForCss, findMathRanges, cachedMathRanges, withMathColorClass, currentInlineColor, applyTextColor,
    applyHighlightColor, removeHighlight, applyDefaultHighlight };
}
