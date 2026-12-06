const assert = require("node:assert/strict");
const { Text } = require("@codemirror/state");
const { loadTs } = require("../helpers/load-module.cjs");
const { buildPasteLink, urlPasteContextAllowed } = loadTs("src/features/links/url-links.ts");
const { scanFences } = loadTs("src/features/code-blocks/fence-model.ts");

assert.equal(buildPasteLink("Open the guide", "https://example.com"), "[Open the guide](https://example.com)");
assert.equal(buildPasteLink("https://old.example", "https://new.example"), null);
assert.equal(buildPasteLink("two\nlines", "https://example.com"), null);

const prose = Text.of(["Read this paragraph", "and continue it"]);
assert.equal(urlPasteContextAllowed(prose, 5, 9, []), true);
const code = Text.of(["```md", "some text", "```"]);
const fences = scanFences(code);
assert.equal(urlPasteContextAllowed(code, code.line(2).from, code.line(2).to, fences), false);
assert.equal(urlPasteContextAllowed(Text.of(["[label](https://site.test/pa"]), 8, 10, []), false);

console.log("URL paste conversion and code/link context checks passed.");
