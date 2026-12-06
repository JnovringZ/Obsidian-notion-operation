import type { Hotkey, Modifier } from "obsidian";
import { Platform } from "obsidian";
import { t } from "../../shared/i18n";
import type { BlockWrapKind } from "./operations";

export const TURN_INTO: {
  id: string;
  title: string;
  command: string;
  icon: string;
  prefix: string;
  digit?: string;
}[] = [
  { id: "text", title: t("Text"), command: t("Turn into text"), icon: "pilcrow", prefix: "", digit: "0" },
  { id: "h1", title: t("Heading 1"), command: t("Turn into Heading 1"), icon: "heading-1", prefix: "# ", digit: "1" },
  { id: "h2", title: t("Heading 2"), command: t("Turn into Heading 2"), icon: "heading-2", prefix: "## ", digit: "2" },
  { id: "h3", title: t("Heading 3"), command: t("Turn into Heading 3"), icon: "heading-3", prefix: "### ", digit: "3" },
  { id: "h4", title: t("Heading 4"), command: t("Turn into Heading 4"), icon: "heading-4", prefix: "#### " },
  { id: "h5", title: t("Heading 5"), command: t("Turn into Heading 5"), icon: "heading-5", prefix: "##### " },
  { id: "h6", title: t("Heading 6"), command: t("Turn into Heading 6"), icon: "heading-6", prefix: "###### " },
  { id: "todo", title: t("To-do"), command: t("Turn into to-do"), icon: "check-square", prefix: "- [ ] ", digit: "4" },
  { id: "bullet", title: t("Bulleted list"), command: t("Turn into bulleted list"), icon: "list", prefix: "- ", digit: "5" },
  { id: "number", title: t("Numbered list"), command: t("Turn into numbered list"), icon: "list-ordered", prefix: "1. ", digit: "6" },
  { id: "quote", title: t("Quote"), command: t("Turn into quote"), icon: "quote", prefix: "> ", digit: "9" },
];

export const WRAP_INTO: {
  kind: BlockWrapKind;
  title: string;
  command: string;
  icon: string;
  key?: string;
}[] = [
  { kind: "equation", title: t("Block Equation"), command: t("Turn into Block Equation"), icon: "sigma" },
  { kind: "callout", title: t("Callout"), command: t("Turn into Callout"), icon: "megaphone", key: "C" },
  { kind: "toggle", title: t("Toggle"), command: t("Turn into toggle"), icon: "chevron-right", key: "7" },
  { kind: "code", title: t("Code block"), command: t("Turn into code block"), icon: "code-2", key: "8" },
];

export const TURN_INTO_MODIFIERS: ("Mod" | "Alt" | "Shift")[] = Platform.isMacOS
  ? ["Mod", "Alt"]
  : ["Mod", "Shift"];

export type BlockActionId =
  | "open-block-menu"
  | "insert-block-below"
  | "insert-block-above"
  | "move-block-up"
  | "move-block-down"
  | "duplicate-block";

export function blockActionChords(
  mac: boolean = Platform.isMacOS
): Record<BlockActionId, Hotkey | null> {
  return {
    "open-block-menu": { modifiers: mac ? ["Mod", "Alt"] : ["Mod", "Shift"], key: "/" },
    "insert-block-below": mac ? { modifiers: ["Mod", "Alt"], key: "=" } : null,
    "insert-block-above": mac ? { modifiers: ["Mod", "Alt", "Shift"], key: "=" } : null,
    "move-block-up": { modifiers: ["Alt"], key: "ArrowUp" },
    "move-block-down": { modifiers: ["Alt"], key: "ArrowDown" },
    "duplicate-block": { modifiers: ["Alt", "Shift"], key: "D" },
  };
}

export const BLOCK_ACTION_CHORDS = blockActionChords();

export function blockActionChord(id: BlockActionId): Hotkey | null {
  return BLOCK_ACTION_CHORDS[id];
}

export const BLOCK_MODE_INSERT_CHORDS = {
  below: { modifiers: ["Mod", "Alt"] as Modifier[], key: "=" },
  above: { modifiers: ["Mod", "Alt", "Shift"] as Modifier[], key: "=" },
};

export function pluginDefaultHotkeys(
  mac: boolean = Platform.isMacOS
): { id: string; hotkey: Hotkey }[] {
  const turnInto: Modifier[] = mac ? ["Mod", "Alt"] : ["Mod", "Shift"];
  const list: { id: string; hotkey: Hotkey }[] = [];
  for (const entry of TURN_INTO) {
    if (entry.digit) list.push({ id: `turn-into-${entry.id}`, hotkey: { modifiers: turnInto, key: entry.digit } });
  }
  for (const entry of WRAP_INTO) {
    if (entry.key) list.push({ id: `wrap-into-${entry.kind}`, hotkey: { modifiers: turnInto, key: entry.key } });
  }
  for (const id of Object.keys(blockActionChords(mac)) as BlockActionId[]) {
    const hotkey = blockActionChords(mac)[id];
    if (hotkey) list.push({ id, hotkey });
  }
  list.push({ id: "exit-code-block", hotkey: { modifiers: ["Mod", "Shift"], key: "Enter" } });
  list.push({ id: "clear-formatting", hotkey: { modifiers: ["Mod"], key: "\\" } });
  list.push({ id: "add-comment", hotkey: { modifiers: ["Mod", "Shift"], key: "M" } });
  list.push({ id: "apply-last-highlight-color", hotkey: { modifiers: ["Mod", "Shift"], key: "H" } });
  list.push({ id: "toggle-underline", hotkey: { modifiers: ["Mod"], key: "U" } });
  return list;
}
