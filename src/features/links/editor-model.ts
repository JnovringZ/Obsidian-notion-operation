import { App } from "obsidian";
import * as obsidianApi from "obsidian";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  canWriteWikiLink,
  enclosingMarkdownLink,
  enclosingWikiLink,
  escapeLinkLabelPipes,
  isValidLinkDest,
  normalizeLinkDest,
  rewriteMarkdownLink,
  rewriteWikiLink,
  unlinkMarkdownLink,
  unlinkWikiLink,
  unwrapLinkDest,
  wikiLinkFields,
  wikiLinkToMarkdown,
  type MarkdownLink,
  type WikiLink,
} from "./markdown-links";

export function insertLink(view: EditorView): void {
  const sel = view.state.selection.main;
  if (sel.empty) return;
  const text = view.state.doc.sliceString(sel.from, sel.to);
  const insert = `[${text}]()`;
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert },
    selection: { anchor: sel.from + insert.length - 1 },
  });
  view.focus();
}

/** The inline Markdown link the main selection sits in, or null when it
 * spans lines. */
export function enclosingLinkOnLine(state: EditorState): MarkdownLink | null {
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.from);
  if (sel.to > line.to) return null;
  return enclosingMarkdownLink(line.text, sel.from - line.from, sel.to - line.from);
}

/** The wikilink the main selection sits in, or null when it spans lines. */
export function enclosingWikiLinkOnLine(state: EditorState): WikiLink | null {
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.from);
  if (sel.to > line.to) return null;
  return enclosingWikiLink(line.text, sel.from - line.from, sel.to - line.from);
}

export function linkRewriteChange(
  lineFrom: number,
  lineText: string,
  link: MarkdownLink,
  next: { text: string; dest: string }
): { from: number; to: number; insert: string; caret: number } {
  const rewritten = rewriteMarkdownLink(lineText, link, next);
  const insert = rewritten.slice(link.start, rewritten.length - (lineText.length - link.end));
  const from = lineFrom + link.start;
  return { from, to: lineFrom + link.end, insert, caret: from + insert.length };
}

export function linkUnlinkChange(
  lineFrom: number,
  lineText: string,
  link: MarkdownLink
): { from: number; to: number; insert: string; caret: number } {
  const plain = unlinkMarkdownLink(lineText, link);
  const insert = plain.slice(link.start, plain.length - (lineText.length - link.end));
  const from = lineFrom + link.start;
  return { from, to: lineFrom + link.end, insert, caret: from + insert.length };
}

function lineSpanChange(
  lineFrom: number,
  lineText: string,
  span: { start: number; end: number },
  rewritten: string
): { from: number; to: number; insert: string; caret: number } {
  const insert = rewritten.slice(span.start, rewritten.length - (lineText.length - span.end));
  const from = lineFrom + span.start;
  return { from, to: lineFrom + span.end, insert, caret: from + insert.length };
}

export function linkSavePlan(input: {
  lineText: string;
  lineFrom: number;
  sel: { from: number; to: number };
  md: MarkdownLink | null;
  wiki: WikiLink | null;
  text: string;
  dest: string;
  resolves: boolean;
  useMarkdownLinks: boolean;
  inTable?: boolean;
}): { from: number; to: number; insert: string; caret: number } | null {
  const { lineText, lineFrom, sel, md, wiki } = input;
  const opts = { inTable: !!input.inTable };
  const target = normalizeLinkDest(input.dest);
  if (!isValidLinkDest(target)) return null;
  const label = input.text.trim() || (wiki ? unwrapLinkDest(target) : target);
  if (md) {
    return linkRewriteChange(lineFrom, lineText, md, {
      text: escapeLinkLabelPipes(label, opts),
      dest: target,
    });
  }
  if (wiki) {
    const fields = wikiLinkFields(wiki);
    const unchangedTarget = unwrapLinkDest(target) === fields.dest;
    if (unchangedTarget && label === fields.text.trim()) return null;
    const keep = canWriteWikiLink(label, target) && !input.useMarkdownLinks &&
      (input.resolves || unchangedTarget);
    const rewritten = keep
      ? rewriteWikiLink(lineText, wiki, { text: label, dest: target }, opts)
      : wikiLinkToMarkdown(lineText, wiki, { text: label, dest: target }, opts);
    return lineSpanChange(lineFrom, lineText, wiki, rewritten);
  }
  const insert = `[${escapeLinkLabelPipes(label, opts)}](${target})`;
  return { from: sel.from, to: sel.to, insert, caret: sel.from + insert.length };
}

export function wikiLinkUnlinkChange(
  lineFrom: number,
  lineText: string,
  link: WikiLink
): { from: number; to: number; insert: string; caret: number } {
  return lineSpanChange(lineFrom, lineText, link, unlinkWikiLink(lineText, link));
}

export function wikiTargetResolves(app: App, target: string, sourcePath: string): boolean {
  const getLinkpath =
    (Reflect.get(obsidianApi, "getLinkpath") as ((linktext: string) => string) | undefined) ??
    ((linktext: string) => linktext.replace(/[#^|].*$/, ""));
  try {
    return app.metadataCache.getFirstLinkpathDest(getLinkpath(target), sourcePath) != null;
  } catch {
    return false;
  }
}

export function vaultUsesMarkdownLinks(app: App): boolean {
  const vault = app.vault as unknown as { getConfig?: (key: string) => unknown };
  try {
    return vault.getConfig?.("useMarkdownLinks") === true;
  } catch {
    return false;
  }
}
