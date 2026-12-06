import type { Text } from "@codemirror/state";

export interface QuoteKeyPlan { from: number; to: number; insert: string; cursor: number }
export interface FenceRange {
  startLine: number; endLine: number; indent: number; closed: boolean;
  marker: string; bodyPrefix: string; quotePrefix: string; quoteDepth: number;
  markerOpener: boolean;
}

export interface ColumnSourceSegment {
  headerIndex: number;
  endIndex: number;
  lines: string[];
  width: number | null;
}

export interface ColumnsSourceLayout {
  lines: string[];
  outerDepth: number;
  outerMarker: string;
  head: string[];
  columns: ColumnSourceSegment[];
  seams: string[][];
  tail: string[];
}

export interface ColumnInnerLineOrigin {
  blockLineIndex: number;
  sourceCh: number;
  sourceFrom: number;
  sourceTo: number;
}

export interface ColumnInnerSource {
  columnIndex: number;
  lines: string[];
  origins: ColumnInnerLineOrigin[];
  doc: Text;
}
