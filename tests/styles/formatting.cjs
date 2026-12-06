const assert = require("node:assert/strict");
const { loadTs } = require("../helpers/load-module.cjs");
const { getWrapState, toggleWrap } = loadTs("src/features/styles/wrap-formatting.ts");
const { createDualFormatTools } = loadTs("src/features/styles/dual-format.ts");

function state(text, from, to) {
  return {
    doc: {
      length: text.length,
      sliceString(start, end) { return text.slice(start, end); },
    },
    selection: { main: { empty: from === to, from, to } },
  };
}

assert.equal(getWrapState(state("**word**", 2, 6), "**"), "outside");
assert.equal(getWrapState(state("**word**", 0, 8), "**"), "inside");
assert.equal(getWrapState(state("plain", 0, 5), "**"), "none");

const dispatched = [];
const view = { state: state("word", 0, 4), dispatch(spec) { dispatched.push(spec); } };
toggleWrap(view, "**", undefined, () => false);
assert.deepEqual(dispatched[0].changes, [
  { from: 0, insert: "**" },
  { from: 4, insert: "**" },
]);

const equationDispatches = [];
toggleWrap({ state: state("x+1", 0, 3), dispatch(spec) { equationDispatches.push(spec); } }, "$", undefined, () => false);
assert.deepEqual(equationDispatches[0].changes, [{ from: 0, insert: "$" }, { from: 3, insert: "$" }]);
assert.equal(getWrapState(state("$x+1$", 1, 4), "$"), "outside");

let wrapped = false;
const dual = createDualFormatTools({
  inFenceBody: () => false,
  getWrapState: (_state, _open, close) => close ? "none" : (wrapped ? "outside" : "none"),
  enclosingTagPair: () => null,
  formatAcrossLines: () => false,
  toggleWrap: (_view, marker) => { wrapped = !wrapped && marker === "**"; },
  removeTagPair() {},
  selectionTouchesHtmlPair: () => false,
});
dual.toggleDualFormat({}, "**", "<b>", "</b>");
assert.equal(wrapped, true);

console.log("Inline formatting wrap states and dual-format selection passed.");
