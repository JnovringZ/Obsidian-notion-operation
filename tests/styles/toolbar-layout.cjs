const assert = require("node:assert/strict");
const { loadTs } = require("../helpers/load-module.cjs");
const layout = loadTs("src/features/styles/toolbar-layout.ts", {
  obsidian: { Platform: { isMacOS: true } },
});

assert.deepEqual(layout.toolbarPaneRect(
  { left: -10, right: 1200, top: 30, bottom: 900 },
  1000,
  800
), { left: 0, right: 1000, top: 30, bottom: 800 });
assert.deepEqual(layout.tableToolbarTop({
  tableTop: 200,
  tableBottom: 400,
  height: 40,
  paneTop: 100,
  paneBottom: 700,
  fallback: { top: 300, placement: "below" },
}), { top: 152, placement: "above", atTable: true });
assert.equal(layout.tableToolbarLeft({ tableLeft: 950, width: 200, paneLeft: 0, paneRight: 1000 }), 792);
assert.equal(layout.ariaKeyshortcuts("Mod+Shift+H"), "Meta+Shift+H");
assert.equal(layout.ariaKeyshortcuts("Ctrl+U", false), "Control+U");

console.log("Floating-toolbar bounds, placement, and shortcut labels passed.");
