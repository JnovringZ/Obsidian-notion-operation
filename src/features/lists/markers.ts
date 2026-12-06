import { quoteMarkerPrefix } from "../../shared/markdown/structure";

/**
 * A bare list marker row — "- ", "1. ", "- [ ] ", inside quotes too — with
 * no text of its own: its leading whitespace and its container's quote
 * markers. Null for any other row.
 */
export function bareListMarkerRow(
  lineText: string
): { indent: string; containerPrefix: string } | null {
  const containerPrefix = quoteMarkerPrefix(lineText) ?? "";
  const m = lineText
    .slice(containerPrefix.length)
    .match(/^(\s*)([-*+]|\d+[.)])( \[.\])?\s*$/);
  return m ? { indent: m[1], containerPrefix } : null;
}

