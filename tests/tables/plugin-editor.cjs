const assert = require("node:assert/strict");
const { Text } = require("@codemirror/state");
const { loadTs } = require("../helpers/load-module.cjs");
const tables = loadTs("src/features/tables/model.ts");
const { createTablePluginEditor } = loadTs("src/features/tables/plugin-editor.ts", { obsidian: {} });

let documentText = "| Name | Value |\n| --- | --- |\n| alpha | 1 |";
const dispatches = [];
const view = {
  get state() { return { doc: Text.of(documentText.split("\n")) }; },
  dispatch(spec) {
    dispatches.push(spec);
    const change = spec.changes;
    documentText = documentText.slice(0, change.from) + change.insert + documentText.slice(change.to);
  },
};
const editor = {
  getCursor() { return { line: 2, ch: 10 }; },
};
const host = { editorView: () => view };
const tools = createTablePluginEditor({
  ...tables,
  cachedFences: () => [],
  getTableRange: (_doc, line) => line >= 1 && line <= 3 ? { startLine: 1, endLine: 3 } : null,
  COLOR_LABELS: {},
  PALETTE_COLORS: [],
  TABLE_STRUCTURE_ROWS: [],
  TABLE_DELETE_ICONS: { row: "row", column: "column" },
  t: (value) => value,
});

const context = tools.tableCtx(host, editor);
assert.equal(context.row, 2);
assert.equal(context.col, 1);
tools.editTable(host, editor, (text, row) => tables.tableInsertRow(text, row, "below"),
  (row, col, oldText) => ({ row: tables.tableInsertRowIndex(oldText, row, "below"), col }));
assert.equal(dispatches.length, 1);
assert.equal(dispatches[0].userEvent, "input");
assert.equal(documentText.split("\n").length, 4);
assert(dispatches[0].selection.anchor > dispatches[0].changes.from);

const unchanged = documentText;
tools.editTable(host, editor, (text) => text);
assert.equal(documentText, unchanged);
assert.equal(dispatches.length, 1);

console.log("Table editor context, edit dispatch, and cursor remapping passed.");
