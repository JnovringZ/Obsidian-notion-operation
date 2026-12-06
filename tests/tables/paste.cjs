const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.join(__dirname, "../..");
const result = esbuild.buildSync({
  entryPoints: [path.join(root, "src/features/tables/paste.ts")],
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
});
const filename = path.join(__dirname, "paste-test-bundle.cjs");
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = module.paths;
loaded._compile(result.outputFiles[0].text, filename);

const { createTablePasteHelpers } = loaded.exports;
const helpers = createTablePasteHelpers({
  quoteMarkerPrefix: (line) => line.match(/^\s*>\s?/)?.[0] ?? null,
  buildQuotedPaste: (_line, _cursor, markdown) => markdown.split("\n").map((line) => `> ${line}`).join("\n"),
  formatTable: (markdown) => markdown,
  parseCalloutHeader: (line) => /^>\s*\[!/.test(line),
  quoteDepth: (line) => (line.match(/>/g) ?? []).length,
});

assert.deepEqual(helpers.splitDelimitedRow('"one, two",three', ","), ["one, two", "three"]);
assert.equal(helpers.htmlHasTable("<TABLE><tr></tr></TABLE>"), true);
assert.equal(helpers.htmlHasTable("<p>text</p>"), false);
assert.equal(helpers.delimitedTextToTable("a,b\nc") , "| a | b |\n| --- | --- |\n| c |  |");
assert.equal(helpers.blankPasteLine(">   "), true);
assert.equal(helpers.tablePasteReplacement("> ", "| a |\n| --- |"), "> | a |\n> | --- |");
assert.deepEqual(helpers.tablePasteLanding("", "after", "| a |\n| --- |"), {
  insert: "| a |\n| --- |\n\n",
  caretLineOffset: 2,
  caretCh: 0,
});

console.log("Table paste conversion, quote handling, and caret placement passed.");
