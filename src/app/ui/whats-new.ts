import { Modal, Notice, TFile, normalizePath, setIcon, type App } from "obsidian";
import { t, tl } from "../../shared/i18n";
import { chordLabel, parseChord } from "../../shared/keyboard/keys";
import { encodeCommentAttr } from "../../features/comments/markup";

/* What's new: a short, bilingual tour of a release — the update notice
 * opens it — plus a tour note written into the vault
 * on request, so every feature can be tried on real Markdown. Nothing here
 * imports main.ts; the plugin passes in what runs commands and settings. */

type Bilingual = { en: string };

/** A row's "Try it": a command id (`notion-operation:…`) or the settings tab. */
export type WhatsNewAction = { command: string } | { settings: true };

export interface WhatsNewItem {
  id: string;
  /** Lucide id. */
  icon: string;
  title: Bilingual;
  /** One sentence; `{chord}` is replaced by the chord's key label. */
  body: Bilingual;
  chord?: string;
  action?: WhatsNewAction;
}

export interface WhatsNewOptions {
  version: string;
  onTour(): void;
  /** Run a command by id; false when it could not run (no note open). */
  run(commandId: string): boolean | void;
  /** Whether a command exists; defaults to the app's command registry. */
  available?(commandId: string): boolean;
  openSettings?(): void;
}

export interface WhatsNewRow {
  id: string;
  icon: string;
  title: string;
  body: string;
  action: { command?: string; settings?: boolean } | null;
}

/** This release's highlights, most visible first. */
export const WHATS_NEW_ITEMS: readonly WhatsNewItem[] = [
  {
    id: "link-card",
    icon: "link",
    title: { en: "Link card" },
    body: {
      en: "{chord} edits a link's text and destination in a small card, opens it or unlinks it.",
    },
    chord: "Mod+K",
    action: { command: "notion-operation:insert-link" },
  },
  {
    id: "block-color",
    icon: "paint-bucket",
    title: { en: "Block color" },
    body: {
      en: "Color a whole block's text or background from its ⋮⋮ menu, or type /red or /blue background.",
    },
    action: { command: "notion-operation:open-block-menu" },
  },
  {
    id: "callout-icons",
    icon: "lightbulb",
    title: { en: "Callout icons" },
    body: {
      en: "Open a callout's block handle menu, then Icon…, to pick one of 24 icons or any emoji.",
    },
  },
  {
    id: "page-header",
    icon: "image",
    title: { en: "Page icon, cover and style" },
    body: {
      en: "Hover above the title to add an emoji icon or a cover; ⋯ → Page style sets the font, small text and full width.",
    },
  },
  {
    id: "comments-list",
    icon: "messages-square",
    title: { en: "All comments in a note" },
    body: {
      en: "Show comments in this note lists them; Enter jumps, {chord} resolves.",
    },
    chord: "Mod+Enter",
    action: { command: "notion-operation:show-comments" },
  },
  {
    id: "tables-captions",
    icon: "table",
    title: { en: "Tables and captions" },
    body: {
      en: "Steadier table editing, and captions that stay with their image, table or code block.",
    },
  },
];

/** A chord as this platform prints it: ⌘K, Ctrl+K, ⌘↩. */
function chordText(chord: string): string {
  const { modifiers, key } = parseChord(chord);
  return chordLabel(modifiers, key ?? "");
}

/** The rows the modal shows, in the UI language: a command row keeps its
 * Try it only while `available(command)`, the settings row only when the
 * host can open the settings. */
export function whatsNewRows(options: WhatsNewOptions, available: (id: string) => boolean): WhatsNewRow[] {
  return WHATS_NEW_ITEMS.map((item) => {
    let body = tl(item.body);
    if (item.chord) body = body.replace("{chord}", chordText(item.chord));
    let action: WhatsNewRow["action"] = null;
    if (item.action && "command" in item.action) {
      if (available(item.action.command)) action = { command: item.action.command };
    } else if (item.action?.settings && options.openSettings) {
      action = { settings: true };
    }
    return { id: item.id, icon: item.icon, title: tl(item.title), body, action };
  });
}

type CommandRegistry = { findCommand?(id: string): { checkCallback?(checking: boolean): unknown } | undefined };
const registryOf = (app: App) => (app as unknown as { commands?: CommandRegistry }).commands;

function registryHas(app: App, commandId: string): boolean {
  return !!registryOf(app)?.findCommand?.(commandId);
}

/** Whether a command can run right now, the test the command palette
 * uses. executeCommandById cannot tell: it reports success even when an
 * editor command found no editor and did nothing. */
function commandReady(app: App, commandId: string): boolean {
  const command = registryOf(app)?.findCommand?.(commandId);
  if (!command?.checkCallback) return true;
  try {
    return !!command.checkCallback(true);
  } catch {
    return false;
  }
}

/** The release's highlights, each with a Try it where its command exists,
 * then the tour. */
export class WhatsNewModal extends Modal {
  constructor(app: App, private readonly options: WhatsNewOptions) {
    super(app);
  }

  onOpen(): void {
    const { options } = this;
    const heading = t("What's new in Notion Operation {version}").replace("{version}", options.version);
    // setTitle arrived in Obsidian 1.5; older builds still have the bare title element.
    if (typeof this.setTitle === "function") this.setTitle(heading);
    else this.titleEl?.setText(heading);
    this.modalEl.addClass("nf-whats-new-modal");
    const available = (id: string) => options.available?.(id) ?? registryHas(this.app, id);
    const list = this.contentEl.createDiv({ cls: "nf-whats-new-list" });
    for (const row of whatsNewRows(options, available)) {
      const rowEl = list.createDiv({ cls: "nf-whats-new-row" });
      rowEl.setAttribute("data-id", row.id);
      setIcon(rowEl.createDiv({ cls: "nf-whats-new-icon" }), row.icon);
      const text = rowEl.createDiv({ cls: "nf-whats-new-text" });
      text.createDiv({ cls: "nf-whats-new-title", text: row.title });
      text.createDiv({ cls: "nf-whats-new-body", text: row.body });
      const action = row.action;
      if (action) {
        const tryIt = rowEl.createEl("button", { cls: "nf-whats-new-try", text: t("Try it"), attr: { type: "button" } });
        tryIt.addEventListener("click", () => this.tryIt(action));
      }
    }
    const footer = this.contentEl.createDiv({ cls: "nf-whats-new-footer" });
    const tour = footer.createEl("button", {
      cls: "mod-cta nf-whats-new-tour",
      text: t("Create tour notes in my vault"),
      attr: { type: "button" },
    });
    tour.addEventListener("click", () => {
      // The tour opens in a new tab, which this dialog would cover.
      this.close();
      try {
        options.onTour();
      } catch (error) {
        console.error("Notion Operation: the tour failed", error);
      }
    });

  }

  /** Close first, then run on the next frame: the editor has its focus
   * back by then, which editor commands need. */
  private tryIt(action: NonNullable<WhatsNewRow["action"]>) {
    const win = this.contentEl.ownerDocument?.defaultView ?? window;
    this.close();
    win.requestAnimationFrame(() => {
      try {
        if (action.settings) {
          this.options.openSettings?.();
          return;
        }
        const command = action.command;
        if (command && (!commandReady(this.app, command) || this.options.run(command) === false)) {
          new Notice(tl({ en: "Open a note first, then try again." }));
        }
      } catch (error) {
        console.error("Notion Operation: Try it failed", error);
      }
    });
  }

  onClose(): void {
    this.contentEl.replaceChildren();
  }
}

/* ---------- The tour, written into the vault ---------- */

/** The folder the tour files go in (UI language). */
export function tourFolder(): string {
  return normalizePath(tl({ en: "Notion Operation tour" }));
}

const TOUR_NOTE_NAME: Bilingual = { en: "Notion Operation tour.md" };

function tourNote(): string {
  const comment = (note: string, words: string) =>
    `<span class="nf-cmt" data-nf-cmt="${encodeCommentAttr(note)}">${words}</span>`;
  // The file is synced and read on every platform: write the chords the
  // same way everywhere, not as this machine prints them (⌘⇧M, Ctrl+Shift+M).
  const addComment = "Cmd/Ctrl+Shift+M";
  const resolve = "Cmd/Ctrl+Enter";
  const en = `---
icon: 🧭
cover-style: aurora
---
Everything below is ordinary Markdown: edit it, color it, move it around. Nothing breaks.

## 1. Blocks

Hover a block: ⋮⋮ appears on its left, + beside it.

- Drag ⋮⋮ to move a block; click it for the block menu: **Turn into**, duplicate, delete and **Block color**.
- Click + to add a block below.
- Try it on this list item.

## 2. Slash menu

Type / at the start of a line, then keep typing to filter: /h2, /todo, /callout, /toggle, /table, /toc. Enter inserts.

- [ ] Type /todo on the next line

## 3. Color

Select words and pick a color in the floating toolbar. A whole block takes a text color or a background from its ⋮⋮ menu, like this paragraph. <span class="nf-blk-blue"></span>

## 4. Callouts

> [!tip|nf-green nfi-rocket] Callouts with icons
> Use a callout's block handle menu to change its type or color; **Icon…** picks one of 24 icons or any emoji.

## 5. Comments

Select words and press ${addComment} to ${comment("Comments live in the note itself, as plain HTML.", "comment on them")}. Hover the yellow words to read the note. **Show comments in this note** lists every comment: Enter jumps to it, ${resolve} resolves it.

## 6. Page icon, cover and style

The 🧭 and the color band above the title are this page's icon and cover. Hover above the title to add, change or remove them. ⋯ → **Page style** sets the font (Serif, Mono, Kai), small text and full width for one note.

## 7. Shortcuts

**Open shortcut guide** in the command palette lists every key and slash word.
`;
  return en;
}

/** The tour note, under tourFolder(). */
export function tourFiles(): { path: string; content: string }[] {
  const folder = tourFolder();
  return [
    { path: normalizePath(`${folder}/${tl(TOUR_NOTE_NAME)}`), content: tourNote() },
  ];
}

/**
 * Write the tour note (an existing file is never
 * overwritten), say so when anything was created, and open the note in a
 * new tab. Returns the note, or null when it could not be written.
 */
export async function createTourNote(app: App): Promise<TFile | null> {
  try {
    const folder = tourFolder();
    if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
    let created = 0;
    let note: TFile | null = null;
    for (const [index, file] of tourFiles().entries()) {
      let existing = app.vault.getAbstractFileByPath(file.path);
      if (!existing) {
        existing = await app.vault.create(file.path, file.content);
        created++;
      }
      if (index === 0 && existing instanceof TFile) note = existing;
    }
    if (created > 0) new Notice(t("Tour notes created in {folder}").replace("{folder}", folder));
    if (note) await app.workspace.getLeaf("tab").openFile(note);
    return note;
  } catch (error) {
    console.error("Notion Operation: creating the tour notes failed", error);
    new Notice(tl({ en: "Could not create the tour notes." }));
    return null;
  }
}

/** Make a Notice read as a link: pointer, an arrow after the message, and
 * a click that hides it and runs `onClick`. */
export function noticeLink(notice: Notice, onClick: () => void): void {
  const parts = notice as unknown as { containerEl?: HTMLElement; noticeEl?: HTMLElement; messageEl?: HTMLElement };
  const box = parts.containerEl ?? parts.noticeEl;
  if (!box) return;
  box.addClass("nf-notice-link");
  box.style.cursor = "pointer";
  box.setAttribute("role", "button");
  (parts.messageEl ?? parts.noticeEl ?? box).createSpan({ cls: "nf-notice-arrow", text: " →" });
  box.addEventListener("click", () => {
    try {
      notice.hide();
      onClick();
    } catch (error) {
      console.error("Notion Operation: the notice action failed", error);
    }
  });
}
