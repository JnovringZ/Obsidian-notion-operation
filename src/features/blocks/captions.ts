import { structuralContentPrefix } from "../../shared/markdown/structure";
import { encodeCommentAttr, decodeCommentAttr } from "../comments/markup";

export type BlockCaptionKind = "code" | "image" | "table";

export interface BlockCaptionMeta {
  kind: BlockCaptionKind;
  caption: string;
  collapsed: boolean;
  prefix: string;
  bodyFrom: number;
  bodyTo: number;
}

const RE_BLOCK_CAPTION_BODY =
  /^(<small class="nf-caption" data-nf-kind="(code|image|table)"(?: data-nf-collapsed="true")?>)(.*?)<\/small>[ \t]*$/;

export function parseBlockCaption(text: string): BlockCaptionMeta | null {
  const prefix = structuralContentPrefix(text);
  const match = text.slice(prefix.length).match(RE_BLOCK_CAPTION_BODY);
  if (!match) return null;
  const bodyFrom = prefix.length + match[1].length;
  return {
    kind: match[2] as BlockCaptionKind,
    caption: decodeCommentAttr(match[3]),
    collapsed: text.includes(' data-nf-collapsed="true"'),
    prefix,
    bodyFrom,
    bodyTo: bodyFrom + match[3].length,
  };
}

export function buildBlockCaption(
  kind: BlockCaptionKind,
  caption: string,
  collapsed = false,
  prefix = "",
  allowEmpty = false
): string | null {
  const body = caption.replace(/\r?\n+/g, " ").trim();
  if (!body && !allowEmpty && !(kind === "code" && collapsed)) return null;
  return prefix + `<small class="nf-caption" data-nf-kind="${kind}"` +
    (kind === "code" && collapsed ? ' data-nf-collapsed="true"' : "") +
    `>${encodeCommentAttr(body)}</small>`;
}
