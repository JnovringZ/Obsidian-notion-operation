import { Menu } from "obsidian";
import type { EditorView } from "@codemirror/view";
import { t } from "../../shared/i18n";

/** A full-line Markdown or wiki image/embed. */
const RE_IMAGE_BLOCK =
  /^[ \t]*(?:!\[[^\]\r\n]*\]\([^\r\n)]+\)|!\[\[[^\]\r\n]+\]\])[ \t]*$/;

export function isImageBlockLine(text: string): boolean {
  return RE_IMAGE_BLOCK.test(text);
}

/** Every image embed on a line: wiki `![[path|alt|480]]` or Markdown `![alt|480](url)`. */
const RE_IMAGE_EMBED = /!\[\[([^\]\r\n]+)\]\]|!\[([^\]\r\n]*)\]\(([^\r\n)]+)\)/g;
/** Obsidian's native size suffix: `|480` or `|640x360`. */
const RE_IMAGE_SIZE = /^\d+(?:x\d+)?$/;

interface ImageEmbedMatch {
  from: number;
  to: number;
  parts: string[];
  url?: string;
}

function imageEmbedAt(text: string, at?: number): ImageEmbedMatch | null {
  let first: ImageEmbedMatch | null = null;
  for (const m of text.matchAll(RE_IMAGE_EMBED)) {
    const from = m.index ?? 0;
    const embed: ImageEmbedMatch = m[1] != null
      ? { from, to: from + m[0].length, parts: m[1].split("|") }
      : { from, to: from + m[0].length, parts: m[2].split("|"), url: m[3] };
    if (at != null && at >= embed.from && at <= embed.to) return embed;
    first ??= embed;
  }
  return first;
}

export function hasImageEmbed(text: string, at?: number): boolean {
  return imageEmbedAt(text, at) != null;
}

function imageSizePartIndex(parts: string[]): number {
  const last = parts.length - 1;
  return last >= 1 && RE_IMAGE_SIZE.test(parts[last].trim()) ? last : -1;
}

export function imageWidthOf(text: string, at?: number): number | null {
  const embed = imageEmbedAt(text, at);
  if (!embed) return null;
  const index = imageSizePartIndex(embed.parts);
  return index < 0 ? null : parseInt(embed.parts[index], 10);
}

export function setImageWidth(text: string, width: number | null, at?: number): string {
  const embed = imageEmbedAt(text, at);
  if (!embed) return text;
  const parts = embed.parts.slice();
  const index = imageSizePartIndex(parts);
  if (index >= 0) parts.splice(index, 1);
  if (width != null && Number.isFinite(width)) parts.push(String(Math.max(1, Math.round(width))));
  const rebuilt = embed.url == null ? `![[${parts.join("|")}]]` : `![${parts.join("|")}](${embed.url})`;
  return text.slice(0, embed.from) + rebuilt + text.slice(embed.to);
}

export function applyImageWidth(view: EditorView, lineNo: number, width: number | null, at?: number) {
  if (lineNo < 1 || lineNo > view.state.doc.lines) return;
  const line = view.state.doc.line(lineNo);
  const next = setImageWidth(line.text, width, at);
  if (next === line.text) return;
  view.dispatch({ changes: { from: line.from, to: line.to, insert: next }, userEvent: "input.image-width" });
}

export interface ImageSizePreset {
  title: string;
  width: number | null;
  percent?: number;
}

export function imageSizePresets(pagePx: number | null): ImageSizePreset[] {
  const usable = pagePx != null && Number.isFinite(pagePx) && pagePx > 0 ? pagePx : null;
  const percent = (value: number): ImageSizePreset => ({
    title: t("{n}% Width").replace("{n}", String(value)),
    width: usable == null ? null : Math.max(1, Math.round(usable * value / 100)),
    percent: value,
  });
  return [
    ...Array.from({ length: 9 }, (_, i) => percent((i + 1) * 10)),
    { title: t("Full page width"), width: usable == null ? null : Math.max(1, Math.round(usable)), percent: 100 },
    { title: t("Original"), width: null },
  ];
}

function imageColumnWidth(view: EditorView, lineNo: number): number | null {
  const inner = (el: HTMLElement | null | undefined): number | null => {
    if (!el) return null;
    const style = el.ownerDocument.defaultView?.getComputedStyle(el);
    const pad = style ? (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0) : 0;
    const width = el.clientWidth - pad;
    return width > 0 ? width : null;
  };
  const page = inner(view.contentDOM);
  if (page != null) return page;
  try {
    const line = view.state.doc.line(lineNo);
    const { node } = view.domAtPos(line.from);
    const el = (node.nodeType === 1 ? node as HTMLElement : node.parentElement)
      ?.closest<HTMLElement>(".cm-line, .cm-embed-block");
    const embed = el?.matches(".image-embed") ? el : el?.querySelector<HTMLElement>(".image-embed");
    return inner(embed?.parentElement);
  } catch {
    return null;
  }
}

export function addImageSizeItems(menu: Menu, view: EditorView, lineNo: number) {
  const current = imageWidthOf(view.state.doc.line(lineNo).text);
  const presets = imageSizePresets(imageColumnWidth(view, lineNo));
  let selected = current == null ? presets.findIndex((preset) => preset.percent == null) : -1;
  if (current != null) {
    let distance = 3;
    presets.forEach((preset, index) => {
      if (preset.width == null) return;
      const next = Math.abs(current - preset.width);
      if (next < distance) { distance = next; selected = index; }
    });
  }
  presets.forEach((preset, index) => {
    menu.addItem((item) => item
      .setTitle(preset.width == null ? preset.title : `${preset.title} · ${preset.width}px`)
      .setChecked(index === selected)
      .setDisabled(preset.percent != null && preset.width == null)
      .onClick(() => {
        const width = preset.percent == null ? null
          : imageSizePresets(imageColumnWidth(view, lineNo)).find((item) => item.percent === preset.percent)?.width ?? null;
        if (preset.percent != null && width == null) return;
        applyImageWidth(view, lineNo, width);
      }));
  });
}

export type ImageAlign = "left" | "center" | "right";
const IMAGE_ALIGNS: readonly string[] = ["left", "center", "right"];
const RE_IMAGE_ALIGN_TOKEN = /(^|\s+)(?:left|center|right)(?=\s|$)/g;

function imageAltSpan(embed: ImageEmbedMatch): [number, number] {
  const size = imageSizePartIndex(embed.parts);
  return [embed.url == null ? 1 : 0, size < 0 ? embed.parts.length : size];
}

export function imageAlignOf(text: string, at?: number): ImageAlign | null {
  const embed = imageEmbedAt(text, at);
  if (!embed) return null;
  const [from, to] = imageAltSpan(embed);
  let found: ImageAlign | null = null;
  for (const part of embed.parts.slice(from, to)) {
    for (const token of part.split(/\s+/)) {
      if (IMAGE_ALIGNS.includes(token)) found = token as ImageAlign;
    }
  }
  return found;
}

export function setImageAlign(text: string, align: ImageAlign | null, at?: number): string {
  const embed = imageEmbedAt(text, at);
  if (!embed) return text;
  const [from, to] = imageAltSpan(embed);
  const markdown = embed.url != null;
  const alt = embed.parts.slice(from, to).map((part) => {
    const stripped = part.replace(RE_IMAGE_ALIGN_TOKEN, "");
    return stripped === part ? part : stripped.trim();
  });
  const kept = alt.filter((part, i) => part !== "" || (markdown && i === 0));
  if (align) {
    let last = -1;
    kept.forEach((part, i) => { if (part.trim() !== "") last = i; });
    if (last >= 0) kept[last] = `${kept[last]} ${align}`;
    else if (markdown) kept[0] = align;
    else kept.unshift(align);
  }
  const parts = [...embed.parts.slice(0, from), ...kept, ...embed.parts.slice(to)];
  const rebuilt = markdown ? `![${parts.join("|")}](${embed.url})` : `![[${parts.join("|")}]]`;
  return text.slice(0, embed.from) + rebuilt + text.slice(embed.to);
}

export function addImageAlignItems(menu: Menu, view: EditorView, lineNo: number) {
  const current = imageAlignOf(view.state.doc.line(lineNo).text);
  const rows: [ImageAlign | null, string, string][] = [
    [null, "Default alignment", "align-justify"],
    ["left", "Align left", "align-left"],
    ["center", "Align center", "align-center"],
    ["right", "Align right", "align-right"],
  ];
  for (const [value, title, icon] of rows) {
    menu.addItem((item) => item
      .setTitle(t(title))
      .setIcon(icon)
      .setChecked(current === value)
      .onClick(() => {
        if (lineNo > view.state.doc.lines) return;
        const line = view.state.doc.line(lineNo);
        const next = setImageAlign(line.text, value);
        if (next === line.text) return;
        view.dispatch({ changes: { from: line.from, to: line.to, insert: next }, userEvent: "input.image-align" });
      }));
  }
}
