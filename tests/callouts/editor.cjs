const assert = require("node:assert/strict");
const { loadTs } = require("../helpers/load-module.cjs");

const { createCalloutEditor } = loadTs("src/features/callouts/editor.ts");
const editor = createCalloutEditor({
  CODE_LANGUAGE_LIST: [],
  RE_LEADING_WS: /^[ \t]*/,
  splitQuoteMarkers(text, depth) {
    assert.equal(depth, 0);
    return { prefix: "", rest: text };
  },
});

assert.equal(
  editor.fenceRowTextStart("    code", {
    quoteDepth: 0,
    bodyPrefix: "  ",
  }),
  2
);

console.log("Callout fence text starts account for the injected quote splitter.");

// Rendering fixes only generated TL;DR titles, including colored and nested
// callouts, while leaving an explicitly written title untouched.
const { createCalloutModel } = loadTs('src/features/callouts/model.ts');
const { fixDefaultTldrTitles } = loadTs('src/app/markdown-postprocessor.ts');
const { scanFences, fenceAt } = loadTs('src/features/code-blocks/fence-model.ts');
const model = createCalloutModel({
  quoteDepth: line => (line.match(/^\s*((?:>[ \t]*)+)/)?.[1].match(/>/g) || []).length,
});
assert.equal(model.defaultCalloutTitle('tl;dr'), 'TL;DR');
assert.equal(model.defaultCalloutTitle('note'), 'Note');
function callout(title) {
  const inner = {textContent:title};
  return {inner, querySelector(selector) { assert.equal(selector, ':scope > .callout-title > .callout-title-inner'); return inner; }};
}
function render(source, elements, start = 0, end = source.split('\n').length - 1) {
  const el = {matches:()=>false, querySelectorAll:()=>elements};
  const ctx = {getSectionInfo:()=>({text:source,lineStart:start,lineEnd:end})};
  fixDefaultTldrTitles(el, ctx, {cachedFences:scanFences, fenceAt, calloutHeaderAt:model.calloutHeaderAt});
}
const generated = callout('Tl;dr');
const custom = callout('Tl;dr');
const nested = callout('Tl;dr');
render('intro\n\n> [!tl;dr|nf-red]-\n> content\n\n> [!tl;dr] Tl;dr\n> content\n\n> [!note]\n>> [!tl;dr]\n>> content\n\n```\n> [!tl;dr]\n```', [generated,custom,nested], 2);
assert.equal(generated.inner.textContent, 'TL;DR');
assert.equal(custom.inner.textContent, 'Tl;dr');
assert.equal(nested.inner.textContent, 'TL;DR');
const mismatch = callout('Tl;dr');
render('> [!tl;dr]\n\n> [!tl;dr]', [mismatch]);
assert.equal(mismatch.inner.textContent, 'Tl;dr');
