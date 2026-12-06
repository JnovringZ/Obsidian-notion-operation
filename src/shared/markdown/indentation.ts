/** Indentation width using four-column tab stops. */

export function indentWidth(s: string): number {
  const m = s.match(/^\s*/);
  return m ? m[0].replace(/\t/g, "    ").length : 0;
}

