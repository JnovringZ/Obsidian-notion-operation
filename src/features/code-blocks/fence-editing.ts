import { EditorState, Text, type TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { FenceRange, QuoteKeyPlan } from "../columns/types";

interface IndentUnit { width: number; useTab: boolean }
type OperationLikePlugin = any;

export function createFenceEditingTools(deps: Record<string, any>) {
  const { cachedFences, fenceAt, RE_BLANK, RE_QUOTE_ONLY, RE_HR, RE_HEADING,
    indentWidth, indentCharsForColumns, indentPrefix, DEFAULT_INDENT_UNIT,
    quoteMarkerPrefix, quotePrefixParts, splitQuoteMarkers, quoteDepth,
    codeCaptionMeta, parseBlockCaption, isImageBlockLine, isTableRow,
    fenceLineParts, findColorTagPairs, isLivePreviewEditor, fenceBodyRange,
    toggleWrap, enclosingTagPairInDoc, rangeTouchesPairs, cachedColorTagPairs,
    vaultIndentUnit, createCodeBlockKeymap, RE_LIST_MARKER, fenceRowTextStart,
  } = deps;
function soloCaret(view: EditorView): number | null {
  if (view.composing) return null;
  const sel = view.state.selection;
  if (sel.ranges.length !== 1 || !sel.main.empty) return null;
  return sel.main.head;
}

/** Apply a key plan as one editor transaction; false lets the key fall
 * through to the next handler. */
function applyKeyPlan(
  view: EditorView,
  plan: QuoteKeyPlan | null,
  userEvent: string
): boolean {
  if (!plan) return false;
  view.dispatch({
    changes: { from: plan.from, to: plan.to, insert: plan.insert },
    selection: { anchor: plan.cursor },
    scrollIntoView: true,
    userEvent,
  });
  return true;
}

const RE_LEADING_WS = /^[ \t]*/;

/** Prefix to repeat when splitting a code body row. In a quote this keeps
 * the structural `>` markers and any code indentation after them. */
function fenceLinePrefix(text: string, fence: FenceRange): string {
  if (fence.quoteDepth === 0) return text.match(RE_LEADING_WS)?.[0] ?? "";
  const quoted = quotePrefixParts(text);
  if (!quoted) return fence.bodyPrefix;
  const restWs = text.slice(quoted.length).match(RE_LEADING_WS)?.[0] ?? "";
  return text.slice(0, quoted.length) + restWs;
}

/** The container's prefix ends before the code's own indentation. Use the
 * fence's quote depth so a literal `>` in code is never a container marker. */
function fenceContainerLength(text: string, fence: FenceRange): number {
  const body = splitQuoteMarkers(fence.bodyPrefix, fence.quoteDepth);
  const row = splitQuoteMarkers(text, fence.quoteDepth);
  return row.prefix.length + indentCharsForColumns(row.rest, indentWidth(body.rest));
}

/** Tab edits only code body rows. A selection ending at the next line's
 * start excludes that line, even when it is the closing fence. */
function fenceIndentTransaction(
  state: EditorState,
  direction: -1 | 1,
  unit: IndentUnit = DEFAULT_INDENT_UNIT
): TransactionSpec | null {
  if (state.readOnly || state.selection.ranges.length !== 1) return null;
  const { doc } = state;
  const sel = state.selection.main;
  const first = doc.lineAt(sel.from);
  let last = doc.lineAt(sel.empty ? sel.to : Math.max(sel.from, sel.to - 1));
  const fence = fenceAt(cachedFences(doc), first.number);
  // Live Preview moves a selection ending at a hidden closing fence to
  // the end of its list/quote prefix. That prefix still belongs to the
  // boundary, not to the selected code body.
  if (fence?.closed && first.number < fence.endLine && !sel.empty && last.number === fence.endLine &&
      sel.to <= last.from + fenceContainerLength(last.text, fence)) {
    last = doc.line(last.number - 1);
  }
  if (!fence || first.number <= fence.startLine ||
      last.number > fence.endLine - (fence.closed ? 1 : 0)) return null;
  const width = Math.max(1, unit.width);
  const edits: { from: number; to: number; insert: string }[] = [];
  if (sel.empty && direction === 1) {
    const start = first.from + fenceContainerLength(first.text, fence);
    if (sel.head < start) return null;
    const before = doc.sliceString(start, sel.head);
    const columns = /^[ \t]*$/.test(before) ? indentWidth(before) : 0;
    const insert = indentPrefix(width - columns % width, unit);
    return {
      changes: { from: sel.head, insert },
      selection: { anchor: sel.head + insert.length },
      scrollIntoView: true,
      userEvent: "input.indent",
    };
  }
  for (let n = first.number; n <= last.number; n++) {
    const line = doc.line(n);
    const container = fenceContainerLength(line.text, fence);
    const ws = line.text.slice(container).match(RE_LEADING_WS)?.[0] ?? "";
    const from = line.from + container;
    if (direction === 1) {
      edits.push({ from, to: from, insert: indentPrefix(width, unit) });
    } else if (ws.length) {
      const columns = indentWidth(ws);
      const target = Math.max(0, Math.floor((columns - 1) / width) * width);
      edits.push({ from, to: from + ws.length, insert: indentPrefix(target, unit) });
    }
  }
  const changes = state.changes(edits);
  return {
    changes,
    selection: state.selection.map(changes),
    scrollIntoView: true,
    userEvent: direction === 1 ? "input.indent" : "delete.dedent",
  };
}

type FenceIndentLanguage = "python" | "brace";
type FenceLexMode =
  | "code"
  | "lineComment"
  | "blockComment"
  | "single"
  | "double"
  | "template"
  | "tripleSingle"
  | "tripleDouble"
  | "regex";

interface FenceLexState {
  mode: FenceLexMode;
  escaped: boolean;
  regexClass: boolean;
}

const PYTHON_FENCE_LANGUAGES = new Set(["py", "python", "python3"]);
const BRACE_FENCE_LANGUAGES = new Set([
  "js",
  "javascript",
  "jsx",
  "mjs",
  "cjs",
  "ts",
  "typescript",
  "tsx",
  "json",
  "jsonc",
  "json5",
  "css",
  "scss",
  "less",
]);

/** Only explicit, familiar language tags opt into semantic indentation.
 * Unknown fences retain the exact old keep-indent behavior. */
function fenceIndentLanguage(
  doc: Text,
  fence: FenceRange
): FenceIndentLanguage | null {
  const parts = fenceLineParts(doc.line(fence.startLine).text);
  let tag = parts?.info.trim().split(/\s+/, 1)[0]?.toLowerCase() ?? "";
  tag = tag.replace(/^language-/, "").replace(/^\{\./, "").replace(/\}$/, "");
  if (PYTHON_FENCE_LANGUAGES.has(tag)) return "python";
  return BRACE_FENCE_LANGUAGES.has(tag) ? "brace" : null;
}

/** Concealed Notion Operation formatting tags are presentation, not code. Keep
 * their source offsets but blank their characters before lexical analysis. */
function maskFenceFormattingTags(text: string): string {
  const masked = text.split("");
  for (const pair of findColorTagPairs(text)) {
    for (const range of [pair.open, pair.close]) {
      for (let i = range.from; i < range.to; i++) masked[i] = " ";
    }
  }
  return masked.join("");
}

function slashStartsRegex(code: string): boolean {
  const before = code.trimEnd();
  if (!before) return true;
  const last = before[before.length - 1];
  if ("([{:;,=!?&|+-*%^~<>".includes(last)) return true;
  const word = /([A-Za-z_$][\w$]*)$/.exec(before)?.[1];
  return !!word && /^(?:return|throw|case|delete|typeof|void|new|yield|await|else|do)$/.test(word);
}

/** A deliberately small lexer: it only distinguishes code from strings and
 * comments, which is enough to make bracket/colon rules safe without
 * bundling every fenced language grammar. */
function scanFenceCode(
  text: string,
  language: FenceIndentLanguage,
  incoming: FenceLexState
): { code: string; state: FenceLexState } {
  const state = { ...incoming };
  const chars = text.split("");
  const blank = (from: number, count = 1) => {
    for (let i = from; i < Math.min(chars.length, from + count); i++) chars[i] = " ";
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1] ?? "";
    if (state.mode === "lineComment") {
      blank(i, text.length - i);
      break;
    }
    if (state.mode === "blockComment") {
      if (ch === "*" && next === "/") {
        blank(i, 2);
        i++;
        state.mode = "code";
      } else blank(i);
      continue;
    }
    if (state.mode === "tripleSingle" || state.mode === "tripleDouble") {
      const delimiter = state.mode === "tripleSingle" ? "'''" : '\"\"\"';
      if (text.startsWith(delimiter, i)) {
        blank(i, 3);
        i += 2;
        state.mode = "code";
        state.escaped = false;
      } else blank(i);
      continue;
    }
    if (
      state.mode === "single" ||
      state.mode === "double" ||
      state.mode === "template"
    ) {
      const delimiter = state.mode === "single" ? "'" : state.mode === "double" ? '\"' : "`";
      blank(i);
      if (state.escaped) state.escaped = false;
      else if (ch === "\\") state.escaped = true;
      else if (ch === delimiter) state.mode = "code";
      continue;
    }
    if (state.mode === "regex") {
      blank(i);
      if (state.escaped) state.escaped = false;
      else if (ch === "\\") state.escaped = true;
      else if (ch === "[" && !state.regexClass) state.regexClass = true;
      else if (ch === "]" && state.regexClass) state.regexClass = false;
      else if (ch === "/" && !state.regexClass) state.mode = "code";
      continue;
    }

    if (language === "python" && text.startsWith("'''", i)) {
      blank(i, 3);
      i += 2;
      state.mode = "tripleSingle";
      continue;
    }
    if (language === "python" && text.startsWith('\"\"\"', i)) {
      blank(i, 3);
      i += 2;
      state.mode = "tripleDouble";
      continue;
    }
    if (ch === "'" || ch === '\"' || (language === "brace" && ch === "`")) {
      blank(i);
      state.mode = ch === "'" ? "single" : ch === '\"' ? "double" : "template";
      state.escaped = false;
      continue;
    }
    if (language === "python" && ch === "#") {
      blank(i, text.length - i);
      state.mode = "lineComment";
      break;
    }
    if (language === "brace" && ch === "/" && next === "/") {
      blank(i, text.length - i);
      state.mode = "lineComment";
      break;
    }
    if (language === "brace" && ch === "/" && next === "*") {
      blank(i, 2);
      i++;
      state.mode = "blockComment";
      continue;
    }
    if (language === "brace" && ch === "/" && slashStartsRegex(chars.slice(0, i).join(""))) {
      blank(i);
      state.mode = "regex";
      state.escaped = false;
      state.regexClass = false;
    }
  }
  return { code: chars.join(""), state };
}

function finishFenceLexLine(state: FenceLexState): FenceLexState {
  // These constructs cannot legally cross a physical line without special
  // syntax. Recover on the next row instead of letting one half-typed quote
  // disable smart indentation for the remainder of the fence.
  if (
    state.mode === "lineComment" ||
    state.mode === "single" ||
    state.mode === "double" ||
    state.mode === "regex"
  ) {
    return { mode: "code", escaped: false, regexClass: false };
  }
  return { ...state, escaped: false };
}

function fenceLexStateBeforeLine(
  doc: Text,
  fence: FenceRange,
  lineNo: number,
  language: FenceIndentLanguage
): FenceLexState {
  let state: FenceLexState = { mode: "code", escaped: false, regexClass: false };
  for (let n = fence.startLine + 1; n < lineNo; n++) {
    const text = doc.line(n).text;
    const prefix = fenceLinePrefix(text, fence);
    state = finishFenceLexLine(
      scanFenceCode(maskFenceFormattingTags(text.slice(prefix.length)), language, state).state
    );
  }
  return state;
}

const MATCHING_DELIMITER: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

function openDelimiterStack(code: string): string[] | null {
  const stack: string[] = [];
  for (const ch of code) {
    if (MATCHING_DELIMITER[ch]) stack.push(ch);
    else if (ch === ")" || ch === "]" || ch === "}") {
      const open = stack.pop();
      if (!open || MATCHING_DELIMITER[open] !== ch) return null;
    }
  }
  return stack;
}

function pythonBlockHeader(code: string): boolean {
  const text = code.trim();
  if (!text.endsWith(":")) return false;
  const beforeColon = text.slice(0, -1);
  if ((openDelimiterStack(beforeColon) ?? ["mismatch"]).length !== 0) return false;
  if (/^(?:try|else|finally)\s*:$/.test(text)) return true;
  return /^(?:(?:async\s+)?(?:def|for|with)\b|(?:if|elif|while|class|match|case)\b|except(?:\*|\b))[\s\S]*:$/.test(text);
}

/**
 * Enter inside a fenced code block. Body lines continue their own leading
 * indentation — essential for blocks nested in (deep) lists, where every
 * code line must keep the list's content column. Known Python/brace-language
 * fences add one vault indent after an unclosed delimiter (or a Python block
 * header), and split an existing matching pair into an indented blank row
 * plus an aligned closer. Enter at the end of an unclosed opener also writes
 * the closing fence, so a freshly typed ``` stops swallowing the rest of the
 * note.
 */
function fenceEnterPlan(
  doc: Text,
  pos: number,
  fences: FenceRange[] = cachedFences(doc),
  unit: IndentUnit = DEFAULT_INDENT_UNIT
): QuoteKeyPlan | null {
  const line = doc.lineAt(pos);
  const fence = fenceAt(fences, line.number);
  if (!fence) return null;
  const bodyWs = fence.bodyPrefix;
  if (line.number === fence.startLine) {
    // Only a caret at the end of the opener gets smart handling; edits
    // inside the info string keep their default behavior.
    if (pos !== line.to) return null;
    const insert = fence.closed
      ? "\n" + bodyWs
      : "\n" + bodyWs + "\n" + bodyWs + fence.marker;
    return { from: pos, to: pos, insert, cursor: pos + 1 + bodyWs.length };
  }
  if (fence.closed && line.number === fence.endLine) return null;
  const ws = fenceLinePrefix(line.text, fence);
  // A caret inside the leading whitespace would double the indentation.
  if (pos < line.from + ws.length) return null;
  const language = fenceIndentLanguage(doc, fence);
  if (!language) {
    return { from: pos, to: pos, insert: "\n" + ws, cursor: pos + 1 + ws.length };
  }

  const content = maskFenceFormattingTags(line.text.slice(ws.length));
  const caretCh = pos - line.from - ws.length;
  const state = fenceLexStateBeforeLine(doc, fence, line.number, language);
  const before = scanFenceCode(content.slice(0, caretCh), language, state);
  const after = scanFenceCode(content.slice(caretCh), language, before.state);
  const significantBefore = before.code.trimEnd();
  const significantAfter = after.code.trimStart();
  const stack = openDelimiterStack(before.code);
  const last = significantBefore[significantBefore.length - 1] ?? "";
  const first = significantAfter[0] ?? "";
  const step = indentPrefix(Math.max(1, unit.width), unit);

  // The caret is immediately between a syntactically visible matching pair.
  // Write both rows now so the suffix closer aligns with the outer code, not
  // with the caret's new inner indentation.
  if (
    before.state.mode === "code" &&
    stack?.[stack.length - 1] === last &&
    MATCHING_DELIMITER[last] === first &&
    before.code.endsWith(last) &&
    after.code.startsWith(first)
  ) {
    const inner = ws + step;
    const insert = "\n" + inner + "\n" + ws;
    return { from: pos, to: pos, insert, cursor: pos + 1 + inner.length };
  }

  // A line comment after real code is safe to ignore (`if (x) { // why`).
  // Active strings, templates, regexes and block/triple comments are not:
  // delimiters and colons there remain literal, so preserve indentation.
  const codeContext =
    before.state.mode === "code" || before.state.mode === "lineComment";
  const smartIndent =
    codeContext &&
    ((stack != null && stack.length > 0) ||
      (language === "python" && pythonBlockHeader(before.code)));
  const nextWs = smartIndent ? ws + step : ws;
  return {
    from: pos,
    to: pos,
    insert: "\n" + nextWs,
    cursor: pos + 1 + nextWs.length,
  };
}

/**
 * Backspace with the caret at a code line's content start removes one
 * whole indent level (vault-unit aligned) instead of one character.
 *
 * With no indentation left to eat the key means "join this row onto the one
 * above", and inside a quote/Callout that has to be spelled out: the row's
 * "> " markers sit behind a widget, so CodeMirror's own Backspace would
 * chew through them one invisible character at a time — the first press
 * appearing to do nothing, the second dropping the row out of the Callout
 * and cutting the code block in half.
 */
function fenceBackspacePlan(
  doc: Text,
  pos: number,
  fences: FenceRange[] = cachedFences(doc),
  unit: IndentUnit = DEFAULT_INDENT_UNIT
): QuoteKeyPlan | null {
  const line = doc.lineAt(pos);
  const fence = fenceAt(fences, line.number);
  if (!fence) return null;
  if (
    line.number === fence.startLine ||
    (fence.closed && line.number === fence.endLine)
  )
    return null;
  const containerLength = fenceContainerLength(line.text, fence);
  const ws = line.text.slice(containerLength).match(RE_LEADING_WS)?.[0] ?? "";
  if (pos !== line.from + containerLength + ws.length) return null;
  if (ws.length === 0) {
    // Unindented top-level rows need only the default newline deletion,
    // except on the first body row where it would consume the opener.
    if (containerLength === 0 && line.number > fence.startLine + 1) return null;
    if (line.number > fence.startLine + 1) {
      const previous = doc.line(line.number - 1);
      return {
        from: previous.to,
        to: line.from + containerLength,
        insert: "",
        cursor: previous.to,
      };
    }
    // The row above is the block's own "```lang" opener, hidden behind the
    // code card's header. There is no code line to join onto, and merging
    // into that token would corrupt the fence's info string. An empty first
    // row still goes away —
    // the row below simply takes its place.
    const lastBodyLine = fence.closed ? fence.endLine - 1 : fence.endLine;
    if (line.text.length === containerLength && line.number < lastBodyLine) {
      const next = doc.line(line.number + 1);
      const nextContainer = fenceContainerLength(next.text, fence);
      return {
        from: line.from,
        to: next.from,
        insert: "",
        cursor: line.from + nextContainer,
      };
    }
    return { from: pos, to: pos, insert: "", cursor: pos };
  }
  const width = indentWidth(ws);
  const target =
    width % unit.width === 0
      ? width - unit.width
      : Math.floor(width / unit.width) * unit.width;
  const insert = indentPrefix(Math.max(0, target), unit);
  return {
    from: line.from + containerLength,
    to: line.from + containerLength + ws.length,
    insert,
    cursor: line.from + containerLength + insert.length,
  };
}

/**
 * Whether a list item row can follow a new paragraph row with no blank
 * row between them and still start its own item. One outside that
 * paragraph's column (a sibling of the item holding it) always does;
 * otherwise it must be able to interrupt a paragraph: a bullet with text,
 * or an ordered item numbered 1 (CommonMark).
 */
function listItemStandsApart(content: string, paragraphIndent: number): boolean {
  const m = content.match(RE_LIST_MARKER);
  if (!m) return false;
  if (indentWidth(m[1]) < paragraphIndent) return true;
  if (content.slice(m[0].length).trim() === "") return false;
  return /^[-*+]$/.test(m[2]) || Number.parseInt(m[2], 10) === 1;
}

/**
 * Mod+Shift+Enter inside a fenced code block leaves the block downward: the
 * caret lands on a line after the closing fence (which is written first
 * when missing), keeping the fence's own indentation so a block nested
 * in a list item stays inside that item.
 */
function fenceExitPlan(
  doc: Text,
  pos: number,
  fences: FenceRange[] = cachedFences(doc)
): QuoteKeyPlan | null {
  const line = doc.lineAt(pos);
  const fence = fenceAt(fences, line.number);
  if (!fence) return null;
  const bodyWs = fence.bodyPrefix;
  const metadataLine = codeCaptionMeta(doc, fence)?.lineNo;
  const blockEndLine = metadataLine ?? fence.endLine;
  if (fence.closed && blockEndLine < doc.lines) {
    // A blank line already waits below the block — just move there. Inside
    // a quote/Callout it only counts when it waits in the same container:
    // a bare blank row below the block is already OUTSIDE the Callout, and
    // landing there would leave the block rather than continue after it.
    const next = doc.line(blockEndLine + 1);
    const waiting =
      fence.quoteDepth > 0
        ? RE_QUOTE_ONLY.test(next.text) &&
          quoteDepth(next.text) === fence.quoteDepth
        : RE_BLANK.test(next.text);
    if (waiting) {
      return { from: next.to, to: next.to, insert: "", cursor: next.to };
    }
  }
  const last = doc.line(blockEndLine);
  let insert = "\n" + bodyWs;
  if (!fence.closed) {
    insert = "\n" + bodyWs + fence.marker + insert;
  } else if (blockEndLine < doc.lines) {
    // Content right below the block: a lone new row would merge into that
    // paragraph (lazily, inside a quote) the moment the writer types, so a
    // blank seam row keeps the two apart. In a quote the seam keeps its
    // markers, or it would split the container in two. A list item below
    // needs none — it starts its own block — and a blank row before it
    // would make the whole list loose.
    const next = doc.line(blockEndLine + 1).text;
    const nextContent = next.slice(quoteMarkerPrefix(next)?.length ?? 0);
    const bodyIndent = indentWidth(bodyWs.slice(quoteMarkerPrefix(bodyWs)?.length ?? 0));
    if (nextContent.trim() !== "" && !listItemStandsApart(nextContent, bodyIndent)) {
      const seam = fence.quoteDepth > 0 ? bodyWs.trimEnd() : "";
      return {
        from: last.to,
        to: last.to,
        insert: "\n" + bodyWs + "\n" + seam,
        cursor: last.to + 1 + bodyWs.length,
      };
    }
  }
  return {
    from: last.to,
    to: last.to,
    insert,
    cursor: last.to + insert.length,
  };
}

/**
 * ArrowDown (or End / ArrowRight on the closing fence) in a code block that
 * ends the note. Live Preview reveals the closing fence as the caret nears
 * it, and from there no key leads anywhere: typing turns the closer into a
 * new opener that swallows everything after it. The keys write the same
 * trailing paragraph a click below the note does. Null anywhere else — on
 * any row but the last body row or the closer, in an unclosed fence, or
 * when anything (other than the block's caption row) follows the block.
 */
function codeBlockDownPlan(
  doc: Text,
  pos: number,
  fences: FenceRange[] = cachedFences(doc)
): QuoteKeyPlan | null {
  const line = doc.lineAt(pos);
  const fence = fenceAt(fences, line.number);
  if (!fence || !fence.closed) return null;
  if (line.number <= fence.startLine) return null;
  if (line.number !== fence.endLine - 1 && line.number !== fence.endLine) return null;
  const blockEnd = codeCaptionMeta(doc, fence)?.lineNo ?? fence.endLine;
  if (blockEnd !== doc.lines) return null;
  return trailingParagraphPlan(doc, fences);
}

/**
 * ArrowUp (or ArrowLeft at the row's text start) in the first code row of
 * a code block that opens the note. The opener row is drawn as the
 * language chip and no caret rests in front of it (stepOverHiddenRows), so
 * with nothing above the block no key reached a position before the code,
 * and nothing could be written there. The keys open an empty paragraph
 * above the block instead, the mirror of codeBlockDownPlan. Null anywhere
 * else — any other row, ArrowLeft mid-row, or a block with no code rows.
 */
function codeBlockUpPlan(
  doc: Text,
  pos: number,
  fences: FenceRange[] = cachedFences(doc),
  key: "up" | "left" = "up"
): QuoteKeyPlan | null {
  const line = doc.lineAt(pos);
  if (line.number !== 2) return null;
  const fence = fenceAt(fences, 1);
  if (!fence || fence.startLine !== 1) return null;
  if (fence.closed && fence.endLine <= 2) return null;
  if (key === "left" && pos !== line.from + fenceRowTextStart(line.text, fence)) return null;
  return { from: 0, to: 0, insert: "\n", cursor: 0 };
}

/**
 * Where the caret goes when a code block folds. Every row of the block —
 * its opening fence included — disappears behind the fold chip, so a caret
 * left on one would sit in a row nobody can see and every keystroke would
 * vanish into folded code (or land in front of the caption HTML and break
 * the chip). It goes to the start of the row after the chip instead, which
 * is also the paragraph a writer reaches for once a block is out of the
 * way; a block that ends the note gets that row written for it, exactly as
 * a click below the note would.
 *
 * `blockEnd` is the block's last line — its caption row when it already has
 * one — numbered in `doc`, the document BEFORE the caption change lands.
 * `pos` is therefore a position the caller maps through that change; `null`
 * means the caret belongs at the very end of the note, after `append`.
 */
function codeFoldExitPlan(
  doc: Text,
  fence: FenceRange,
  blockEnd: number
): { pos: number | null; append: string | null } {
  if (blockEnd < doc.lines) {
    return { pos: doc.line(blockEnd + 1).from, append: null };
  }
  // Quote markers are deliberately dropped, matching trailingParagraphPlan:
  // a row after the block means "after the Callout", not one more line of it.
  const bodyPrefix = fence.quoteDepth > 0 ? "" : fence.bodyPrefix;
  return { pos: null, append: "\n" + bodyPrefix };
}

/**
 * A note whose last line belongs to a structural block has no place to put
 * the caret "after" that block: clicking the empty space below the document
 * lands at the end of the block's own last row. For a code block that row is
 * the closing fence — drawn as the card's 4px bottom edge — so the caret is
 * invisible and typing there silently turns the closer into a new opener,
 * swallowing the rest of the note. Notion answers the same click by adding a
 * paragraph, which is what this plan writes.
 *
 * Null when the note already ends somewhere a caret can simply go: a blank
 * line, ordinary prose, or a list item (all of which continue naturally).
 */
function trailingParagraphPlan(
  doc: Text,
  fences: FenceRange[] = cachedFences(doc)
): QuoteKeyPlan | null {
  const last = doc.line(doc.lines);
  if (RE_BLANK.test(last.text)) return null;
  const fence = fenceAt(fences, last.number);
  // Inside a list the block's own indentation keeps the new paragraph in the
  // item that contains it; quote markers are deliberately dropped, since a
  // click below the note means "after the Callout", not "one more line of it".
  let prefix: string | null = null;
  if (fence) prefix = fence.quoteDepth > 0 ? "" : fence.bodyPrefix;
  else if (
    isTableRow(last.text) ||
    quoteMarkerPrefix(last.text) != null ||
    parseBlockCaption(last.text) != null ||
    isImageBlockLine(last.text) ||
    RE_HEADING.test(last.text) ||
    RE_HR.test(last.text)
  ) prefix = "";
  if (prefix == null) return null;
  const insert = "\n" + prefix;
  return {
    from: last.to,
    to: last.to,
    insert,
    cursor: last.to + insert.length,
  };
}

/**
 * Clicks in the empty space under the last block. The handler runs only for
 * a click that is genuinely below every line — one on the document's own
 * rows keeps CodeMirror's native caret placement.
 */
function makeTrailingClickPlugin() {
  return EditorView.domEventHandlers({
    mousedown(event: MouseEvent, view: EditorView) {
      if (event.button !== 0 || event.detail > 1 || view.state.readOnly) {
        return false;
      }
      if (event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) {
        return false;
      }
      // Source mode shows the closing fence as ordinary text, so the caret
      // has somewhere visible to go and a click must not write anything.
      if (!isLivePreviewEditor(view)) return false;
      const target = event.target as Element | null;
      // Widgets (tables, embeds, rendered Callouts) own their own hit area
      // even where it extends past the last text row.
      if (target && target.closest(".cm-embed-block,.cm-table-widget")) {
        return false;
      }
      let bottom: number;
      try {
        bottom =
          view.lineBlockAt(view.state.doc.length).bottom + view.documentTop;
      } catch {
        return false;
      }
      if (event.clientY <= bottom) return false;
      const plan = trailingParagraphPlan(view.state.doc);
      if (!plan) return false;
      view.dispatch({
        changes: { from: plan.from, to: plan.to, insert: plan.insert },
        selection: { anchor: plan.cursor },
        scrollIntoView: true,
        userEvent: "input",
      });
      view.focus();
      event.preventDefault();
      return true;
    },
  });
}

function makeCodeBlockKeymap(plugin: OperationLikePlugin) {
  return createCodeBlockKeymap(plugin, {
    caret: (view: EditorView) => plugin.settings.codeBlockEditing ? soloCaret(view) : null,
    indentTransaction: (view: EditorView, direction: -1 | 1) =>
      plugin.settings.codeBlockEditing && !view.composing &&
      !view.dom.ownerDocument.querySelector(".suggestion-container, .cm-tooltip-autocomplete")
        ? fenceIndentTransaction(view.state, direction, vaultIndentUnit(plugin.app))
        : null,
    isFenceBody: (doc: Text, from: number, to: number) => fenceBodyRange(doc, from, to) != null,
    toggleWrap,
    isLivePreview: isLivePreviewEditor,
    fenceAtCaret: (doc: Text, pos: number) => {
      const fence = fenceAt(cachedFences(doc), doc.lineAt(pos).number);
      return fence ? { endLine: fence.endLine, closed: fence.closed } : null;
    },
    fences: cachedFences,
    indentUnit: () => vaultIndentUnit(plugin.app),
    enterPlan: (doc: Text, pos: number, fences: FenceRange[], unit: IndentUnit) =>
      fenceEnterPlan(doc, pos, fences as FenceRange[], unit),
    backspacePlan: (doc: Text, pos: number, fences: FenceRange[], unit: IndentUnit) =>
      fenceBackspacePlan(doc, pos, fences as FenceRange[], unit),
    exitPlan: fenceExitPlan,
    downPlan: (doc: Text, pos: number, fences: FenceRange[]) => codeBlockDownPlan(doc, pos, fences),
    upPlan: (doc: Text, pos: number, fences: FenceRange[], key: "up" | "left") => codeBlockUpPlan(doc, pos, fences, key),
    applyPlan: applyKeyPlan,
  });
}

/**
 * Obsidian's own bold/italic/strikethrough hotkeys bypass CodeMirror
 * keymaps (the app's hotkey scope captures the key first) and insert a
 * Markdown marker pair in a single transaction. Inside a fenced code
 * block those markers are literal text, so rewrite the pair at the
 * transaction level into the HTML tags the toolbar uses — and remove an
 * existing tag pair when the same hotkey hits it again (toggle off).
 */
const CODE_TAG_FOR_MARKER: Record<string, [string, string]> = {
  "**": ["<b>", "</b>"],
  "*": ["<i>", "</i>"],
  "~~": ["<s>", "</s>"],
};

function makeCodeMarkerRewriter(plugin: OperationLikePlugin) {
  return EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged) return tr;
    const inserts: { from: number; text: string }[] = [];
    let pureInsert = true;
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, ins) => {
      if (fromA !== toA) pureInsert = false;
      inserts.push({ from: fromA, text: ins.toString() });
    });
    if (!pureInsert || inserts.length !== 2) return tr;
    const [head, tail] = inserts;
    const pair = CODE_TAG_FOR_MARKER[head.text];
    if (!pair || tail.text !== head.text) return tr;
    // Only toggle shapes: both inserts anchored exactly at the single
    // selection's ends, or — Obsidian's empty-selection toggle expands to
    // the word around the caret — bracketing that caret. Two CARETS each
    // typing "*" produce two RANGES, and one caret typing "*" produces one
    // insert, so literal keystrokes always fall through.
    const startSel = tr.startState.selection;
    if (startSel.ranges.length !== 1) return tr;
    const main = startSel.main;
    const exactWrap =
      !main.empty && head.from === main.from && tail.from === main.to;
    const wordWrap =
      main.empty &&
      head.from < tail.from &&
      head.from <= main.head &&
      main.head <= tail.from;
    if (!exactWrap && !wordWrap) return tr;
    const doc = tr.startState.doc;
    const [open, close] = pair;
    const inFence = !!fenceBodyRange(doc, head.from, tail.from, cachedFences(doc));
    if (inFence && !plugin.settings.codeBlockEditing) return tr;
    const before = doc.sliceString(Math.max(0, head.from - open.length), head.from);
    const after = doc.sliceString(tail.from, tail.from + close.length);
    if (!inFence && !(before === open && after === close)) {
      // Outside code the markers are real Markdown. Rewrite the hotkey only
      // when it would wrap HTML-tagged text, where Markdown cannot style
      // the rendered element (see rangeTouchesHtmlPairIn). A second press
      // inside an already tag-wrapped region toggles that pair off.
      const enclosing = enclosingTagPairInDoc(
        doc,
        head.from,
        tail.from,
        open,
        close
      );
      if (enclosing) {
        const openingLength = enclosing.open.to - enclosing.open.from;
        return [
          {
            changes: [
              { from: enclosing.open.from, to: enclosing.open.to },
              { from: enclosing.close.from, to: enclosing.close.to },
            ],
            selection: {
              anchor: head.from - openingLength,
              head: tail.from - openingLength,
            },
            scrollIntoView: true,
            userEvent: "input",
          },
        ];
      }
      if (!rangeTouchesPairs(cachedColorTagPairs(doc), head.from, tail.from)) return tr;
    }
    if (before === open && after === close) {
      // The selection is already wrapped — the hotkey toggles it off.
      return [
        {
          changes: [
            { from: head.from - open.length, to: head.from },
            { from: tail.from, to: tail.from + close.length },
          ],
          selection: {
            anchor: head.from - open.length,
            head: tail.from - open.length,
          },
          scrollIntoView: true,
          userEvent: "input",
        },
      ];
    }
    return [
      {
        changes: [
          { from: head.from, insert: open },
          { from: tail.from, insert: close },
        ],
        selection: {
          anchor: head.from + open.length,
          head: tail.from + open.length,
        },
        scrollIntoView: true,
        userEvent: "input",
      },
    ];
  });
}



  return { soloCaret, applyKeyPlan, fenceIndentTransaction, fenceEnterPlan,
    fenceBackspacePlan, fenceExitPlan, codeBlockDownPlan, codeBlockUpPlan,
    codeFoldExitPlan, trailingParagraphPlan, makeTrailingClickPlugin,
    makeCodeBlockKeymap, makeCodeMarkerRewriter };
}
