export interface ColumnWidthsDependencies {
  parseColumnsSource(lines: string[]): { columns: { headerIndex: number }[] } | null;
  withCalloutMetaToken(
    line: string,
    matches: (token: string) => boolean,
    replacement: string | null
  ): string | null;
}

/** Column width metadata, percentage normalization, and gutter calculations. */
export function createColumnWidthTools(deps: ColumnWidthsDependencies) {
  function columnWidthPercent(meta: string | null): number | null {
    const token = meta?.trim().split(/\s+/).find((part) => /^\d{1,2}$/.test(part));
    if (!token) return null;
    const n = Number(token);
    return n >= 10 && n <= 90 ? n : null;
  }

  function columnHeaderWithWidth(line: string, width: number | null): string {
    return deps.withCalloutMetaToken(
      line,
      (token) => /^\d+$/.test(token),
      width == null ? null : String(width)
    ) ?? line;
  }

  function setColumnWidths(lines: string[], widths: (number | null)[]): string[] {
    const layout = deps.parseColumnsSource(lines);
    if (!layout) return lines;
    const byLine = new Map(layout.columns.map((column, index) => [column.headerIndex, index] as const));
    return lines.map((line, lineIndex) => {
      const column = byLine.get(lineIndex);
      if (column == null || column >= widths.length) return line;
      return columnHeaderWithWidth(line, widths[column]);
    });
  }

  function columnPercentsFromWidths(widths: readonly number[]): number[] {
    const count = widths.length;
    if (count === 0) return [];
    let weights = widths.map((value) => Number.isFinite(value) && value > 0 ? value : 0);
    if (weights.every((value) => value === 0)) weights = Array<number>(count).fill(1);

    const min = count <= 10 ? 10 : 0;
    const max = count === 1 ? 100 : 90;
    const values = Array<number>(count).fill(0);
    const free = new Set(Array.from({ length: count }, (_, index) => index));
    let remaining = 100;

    while (free.size > 0) {
      const totalWeight = Array.from(free).reduce((sum, index) => sum + weights[index], 0);
      const unit = totalWeight > 0 ? remaining / totalWeight : remaining / free.size;
      const low: number[] = [];
      const high: number[] = [];
      for (const index of free) {
        const candidate = totalWeight > 0 ? weights[index] * unit : unit;
        if (candidate < min) low.push(index);
        else if (candidate > max) high.push(index);
      }
      if (low.length === 0 && high.length === 0) {
        for (const index of free) values[index] = totalWeight > 0 ? weights[index] * unit : unit;
        break;
      }
      for (const index of low) { values[index] = min; remaining -= min; free.delete(index); }
      for (const index of high) { values[index] = max; remaining -= max; free.delete(index); }
    }

    const rounded = values.map((value) => Math.floor(value));
    let left = 100 - rounded.reduce((sum, value) => sum + value, 0);
    const order = values
      .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
      .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
    for (const { index } of order) {
      if (left <= 0) break;
      if (rounded[index] >= max) continue;
      rounded[index]++;
      left--;
    }
    return rounded;
  }

  function resizedColumnPixels(widths: readonly number[], divider: number, delta: number): number[] {
    const next = [...widths];
    if (divider < 0 || divider + 1 >= next.length) return next;
    const pair = next[divider] + next[divider + 1];
    const total = next.reduce((sum, width) => sum + width, 0);
    const min = Math.min(pair / 2, Math.max(72, total * 0.1));
    const left = Math.max(min, Math.min(pair - min, next[divider] + delta));
    next[divider] = left;
    next[divider + 1] = pair - left;
    return next;
  }

  const columnResizeCommits = (startX: number, endX: number): boolean => Math.abs(endX - startX) >= 3;

  return { columnWidthPercent, setColumnWidths, columnHeaderWithWidth, columnPercentsFromWidths, resizedColumnPixels, columnResizeCommits };
}
