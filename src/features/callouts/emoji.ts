const EMOJI_MAX_LENGTH = 8;
const RECENT_EMOJI_LIMIT = 12;

export const COMMON_EMOJI: readonly string[] = [
  "👍", "❤️", "🔥", "⭐", "✅", "❌", "⚠️", "💡", "❓", "📌", "🎯", "🚀", "📝", "💬", "⏰", "🏆",
];

interface GraphemeSegmenter { segment(text: string): Iterable<unknown> }
type SegmenterCtor = new (locale?: string, options?: { granularity: string }) => GraphemeSegmenter;
// Intl.Segmenter counts user-perceived characters; the ES2020 lib predates it.
const segmenter: GraphemeSegmenter | null = (() => {
  const ctor = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter;
  try {
    return ctor ? new ctor(undefined, { granularity: "grapheme" }) : null;
  } catch {
    return null;
  }
})();

/** Whether the text is one user-perceived character, as an emoji with its skin tone, flag pair or joiners is. */
export function isSingleGrapheme(text: string): boolean {
  if (!text || text.length > EMOJI_MAX_LENGTH || /\s/.test(text)) return false;
  if (!segmenter) return Array.from(text).length <= 3;
  const parts = segmenter.segment(text)[Symbol.iterator]();
  return !parts.next().done && !!parts.next().done;
}

/** The recents with `char` first, without repeats, capped. */
export function rememberEmoji(recent: readonly string[], char: string): string[] {
  return [char, ...recent.filter((item) => item !== char)].slice(0, RECENT_EMOJI_LIMIT);
}

/** A stored recents list as a clean list of emoji; anything else reads as none. */
export function recentEmojiFrom(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const clean: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && isSingleGrapheme(item) && !clean.includes(item)) clean.push(item);
  }
  return clean.slice(0, RECENT_EMOJI_LIMIT);
}

