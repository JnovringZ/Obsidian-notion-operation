import { Platform } from "obsidian";

export function toolbarPaneRect(
  area: { left: number; right: number; top: number; bottom: number } | null,
  winWidth: number,
  winHeight: number
): { left: number; right: number; top: number; bottom: number } {
  return {
    left: Math.max(0, area?.left ?? 0),
    right: Math.min(winWidth, area?.right ?? winWidth),
    top: Math.max(0, area?.top ?? 0),
    bottom: Math.min(winHeight, area?.bottom ?? winHeight),
  };
}

export function tableToolbarTop(o: {
  tableTop: number;
  tableBottom: number;
  height: number;
  paneTop: number;
  paneBottom: number;
  fallback: { top: number; placement: "above" | "below" };
}): { top: number; placement: "above" | "below"; atTable: boolean } {
  const above = o.tableTop - o.height - 8;
  if (above >= o.paneTop) return { top: above, placement: "above", atTable: true };
  const below = o.tableBottom + 8;
  if (below + o.height <= o.paneBottom) return { top: below, placement: "below", atTable: true };
  return { ...o.fallback, atTable: false };
}

export function tableToolbarLeft(o: {
  tableLeft: number;
  width: number;
  paneLeft: number;
  paneRight: number;
}): number {
  const min = o.paneLeft + 8;
  const max = Math.max(min, o.paneRight - 8 - o.width);
  return Math.max(min, Math.min(o.tableLeft, max));
}

export function ariaKeyshortcuts(chord: string, mac = Platform.isMacOS): string {
  return chord
    .split("+")
    .map((part) =>
      part === "Mod" ? (mac ? "Meta" : "Control") : part === "Ctrl" ? "Control" : part
    )
    .join("+");
}
