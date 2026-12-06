const assert = require("node:assert/strict");
const { loadTs } = require("../helpers/load-module.cjs");
const styles = loadTs("src/features/styles/presets.ts");
const { createInlineColorTools } = loadTs("src/features/styles/inline-color.ts");

const migration = styles.migrateStyleSettings({
  styleSchema: 0,
  calloutStyle: "header",
  listMarkerColor: "custom",
  inlineCodeColor: "red",
});
assert.equal(migration.styleSchema, styles.STYLE_SCHEMA);
assert.equal(migration.calloutStyle, "auto");
assert.equal(migration.listMarkerColor, undefined);
assert.equal(migration.inlineCodeColor, "auto");
assert.equal(migration.tableHeaderColor, "auto");
assert.equal(migration.listMarkerColor, undefined);
assert.equal(styles.migrateStyleSettings({ styleSchema: 0, listMarkerColor: "custom" }).listMarkerColor, undefined);
assert.deepEqual(styles.migrateStyleSettings({ styleSchema: styles.STYLE_SCHEMA }), {});
const normalized = styles.normalizeStyleSettings({ palette: "unknown", look: "unknown", paletteSurface: "bad" });
assert.equal(normalized.palette, "classic");
assert.equal(normalized.look, "classic");
assert.equal(normalized.paletteSurface, "theme");

const inline = createInlineColorTools({
  paletteColors: ["red", "blue"],
  paletteTextColor: (name) => `text-${name}`,
  paletteTint: (name, alpha) => `bg-${name}-${alpha}`,
  formatAcrossLines: () => false,
  getWrapState: () => "none",
  toggleWrap() {},
  selectionTouchesHtmlPair: () => false,
  convertAdjacentMarkersToTags() {},
  selectionOutOfTags: () => false,
});
assert.equal(inline.paletteChoice("red", "color"), "red");
assert.equal(inline.paletteChoice("invalid", "bg"), null);
assert.equal(inline.paletteChoice("default", "bg"), "default");
assert.equal(inline.currentColorCss("blue", "color"), "text-blue");
assert.equal(inline.currentColorCss("default", "bg"), "var(--text-highlight-bg)");
assert.deepEqual(inline.findMathRanges("$x$ and ` $no$ `\n$$y+z$$").map(({ from, to, bodyFrom, bodyTo, display }) =>
  ({ from, to, bodyFrom, bodyTo, display })
), [
  { from: 0, to: 3, bodyFrom: 1, bodyTo: 2, display: false },
  { from: 17, to: 24, bodyFrom: 19, bodyTo: 22, display: true },
]);
assert.equal(inline.withMathColorClass("x", "color", "red"), "\\class{mjx-nf-red}{x}");
assert.equal(inline.withMathColorClass("x", "bg", "blue"), "\\class{mjx-nfbg-blue}{x}");
assert.equal(inline.withMathColorClass("\\class{mjx-nf-red}{x}", "color", null), "x");

const settings = loadTs("src/app/settings.ts", { obsidian: {} });
const factions = loadTs("src/features/styles/faction-colors.ts").FACTION_COLORS;
for (const faction of factions) {
  assert.equal(settings.paletteTextColor(faction.id), faction.hex);
  assert.equal(settings.paletteTint(faction.id, 0.18), `rgba(${faction.rgb}, 0.18)`);
}
const factionInline = createInlineColorTools({
  paletteColors: factions.map(({ id }) => id),
  paletteTextColor: settings.paletteTextColor,
  paletteTint: settings.paletteTint,
  formatAcrossLines: () => false, getWrapState: () => "none", toggleWrap() {},
  selectionTouchesHtmlPair: () => false, convertAdjacentMarkersToTags() {}, selectionOutOfTags: () => false,
});
for (const faction of factions) {
  assert.equal(factionInline.paletteForCss(faction.hex), faction.id);
  assert.equal(factionInline.paletteChoice(faction.id, "color"), faction.id);
  assert.equal(factionInline.withMathColorClass("x", "color", faction.id), `\\class{mjx-nf-${faction.id}}{x}`);
}

console.log("Style migrations, color selection, and math color encoding passed.");
