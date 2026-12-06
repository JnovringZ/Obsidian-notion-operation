import {
  App,
  Component,
  Modal,
  Notice,
  PluginSettingTab,
  Setting,
  SettingGroup,
} from "obsidian";
import type { DropdownComponent, Plugin } from "obsidian";
import { t } from "../shared/i18n";
import { expandProseChords } from "../shared/keyboard/keys";
import type { OperationLikeSettings } from "./plugin";
import {
  colorDot,
  codeThemeGallery,
  renderNoteStyleSection,
  renderSettingsPreview,
} from "../features/styles";
import type { DotKey, NoteStyleHost } from "../features/styles";
import { createTourNote } from "./ui/whats-new";

export interface SettingsTabTools {
  defaultSettings: OperationLikeSettings;
  paletteColors: readonly string[];
  settingsAtDefaults(settings: OperationLikeSettings): boolean;
  formatSlashDate(format: string): string;
  blockChordNote(app: App): string;
  blockChordRows(
    app: App | null,
    settings: OperationLikeSettings
  ): { chord: string; label: string }[];
}

interface SettingsPluginHost extends Plugin {
  settings: OperationLikeSettings;
  saveSettings(): Promise<void>;
  noteStyleHost(): NoteStyleHost;
  noteStyleChangedIfShown(): void;
  revealNoteStyle(): void;
  openHotkeySettings(): void;
  openShortcutGuide(): void;
  openWhatsNew(): void;
}

/* ------------------------------------------------------------------ */
/* Settings tab                                                        */
/* ------------------------------------------------------------------ */

export const COLOR_LABELS: Record<string, string> = {
  gray: "Gray",
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  cyan: "Cyan",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
};

type BooleanSettingKey = {
  [K in keyof OperationLikeSettings]-?: OperationLikeSettings[K] extends boolean ? K : never;
}[keyof OperationLikeSettings];

/** Compact caption editor shared by code blocks and images. Captions are
 * single-line by design, matching Notion and keeping the portable HTML
 * metadata row structurally unambiguous. Saving an empty value removes
 * the caption (while a collapsed code block keeps its empty state row). */
/** One-line text prompt: the caption editor, and anything else that needs
 *  a value typed for a block a widget stands in for. */
export class TextPromptModal extends Modal {
  private input!: HTMLInputElement;

  constructor(
    app: App,
    private options: {
      title: string;
      placeholder: string;
      initial: string;
      onSave: (value: string) => void;
    }
  ) {
    super(app);
  }

  onOpen() {
    this.contentEl.addClass("nf-prompt-modal");
    // setTitle arrived in Obsidian 1.5; older builds still have the bare title element.
    if (typeof this.setTitle === "function") this.setTitle(this.options.title);
    else this.titleEl?.setText(this.options.title);
    this.input = this.contentEl.createEl("input", {
      cls: "nf-caption-input",
      attr: {
        type: "text",
        placeholder: this.options.placeholder,
        "aria-label": this.options.title,
      },
    });
    this.input.value = this.options.initial;
    const actions = this.contentEl.createDiv({ cls: "nf-caption-actions" });
    const cancel = actions.createEl("button", { text: t("Cancel") });
    const save = actions.createEl("button", {
      cls: "mod-cta",
      text: t("Save"),
    });
    const commit = () => {
      const value = this.input.value;
      this.close();
      this.options.onSave(value);
    };
    cancel.addEventListener("click", () => this.close());
    save.addEventListener("click", commit);
    this.input.addEventListener("keydown", (evt) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        this.close();
      } else if (evt.key === "Enter") {
        evt.preventDefault();
        commit();
      }
    });
    this.input.focus();
    this.input.select();
  }

  onClose() {
    this.contentEl.empty();
  }
}

let confirmModalSeq = 0;

/**
 * What Enter does in a confirm dialog: a button other than the confirm
 * button that holds focus inside the dialog keeps the browser's default
 * (it activates THAT button — Cancel cancels), anything else confirms.
 */
export function confirmEnterAction(
  active: { tagName?: string } | null,
  modalEl: { contains(node: unknown): boolean },
  confirmEl: unknown
): "default" | "confirm" {
  if (
    active &&
    active.tagName === "BUTTON" &&
    active !== confirmEl &&
    modalEl.contains(active)
  ) {
    return "default";
  }
  return "confirm";
}

/** Obsidian has no built-in confirm dialog; window.confirm renders a
 * jarring OS chrome dialog and blocks the renderer. This matches the
 * app's modal styling and keyboard handling: Esc cancels, and Enter
 * activates the focused button. A destructive dialog starts on Cancel,
 * so a reflexive Enter never deletes or resets anything; Tab reaches the
 * warning button. */
export class ConfirmModal extends Modal {
  private destructive: boolean;
  private cancelButton: HTMLButtonElement | null = null;
  private confirmButton: HTMLButtonElement | null = null;

  constructor(
    app: App,
    private title: string,
    private message: string,
    private cta: string,
    private onConfirm: () => void,
    options: { destructive?: boolean } = {}
  ) {
    super(app);
    this.destructive = options.destructive ?? true;
  }

  open() {
    // Obsidian focuses the first focusable element after onOpen (Cancel),
    // which the Enter handler used to ignore. Place the focus ourselves.
    (this as unknown as { hasInitialInputFocus: boolean }).hasInitialInputFocus = false;
    super.open();
    (this.destructive ? this.cancelButton : this.confirmButton)?.focus({
      preventScroll: true,
    });
  }

  onOpen() {
    // setTitle arrived in Obsidian 1.5; older builds still have the bare title element.
    if (typeof this.setTitle === "function") this.setTitle(this.title);
    else this.titleEl?.setText(this.title);
    const messageId = `nf-confirm-message-${++confirmModalSeq}`;
    this.contentEl.createEl("p", { text: this.message, attr: { id: messageId } });
    this.modalEl.setAttribute("aria-describedby", messageId);
    const confirm = () => {
      this.close();
      this.onConfirm();
    };
    this.scope.register([], "Enter", (evt) => {
      // The modal lives in whichever window opened it (Settings is a popout).
      const active = this.modalEl.ownerDocument.activeElement;
      if (confirmEnterAction(active, this.modalEl, this.confirmButton) === "default") {
        return true;
      }
      evt.preventDefault();
      confirm();
      return false;
    });
    new Setting(this.contentEl)
      .addButton((button) => {
        button.setButtonText(t("Cancel")).onClick(() => this.close());
        this.cancelButton = button.buttonEl;
      })
      .addButton((button) => {
        button.setButtonText(this.cta).setWarning().onClick(confirm);
        this.confirmButton = button.buttonEl;
      });
  }

  onClose() {
    this.contentEl.empty();
  }
}

/** Options a settings row takes beyond its name and description. */
interface SettingRowOptions {
  /** The boolean settings the row is meaningful under. While one of them
   *  is off the row is disabled: dimmed, or hidden when that parent
   *  governs more than three rows (see dependentRowState). */
  dependsOn?: BooleanSettingKey | BooleanSettingKey[];
  /** A muted chip after the name ("Needs Comments", already translated),
   *  shown only while a parent is off. */
  needs?: string;
  /** Already translated text for the Details disclosure in place of the
   *  automatic sentence split, so a hand-written short description can
   *  keep the full text. */
  details?: string;
  /** A short, already translated note appended to the visible description. */
  note?: string;
  /** Values for the description's placeholders, already translated:
   *  { panel: "…" } fills "{panel}". */
  vars?: Record<string, string>;
}

/** A settings row that follows its parent toggles (syncDependents). */
interface DependentRow {
  setting: Setting;
  parents: BooleanSettingKey[];
  needsEl: HTMLElement | null;
  /** Dimmed while a parent is off, never hidden and not counted: the Note
   *  style section's Customize rows, which sit in their own disclosure. */
  dimOnly?: boolean;
}

/**
 * What a dependent settings row shows for its parents' values: "on" while
 * every parent is on. While one is off, "hide" when that parent governs
 * more than three rows (a switched-off feature folds its options away)
 * and "dim" otherwise (a lone dependent stays in sight, disabled, with its
 * "Needs …" chip). Pure; `counts` is the number of rows naming each parent.
 */
export function dependentRowState(
  parents: readonly string[],
  values: Record<string, unknown>,
  counts: ReadonlyMap<string, number>
): "on" | "dim" | "hide" {
  const off = parents.filter((p) => values[p] !== true);
  if (off.length === 0) return "on";
  return off.some((p) => (counts.get(p) ?? 0) > 3) ? "hide" : "dim";
}

/** Every dependent row's state (dependentRowState), counting each parent
 *  over the rows that are not dimOnly: those only ever dim, and do not make
 *  their parent's other rows hide. */
export function dependentStates(
  rows: readonly { parents: readonly string[]; dimOnly?: boolean }[],
  values: Record<string, unknown>
): ("on" | "dim" | "hide")[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.dimOnly) continue;
    for (const parent of row.parents) counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  const none = new Map<string, number>();
  return rows.map((row) => dependentRowState(row.parents, values, row.dimOnly ? none : counts));
}

/** Whether a settings group hides: it holds only rows, and every one of
 *  them is hidden. Other content (a gallery, a grid) keeps it shown. */
export function settingGroupHidden(items: readonly { row: boolean; hidden: boolean }[]): boolean {
  return items.length > 0 && items.every((item) => item.row && item.hidden);
}

/** CJK ideographs and symbols, compatibility ideographs, and fullwidth forms:
 *  U+2E80–U+9FFF, U+F900–U+FAFF, U+FF00–U+FFEF. */
const RE_WIDE_CHAR = /[⺀-鿿豈-﫿＀-￯]/;

/** A description's length as the eye reads it: a CJK or fullwidth
 *  character is as wide as two Latin letters, so Chinese copy collapses
 *  behind Details at the same visual length as English. Counts code
 *  points, so an emoji is one. */
export function descriptionUnits(text: string): number {
  let n = 0;
  for (const ch of text) n += RE_WIDE_CHAR.test(ch) ? 2 : 1;
  return n;
}

/**
 * Settings copy stays readable at a glance: the leading sentences up to
 * about `limit` units (descriptionUnits) stay visible, the rest goes behind
 * a Details disclosure. Whole sentences only — the first is kept even when
 * it alone is longer than the limit — and both Latin and CJK terminators
 * count, so a translation splits at its own sentence ends.
 */
export function splitDescription(
  text: string,
  limit = 140
): { lead: string; rest: string } {
  const full = text.trim();
  if (descriptionUnits(full) <= limit) return { lead: full, rest: "" };
  const ends = /[.!?](?=\s)|[。！？]/g;
  let cut = 0;
  let m: RegExpExecArray | null;
  while ((m = ends.exec(full))) {
    const end = m.index + 1;
    if (cut > 0 && descriptionUnits(full.slice(0, end)) > limit) break;
    cut = end;
  }
  if (cut === 0 || cut >= full.length) return { lead: full, rest: "" };
  return { lead: full.slice(0, cut).trim(), rest: full.slice(cut).trim() };
}

export class OperationLikeSettingTab extends PluginSettingTab {
  plugin: SettingsPluginHost;
  private resetButton: HTMLButtonElement | null = null;
  /** The native 1.13 groups display() built, in order, and the list the
   *  next row goes into. */
  private groups: SettingGroup[] = [];
  private list!: HTMLElement;
  /** Rows to disable, dim or hide while one of their parent toggles is off. */
  private dependents: DependentRow[] = [];
  /** The Note style section, the code-theme gallery and the colour rows:
   *  they share the settings and hear about each other's changes through
   *  noteStyleChanged(). */
  private noteStyleSection: ReturnType<typeof renderNoteStyleSection> | null = null;
  private codeGallery: { refresh(): void } | null = null;
  private colorRows: { key: DotKey; dropdown: DropdownComponent; dot: { refresh(): void } }[] = [];
  /** Owns the preview card's rendered Markdown; unloaded on every rebuild. */
  private previewComponent: Component | null = null;
  /** Between display() and hide(): the tab is on screen. */
  private shown = false;

  constructor(app: App, plugin: SettingsPluginHost, private tools: SettingsTabTools) {
    super(app, plugin);
    this.plugin = plugin;
    this.icon = "blocks";
  }

  /** Open a native settings group (1.13's card with its heading); the rows
   *  created next go into it. `title` is already translated. */
  private group(title: string): SettingGroup {
    const group = new SettingGroup(this.containerEl).setHeading(title);
    this.groups.push(group);
    this.list = group.listEl;
    return group;
  }

  /** A new row at the end of `parent`, by default the current group's list. */
  private row(parent: HTMLElement = this.list): Setting {
    const group = this.groups[this.groups.length - 1];
    if (!group || group.listEl !== parent) return new Setting(parent);
    let setting!: Setting;
    group.addSetting((s) => (setting = s));
    return setting;
  }

  /** Fill a row's description — the leading sentences, an optional note,
   *  the remainder behind Details — add its "Needs …" chip and register its
   *  parent toggles. `text` is already translated. */
  private describe(setting: Setting, text: string, opts: SettingRowOptions = {}): Setting {
    // Chords in the prose read like every other chord the plugin prints
    // (⌘⇧↩, not "Cmd/Ctrl+Shift+Enter"), in either language.
    let full = expandProseChords(text);
    for (const [name, value] of Object.entries(opts.vars ?? {})) full = full.split(`{${name}}`).join(value);
    const { lead, rest } = opts.details
      ? { lead: full, rest: expandProseChords(opts.details) }
      : splitDescription(full);
    setting.setDesc(lead);
    if (opts.note) {
      setting.descEl.createSpan({ cls: "nf-setting-note", text: ` ${opts.note}` });
    }
    if (rest) {
      const details = setting.descEl.createEl("details", { cls: "nf-setting-details" });
      // An explicit tab stop: Obsidian's Settings Tab sequence takes only
      // the controls it recognises, and a bare <summary> is not one of them.
      details.createEl("summary", { text: t("Details"), attr: { tabindex: "0" } });
      details.createEl("p", { text: rest });
    }
    const parents = opts.dependsOn === undefined ? [] : [opts.dependsOn].flat();
    let needsEl: HTMLElement | null = null;
    if (opts.needs) {
      needsEl = setting.nameEl.createSpan({ cls: "nf-setting-needs", text: opts.needs });
      needsEl.toggle(false);
    }
    if (parents.length > 0) this.dependents.push({ setting, parents, needsEl });
    return setting;
  }

  /** Bring every dependent row in line with all of its parents, and hide a
   *  group whose rows are all hidden. Recomputed whole on every toggle. */
  private syncDependents() {
    const values = this.plugin.settings as unknown as Record<string, unknown>;
    const states = dependentStates(this.dependents, values);
    const hidden = new Set<Element>();
    this.dependents.forEach((row, i) => {
      const state = states[i];
      row.setting.setDisabled(state !== "on");
      row.setting.settingEl.toggleClass("nf-setting-dependent", state === "dim");
      row.setting.settingEl.toggle(state !== "hide");
      row.needsEl?.toggle(state === "dim");
      if (state === "hide") hidden.add(row.setting.settingEl);
    });
    for (const group of this.groups) {
      const items = Array.from(group.listEl.children).map((el) => ({
        row: el.hasClass("setting-item"),
        hidden: hidden.has(el),
      }));
      group.listEl.parentElement?.toggle(!settingGroupHidden(items));
    }
  }

  /** A toggle row bound to a boolean settings key; `parent` is the list it
   *  goes into (the current group's). */
  private toggle(
    parent: HTMLElement,
    name: string,
    desc: string,
    key: BooleanSettingKey,
    opts: SettingRowOptions = {}
  ): Setting {
    const setting = this.row(parent)
      .setName(t(name))
      .addToggle((tg) =>
        tg.setValue(this.plugin.settings[key]).onChange(async (v) => {
          this.plugin.settings[key] = v;
          await this.plugin.saveSettings();
          this.syncResetButton();
          this.syncDependents();
        })
      );
    return this.describe(setting, t(desc), opts);
  }

  /** A dropdown of theme palette colors, with leading custom options and a
   *  dot in the effective color before it. */
  private colorDropdown(
    parent: HTMLElement,
    name: string,
    desc: string,
    key: DotKey,
    leading: [string, string][]
  ): Setting {
    let dropdown!: DropdownComponent;
    const setting = this.row(parent)
      .setName(t(name))
      .addDropdown((dd) => {
        dropdown = dd;
        for (const [value, label] of leading) dd.addOption(value, t(label));
        for (const c of this.tools.paletteColors) dd.addOption(c, t(COLOR_LABELS[c]));
        dd.setValue(this.plugin.settings[key]).onChange(async (v) => {
          this.plugin.settings[key] = v;
          await this.plugin.saveSettings();
          this.syncResetButton();
          // The Note style section's override notice and chip count it too.
          this.noteStyleSection?.refresh();
        });
      });
    // The dot repaints on the select's own change; refresh() after the
    // section or Restore changed the value behind it.
    this.colorRows.push({ key, dropdown, dot: colorDot(setting, key, () => this.plugin.settings[key]) });
    return this.describe(setting, t(desc));
  }

  /** A moment.js format field with a live sample under its description;
   *  an emptied field falls back to the default. */
  private formatField(name: string, desc: string, key: "dateFormat" | "timeFormat"): Setting {
    const setting = this.describe(this.row().setName(t(name)), t(desc));
    const preview = setting.descEl.createDiv({ cls: "nf-setting-format-preview" });
    const paint = (format: string) => {
      const sample = this.tools.formatSlashDate(format || this.tools.defaultSettings[key]);
      preview.setText(t("Preview: {value}").replace("{value}", () => sample));
    };
    setting.addText((text) => {
      text
        .setPlaceholder(this.tools.defaultSettings[key])
        .setValue(this.plugin.settings[key])
        .onChange(async (value) => {
          this.plugin.settings[key] = value.trim() || this.tools.defaultSettings[key];
          paint(value.trim());
          await this.plugin.saveSettings();
          this.syncResetButton();
        });
    });
    paint(this.plugin.settings[key]);
    return setting;
  }

  /** What the Note style section and the code-theme gallery work through:
   *  the plugin's host, with the tab's dependents and change fan-out.
   *  Settings are read lazily, since Restore defaults replaces the object. */
  private styleHost(): NoteStyleHost {
    const tab = this;
    const plugin = this.plugin.noteStyleHost();
    return {
      app: this.app,
      get settings() {
        return tab.plugin.settings;
      },
      save: () => tab.plugin.saveSettings(),
      apply: plugin.apply,
      preview: plugin.preview,
      dependsOn: (setting, key) => {
        tab.dependents.push({ setting, parents: [key], needsEl: null, dimOnly: true });
      },
      changed: () => tab.noteStyleChanged(),
    };
  }

  /** A note-style value changed (a gallery, Follow the style for all, a
   *  colour row, the switcher): bring every note-style control in line in
   *  place, keeping the scroll position and the focus. */
  private noteStyleChanged() {
    this.syncResetButton();
    this.noteStyleSection?.refresh();
    this.codeGallery?.refresh();
    for (const row of this.colorRows) {
      row.dropdown.setValue(this.plugin.settings[row.key]);
      row.dot.refresh();
    }
  }

  /** noteStyleChanged(), while the tab is on screen (the switcher commits
   *  from the main window while Settings may be open in its own). */
  noteStyleChangedIfShown() {
    if (this.shown) this.noteStyleChanged();
  }

  /** Scroll the Note style section to the top of the open tab (What's new
   *  → Try it). */
  revealNoteStyle() {
    const section = this.noteStyleSection?.el;
    if (!this.shown || !section) return;
    const box = this.containerEl;
    const win = box.ownerDocument.defaultView ?? window;
    const reveal = () => {
      if (this.shown && section.isConnected) section.scrollIntoView({ block: "start" });
    };
    reveal();
    // A Settings window that is still opening lays the tab out again as
    // it sizes itself (measured: 112 px tall at first); follow it briefly.
    if (typeof win.ResizeObserver !== "function") return;
    const observer = new win.ResizeObserver(reveal);
    observer.observe(box);
    win.setTimeout(() => observer.disconnect(), 1000);
  }

  private usesDefaults(): boolean {
    return this.tools.settingsAtDefaults(this.plugin.settings);
  }

  private syncResetButton() {
    if (this.resetButton) this.resetButton.disabled = this.usesDefaults();
  }

  /** Jump to Obsidian's Hotkeys tab filtered to this plugin, through the
   *  private settings API; when that is missing, say where to look. */
  private openHotkeys() {
    this.plugin.openHotkeySettings();
  }

  /** Let go of what the last display() built beyond the DOM. */
  private teardown() {
    this.noteStyleSection?.destroy();
    this.noteStyleSection = null;
    this.codeGallery = null;
    this.colorRows = [];
    this.previewComponent?.unload();
    this.previewComponent = null;
  }

  hide(): void {
    this.shown = false;
    this.teardown();
    super.hide();
  }

  display(): void {
    // Restore defaults re-enters display() without a hide().
    this.teardown();
    this.containerEl.empty();
    this.containerEl.addClass("nf-settings");
    this.shown = true;
    this.resetButton = null;
    this.groups = [];
    this.dependents = [];
    this.group(t("Writing"));
    this.toggle(
      this.list,
      "Slash commands",
      "Type / to insert headings, lists, callouts, tables, and more.",
      "slashCommands"
    );
    this.formatField(
      "Date format",
      "What /date, /tomorrow and /yesterday write, in moment.js tokens.",
      "dateFormat"
    );
    this.formatField("Time format", "What /time writes, in moment.js tokens.", "timeFormat");
    this.toggle(
      this.list,
      "Empty-line hint",
      "Show placeholders for empty headings and list items.",
      "emptyLineHint",
      { dependsOn: "slashCommands", needs: t("Needs Slash commands") }
    );
    this.toggle(
      this.list,
      "Floating format toolbar",
      "Show text formatting on selection and table actions when a cell is active.",
      "floatingToolbar"
    );
    this.toggle(
      this.list,
      "Shorthand while typing",
      'Type ">!" and a space for a Callout — ">!tip", ">!warning" pick the type, a trailing "+" or "-" makes it foldable — and "[]" and a space for a to-do. The shorthand only expands at the end of a line you are typing, never inside code, and one undo puts the characters back.',
      "inputRules"
    );
    this.toggle(
      this.list,
      "Backspace removes list markers",
      "At the start of a list item, to-do or heading, Backspace removes its marker in one step.",
      "markerBackspace"
    );
    this.toggle(
      this.list,
      "Paste URLs as links",
      "Pasting a URL over selected text turns it into [text](url).",
      "pasteUrlLinks"
    );
    this.toggle(
      this.list,
      "Paste URLs with page titles",
      "Pasting a URL with nothing selected fetches the page title in the background and turns the URL into [title](url). The plain URL stays when the page cannot be reached; code contexts are never touched.",
      "pasteUrlTitles"
    );
    this.toggle(
      this.list,
      "Paste spreadsheet cells as a table",
      "Tab-separated text pasted on an empty line becomes a Markdown table.",
      "pasteTableFromTsv"
    );

    this.group(t("Blocks"));
    this.toggle(
      this.list,
      "Drag-and-drop blocks",
      "Show a drag handle in the left margin to reorder paragraphs, headings, lists, quotes, callouts, tables, and code blocks.",
      "dragHandles",
      { note: this.tools.blockChordNote(this.app) }
    );
    this.toggle(
      this.list,
      "Select blocks with Escape",
      "Escape selects the block holding the caret; ↑/↓ walk to the block above or below, Shift+↑/↓ extend the selection, and Enter returns to writing at its end. Everything the mouse selection already offers — copy, cut, duplicate, delete, format — works on it.",
      "blockSelectKey",
      { dependsOn: "dragHandles", needs: t("Needs Drag-and-drop blocks") }
    );
    this.toggle(
      this.list,
      "Block indentation with Tab",
      "Tab and Shift+Tab step the block holding the caret through the same nesting levels a sideways drag offers — a paragraph, heading, quote, or Callout tucks under the list item above it. List items stay with Obsidian's own indent, table cells with table navigation, and code blocks with code indentation; where a block has nowhere to go, Tab keeps its ordinary meaning.",
      "blockIndent"
    );
    this.toggle(
      this.list,
      "Callout and quote enhancements",
      "Enter continues the block and exits on an empty line, Backspace at the text start removes a \">\" marker, multi-line pastes stay inside the block, and a Callout keeps its rendered look while you edit inside it. Use the block handle to change its type, color, or icon.",
      "calloutEditing"
    );
    this.toggle(
      this.list,
      "Code block enhancements",
      "In fenced code blocks, Enter keeps the current line's indentation (so blocks nested in lists stay aligned), Backspace at the text start removes one indent level, Enter after an unclosed ``` writes the closing fence, and Cmd/Ctrl+Shift+Enter (the \"Exit code block\" command) exits below the block.",
      "codeBlockEditing"
    );

    this.group(t("Structures"));
    this.toggle(
      this.list,
      "Columns",
      'Notion-style side-by-side layout. Insert with "/columns" or drag a block to the right edge of another. Written as nested [!nf-cols]/[!nf-col] callouts — plain quotes in any other Markdown app. "[!nf-col|30]" pins a column to 30% width.',
      "columnLayout"
    );
    this.toggle(
      this.list,
      "Toggles",
      'Notion-style foldable blocks. Insert with "/toggle" or pick "Turn into toggle" from a block menu; click the triangle to fold. Written as a [!nf-toggle] callout whose +/- marker holds the open state, so it is saved in the note and travels with it — a plain quote in any other Markdown app.',
      "toggleBlocks"
    );
    this.toggle(
      this.list,
      "Comments",
      'Select text and add a note to it — from the toolbar 💬 button, the "Add comment" command, or Cmd/Ctrl+Shift+M. The anchor highlights in yellow with a 💬 marker; click the marker to read, edit, or resolve. Comments are stored inside the note and stay invisible in other Markdown apps.',
      "commenting"
    );
    this.toggle(
      this.list,
      "Comment hover card",
      "Show a styled card with Edit and Resolve when hovering commented text.",
      "commentHoverCard",
      { dependsOn: "commenting", needs: t("Needs Comments") }
    );

    this.group(t("Keyboard shortcuts"));
    const chords = this.row()
      .setName(t("Block chords"))
      .addButton((button) =>
        button
          .setButtonText(t("Open shortcut guide"))
          .onClick(() => this.plugin.openShortcutGuide())
      )
      .addButton((button) =>
        button
          .setButtonText(t("Customize in Hotkeys"))
          .onClick(() => this.openHotkeys())
      );
    this.describe(
      chords,
      t("Chords for turning, wrapping, inserting, moving and selecting blocks. All are rebindable under {path}."),
      { vars: { path: t("Settings → Hotkeys") } }
    );
    // The chips wrap onto a full-width grid inside the row, built in place.
    // Settings open in a popout window, and setDesc only takes a fragment
    // from the MAIN window's realm (anything else prints "[object
    // DocumentFragment]"); the element helpers create nodes in the
    // settings' own document.
    const chordGrid = chords.settingEl.createDiv({ cls: "nf-chord-grid" });
    for (const { chord, label } of this.tools.blockChordRows(this.app, this.plugin.settings)) {
      const item = chordGrid.createDiv({ cls: "nf-chord-item" });
      // A command with no chord on this platform shows its name alone.
      if (chord) item.createEl("kbd", { cls: "nf-help-key", text: chord });
      item.createSpan({ cls: "nf-chord-label", text: label });
    }

    this.group(t("Tables"));
    this.toggle(
      this.list,
      "Table editing enhancements",
      "In tables, Tab and Enter move between cells, and new rows are added automatically at the end.",
      "tableEditing"
    );
    this.toggle(
      this.list,
      "Notion-style tables",
      "Rounded outer border, clearer focus and hover states, and comfortable cell spacing.",
      "tableStyle"
    );
    this.colorDropdown(
      this.list,
      "Table header background",
      "Background tint of table header rows.",
      "tableHeaderColor",
      [["auto", "Follow palette"], ["default", "Theme default"], ["none", "None"]]
    );
    this.toggle(
      this.list,
      "Striped table rows",
      "Shade every other table row.",
      "tableStripes"
    );

    // Note style (DESIGN-SPEC §7.1): palette and look galleries, their
    // options and the per-component rows, callout style among them. The
    // section updates itself in place; nothing here re-renders the tab.
    // Its wrapper is a setting group, so it takes a group's spacing and
    // heading rhythm between Tables and Appearance, while the galleries keep
    // the full width (three cards a row).
    const styleHost = this.styleHost();
    this.noteStyleSection = renderNoteStyleSection(
      this.containerEl.createDiv({ cls: "setting-group" }),
      styleHost
    );

    const appearance = this.group(t("Appearance"));
    // The group opens on a live preview of the note style. It renders once:
    // palette, look and colour changes reach it through the body classes
    // Obsidian mirrors into the Settings window.
    this.previewComponent = new Component();
    this.previewComponent.load();
    const previewHolder = this.containerEl.createDiv();
    appearance.listEl.before(previewHolder);
    renderSettingsPreview(previewHolder, this.app, this.previewComponent);
    this.toggle(
      this.list,
      "Cleaner WYSIWYG rendering",
      "Apply display-only polish to quotes, dividers, headings, tasks, inline code, and Mermaid diagrams in Live Preview and Reading view. Bullet and number styles by list depth are unaffected. Your Markdown is never changed.",
      "cleanRendering"
    );
    this.toggle(
      this.list,
      "Conceal HTML formatting tags",
      "Hide the raw <span>, <mark>, <u>, <b>, <i>, and <s> tags written by the formatting tools in Live Preview, and render them as styled text inside code blocks in Reading view.",
      "concealHtml"
    );
    this.toggle(
      this.list,
      "Conceal inline Markdown syntax",
      "Hide the non-text markers in **bold**, *italic*, ~~strikethrough~~, `inline code`, and ==highlight==. Links stay fully visible and editable. A marker reappears only when the caret enters its source; Source mode is unchanged.",
      "concealMarkdown"
    );
    this.toggle(
      this.list,
      "Conceal heading markers while writing",
      'Hide a heading\'s "#" run on the line you are writing, not only after you leave it, so typing "## " makes the line a heading the way Notion does. Move the caret in front of the text to bring the marker back, or press Backspace there to remove the whole marker at once. The Markdown is unchanged.',
      "concealHeadings"
    );
    this.colorDropdown(
      this.list,
      "List marker color",
      "Color of bullets and list numbers.",
      "listMarkerColor",
      [["auto", "Follow palette"], ["accent", "Accent color"], ["default", "Theme default"]]
    );
    this.colorDropdown(
      this.list,
      "Quote bar color",
      "Color of the vertical bar beside quote blocks.",
      "quoteBarColor",
      [
        ["auto", "Follow palette"],
        ["text", "Text color"],
        ["accent", "Accent color"],
        ["default", "Theme default"],
      ]
    );
    this.colorDropdown(
      this.list,
      "Inline code color",
      "Ink of `inline code` text, Notion-style. Fenced code blocks are unaffected.",
      "inlineCodeColor",
      [["auto", "Follow palette"], ["default", "Theme default"]]
    );
    // Code block theme: a gallery of mini code cards (Follow palette, then
    // every theme), in the row under its name.
    const codeTheme = this.describe(
      this.row().setName(t("Code block theme")),
      t("Syntax colors for fenced code blocks in Live Preview and Reading view. Obsidian adaptive is designed for the default theme and follows light/dark mode.")
    );
    this.codeGallery = codeThemeGallery(codeTheme.infoEl.createDiv(), styleHost);

    this.group(t("Help & examples"));
    // This release's highlights in the app, and the tour written into the
    // vault (the same two things the update notice leads to).
    this.row()
      .setName(t("What's new"))
      .setDesc(t("Highlights of this release, and hands-on tour notes you can add to your vault."))
      .addButton((button) =>
        button.setButtonText(t("What's new")).onClick(() => this.plugin.openWhatsNew())
      )
      .addButton((button) =>
        button
          .setButtonText(t("Create tour notes in my vault"))
          .onClick(() => void createTourNote(this.app))
      );

    this.group(t("About"));
    this.row()
      .setName(`Notion Operation v${this.plugin.manifest.version}`)
      .setDesc(t("Open source under the MIT license."));
    this.row()
      .setName(t("Restore defaults"))
      .setDesc(t("Reset every Notion Operation option to its original value."))
      .addButton((button) => {
        button
          .setButtonText(t("Restore defaults"))
          .setWarning()
          .onClick(() => {
            new ConfirmModal(
              this.app,
              t("Restore defaults"),
              t("Reset all Notion Operation settings to their defaults?"),
              t("Restore defaults"),
              async () => {
                this.plugin.settings = { ...this.tools.defaultSettings };
                await this.plugin.saveSettings();
                this.display();
                new Notice(t("Notion Operation settings restored."));
              }
            ).open();
          });
        this.resetButton = button.buttonEl;
      });
    this.syncResetButton();
    this.syncDependents();
  }
}
