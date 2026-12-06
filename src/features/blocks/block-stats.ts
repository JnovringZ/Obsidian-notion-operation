/** Extract readable content for the block-menu statistics. */
export function blockStatsText(markdown: string): string {
  let fence: string | null = null;
  const lines: string[] = [];
  const table = markdown.split("\n").some((line) =>
    /^\s*(?:>\s*)*\|?\s*:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)+\s*\|?\s*$/.test(line)
  );
  for (const raw of markdown.split("\n")) {
    let line = raw.replace(/^(?:\s*>[ \t]?)+/, "");
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker && (!fence || marker[1][0] === fence[0] && marker[1].length >= fence.length)) {
      fence = fence ? null : marker[1];
      continue;
    }
    if (fence) { lines.push(line); continue; }
    if (/^\s*(?:([-*_])\s*){3,}$/.test(line)) continue;
    if (table && line.includes("|")) {
      if (/^\s*\|?\s*:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)+\s*\|?\s*$/.test(line)) continue;
      line = line.replace(/^\s*\|\s*|\s*\|\s*$/g, "").replace(/\s*(?<!\\)\|\s*/g, " ");
    }
    const inlineCode: string[] = [];
    line = line.replace(/(`+)(.*?)\1/g, (_match, _ticks: string, content: string) => {
      inlineCode.push(content);
      return `\uE000${inlineCode.length - 1}\uE001`;
    });
    line = line
      .replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)(?:\[[ xX-]\]\s*)?/, "")
      .replace(/^\s*#{1,6}\s+/, "")
      .replace(/^\s*\[![^\]]+\][+-]?\s*/, "")
      .replace(/^\s*\^[A-Za-z0-9-]+\s*$/, "")
      .replace(/\s+\^[A-Za-z0-9-]+\s*$/, "")
      .replace(/!?\[\[([^\]]+)\]\]/g, (_match, target: string) => target.split("|").pop() ?? "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]*>/g, "")
      .replace(/(\*\*|__|~~|==)(.*?)\1/g, "$2")
      .replace(/(^|\s)[*_]([^\s*_](?:.*?[^\s*_])?)[*_](?=\s|[.,!?;:]|$)/g, "$1$2")
      .replace(/\\([\\`*_{}\[\]()#+.!|>~-])/g, "$1")
      .replace(/\uE000(\d+)\uE001/g, (_match, index: string) => inlineCode[Number(index)]);
    lines.push(line);
  }
  return lines.join("\n").trim();
}

type Segment = { segment: string; isWordLike?: boolean };
type Segmenter = { segment(text: string): Iterable<Segment> };
type SegmenterCtor = new (locale?: string, options?: { granularity: string }) => Segmenter;

/** Words use locale-aware segmentation; characters count grapheme clusters. */
export function blockStats(markdown: string): { words: number; characters: number } {
  const text = blockStatsText(markdown);
  const Ctor = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter;
  if (Ctor) {
    const words = Array.from(new Ctor(undefined, { granularity: "word" }).segment(text))
      .filter((part) => part.isWordLike).length;
    const characters = Array.from(new Ctor(undefined, { granularity: "grapheme" }).segment(text)).length;
    return { words, characters };
  }
  const words = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}]+/gu)?.length ?? 0;
  return { words, characters: Array.from(text).length };
}
