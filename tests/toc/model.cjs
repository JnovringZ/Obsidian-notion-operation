const assert = require("node:assert/strict");
const { Text } = require("@codemirror/state");
const { loadTs } = require("../helpers/load-module.cjs");
const { scanHeadings, buildTocMarkdown, findTocBlocks, refreshTocChanges } = loadTs("src/features/toc/model.ts");

const doc = Text.of([
  "# Home",
  "## Planning",
  "### Week 1",
  "```md",
  "# code heading",
  "```",
  "> ## Quoted heading",
  "## Notes",
  "<!-- nf-toc -->",
]);
const headings = scanHeadings(doc);
assert.deepEqual(headings.map(({ heading, level }) => [heading, level]), [
  ["Home", 1],
  ["Planning", 2],
  ["Week 1", 3],
  ["Notes", 2],
]);
const toc = buildTocMarkdown(headings);
assert(toc.includes("- [[#Home]]"));
assert(toc.includes("\t- [[#Planning]]"));
assert(!toc.includes("code heading"));

const existing = Text.of(["<!-- nf-toc -->", "- old", "# Current"]);
const blocks = findTocBlocks(existing);
assert.equal(blocks.length, 1);
const changes = refreshTocChanges(existing, scanHeadings(existing));
assert.equal(changes.length, 1);
assert(changes[0].insert.includes("[[#Current]]"));

console.log("TOC heading scanning, nesting, and refresh plans passed.");
