import { setIcon, type Editor, type EditorPosition } from "obsidian";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { Text } from "@codemirror/state";
import {
  parseSlashTableSize,
  RE_SLASH_TRIGGER,
  slashMenuLayout,
  slashQuoteSeams,
  type SlashCommand,
  type SlashCommandCatalog,
} from "./commands";
import { searchSlashCommands, slashCommandEnabled } from "./search";

export type SlashSettings = Parameters<typeof slashCommandEnabled>[1] & {
  slashCommands: boolean;
  dateFormat: string;
  timeFormat: string;
};

export interface SlashColumnHost {
  settings: SlashSettings;
}

export interface SlashColumnDependencies {
  catalog: SlashCommandCatalog;
  isInsideFence(doc: Text, line: number): boolean;
  applyBlockColor(view: EditorView, start: number, end: number, command: SlashCommand): void;
  quoteMarkerPrefix(text: string): string | null;
  applyLinePrefix(text: string, prefix: string): string;
  buildTableTemplate(rows?: number, columns?: number): string;
  insertSnippet(
    editor: Editor,
    start: EditorPosition,
    end: EditorPosition,
    command: SlashCommand,
    template: string | undefined,
    settings: SlashSettings
  ): void;
}

type SlashCompletion = Completion & { nf: SlashCommand };

/** The shared command menu for Live Preview column editors and multitabs. */
export function columnSlashCompletion(
  plugin: SlashColumnHost,
  context: Pick<CompletionContext, "state" | "pos">,
  editorAdapter: (view: EditorView) => Editor,
  dependencies: SlashColumnDependencies,
  prepareTemplate?: (template: string, nestedTabs: boolean) => string | null,
  includeColors = false
): CompletionResult | null {
  if (!plugin.settings.slashCommands) return null;
  const line = context.state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  const match = before.match(RE_SLASH_TRIGGER);
  if (!match || dependencies.isInsideFence(context.state.doc, line.number)) return null;

  const { query, size } = parseSlashTableSize(match[1].toLowerCase());
  const entries = [
    ...dependencies.catalog.commands,
    ...dependencies.catalog.calloutCommands,
    ...(includeColors ? dependencies.catalog.colorCommands : []),
  ].filter((command) =>
    !command.mainOnly ||
    (includeColors && (command.kind === "text-color" || command.kind === "bg-color"))
  );
  const { commands } = slashMenuLayout(
    searchSlashCommands(entries, query, plugin.settings),
    query
  );
  const from = context.pos - match[1].length - 1;
  const options: SlashCompletion[] = commands.map((command) => ({
    label: command.name,
    type: "keyword",
    nf: command,
    apply: (view: EditorView, _completion: Completion, start: number, end: number) => {
      if (!plugin.settings.slashCommands || !slashCommandEnabled(command, plugin.settings)) return;
      const current = view.state.doc.lineAt(start);
      const startPos = { line: current.number - 1, ch: start - current.from };
      const endLine = view.state.doc.lineAt(end);
      const endPos = { line: endLine.number - 1, ch: end - endLine.from };

      if ((command.kind === "text-color" || command.kind === "bg-color") && command.color) {
        dependencies.applyBlockColor(view, start, end, command);
        return;
      }

      if (command.linePrefix !== undefined) {
        const withoutTrigger = current.text.slice(0, startPos.ch) + current.text.slice(end - current.from);
        const quote = command.linePrefix.startsWith(">")
          ? null
          : dependencies.quoteMarkerPrefix(withoutTrigger);
        const replacement = quote
          ? quote + dependencies.applyLinePrefix(withoutTrigger.slice(quote.length), command.linePrefix)
          : dependencies.applyLinePrefix(withoutTrigger, command.linePrefix);
        const doc = view.state.doc;
        const seams = command.id === "quote"
          ? slashQuoteSeams(
              withoutTrigger,
              current.number > 1 ? doc.line(current.number - 1).text : null,
              current.number < doc.lines ? doc.line(current.number + 1).text : null
            )
          : { before: "", after: "" };
        view.dispatch({
          changes: { from: current.from, to: current.to, insert: seams.before + replacement + seams.after },
          selection: { anchor: current.from + seams.before.length + replacement.length },
          scrollIntoView: true,
          userEvent: "input.complete",
        });
        return;
      }

      let template = command.id === "table" && size
        ? dependencies.buildTableTemplate(size.rows, size.cols)
        : undefined;
      const original = template ?? command.insert;
      if (prepareTemplate && original != null) {
        const prepared = prepareTemplate(original, command.id === "tabs");
        if (prepared == null) return;
        template = prepared;
      }
      dependencies.insertSnippet(
        editorAdapter(view), startPos, endPos, command, template, plugin.settings
      );
    },
  }));
  return { from, filter: false, options };
}

/** The column menu's own row parts, next to CodeMirror's label and detail. */
export function slashCompletionRowParts(): {
  render: (completion: Completion, state: EditorState, view: EditorView) => Node | null;
  position: number;
}[] {
  return [
    {
      position: 10,
      render: (completion, _state, view) => {
        const command = (completion as Partial<SlashCompletion>).nf;
        if (!command) return null;
        const icon = view.dom.ownerDocument.createElement("div");
        icon.className = "nf-slash-icon";
        icon.dataset.nfGroup = command.group ?? "advanced";
        setIcon(icon, command.icon);
        return icon;
      },
    },
    {
      position: 90,
      render: (completion, _state, view) => {
        const command = (completion as Partial<SlashCompletion>).nf;
        if (!command?.hint) return null;
        const hint = view.dom.ownerDocument.createElement("div");
        hint.className = "nf-slash-hint";
        hint.textContent = command.hint;
        return hint;
      },
    },
  ];
}
