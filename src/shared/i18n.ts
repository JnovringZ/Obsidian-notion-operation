/** Plugin interface text is English regardless of the host language. */
export function t(key: string): string { return key; }
export function tl(text: { en: string }): string { return text.en; }
export function tn(one: string, many: string, n: number): string {
  return (n === 1 ? one : many).replace("{n}", String(n));
}
