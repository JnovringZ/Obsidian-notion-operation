const RE_QUOTE_PREFIX = /^(?:[ \t]*>)+[ \t]?/;

/** Full marker prefix of a quote line ("  > > "), or null. */
export function quoteMarkerPrefix(text: string): string | null {
  const m = text.match(RE_QUOTE_PREFIX);
  return m ? m[0] : null;
}

export function quotePrefixDepth(prefix: string | undefined): number {
  return prefix ? (prefix.match(/>/g)?.length ?? 0) : 0;
}

export function quoteDepth(text: string): number {
  return quotePrefixDepth(quoteMarkerPrefix(text) ?? undefined);
}

export function structuralContentPrefix(text: string): string {
  const quoted = quoteMarkerPrefix(text);
  let end = quoted?.length ?? 0;
  if (!quoted) {
    end = text.match(/^[ \t]*/)?.[0].length ?? 0;
  } else {
    while (text[end] === " " || text[end] === "\t") end++;
  }
  return text.slice(0, end);
}

