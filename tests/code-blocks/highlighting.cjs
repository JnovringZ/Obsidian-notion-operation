const assert = require("node:assert/strict");
const { loadTs } = require("../helpers/load-module.cjs");
const {
  legacyCodeMirror,
  resolveLegacyMode,
  legacyTokenClass,
  tokenizeCodeLines,
} = loadTs("src/features/code-blocks/quoted-highlighting.ts");

class StringStream {
  constructor(text) { this.text = text; this.start = 0; this.pos = 0; }
  eol() { return this.pos >= this.text.length; }
}
const cm = {
  StringStream,
  findModeByName(name) { return name === "ts" ? { mime: "text/typescript" } : null; },
  getMode(_config, spec) {
    if (spec === "text/typescript") return {
      name: "typescript",
      startState: () => ({ first: true }),
      token(stream, state) {
        const startsWithSpace = stream.text[stream.pos] === " ";
        while (stream.pos < stream.text.length && stream.text[stream.pos] === " ") stream.pos++;
        if (!startsWithSpace) {
          while (stream.pos < stream.text.length && stream.text[stream.pos] !== " ") stream.pos++;
        }
        const style = state.first ? "keyword line-number" : "variable-2";
        state.first = false;
        return style;
      },
    };
    return { name: "null", token(stream) { stream.pos = stream.text.length; } };
  },
};

assert.equal(legacyCodeMirror({ CodeMirror: cm }), cm);
assert.equal(legacyCodeMirror({}), null);
const mode = resolveLegacyMode(cm, "ts");
assert.equal(mode.name, "typescript");
assert.equal(resolveLegacyMode(cm, "unknown"), null);
assert.equal(legacyTokenClass("keyword line-number variable-2"), "cm-keyword cm-variable-2");
assert.deepEqual(tokenizeCodeLines(cm, mode, ["const name", "", "value"]), [
  [
      { from: 0, to: 5, cls: "cm-keyword" },
      { from: 5, to: 6, cls: "cm-variable-2" },
      { from: 6, to: 10, cls: "cm-variable-2" },
  ],
  [],
  [{ from: 0, to: 5, cls: "cm-variable-2" }],
]);

console.log("Legacy code-mode lookup and token span generation passed.");
