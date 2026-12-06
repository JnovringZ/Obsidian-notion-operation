/** The slice of CodeMirror 5 that tokenizing needs. Obsidian publishes it
 * on `window`; tests pass a stand-in. */
interface LegacyCodeMirror {
  getMode(config: unknown, spec: unknown): LegacyMode | null;
  findModeByName?(name: string): { name?: string; mime?: string; mode?: string } | null;
  StringStream: new (
    text: string,
    tabSize: number,
    lineOracle?: unknown
  ) => LegacyStream;
}

interface LegacyStream {
  start: number;
  pos: number;
  eol(): boolean;
}

interface LegacyMode {
  name?: string;
  token(stream: LegacyStream, state: unknown): string | null | undefined;
  startState?: () => unknown;
  blankLine?: (state: unknown) => void;
}

export interface CodeTokenSpan {
  from: number;
  to: number;
  cls: string;
}

export function legacyCodeMirror(scope: unknown): LegacyCodeMirror | null {
  const cm = (scope as { CodeMirror?: LegacyCodeMirror } | null)?.CodeMirror;
  if (!cm || typeof cm.getMode !== "function") return null;
  if (typeof cm.StringStream !== "function") return null;
  return cm;
}

/** `getMode` answers an unknown language with the do-nothing "null" mode.
 * Resolving through the mode table first lets aliases ("py", "sh", "c++")
 * reach the same mode Obsidian's own language flair names. */
export function resolveLegacyMode(
  cm: LegacyCodeMirror,
  language: string
): LegacyMode | null {
  const name = language.trim().toLowerCase();
  if (!name) return null;
  let spec: unknown = name;
  try {
    const info = cm.findModeByName?.(name);
    if (info) spec = info.mime ?? info.mode ?? name;
  } catch {
    spec = name;
  }
  let mode: LegacyMode | null = null;
  try {
    mode = cm.getMode({ tabSize: 4, indentUnit: 4 }, spec);
  } catch {
    return null;
  }
  if (!mode || typeof mode.token !== "function") return null;
  return mode.name === "null" ? null : mode;
}

/** CodeMirror 5 styles are space-separated token names ("variable-2",
 * "string property"). Obsidian's stylesheet colours the `cm-` prefixed
 * form of each, which is exactly what a native code block renders. */
export function legacyTokenClass(style: string | null | undefined): string {
  if (!style) return "";
  return style
    .split(/\s+/)
    .filter((part) => part && !part.startsWith("line-"))
    .map((part) => `cm-${part}`)
    .join(" ");
}

/** Run one mode over consecutive code lines, carrying its state across
 * them: a template literal, a block comment or an unterminated string is
 * only coloured correctly when the rows are tokenized as one run. */
export function tokenizeCodeLines(
  cm: LegacyCodeMirror,
  mode: LegacyMode,
  lines: string[]
): CodeTokenSpan[][] {
  const state = mode.startState ? mode.startState() : {};
  const rows: CodeTokenSpan[][] = [];
  for (const text of lines) {
    const spans: CodeTokenSpan[] = [];
    if (!text) {
      try {
        mode.blankLine?.(state);
      } catch {
        // A mode that cannot digest an empty row still has to leave the
        // rows around it coloured.
      }
      rows.push(spans);
      continue;
    }
    let stream: LegacyStream;
    try {
      stream = new cm.StringStream(text, 4, {});
    } catch {
      rows.push(spans);
      continue;
    }
    let guard = 0;
    while (!stream.eol() && guard++ < text.length + 16) {
      let style: string | null | undefined = null;
      try {
        style = mode.token(stream, state);
      } catch {
        // Half-written source is normal while typing; keep whatever the
        // mode produced before it gave up and leave the rest plain.
        break;
      }
      // A mode that consumed nothing would spin forever. Step one
      // character so the row still finishes, uncoloured at worst.
      if (stream.pos <= stream.start) stream.pos = stream.start + 1;
      const cls = legacyTokenClass(style);
      if (cls) spans.push({ from: stream.start, to: stream.pos, cls });
      stream.start = stream.pos;
    }
    rows.push(spans);
  }
  return rows;
}

