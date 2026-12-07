export interface HtmlEmbedBlock {
  url: string;
  width: number | null;
  height: number | null;
}

export interface HtmlEmbedDimensions {
  width?: number;
  height?: number;
}

export function parseHtmlEmbedBlock(source: string): HtmlEmbedBlock | null {
  const lines = source.split(/\r?\n/);
  const first = lines.findIndex((line) => line.trim().length > 0);
  if (first < 0) return null;
  const url = lines[first].trim();
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol) || /\s/.test(url)) return null;
  } catch { return null; }
  let width: number | null = null;
  let height: number | null = null;
  for (const line of lines.slice(first + 1)) {
    const match = /^\s*(width|height):\s*(\d+)\s*$/i.exec(line);
    if (!match) continue;
    const value = Number(match[2]);
    if (!Number.isSafeInteger(value) || value < 40 || value > 10000) continue;
    if (match[1].toLowerCase() === "width") width = value;
    else height = value;
  }
  return { url, width, height };
}

interface Line { text: string; from: number; to: number; }
interface Candidate { from: number; to: number; line: number; source: string; prefix: string; newline: string; }

function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  const expression = /[^\r\n]*(?:\r\n|\n|\r|$)/g;
  for (const match of text.matchAll(expression)) {
    if (!match[0]) continue;
    const content = match[0].replace(/(?:\r\n|\n|\r)$/, "");
    lines.push({ text: content, from: match.index!, to: match.index! + match[0].length });
  }
  return lines;
}

function normalized(text: string): string { return text.replace(/\r\n?/g, "\n").replace(/\n+$/, ""); }

/** Locate only a uniquely identifiable matching fenced block. The returned edit
 * replaces its body, leaving the fences and all surrounding Markdown intact. */
export function htmlEmbedSourceEdit(
  text: string, source: string, section: { lineStart: number; lineEnd: number } | null,
  dimensions: HtmlEmbedDimensions,
): { from: number; to: number; replacement: string } | null {
  const lines = linesOf(text);
  const candidates: Candidate[] = [];
  for (let i = 0; i < lines.length; i++) {
    const opening = /^([ \t]*(?:(?:>[ \t]?)[ \t]*)*)(`{3,}|~{3,})html-embed[ \t]*$/i.exec(lines[i].text);
    if (!opening) continue;
    const prefix = opening[1];
    const marker = opening[2];
    let end = i + 1;
    const body: string[] = [];
    for (; end < lines.length; end++) {
      const raw = lines[end].text;
      if (!raw.startsWith(prefix)) break;
      const stripped = raw.slice(prefix.length);
      if (new RegExp(`^${marker[0]}{${marker.length},}[ \\t]*$`).test(stripped)) break;
      body.push(stripped);
    }
    if (end >= lines.length || !lines[end].text.startsWith(prefix) ||
        !new RegExp(`^${marker[0]}{${marker.length},}[ \\t]*$`).test(lines[end].text.slice(prefix.length))) continue;
    if (normalized(body.join("\n")) !== normalized(source)) continue;
    const newline = text.slice(lines[i].from, lines[i].to).endsWith("\r\n") ? "\r\n" : "\n";
    candidates.push({ from: lines[i].to, to: lines[end].from, line: i, source: body.join("\n"), prefix, newline });
  }
  const matching = section
    ? candidates.filter((candidate) => candidate.line >= section.lineStart && candidate.line <= section.lineEnd)
    : candidates;
  if (matching.length !== 1) return null;
  const candidate = matching[0];
  const body = candidate.source.split("\n");
  for (const key of ["width", "height"] as const) {
    const value = dimensions[key];
    if (value === undefined) continue;
    const matcher = new RegExp(`^\\s*${key}:`, "i");
    let found = false;
    for (let index = body.length - 1; index >= 0; index--) {
      if (!matcher.test(body[index])) continue;
      if (!found) { body[index] = `${key}: ${value}`; found = true; }
      else body.splice(index, 1);
    }
    if (!found) body.push(`${key}: ${value}`);
  }
  return {
    from: candidate.from,
    to: candidate.to,
    replacement: body.map((line) => candidate.prefix + line).join(candidate.newline) + candidate.newline,
  };
}
