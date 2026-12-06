import { EditorState, Text } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import type { BlockRange } from "../blocks/model";
import type { FenceRange } from "../columns/types";
import type OperationLikePlugin from "../../app/plugin";

export function createTablePluginKeymap(deps: Record<string, any>) {
  const {
    fenceAt,
    isTableRow,
    quoteMarkerPrefix,
    quotePrefixDepth,
    ownedBlockCaption,
    cachedFences,
    columnProjectionAtPosition,
    applyKeyPlan,
    mapColumnInnerPlan,
    mapColumnInnerOffset,
    createTableKeymap,
  } = deps;

  function getTableRange(doc: Text, lineNo: number, fences: FenceRange[]): BlockRange | null {
    if (fenceAt(fences, lineNo) || !isTableRow(doc.line(lineNo).text)) return null;
    const depthAt = (line: number) => quotePrefixDepth(quoteMarkerPrefix(doc.line(line).text) ?? "");
    const depth = depthAt(lineNo);
    const joins = (line: number) =>
      !fenceAt(fences, line) && isTableRow(doc.line(line).text) && depthAt(line) === depth;
    let start = lineNo;
    let end = lineNo;
    while (start > 1 && joins(start - 1)) start--;
    while (end < doc.lines && joins(end + 1)) end++;
    return { startLine: start, endLine: end };
  }

  function tabOnCaptionRows(state: EditorState): boolean {
    const doc = state.doc;
    return state.selection.ranges.every((range) => {
      const line = doc.lineAt(range.head);
      return line.text.includes("nf-caption") && ownedBlockCaption(doc, line.number) != null;
    });
  }

  function makeTableKeymap(plugin: OperationLikePlugin): Extension {
    return createTableKeymap(plugin, {
      tableRange: (doc: Text, lineNo: number) => getTableRange(doc, lineNo, cachedFences(doc)),
      captionRows: tabOnCaptionRows,
      columnAt: (doc: Text, pos: number) => columnProjectionAtPosition(doc, pos),
      applyColumnPlan: (view: any, column: any, plan: any) => {
        applyKeyPlan(view, mapColumnInnerPlan(column, plan), "input");
      },
      mapColumnOffset: (column: any, pos: number) => mapColumnInnerOffset(column.inner, pos),
    });
  }

  return { getTableRange, tabOnCaptionRows, makeTableKeymap };
}
