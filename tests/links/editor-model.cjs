const assert = require("node:assert/strict");
const { loadTs } = require("../helpers/load-module.cjs");

const {
  linkSavePlan,
  linkUnlinkChange,
  wikiLinkUnlinkChange,
} = loadTs("src/features/links/editor-model.ts", { obsidian: {} });
const { enclosingMarkdownLink, enclosingWikiLink } = loadTs("src/features/links/markdown-links.ts");

const markdown = enclosingMarkdownLink("Read [guide](https://example.com)", 8, 13);
assert(markdown);
assert.deepEqual(
  linkSavePlan({
    lineText: "Read [guide](https://example.com)",
    lineFrom: 0,
    sel: { from: 5, to: 17 },
    md: markdown,
    wiki: null,
    text: "manual",
    dest: "https://example.org/path",
    resolves: false,
    useMarkdownLinks: true,
  }),
  {
    from: 5,
    to: 33,
    insert: "[manual](https://example.org/path)",
    caret: 39,
  }
);

const wikiLine = "Open [[Folder/Note#Heading|label]]";
const wiki = enclosingWikiLink(wikiLine, 13, 18);
assert(wiki);
assert.equal(
  linkSavePlan({
    lineText: wikiLine,
    lineFrom: 0,
    sel: { from: wiki.start, to: wiki.end },
    md: null,
    wiki,
    text: "renamed",
    dest: "Folder/Note#Heading",
    resolves: true,
    useMarkdownLinks: false,
  }).insert,
  "[[Folder/Note#Heading|renamed]]"
);

assert.equal(
  linkSavePlan({
    lineText: "label",
    lineFrom: 12,
    sel: { from: 12, to: 17 },
    md: null,
    wiki: null,
    text: "Label",
    dest: "  ",
    resolves: false,
    useMarkdownLinks: true,
  }),
  null
);

const line = "[manual](https://example.com)";
const link = enclosingMarkdownLink(line, 2, 8);
const unlink = linkUnlinkChange(10, line, link);
assert.equal(unlink.insert, "manual");
assert.equal(unlink.from, 10);
assert.equal(unlink.to, 39);
assert.equal(wikiLinkUnlinkChange(0, wikiLine, wiki).insert, "label");

console.log("Markdown and wikilink editing plans passed.");
