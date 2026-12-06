const assert = require("node:assert/strict");
const { Text } = require("@codemirror/state");
const { loadTs } = require("../helpers/load-module.cjs");

const {
  cachedFences,
  codeCaptionMeta,
  fenceAt,
  fenceBodyRange,
  fenceBodyText,
  fenceLineParts,
  isMultitabsFence,
  scanFences,
} = loadTs("src/features/code-blocks/fence-model.ts");

const plain = Text.of(["Before", "```js", "  const x = 1;", "```", "After"]);
const plainFences = scanFences(plain);
assert.equal(plainFences.length, 1);
assert.equal(plainFences[0].closed, true);
assert.equal(fenceAt(plainFences, 3), plainFences[0]);
assert.equal(fenceAt(plainFences, 5), null);
assert.equal(fenceBodyText(plain, plainFences[0]), "  const x = 1;");
assert.equal(fenceBodyRange(plain, plain.line(3).from, plain.line(3).to, plainFences), plainFences[0]);
assert.equal(fenceBodyRange(plain, plain.line(2).from, plain.line(3).to, plainFences), null);
assert.equal(cachedFences(plain), cachedFences(plain));

const quoted = Text.of(["> - ```js", ">   const x = 1;", ">   ```"]);
const quotedFence = scanFences(quoted)[0];
assert.equal(quotedFence.quoteDepth, 1);
assert.equal(quotedFence.markerOpener, true);
assert.equal(fenceBodyText(quoted, quotedFence), "const x = 1;");

const unclosed = Text.of(["> ```js", "> code", "plain text"]);
const unclosedFence = scanFences(unclosed)[0];
assert.equal(unclosedFence.closed, false);
assert.equal(unclosedFence.endLine, 2);

const tabs = Text.of([
  "```multitabs",
  "tab: One",
  "text",
  "```",
  '<small class="nf-caption" data-nf-kind="code" data-nf-collapsed="true">Tabs</small>',
]);
const tabsFence = scanFences(tabs)[0];
assert.equal(isMultitabsFence(tabs, tabsFence), true);
assert.equal(codeCaptionMeta(tabs, tabsFence).collapsed, false);
assert.equal(fenceLineParts("- > ```js").quoteDepth, 1);

console.log("Fenced code scanning, ranges, captions, and nested forms passed.");
