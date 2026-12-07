import { FACTION_COLORS } from "../features/styles/faction-colors";
import { COLOR_KEYS, COMPONENT_KEYS, NOTE_STYLE_DEFAULTS } from "../features/styles";
import type { StyleEnv } from "../features/styles";
import type { SlashColor } from "../features/slash-commands";

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export interface OperationLikeSettings {
  htmlEmbed: boolean;
  marathonFactionColors: boolean;
  dragHandles: boolean;
  slashCommands: boolean;
  floatingToolbar: boolean;
  cleanRendering: boolean;
  pasteUrlLinks: boolean;
  /** Pasting a bare URL fetches the page title → [Title](url). */
  pasteUrlTitles: boolean;
  /** Tab-separated text pasted on an empty line becomes a table. */
  pasteTableFromTsv: boolean;
  tableEditing: boolean;
  /** Quote/Callout QoL: smart Enter/Backspace, quoted pastes, type menu. */
  calloutEditing: boolean;
  /** Code block QoL: indent-keeping Enter, indent-level Backspace,
   *  fence auto-close, and Mod+Shift+Enter to exit below the block. */
  codeBlockEditing: boolean;
  /** Tab / Shift+Tab step a non-list block through the same nesting
   *  levels a sideways drag offers. */
  blockIndent: boolean;
  /** Markdown shorthand that expands as it is typed: ">!" opens a Callout,
   *  "[]" a to-do. */
  inputRules: boolean;
  /** Escape selects the block holding the caret, arrows walk the
   *  selection, Enter returns to writing. */
  blockSelectKey: boolean;
  /** Show placeholders for empty headings and list items. */
  emptyLineHint: boolean;
  /** Notion-style columns: [!nf-cols]/[!nf-col] callouts render side by
   *  side; slash commands, the block menu, and right-edge drops build them. */
  columnLayout: boolean;
  /** Notion-style toggles: a [!nf-toggle] callout renders as a bare
   *  triangle + title whose content folds away, state kept in the note. */
  toggleBlocks: boolean;
  /** Notion-style comments: selection-anchored notes stored in a span's
   *  data attribute, shown as a yellow anchor + 💬 icon. */
  commenting: boolean;
  /** Hovering commented text shows a card with the note, Edit and Resolve. */
  commentHoverCard: boolean;
  /** Hovering above a note's title offers an emoji icon and a cover
   *  (frontmatter icon / cover / cover-style), Notion-style. */
  /** Notion-like table chrome: square border, header wash, row hover. */
  tableStyle: boolean;
  /** Hide the plugin's own inline HTML color tags while editing. */
  concealHtml: boolean;
  /** Conceal inline Markdown formatting markers in Live Preview. */
  concealMarkdown: boolean;
  /** Conceal a heading's "#" run on the active line too, so a heading
   *  looks like one the moment it is typed. */
  concealHeadings: boolean;
  /** Backspace at the start of a list or to-do item removes its marker
   *  in one step, back to plain text at the same depth. */
  markerBackspace: boolean;
  /** Slash commands used lately, most recent first, so the empty menu
   *  leads with them across sessions. */
  /** The palette name (or "default" for the theme highlight) picked last
   *  from the toolbar, re-applied by the last-used commands and swatches. */
  lastTextColor: string | null;
  lastHighlightColor: string | null;
  /** moment.js formats the slash menu's date and time entries write. */
  dateFormat: string;
  timeFormat: string;
  /** "auto" (the default) follows the note palette; "default" (theme),
   *  "none", or a theme palette color name (red …) pins it. */
  tableHeaderColor: string;
  tableStripes: boolean;
  /** "auto" (the default) follows the note palette — the accent under
   *  Classic; "accent", "default" (theme), or a palette color pin it. */
  listMarkerColor: string;
  /** "auto" (the default) follows the note palette — neutral ink under
   *  Classic; "text", "accent", "default" (theme), or a palette color pin it. */
  quoteBarColor: string;
  /** "auto" (the default) follows the note palette — Notion's red ink
   *  under Classic; "default" (theme) or a palette color name pins it. */
  inlineCodeColor: string;
  /** "auto" (the default) follows the note palette — the theme's own
   *  colors under Classic; "default" keeps the active Obsidian theme; the
   *  other values apply a bundled syntax palette to fenced code blocks. */
  codeTheme: string;
  /** "auto" (the default) follows the note look; "header" keeps
   *  Obsidian's colored title strip on Callouts, "flat" is the Notion-like
   *  box whose title sits inside the body, and the rest are the look
   *  recipes' shapes (COMPONENTS.calloutStyle in style-presets). */
  calloutStyle: string;
  /** Note style (DESIGN-SPEC §4): a palette id and a look id — unknown ids
   *  read as "classic" — plus the palette's paper surface ("theme", "page",
   *  "app") and whether headings and links take its inks. */
  palette: string;
  look: string;
  paletteSurface: string;
  paletteHeadings: boolean;
  paletteLinks: boolean;
  /** Per-component overrides of the look's recipe; "auto" follows it. */
  headingStyle: string;
  highlightStyle: string;
  tableLook: string;
  quoteStyle: string;
  bulletStyle: string;
  checkboxStyle: string;
  dividerStyle: string;
  toggleStyle: string;
  columnStyle: string;
  inlineCodeStyle: string;
  decorColor: string;
  /** The note-style settings schema data.json was migrated to (state). */
  styleSchema: number;
}

export const DEFAULT_SETTINGS: OperationLikeSettings = {
  htmlEmbed: true,
  marathonFactionColors: false,
  dragHandles: true,
  slashCommands: true,
  floatingToolbar: true,
  cleanRendering: true,
  pasteUrlLinks: true,
  pasteUrlTitles: true,
  pasteTableFromTsv: true,
  tableEditing: true,
  calloutEditing: true,
  codeBlockEditing: true,
  blockIndent: true,
  inputRules: true,
  blockSelectKey: true,
  emptyLineHint: true,
  columnLayout: true,
  toggleBlocks: true,
  commenting: true,
  commentHoverCard: true,
  tableStyle: true,
  concealHtml: true,
  concealMarkdown: true,
  concealHeadings: true,
  markerBackspace: true,
  lastTextColor: null,
  lastHighlightColor: null,
  dateFormat: "YYYY-MM-DD",
  timeFormat: "HH:mm",
  tableStripes: false,
  // Palette, look, the component overrides and the five colour keys
  // (all "auto") and styleSchema.
  ...NOTE_STYLE_DEFAULTS,
};

/**
 * Keys of DEFAULT_SETTINGS that are remembered state rather than a
 * preference: they never make the settings tab read as customised.
 * `styleSchema` records the settings migration.
 */
const SETTINGS_STATE_KEYS: ReadonlySet<keyof OperationLikeSettings> = new Set([
  "styleSchema",
]);

/** Most preferences are fixed at their defaults. The last-used colors are
 * editing history, so those can still be remembered between sessions. */
export function loadedSettings(
  data: Record<string, unknown> | null | undefined
): { settings: OperationLikeSettings; persist: boolean } {
  const settings = { ...DEFAULT_SETTINGS };
  if (typeof data?.htmlEmbed === "boolean") settings.htmlEmbed = data.htmlEmbed;
  if (typeof data?.marathonFactionColors === "boolean") settings.marathonFactionColors = data.marathonFactionColors;
  if (typeof data?.lastTextColor === "string") settings.lastTextColor = data.lastTextColor;
  if (typeof data?.lastHighlightColor === "string") settings.lastHighlightColor = data.lastHighlightColor;
  return { settings: new Proxy(settings, {
    set(target, key, value) {
      if (key === "htmlEmbed") target.htmlEmbed = value === true;
      if (key === "marathonFactionColors") target.marathonFactionColors = value === true;
      if (key === "lastTextColor" || key === "lastHighlightColor") {
        target[key] = typeof value === "string" ? value : null;
      }
      return true;
    },
  }), persist: false };
}

/** Whether every preference still has its default value. */
export function settingsAtDefaults(settings: OperationLikeSettings): boolean {
  return (Object.keys(DEFAULT_SETTINGS) as Array<keyof OperationLikeSettings>)
    .filter((key) => !SETTINGS_STATE_KEYS.has(key))
    .every((key) => settings[key] === DEFAULT_SETTINGS[key]);
}

/** The note-style keys. Only applyCleanClass reads them (body classes and
 *  variables), never an editor extension. */
const NOTE_STYLE_KEYS: ReadonlySet<string> = new Set([
  "palette",
  "look",
  "paletteSurface",
  "paletteHeadings",
  "paletteLinks",
  ...COMPONENT_KEYS,
  ...COLOR_KEYS,
]);

/**
 * Keys no editor extension reads while it is configured: the toolbar and
 * the slash menu read the remembered colours and recents when they act,
 * the note style lives on <body>, the page header is DOM of its own that
 * saveSettings refreshes. Changing only these must not run
 * `workspace.updateOptions()`, which reconfigures every open editor.
 */
const LIVE_SETTING_KEYS: ReadonlySet<string> = new Set([
  "htmlEmbed",
  "lastTextColor",
  "lastHighlightColor",
  "styleSchema",
  ...NOTE_STYLE_KEYS,
]);

/** `[key, value]` pairs of the kept keys, sorted, as one comparable string. */
function settingsKeyOf(settings: OperationLikeSettings, keep: (key: string) => boolean): string {
  const values = settings as unknown as Record<string, unknown>;
  return JSON.stringify(
    Object.keys(values)
      .filter(keep)
      .sort()
      .map((key) => [key, values[key]])
  );
}

/** The settings the Markdown editors are configured from: saveSettings
 *  reconfigures them only when this changes. */
export function editorSensitiveKey(settings: OperationLikeSettings): string {
  return settingsKeyOf(
    settings,
    (key) => !LIVE_SETTING_KEYS.has(key)
  );
}

/** The note-style settings alone: a change re-measures the editors, since
 *  the body classes it swaps change line heights. */
export function noteStyleKey(settings: OperationLikeSettings): string {
  return settingsKeyOf(settings, (key) => NOTE_STYLE_KEYS.has(key));
}

/** What data.json stores: the settings, stamped with the version writing
 *  them. */
export function persistedSettings(
  settings: OperationLikeSettings,
  version: string
): Record<string, unknown> {
  const data: Record<string, unknown> = { ...settings, lastSeenVersion: version };
  return data;
}

/** The writing palette. */
export const PALETTE_COLORS = [
  "gray",
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "purple",
  "pink",
] as const;

export type PaletteColor = SlashColor;

/**
 * Low-chroma ink, one hue per palette entry. Obsidian's --color-* variables
 * are UI signal colors (its light-mode red is a near-neon #e93147) and read
 * as shouting inside a sentence, so the palette is the plugin's own muted
 * set, defined per light/dark mode in styles.css as --nf-<name>. The hex
 * here is the light-mode value and rides along as the var() fallback, so a
 * colored note still carries its color where the plugin's CSS is absent
 * (HTML export, plugin disabled).
 */
const PALETTE_INK: Record<PaletteColor, { hex: string; rgb: string }> = {
  gray: { hex: "#7c7b77", rgb: "124,123,119" },
  red: { hex: "#b5554d", rgb: "181,85,77" },
  orange: { hex: "#b87333", rgb: "184,115,51" },
  yellow: { hex: "#a9822f", rgb: "169,130,47" },
  green: { hex: "#4e8060", rgb: "78,128,96" },
  cyan: { hex: "#43868c", rgb: "67,134,140" },
  blue: { hex: "#4a7ca6", rgb: "74,124,166" },
  purple: { hex: "#7f62a3", rgb: "127,98,163" },
  pink: { hex: "#a85480", rgb: "168,84,128" },
};

export function paletteTextColor(color: PaletteColor | string): string {
  const faction = FACTION_COLORS.find((entry) => entry.id === color);
  if (faction) return faction.hex;
  const ink = PALETTE_INK[color as PaletteColor];
  return ink ? `var(--nf-${color}, ${ink.hex})` : `var(--nf-${color})`;
}

export function paletteTint(color: PaletteColor | string, alpha: number): string {
  const faction = FACTION_COLORS.find((entry) => entry.id === color);
  if (faction) return `rgba(${faction.rgb}, ${alpha})`;
  const ink = PALETTE_INK[color as PaletteColor];
  return ink
    ? `rgba(var(--nf-${color}-rgb, ${ink.rgb}), ${alpha})`
    : `rgba(var(--nf-${color}-rgb), ${alpha})`;
}

const CODE_THEMES = [
  "default",
  "obsidian",
  "github",
  "vscode",
  "one-dark",
  "catppuccin",
  "tokyo-night",
  "gruvbox",
  "dracula",
  "nord",
  "solarized",
] as const;

/** What the note-style module needs from this file: the palette's ink and
 *  tint expressions (with their light-mode fallbacks) and the code themes. */
export const noteStyleEnv: StyleEnv = {
  paletteText: paletteTextColor,
  paletteTint,
  codeThemes: CODE_THEMES,
};
