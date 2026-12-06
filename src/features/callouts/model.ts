import { Text } from "@codemirror/state";

export interface CalloutHeader {
  /** Canonical lowercase type, aliases resolved ("error" → "danger"). */
  type: string;
  fold: "" | "+" | "-";
  /** Offsets of the type token inside the line ("|metadata" excluded). */
  typeFrom: number;
  typeTo: number;
  /** Offset just after "]", where the fold marker sits or would go. */
  foldAt: number;
  /** The whitespace-separated tokens after "|" ("[!nf-col|30 nf-red]" →
   *  ["30", "nf-red"]): column widths, the plugin's colour, anything else
   *  a header carries. Empty when there is no "|". */
  metadata: string[];
}
export type CalloutPalette = "gray" | "red" | "orange" | "yellow" | "green" | "cyan" | "blue" | "purple" | "pink";
export type CalloutModelHost = Record<string, any>;
export interface CalloutEditPlan { from: number; to: number; insert: string; cursor: number }

export function createCalloutModel(host: CalloutModelHost) {
  const {
    quoteDepth, quoteMarkerPrefix, quoteBackspacePlan, RE_LEADING_WS,
    PALETTE_COLORS, paletteTextColor, scanFences, fenceAt, dedentLines,
    RE_BLANK, RE_QUOTE_ONLY,
  } = host;

const CALLOUT_TYPES: { type: string; label: string; icon: string }[] = [
  { type: "note", label: "Note", icon: "pencil" },
  { type: "abstract", label: "Abstract", icon: "clipboard-list" },
  { type: "tl;dr", label: "TL;DR", icon: "clipboard-list" },
  { type: "info", label: "Info", icon: "info" },
  { type: "todo", label: "To-do", icon: "check-circle-2" },
  { type: "tip", label: "Tip", icon: "flame" },
  { type: "success", label: "Success", icon: "check" },
  { type: "question", label: "Question", icon: "help-circle" },
  { type: "warning", label: "Warning", icon: "alert-triangle" },
  { type: "failure", label: "Failure", icon: "x" },
  { type: "danger", label: "Danger", icon: "zap" },
  { type: "bug", label: "Bug", icon: "bug" },
  { type: "example", label: "Example", icon: "list" },
  { type: "quote", label: "Quote", icon: "quote" },
];

const CALLOUT_ALIASES: Record<string, string> = {
  summary: "abstract",
  tldr: "abstract",
  hint: "tip",
  important: "tip",
  check: "success",
  done: "success",
  help: "question",
  faq: "question",
  caution: "warning",
  attention: "warning",
  fail: "failure",
  missing: "failure",
  error: "danger",
  cite: "quote",
};



const RE_CALLOUT_HEAD = /^(\s*(?:>[ \t]*)+\[!)([^\]|\r\n]+)([^\]\r\n]*\])([+-]?)/;

/** Parse "> [!type]±" at the start of a line, or null. */
function parseCalloutHeader(text: string): CalloutHeader | null {
  const m = text.match(RE_CALLOUT_HEAD);
  if (!m) return null;
  const raw = m[2].trim().toLowerCase();
  return {
    type: CALLOUT_ALIASES[raw] ?? raw,
    fold: m[4] as "" | "+" | "-",
    typeFrom: m[1].length,
    typeTo: m[1].length + m[2].length,
    foldAt: m[1].length + m[2].length + m[3].length,
    metadata: m[3].startsWith("|")
      ? m[3].slice(1, -1).trim().split(/\s+/).filter(Boolean)
      : [],
  };
}

/**
 * Whether row `lineNo` begins a blockquote: the row above sits at a
 * shallower quote depth (or there is none). Obsidian reads a Callout off a
 * blockquote's FIRST row only, so in "> quote\n> [!warning] x" the second
 * row is quote text that happens to start with brackets. The same rule as
 * findFoldTargets (src/features/toggle-fold-all.ts).
 */
function opensQuote(doc: Text, lineNo: number): boolean {
  return (
    lineNo <= 1 ||
    quoteDepth(doc.line(lineNo - 1).text) < quoteDepth(doc.line(lineNo).text)
  );
}

/** Row `lineNo`'s Callout header, or null — also for a "[!type]" row in the
 *  middle of a quote, which Obsidian draws as text (see `opensQuote`). */
function calloutHeaderAt(doc: Text, lineNo: number): CalloutHeader | null {
  const header = parseCalloutHeader(doc.line(lineNo).text);
  return header && opensQuote(doc, lineNo) ? header : null;
}

/** The header line with one metadata token replaced, added or removed —
 * the token `matches` picks (at its old place, else appended), the others
 * kept — or null when the line is no Callout header. */
function withCalloutMetaToken(
  text: string,
  matches: (token: string) => boolean,
  value: string | null
): string | null {
  const header = parseCalloutHeader(text);
  if (!header) return null;
  const tokens = header.metadata.slice();
  const index = tokens.findIndex(matches);
  if (value == null) {
    if (index >= 0) tokens.splice(index, 1);
  } else if (index >= 0) {
    tokens[index] = value;
  } else {
    tokens.push(value);
  }
  const meta = tokens.length > 0 ? `|${tokens.join(" ")}` : "";
  return text.slice(0, header.typeTo) + meta + text.slice(header.foldAt - 1);
}

/** Set (or with null, remove) the metadata token that starts with `prefix`
 * — "nf-" for the Callout colour — keeping every other token, such as a
 * column width. Null when the line is no Callout header. */
function setCalloutMetaToken(
  text: string,
  prefix: string,
  value: string | null
): string | null {
  return withCalloutMetaToken(text, (token) => token.startsWith(prefix), value);
}

/** The palette colour a header's metadata names ("nf-red" → "red"), if any. */
function calloutMetaColor(metadata: readonly string[]): CalloutPalette | null {
  for (const token of metadata) {
    if (!token.startsWith("nf-")) continue;
    const name = token.slice(3);
    if ((PALETTE_COLORS as readonly string[]).includes(name)) return name as CalloutPalette;
  }
  return null;
}

/** The palette hue of a plugin colour triplet variable ("--nf-red-rgb" →
 * "red"), or null for anything else (the theme's Callout variables). */
function paletteTripletHue(colorVar: string): string | null {
  const match = /^--nf-([a-z]+)-rgb$/.exec(colorVar);
  return match ? match[1] : null;
}

/** The ink behind a Callout block's colour variable — what its title,
 * border and rules are drawn in. A plugin palette colour ("--nf-red-rgb")
 * is the hue's ink token, `var(--nf-red, #b5554d)`: a note palette
 * re-inks it, and under Classic the ink equals the triplet, so nothing
 * changes. The theme's own Callout variables are complete colours. */
function calloutColorValue(colorVar: string): string {
  const hue = paletteTripletHue(colorVar);
  return hue ? paletteTextColor(hue) : `var(${colorVar})`;
}

/** The fill source of a Callout block under edit (`--nf-co-surface`),
 * matching what the rendered Callout mixes its wash from: a palette colour
 * fills from its triplet, a theme type from the palette's wash source for
 * that type (`--nf-co-wash-<suffix>`, defined only under a note palette)
 * and otherwise from the theme colour itself. Under Classic every value
 * equals the ink, so the edit rows paint exactly as before. */
function calloutSurfaceValue(colorVar: string): string {
  if (paletteTripletHue(colorVar)) return `rgb(var(${colorVar}))`;
  const theme = /^--callout-([a-z0-9-]+)$/.exec(colorVar);
  if (theme) return `var(--nf-co-wash-${theme[1]}, var(${colorVar}))`;
  return calloutColorValue(colorVar);
}

/** The source token represented by the visual Callout lead while editing.
 * Keep this boundary shared by the decoration, keyboard protection and the
 * click activator: one character of disagreement would either expose source
 * or leave an invisible character that Backspace can corrupt. */
/** The title Obsidian itself renders for a Callout that has none of its
 * own: the type name with its first letter capitalized, in English — the
 * app does not translate it. The edit row stands in for that rendered
 * header, so it shows the very same word. A translated placeholder used to
 * live here, and the title visibly changed ("Tip" → "提示") the moment the
 * caret entered the row, which reads as an edit the user did not make. */
function defaultCalloutTitle(type: string): string {
  const name = type.trim();
  if (name.toLowerCase() === "tl;dr") return "TL;DR";
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : "";
}

function calloutHeaderVisualRange(
  text: string
): { from: number; to: number } | null {
  const header = parseCalloutHeader(text);
  if (!header) return null;
  const from = text.match(RE_LEADING_WS)?.[0].length ?? 0;
  let to = header.foldAt + (header.fold === "" ? 0 : 1);
  if (text[to] === " " || text[to] === "\t") to++;
  return { from, to };
}

/** A stable source caret used only to open a rendered Callout before the
 * original pointer coordinates are mapped onto its editable rows. */
function calloutActivationCursor(
  doc: Text,
  startLine: number,
  endLine: number
): { anchor: number; assoc: -1 | 1 } {
  if (endLine > startLine) {
    const body = doc.line(Math.min(doc.lines, startLine + 1));
    return {
      anchor: Math.min(body.to, body.from + (quoteMarkerPrefix(body.text)?.length ?? 0)),
      assoc: 1,
    };
  }

  const line = doc.line(startLine);
  const visual = calloutHeaderVisualRange(line.text);
  if (!visual) return { anchor: line.from, assoc: 1 };
  const titleStart = Math.min(line.to, line.from + visual.to);
  // A real title gives CodeMirror an unambiguous position inside ordinary
  // text. A title-less header has no such character, so stay on the right
  // side of the atomic visual token instead of falling back inside `[!type]`.
  return {
    anchor: titleStart < line.to ? titleStart + 1 : titleStart,
    assoc: 1,
  };
}

/** Map a rendered text node back to the same text in a Callout's Markdown.
 *
 * A rendered Callout can radically change height when it opens (tables and
 * lists are the common cases), so a clientY captured from the widget is not a
 * stable source coordinate. Text is stable. The DOM caret gives us one text
 * node plus its UTF-16 offset; find that exact fragment in the Callout source
 * and use the rendered row's approximate source position only to disambiguate
 * repeated text.
 *
 * Header tokens are deliberately excluded. A default rendered title such as
 * "Note" must never resolve into the hidden `[!note]` source and leave the
 * next keystroke editing structure instead of prose. */
function calloutSourceTextAnchor(
  doc: Text,
  startLine: number,
  endLine: number,
  fragment: string,
  fragmentOffset: number,
  expectedPos: number
): number | null {
  if (!fragment || !fragment.trim()) return null;
  const first = Math.max(1, Math.min(doc.lines, startLine));
  const last = Math.max(first, Math.min(doc.lines, endLine));
  const from = doc.line(first).from;
  const to = doc.line(last).to;
  const source = doc.sliceString(from, to);
  const offset = Math.max(0, Math.min(fragment.length, fragmentOffset));
  const expected = Number.isFinite(expectedPos)
    ? Math.max(from, Math.min(to, expectedPos))
    : from + Math.floor((to - from) / 2);

  const hiddenHeaders: Array<{ from: number; to: number }> = [];
  for (let n = first; n <= last; n++) {
    const line = doc.line(n);
    const visual = calloutHeaderVisualRange(line.text);
    if (!visual || !opensQuote(doc, n)) continue;
    hiddenHeaders.push({
      from: line.from + visual.from,
      to: line.from + visual.to,
    });
  }

  let best: { pos: number; distance: number } | null = null;
  for (let at = source.indexOf(fragment); at >= 0; at = source.indexOf(fragment, at + 1)) {
    const occurrenceFrom = from + at;
    const occurrenceTo = occurrenceFrom + fragment.length;
    if (
      hiddenHeaders.some(
        (hidden) => occurrenceFrom < hidden.to && occurrenceTo > hidden.from
      )
    ) {
      continue;
    }
    const pos = occurrenceFrom + offset;
    const distance = Math.abs(pos - expected);
    if (!best || distance < best.distance || (distance === best.distance && pos < best.pos)) {
      best = { pos, distance };
    }
  }
  return best?.pos ?? null;
}

/** Protect the hidden `> [!type] ` prefix and give Home a visible meaning.
 * Backspace at the actual title start deliberately keeps the existing
 * first-row behavior: it unwraps the whole Callout rather than deleting one
 * invisible token character. */
function calloutHeaderKeyPlan(
  doc: Text,
  pos: number,
  key: "Home" | "Backspace" | "Delete"
): CalloutEditPlan | null {
  const line = doc.lineAt(pos);
  const visual = calloutHeaderVisualRange(line.text);
  // A mid-quote "[!type]" row shows its token as text: ordinary keys there.
  if (!visual || !opensQuote(doc, line.number)) return null;
  const titleStart = line.from + visual.to;

  if (key === "Home") {
    return {
      from: pos,
      to: pos,
      insert: "",
      cursor: titleStart,
    };
  }
  if (key === "Backspace") {
    // Every position from the row start up to the title is drawn in the
    // SAME place — the header token sits behind a widget — so the key has
    // to mean one thing across all of them. It used to mean "move to the
    // title start" below the title and "unwrap the Callout" exactly at it,
    // and since the caret shows no difference between those two spots, the
    // first press read as a dead key: nothing moved, nothing changed, and
    // only a second press did the thing that was asked for.
    if (pos <= titleStart) {
      const prefix = quoteMarkerPrefix(line.text);
      if (prefix) {
        return quoteBackspacePlan(doc, line.from + prefix.length);
      }
      return { from: pos, to: pos, insert: "", cursor: titleStart };
    }
    return null;
  }

  if (pos < titleStart || (pos === titleStart && titleStart === line.to)) {
    return {
      from: pos,
      to: pos,
      insert: "",
      cursor: titleStart,
    };
  }
  return null;
}

/** The header line with its type token replaced ("|metadata" preserved). */
function setCalloutType(text: string, type: string): string | null {
  const header = parseCalloutHeader(text);
  if (!header) return null;
  return text.slice(0, header.typeFrom) + type + text.slice(header.typeTo);
}

/** Add a "-" fold marker after "[!type]", or remove the existing one. */
function toggleCalloutFold(text: string): string | null {
  const header = parseCalloutHeader(text);
  if (!header) return null;
  return header.fold
    ? text.slice(0, header.foldAt) + text.slice(header.foldAt + 1)
    : text.slice(0, header.foldAt) + "-" + text.slice(header.foldAt);
}

/** Promote a plain quote's first line to a Callout header. */
function quoteToCallout(text: string, type: string): string | null {
  const prefix = quoteMarkerPrefix(text);
  if (prefix == null || parseCalloutHeader(text)) return null;
  return text.slice(0, prefix.length) + `[!${type}] ` + text.slice(prefix.length);
}

/** Strip "[!type]±" (and one following space) from a Callout header. */
function calloutToQuote(text: string): string | null {
  const m = text.match(RE_CALLOUT_HEAD);
  if (!m) return null;
  const start = m[1].length - 2; // the "[!"
  let end = m[1].length + m[2].length + m[3].length + m[4].length;
  if (text[end] === " ") end++;
  return text.slice(0, start) + text.slice(end);
}

/* ------------------------------------------------------------------ */
/* Toggle (Notion-style foldable block)                                */
/*                                                                     */
/* A "[!nf-toggle]" Callout whose fold marker carries the open state:   */
/* "-" collapsed, "+" expanded. Obsidian folds it natively and writes   */
/* the marker back into the note, so — unlike Obsidian's list folding,  */
/* which lives in workspace state — the state travels with the file,    */
/* the way Notion's does. Any other Markdown reader sees a blockquote.  */
/* ------------------------------------------------------------------ */

const TOGGLE_TYPE = "nf-toggle";

const RE_TOGGLE_HEAD = new RegExp(
  `^(\\s*(?:>[ \\t]*)+)\\[!${TOGGLE_TYPE}\\]([+-]?)[ \\t]?`,
  "i"
);

/** Parse a toggle header line, or null. `collapsed` follows the fold
 * marker; a toggle written without one is treated as open. */
function parseToggleHeader(text: string): {
  prefix: string;
  collapsed: boolean;
  title: string;
  /** Offsets of the "[!nf-toggle]±" token, one trailing space included. */
  tokenFrom: number;
  tokenTo: number;
} | null {
  const m = text.match(RE_TOGGLE_HEAD);
  if (!m) return null;
  return {
    prefix: m[1],
    collapsed: m[2] === "-",
    title: text.slice(m[0].length),
    tokenFrom: m[1].length,
    tokenTo: m[0].length,
  };
}

/** Toggle headers in a rendered section, in the same order as its DOM. */
function toggleHeadersInSection(text: string, first: number, last: number): NonNullable<ReturnType<typeof parseToggleHeader>>[] {
  const lines = text.split(/\r\n?|\n/);
  const fences = scanFences(Text.of(lines));
  return lines.slice(first, last + 1)
    .map((line, i) => fenceAt(fences, first + i + 1) ? null : parseToggleHeader(line))
    .filter((header): header is NonNullable<typeof header> => !!header);
}

/** The header line with its fold marker set. Returns null off a toggle. */
function setToggleCollapsed(text: string, collapsed: boolean): string | null {
  const m = text.match(RE_TOGGLE_HEAD);
  if (!m) return null;
  const head = `${m[1]}[!${TOGGLE_TYPE}]${collapsed ? "-" : "+"} `;
  return head + text.slice(m[0].length);
}

/**
 * A click on an empty toggle's "click to add content" hint: open the toggle
 * (a fold-less or closed header gets "+") and put the caret on a body row —
 * the one already there, or a new one carrying the header's own markers.
 * The title is never edited. Changes are in `doc` positions; `anchor` is in
 * the document after them. Null off a toggle header.
 */
function emptyToggleBodyPlan(
  doc: Text,
  headerLine: number
): { changes: { from: number; to: number; insert: string }[]; anchor: number } | null {
  if (headerLine < 1 || headerLine > doc.lines) return null;
  const line = doc.line(headerLine);
  const header = parseToggleHeader(line.text);
  if (!header) return null;
  const changes: { from: number; to: number; insert: string }[] = [];
  const marker = line.text.slice(header.tokenFrom, header.tokenTo).match(/\]([+-]?)/)?.[1];
  let headerText = line.text;
  if (marker !== "+") {
    headerText = setToggleCollapsed(line.text, false) ?? line.text;
    if (headerText !== line.text) {
      changes.push({ from: line.from, to: line.to, insert: headerText });
    }
  }
  const delta = headerText.length - line.text.length;
  const bodyPrefix = /[ \t]$/.test(header.prefix) ? header.prefix : header.prefix + " ";
  const depth = quoteDepth(line.text);
  if (headerLine < doc.lines) {
    const next = doc.line(headerLine + 1);
    if (quoteDepth(next.text) >= depth && depth > 0) {
      // A row of this toggle already waits: a bare ">" becomes the full
      // prefix so the first character typed is body text, not a marker.
      if (RE_QUOTE_ONLY.test(next.text) && quoteDepth(next.text) === depth && next.text !== bodyPrefix) {
        changes.push({ from: next.from, to: next.to, insert: bodyPrefix });
        return { changes, anchor: next.from + delta + bodyPrefix.length };
      }
      return { changes, anchor: next.to + delta };
    }
  }
  changes.push({ from: line.to, to: line.to, insert: "\n" + bodyPrefix });
  return { changes, anchor: line.from + headerText.length + 1 + bodyPrefix.length };
}

/** Plain title text for a line being turned into a toggle: one block's
 * worth of leading Markdown (quote markers, list marker, heading hashes,
 * task box) is scaffolding for the OLD block, not part of the title. */
function toggleTitleFromLine(text: string): string {
  return text
    .replace(/^\s*(?:>[ \t]*)*/, "")
    .replace(/^(?:#{1,6}[ \t]+|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[.\][ \t]+)?)/, "")
    .trim();
}

/** Fresh toggle scaffold for the slash menu ("‸" marks the caret). New
 * toggles open, so the empty body line the caret can fall into is
 * visible — a collapsed empty toggle looks broken. */
function buildToggleTemplate(): string {
  return `> [!${TOGGLE_TYPE}]+ ‸\n> `;
}

/** `lines` folded into a toggle: the first line becomes the title, the
 * rest becomes the content (an empty body line when there is no rest). */
function buildToggleWrap(lines: string[]): string[] {
  const body = dedentLines(lines.slice(1)).filter(
    (line: string, i: number, all: string[]) => !(RE_BLANK.test(line) && i === all.length - 1)
  );
  return [
    `> [!${TOGGLE_TYPE}]+ ${toggleTitleFromLine(lines[0] ?? "")}`,
    ...(body.length
      ? body.map((line: string) => (RE_BLANK.test(line) ? ">" : "> " + line))
      : ["> "]),
  ];
}


  return {
    CALLOUT_ALIASES,
    withCalloutMetaToken,
    CALLOUT_TYPES,
    parseCalloutHeader,
    opensQuote,
    calloutHeaderAt,
    setCalloutMetaToken,
    calloutMetaColor,
    calloutColorValue,
    calloutSurfaceValue,
    defaultCalloutTitle,
    calloutHeaderVisualRange,
    calloutActivationCursor,
    calloutSourceTextAnchor,
    calloutHeaderKeyPlan,
    setCalloutType,
    toggleCalloutFold,
    quoteToCallout,
    calloutToQuote,
    TOGGLE_TYPE,
    parseToggleHeader,
    toggleHeadersInSection,
    setToggleCollapsed,
    emptyToggleBodyPlan,
    toggleTitleFromLine,
    buildToggleTemplate,
    buildToggleWrap,
  };
}
