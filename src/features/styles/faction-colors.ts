/** Fixed Marathon faction colors; ids are short enough for note markers. */
export const FACTION_COLORS = [
  { id: "cyberacme", name: "CyberAcme", hex: "#C8FF00", rgb: "200, 255, 0" },
  { id: "nucaloric", name: "NuCaloric", hex: "#F00083", rgb: "240, 0, 131" },
  { id: "traxus", name: "Traxus", hex: "#FF5A24", rgb: "255, 90, 36" },
  { id: "mida", name: "MIDA", hex: "#D77BFF", rgb: "215, 123, 255" },
  { id: "arachne", name: "Arachne", hex: "#F52222", rgb: "245, 34, 34" },
  { id: "sekiguchi", name: "Sekiguchi Genetics", hex: "#8CF5C3", rgb: "140, 245, 195" },
] as const;
export type FactionColor = (typeof FACTION_COLORS)[number]["id"];
export const FACTION_COLOR_IDS = FACTION_COLORS.map((color) => color.id);
