const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.join(__dirname, "../..");
const result = esbuild.buildSync({
  entryPoints: [path.join(root, "src/features/columns/widths.ts")],
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
});
const filename = path.join(__dirname, "widths-test-bundle.cjs");
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = module.paths;
loaded._compile(result.outputFiles[0].text, filename);

const { createColumnWidthTools } = loaded.exports;
const tools = createColumnWidthTools({
  parseColumnsSource: (lines) => lines[0] === "> [!nf-cols]"
    ? { columns: [{ headerIndex: 1 }, { headerIndex: 3 }] }
    : null,
  withCalloutMetaToken: (line, matches, replacement) => {
    const tokens = line.match(/\|([^\]]*)/)?.[1]?.split(/\s+/) ?? [];
    const index = tokens.findIndex(matches);
    if (index < 0 && replacement == null) return line;
    if (index < 0) tokens.push(replacement);
    else if (replacement == null) tokens.splice(index, 1);
    else tokens[index] = replacement;
    return line.replace(/\|[^\]]*/, tokens.length ? `|${tokens.join(" ")}` : "");
  },
});

assert.equal(tools.columnWidthPercent("blue 35"), 35);
assert.equal(tools.columnWidthPercent("9"), null);
assert.equal(tools.columnWidthPercent("95"), null);
assert.deepEqual(tools.columnPercentsFromWidths([1, 1, 1]), [34, 33, 33]);
assert.deepEqual(tools.columnPercentsFromWidths([1, 1000]), [10, 90]);
assert.equal(tools.columnPercentsFromWidths([0, 0]).reduce((sum, value) => sum + value, 0), 100);
assert.deepEqual(tools.resizedColumnPixels([200, 200], 0, 80), [280, 120]);
assert.deepEqual(tools.resizedColumnPixels([200, 200], 0, 1000), [328, 72]);
assert.equal(tools.columnResizeCommits(10, 12), false);
assert.equal(tools.columnResizeCommits(10, 13), true);
assert.deepEqual(tools.setColumnWidths([
  "> [!nf-cols]",
  "> > [!nf-col|20 nf-red]",
  "> > First",
  "> > [!nf-col|80]",
  "> > Second",
], [35, null]), [
  "> [!nf-cols]",
  "> > [!nf-col|35 nf-red]",
  "> > First",
  "> > [!nf-col]",
  "> > Second",
]);

console.log("Column width parsing, normalization, and resize calculations passed.");
