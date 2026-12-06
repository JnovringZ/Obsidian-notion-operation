const assert = require("node:assert/strict");
const { loadTs } = require("../helpers/load-module.cjs");
const table = loadTs("src/features/tables/model.ts");

const source = "| Name | Score |\n| --- | --- |\n| Zoe | 9 |\n| Amy | 4 |";
const inserted = table.tableInsertColumn(source, 1, "right");
assert.equal(table.parseRow(inserted.split("\n")[0]).length, 3);
assert.equal(table.parseRow(inserted.split("\n")[2]).length, 3);

const deleted = table.tableDeleteRow(source, 2);
assert.equal(deleted.split("\n").length, 3);
assert.equal(table.tableDeleteRow(source, 1), source);

const moved = table.tableMoveRow(source, 3, -1);
assert.equal(table.parseRow(moved.split("\n")[2])[0], "Amy");
assert.equal(table.parseRow(table.tableMoveRow(source, 2, -1).split("\n")[2])[0], "Zoe");

const sorted = table.tableSortByColumn(source, 1, "asc");
assert.equal(table.parseRow(sorted.text.split("\n")[2])[0], "Amy");
assert.equal(table.parseRow(sorted.text.split("\n")[3])[0], "Zoe");
assert.equal(sorted.rowMap[3], 2);

const aligned = table.tableSetAlignment(source, 1, "center");
assert.equal(table.tableColumnAlignment(aligned, 1), "center");
const colored = table.setCellBgAt(source, 2, 0, "blue");
assert.equal(table.cellBgColorAt(colored, 2, 0), "blue");
assert.equal(table.tableBgColor(table.tableWithBg(source, "rose")), "rose");

console.log("Table row/column edits, movement, sorting, alignment, and colors passed.");
