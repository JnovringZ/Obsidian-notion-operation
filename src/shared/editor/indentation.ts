import type { App } from "obsidian";

export interface IndentUnit {
  width: number;
  useTab: boolean;
}

export const DEFAULT_INDENT_UNIT: IndentUnit = { width: 4, useTab: false };

/** Indent unit from the vault's editor settings. */
export function vaultIndentUnit(app: App): IndentUnit {
  const vault = app.vault as unknown as { getConfig?: (key: string) => unknown };
  const get = vault.getConfig?.bind(app.vault);
  const useTab = get ? get("useTab") !== false : true;
  const tabSize = Number(get?.("tabSize")) || 4;
  return { width: useTab ? 4 : tabSize, useTab };
}

/** Whether Obsidian's Vim mode owns Escape. */
export function vimModeEnabled(app: App): boolean {
  const vault = app.vault as unknown as { getConfig?: (key: string) => unknown };
  return vault.getConfig?.bind(app.vault)?.("vimMode") === true;
}

/** `delta` columns of fresh indentation in the unit's preferred chars. */
export function indentPrefix(delta: number, unit: IndentUnit): string {
  if (!unit.useTab) return " ".repeat(delta);
  return "\t".repeat(Math.floor(delta / 4)) + " ".repeat(delta % 4);
}
