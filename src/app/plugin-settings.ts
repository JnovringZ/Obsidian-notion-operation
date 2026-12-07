import { Editor, Notice } from "obsidian";
import { EditorView } from "@codemirror/view";
import {
  editorSensitiveKey,
  loadedSettings,
  noteStyleEnv,
  noteStyleKey,
  PALETTE_COLORS,
  persistedSettings,
  type OperationLikeSettings,
  type PaletteColor,
} from "./settings";
import { applyBodyStyle, computeBodyStyle } from "../features/styles";
import type { BodyStyle, NoteStyleHost, NoteStyleSettings } from "../features/styles";
import { t } from "../shared/i18n";
import { FACTION_COLOR_IDS } from "../features/styles/faction-colors";

export function createPluginSettingsController(deps: Record<string, any>) {
  const {
    tocOptionsFor,
    paletteChoice,
    textColors,
    backgroundColors,
    applyDefaultHighlight,
    applyTextColor,
    applyHighlightColor,
  } = deps;

  function setBodyClass(plugin: any, doc: Document, cls: string, on: boolean): void {
    plugin.bodyClassesSet.add(cls);
    doc.body.classList.toggle(cls, on);
  }

  function setBodyVar(plugin: any, doc: Document, name: string, value: string | null): void {
    plugin.bodyVarsSet.add(name);
    if (value == null) doc.body.style.removeProperty(name);
    else doc.body.style.setProperty(name, value);
  }

  function styleDocuments(plugin: any): Document[] {
    const docs = new Set<Document>([document]);
    try {
      plugin.app.workspace.iterateAllLeaves((leaf: any) => {
        const doc = leaf.view?.containerEl?.ownerDocument;
        if (doc?.body) docs.add(doc);
      });
    } catch {
      // The workspace may not be laid out yet.
    }
    return [...docs];
  }

  function applyNoteStyle(
    plugin: any,
    docs: Document[] = styleDocuments(plugin),
    style?: BodyStyle
  ): void {
    const computed = style ?? computeBodyStyle(plugin.settings, noteStyleEnv);
    for (const doc of docs) {
      try {
        applyBodyStyle(doc.body, computed);
      } catch (error) {
        console.error("Notion Operation: applying the note style failed", error);
      }
    }
  }

  function tocOptions(plugin: any, view: EditorView) {
    return tocOptionsFor(plugin.app, view);
  }

  function noteStyleHost(plugin: any): NoteStyleHost {
    return {
      app: plugin.app,
      get settings() {
        return plugin.settings;
      },
      save: async () => {
        await plugin.saveSettings();
        plugin.settingTab?.noteStyleChangedIfShown();
      },
      apply: () => plugin.applyNoteStyle(),
      preview: (settings: NoteStyleSettings) => plugin.previewNoteStyle(settings),
      dependsOn: () => {},
      changed: () => plugin.settingTab?.noteStyleChangedIfShown(),
    };
  }

  function previewNoteStyle(plugin: any, settings: NoteStyleSettings): void {
    applyNoteStyle(plugin, styleDocuments(plugin), computeBodyStyle(settings, noteStyleEnv));
  }

  function applyBodyState(plugin: any, doc: Document, style?: BodyStyle): void {
    const settings = plugin.settings as OperationLikeSettings;
    setBodyClass(plugin, doc, "nf-clean", settings.cleanRendering);
    setBodyVar(plugin, doc, "--nf-caption-hint", JSON.stringify(t("Add caption")));
    setBodyVar(
      plugin,
      doc,
      "--nf-toggle-empty-hint",
      JSON.stringify(t("Empty toggle. Click to add content."))
    );
    setBodyClass(plugin, doc, "nf-callout-menu", settings.calloutEditing);
    setBodyClass(plugin, doc, "nf-code-block-edit", settings.codeBlockEditing);
    setBodyClass(plugin, doc, "nf-columns", settings.columnLayout);
    setBodyClass(plugin, doc, "nf-toggles", settings.toggleBlocks);
    setBodyClass(plugin, doc, "nf-comments", settings.commenting);
    setBodyClass(plugin, doc, "nf-tables", settings.tableStyle);
    setBodyClass(plugin, doc, "nf-table-stripes", settings.tableStripes);
    applyNoteStyle(plugin, [doc], style);
  }

  function applyCleanClass(plugin: any): void {
    const style = computeBodyStyle(plugin.settings, noteStyleEnv);
    for (const doc of styleDocuments(plugin)) {
      try {
        applyBodyState(plugin, doc, style);
      } catch (error) {
        console.error("Notion Operation: applying body classes failed", error);
      }
    }
    if (plugin.settings.cleanRendering) {
      for (const diagram of Array.from(document.querySelectorAll<HTMLElement>(".mermaid"))) {
        plugin.mermaidRenderer.enhance(diagram);
      }
    }
  }

  async function loadSettings(plugin: any): Promise<void> {
    const data = ((await plugin.loadData()) ?? null) as
      | (Partial<OperationLikeSettings> & { lastSeenVersion?: string })
      | null;
    plugin.lastSeenVersion = data ? data.lastSeenVersion ?? "" : undefined;
    plugin.savedData = data ? { ...data } : {};
    const loaded = loadedSettings(data);
    plugin.settings = loaded.settings;
    if (loaded.persist) await plugin.persistSettings();
  }

  function persistSettings(plugin: any): Promise<void> {
    const state = persistedSettings(plugin.settings, plugin.manifest.version);
    const savedData = { ...plugin.savedData };
    delete savedData.htmlEmbedHeight;
    delete savedData.browserEmbedHeight;
    return plugin.saveData({
      ...state,
      ...savedData,
      htmlEmbed: state.htmlEmbed,
      marathonFactionColors: state.marathonFactionColors,
      lastTextColor: state.lastTextColor,
      lastHighlightColor: state.lastHighlightColor,
      lastSeenVersion: state.lastSeenVersion,
    });
  }

  function rememberColor(plugin: any, kind: "color" | "bg", name: PaletteColor | "default"): void {
    const key = kind === "color" ? "lastTextColor" : "lastHighlightColor";
    if (plugin.settings[key] === name) return;
    plugin.settings[key] = name;
    void persistSettings(plugin);
  }

  function applyLastColor(plugin: any, view: EditorView, kind: "color" | "bg"): void {
    const last = paletteChoice(
      kind === "color" ? plugin.settings.lastTextColor : plugin.settings.lastHighlightColor,
      kind
    );
    if (!last || (!plugin.settings.marathonFactionColors && FACTION_COLOR_IDS.includes(last as any)) || view.state.selection.main.empty) {
      new Notice(t("Pick a color from the toolbar first"));
      return;
    }
    if (last === "default") {
      applyDefaultHighlight(view);
      return;
    }
    const index = [...PALETTE_COLORS, ...FACTION_COLOR_IDS].indexOf(last as any);
    if (kind === "color") applyTextColor(view, textColors()[index]);
    else applyHighlightColor(view, backgroundColors()[index]);
  }

  async function saveSettings(plugin: any): Promise<void> {
    plugin.operations.check();
    await persistSettings(plugin);
    applyCleanClass(plugin);
    const key = editorSensitiveKey(plugin.settings);
    const styleKey = noteStyleKey(plugin.settings);
    if (key !== plugin.editorOptionsKey) {
      plugin.editorOptionsKey = key;
      plugin.app.workspace.updateOptions();
    } else if (styleKey !== plugin.noteStyleOptionsKey) {
      for (const leaf of plugin.app.workspace.getLeavesOfType("markdown")) {
        const editor = (leaf.view as { editor?: Editor }).editor;
        if (editor) plugin.editorView(editor)?.requestMeasure();
      }
    }
    plugin.noteStyleOptionsKey = styleKey;
  }

  return {
    setBodyClass,
    setBodyVar,
    styleDocuments,
    applyNoteStyle,
    tocOptions,
    noteStyleHost,
    previewNoteStyle,
    applyBodyState,
    applyCleanClass,
    loadSettings,
    persistSettings,
    rememberColor,
    applyLastColor,
    saveSettings,
  };
}
