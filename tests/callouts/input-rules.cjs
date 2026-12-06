const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.join(__dirname, "../..");
const result = esbuild.buildSync({
  entryPoints: [path.join(root, "src/features/callouts/input-rules.ts")],
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  external: ["@codemirror/state"],
});
const filename = path.join(__dirname, "input-rules-test-bundle.cjs");
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = module.paths;
loaded._compile(result.outputFiles[0].text, filename);

const { createCalloutInputRules } = loaded.exports;
const rules = createCalloutInputRules({
  calloutTypes: ["note", "tip", "abstract"].map((type) => ({ type })),
  calloutAliases: { hint: "tip" },
  toggleType: "nf-toggle",
  isBlankLine: (text) => /^\s*$/.test(text),
  isQuoteLine: (text) => /^\s*>/.test(text),
  cachedFences: () => [],
  fenceAt: () => null,
});

assert.deepEqual(rules.inputRuleExpansion(">!", { toggles: true }), { from: 0, insert: "> [!note] " });
assert.deepEqual(rules.inputRuleExpansion(">!hint", { toggles: true }), { from: 0, insert: "> [!tip] " });
assert.deepEqual(rules.inputRuleExpansion(">!fold", { toggles: true }), { from: 0, insert: "> [!nf-toggle]+ " });
assert.equal(rules.inputRuleExpansion(">!fold", { toggles: false }), null);
assert.equal(rules.inputRuleExpansion(">!not-a-callout", { toggles: true }), null);
assert.deepEqual(rules.inputRuleExpansion("- []", { toggles: true }), { from: 0, insert: "- [ ] " });
assert.deepEqual(rules.inputRuleExpansion("》", { toggles: true }), { from: 0, insert: "> " });
assert.deepEqual(rules.inputRuleExpansion(">!", { toggles: true, above: "paragraph" }), {
  from: 0,
  insert: "\n> [!note] ",
});

console.log("Callout, toggle, task, and quoted-line input rules passed.");
