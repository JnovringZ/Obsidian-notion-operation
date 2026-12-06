import { findColorTagPairs } from "../../shared/markdown/inline-tags";

/** Text nodes of `el` with their global text offsets, in document order. */
function collectCodeTextNodes(el: HTMLElement) {
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes: { node: CharacterData; start: number }[] = [];
  let offset = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const node = n as CharacterData;
    nodes.push({ node, start: offset });
    offset += node.data.length;
  }
  return nodes;
}

/** Wrap each text-node slice covered by a span in a styled <span>. Only
 * text nodes are split, so highlighter structure survives. */
function applyCodeSpans(
  codeEl: HTMLElement,
  spans: { from: number; to: number; style: string }[]
) {
  const doc = codeEl.ownerDocument;
  for (const span of spans) {
    for (const { node, start } of collectCodeTextNodes(codeEl)) {
      const from = Math.max(span.from, start);
      const to = Math.min(span.to, start + node.data.length);
      if (from >= to) continue;
      const range = doc.createRange();
      range.setStart(node, from - start);
      range.setEnd(node, to - start);
      const el = doc.createElement("span");
      el.setAttribute("style", span.style);
      el.setAttribute("data-nf-code", "");
      range.surroundContents(el);
    }
  }
}

export function renderCodeFormattingTags(codeEl: HTMLElement) {
  const full = codeEl.textContent ?? "";
  if (!/<\/(?:span|mark|u|b|i|s)>/.test(full)) return;
  const pairs = findColorTagPairs(full).filter((pair) => pair.style != null);
  if (pairs.length === 0) return;
  const tags = pairs
    .flatMap((pair) => [pair.open, pair.close])
    .sort((a, b) => a.from - b.from);
  // Styled ranges expressed in post-deletion coordinates, so they can be
  // re-applied after any later re-render that keeps the clean text.
  const shiftAt = (pos: number) => {
    let shift = 0;
    for (const tag of tags) {
      if (tag.to > pos) break;
      shift += tag.to - tag.from;
    }
    return shift;
  };
  const spans = pairs
    .filter((pair) => pair.open.to < pair.close.from)
    .map((pair) => ({
      from: pair.open.to - shiftAt(pair.open.to),
      to: pair.close.from - shiftAt(pair.close.from),
      style: pair.style!,
    }));
  const expectedLength =
    full.length - tags.reduce((sum, tag) => sum + (tag.to - tag.from), 0);
  // Remove the tag text, back to front so earlier offsets stay valid
  // across tags. Within one tag the snapshot keeps node-local offsets
  // correct even when the tag spans several highlighter text nodes.
  for (const tag of [...tags].reverse()) {
    for (const { node, start } of collectCodeTextNodes(codeEl)) {
      const from = Math.max(tag.from, start);
      const to = Math.min(tag.to, start + node.data.length);
      if (from >= to) continue;
      node.deleteData(from - start, to - from);
    }
  }
  applyCodeSpans(codeEl, spans);
  // Obsidian's syntax highlighter may re-render the block later from its
  // (now clean) text, wiping the styled wrappers. Re-apply them once.
  const observer = new MutationObserver(() => {
    observer.disconnect();
    if (
      (codeEl.textContent ?? "").length === expectedLength &&
      !codeEl.querySelector("[data-nf-code]")
    ) {
      applyCodeSpans(codeEl, spans);
    }
  });
  observer.observe(codeEl, { childList: true, subtree: true });
}

