const assert = require("node:assert/strict");
const { EditorState } = require("@codemirror/state");
const { loadTs } = require("../helpers/load-module.cjs");
const { CommentController } = loadTs(
  "src/features/comments/controller.ts",
  { obsidian: { Notice: class {}, setIcon() {} } },
  ["@codemirror/state", "@codemirror/view"]
);

const source = 'Keep <span class="nf-cmt" data-nf-cmt="note &amp; more">these words</span> visible';
const state = EditorState.create({ doc: source });
const dispatched = [];
const view = {
  state,
  dom: { isConnected: true, ownerDocument: {} },
  dispatch(spec) { dispatched.push(spec); },
};
let enabled = true;
const controller = new CommentController({
  operations: {},
  enabled: () => enabled,
  identity: () => "note.md",
});

const openAt = source.indexOf("these words");
controller.resolve(view, openAt);
assert.equal(dispatched.length, 1);
assert.equal(dispatched[0].userEvent, "delete.comment");
assert.equal(dispatched[0].changes.length, 2);
assert.equal(source.slice(dispatched[0].changes[0].from, dispatched[0].changes[0].to),
  '<span class="nf-cmt" data-nf-cmt="note &amp; more">');
assert.equal(source.slice(dispatched[0].changes[1].from, dispatched[0].changes[1].to), "</span>");

enabled = false;
controller.resolve(view, openAt);
assert.equal(dispatched.length, 1);

console.log("Comment resolve removes both tags and honors the feature setting.");
