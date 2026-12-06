import { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { BlockRange } from "./model";
import type { BlockWrapKind } from "./operations";
import type { FenceRange } from "../columns/types";

export function createBlockWrapping(deps: Record<string, any>) {
  const {
    RE_QUOTE,
    RE_BLANK,
    RE_FENCE,
    fenceAt,
    setBlockBgMarker,
    buildToggleWrap,
    dedentLines,
    needsProtectedSeam,
    parseCalloutHeader,
    isScaffoldCallout,
    TOGGLE_TYPE,
  } = deps;

  function buildBlockWrap(source: string[], kind: BlockWrapKind): string[] {
    const lines = source.slice();
    if (lines.length > 0) lines[0] = setBlockBgMarker(lines[0], null) ?? lines[0];
    if (kind === "toggle") return buildToggleWrap(lines);
    if (kind === "code") return ["```", ...dedentLines(lines), "```"];
    if (kind === "equation") return ["$$", ...dedentLines(lines), "$$"];
    const quoted = RE_QUOTE.test(lines[0] ?? "") && !parseCalloutHeader(lines[0] ?? "");
    const body = quoted
      ? lines
      : dedentLines(lines).map((line: string) => RE_BLANK.test(line) ? ">" : "> " + line);
    return ["> [!note] ", ...body];
  }

  function canWrapBlockInto(
    doc: Text,
    block: BlockRange,
    fences: FenceRange[],
    kind: BlockWrapKind
  ): boolean {
    if (block.quotePrefix) return false;
    if (fenceAt(fences, block.startLine)) return false;
    const first = doc.line(block.startLine).text;
    if (RE_BLANK.test(first)) return false;
    const header = parseCalloutHeader(first);
    if (header && isScaffoldCallout(header.type)) return false;
    if (kind === "callout" && header) return false;
    if (kind === "toggle" && header?.type === TOGGLE_TYPE) return false;
    if (kind === "code") {
      for (let line = block.startLine; line <= block.endLine; line++) {
        if (RE_FENCE.test(doc.line(line).text)) return false;
      }
    }
    if (kind === "equation") {
      for (let line = block.startLine; line <= block.endLine; line++) {
        if (/^\s*\$\$/.test(doc.line(line).text)) return false;
      }
    }
    return true;
  }

  function wrapBlockInto(
    view: EditorView,
    block: BlockRange,
    kind: BlockWrapKind,
    fences: FenceRange[]
  ): boolean {
    const doc = view.state.doc;
    if (!canWrapBlockInto(doc, block, fences, kind)) return false;
    const from = doc.line(block.startLine).from;
    const to = doc.line(block.endLine).to;
    const wrapped = buildBlockWrap(doc.sliceString(from, to).split("\n"), kind);
    const above = block.startLine > 1 ? doc.line(block.startLine - 1).text : "";
    const below = block.endLine < doc.lines ? doc.line(block.endLine + 1).text : "";
    let text = wrapped.join("\n");
    let caret = from + wrapped[0].length + (kind === "equation" ? 1 : 0);
    if (needsProtectedSeam(above, wrapped[0]) || (kind === "equation" && above && !RE_BLANK.test(above))) {
      text = "\n" + text;
      caret++;
    }
    if (needsProtectedSeam(wrapped[wrapped.length - 1], below) || (kind === "equation" && below && !RE_BLANK.test(below))) text += "\n";
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: caret },
      scrollIntoView: true,
      userEvent: `input.${kind}`,
    });
    return true;
  }

  return { buildBlockWrap, canWrapBlockInto, wrapBlockInto };
}
