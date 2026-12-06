import { sourceBlocks, type SourceBlock } from "./source";

/** Keep inserted fenced blocks inside every enclosing multitabs fence. */
export function safeFenceTemplate(source: string, region: SourceBlock, template: string, nestedTabs: boolean): string | null {
  const markers = [...template.matchAll(/^[ \t]*(`{3,}|~{3,})/gm)];
  if (!markers.length) return template;
  const first = markers[0][1][0];
  if (markers.some((match) => match[1][0] !== first)) return null;
  const needed = Math.max(...markers.map((match) => match[1].length));
  const bounds = new Map<string, number>();
  let foundRegion = false;
  for (const block of sourceBlocks(source)) {
    if (block.start > region.start || block.end < region.end || block.syntax !== "fenced") continue;
    if (block.start === region.start && block.end === region.end) foundRegion = true;
    const lineEnd = source.indexOf("\n", block.start);
    const line = source.slice(block.start, lineEnd < 0 ? source.length : lineEnd);
    const match = line.match(/(`{3,}|~{3,})multitabs(?:[ \t\r]|$)/i);
    if (!match) return null;
    const char = match[1][0];
    bounds.set(char, Math.min(bounds.get(char) ?? Infinity, match[1].length));
  }
  if (!foundRegion) return null;
  const candidates = [first, first === "`" ? "~" : "`"].map((char) => ({ char, max: (bounds.get(char) ?? 17) - 1 }));
  // Give newly nested tab groups room for their own code fences and child tabs.
  if (nestedTabs) candidates.sort((a, b) => b.max - a.max);
  const chosen = candidates.find((candidate) => candidate.max >= needed);
  if (!chosen) return null;
  const length = nestedTabs ? Math.max(needed, Math.min(16, chosen.max)) : needed;
  return template.replace(/^([ \t]*)(`{3,}|~{3,})/gm, (_match, prefix: string) => prefix + chosen.char.repeat(length));
}
