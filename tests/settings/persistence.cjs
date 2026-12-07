const assert = require("node:assert/strict");
const { loadTs } = require("../helpers/load-module.cjs");
const { DEFAULT_SETTINGS, loadedSettings, persistedSettings, editorSensitiveKey, noteStyleKey } =
  loadTs("src/app/settings.ts", { obsidian: {} });

const loaded = loadedSettings({ lastTextColor: "blue", lastHighlightColor: 7, dragHandles: false });
assert.equal(loaded.settings.htmlEmbed, true);
assert.equal(loadedSettings({ htmlEmbed: false }).settings.htmlEmbed, false);
assert.equal(loadedSettings({ htmlEmbed: "false" }).settings.htmlEmbed, true);
loaded.settings.htmlEmbed = false;
assert.equal(persistedSettings(loaded.settings, "1.2.3").htmlEmbed, false);
assert.equal(loadedSettings(persistedSettings(loaded.settings, "1.2.3")).settings.htmlEmbed, false);
assert.equal(loaded.persist, false);
assert.equal(loaded.settings.dragHandles, DEFAULT_SETTINGS.dragHandles);
assert.equal(loaded.settings.marathonFactionColors, false);
loaded.settings.marathonFactionColors = true;
assert.equal(persistedSettings(loaded.settings, "1.2.3").marathonFactionColors, true);
assert.equal(loadedSettings({ marathonFactionColors: true }).settings.marathonFactionColors, true);
assert.equal(loadedSettings({ marathonFactionColors: "true" }).settings.marathonFactionColors, false);
assert.equal(loaded.settings.lastTextColor, "blue");
assert.equal(loaded.settings.lastHighlightColor, null);
loaded.settings.lastTextColor = null;
assert.equal(loaded.settings.lastTextColor, null);

const preferences = { ...loaded.settings };
const beforeEditorKey = editorSensitiveKey(preferences);
const beforeStyleKey = noteStyleKey(preferences);
preferences.palette = "nord";
assert.equal(editorSensitiveKey(preferences), beforeEditorKey);
assert.notEqual(noteStyleKey(preferences), beforeStyleKey);
const styleKeyWithPalette = noteStyleKey(preferences);
preferences.calloutEditing = false;
assert.notEqual(editorSensitiveKey(preferences), beforeEditorKey);
assert.equal(noteStyleKey(preferences), styleKeyWithPalette);

const saved = persistedSettings(preferences, "1.2.3");
assert.equal(saved.lastSeenVersion, "1.2.3");
assert.equal(saved.palette, "nord");

const { createPluginSettingsController } = loadTs("src/app/plugin-settings.ts");
const controller = createPluginSettingsController({});
let savedData;
controller.persistSettings({
  settings: loaded.settings,
  savedData: { htmlEmbed: true, htmlEmbedHeight: 300, browserEmbedHeight: 450, unrelated: "preserved" },
  manifest: { version: "1.2.3" },
  saveData(data) { savedData = data; return Promise.resolve(); },
});
assert.equal(savedData.htmlEmbed, false);
assert.equal('htmlEmbedHeight' in savedData, false);
assert.equal('browserEmbedHeight' in savedData, false);
assert.equal(savedData.unrelated, "preserved");

console.log("Settings defaults, remembered state, and persistence keys passed.");
