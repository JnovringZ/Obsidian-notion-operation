const assert = require("node:assert/strict");
const { Text } = require("@codemirror/state");
const { loadTs } = require("../helpers/load-module.cjs");
const { encodeCommentAttr, decodeCommentAttr, buildCommentWrap } = loadTs("src/features/comments/markup.ts");
const { collectComments } = loadTs("src/features/comments/list.ts");

const comment = 'A "quoted" note & <tag>\n第二行';
const encoded = encodeCommentAttr(comment);
assert.equal(encoded, "A &quot;quoted&quot; note &amp; &lt;tag&gt;&#10;第二行");
assert.equal(decodeCommentAttr(encoded), comment);
assert.equal(decodeCommentAttr("&amp;#10;"), "&#10;");
assert.equal(
  buildCommentWrap("selected text", comment),
  `<span class="nf-cmt" data-nf-cmt="${encoded}">selected text</span>`
);
assert.equal(buildCommentWrap("two\nlines", "note"), null);
assert.equal(buildCommentWrap("selected", "  \n  "), null);

const marked = buildCommentWrap("selected text", comment);
const entries = collectComments(Text.of([`Before ${marked} after`, "plain text"]));
assert.equal(entries.length, 1);
assert.equal(entries[0].line, 1);
assert.equal(entries[0].anchorText, "selected text");
assert.equal(entries[0].note, comment);
assert.equal(entries[0].from, entries[0].openFrom + marked.indexOf(">") + 1);

console.log("Comment markup escaping and selection validation passed.");
