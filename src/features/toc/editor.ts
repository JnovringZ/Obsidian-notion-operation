import { editorLivePreviewField, setIcon, type App } from "obsidian";
import { Decoration, ViewPlugin, WidgetType, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";
import type { EditorState, Extension, Text } from "@codemirror/state";
import { t } from "../../shared/i18n";
import { guard } from "../../shared/editor/safe-build";
import { applyTocRefresh, findTocBlocks, scanHeadings, type TocBlock, type TocOptions } from "./model";

export interface TocIndentUnit {
  width: number;
  useTab: boolean;
}

export interface TocOptionsDependencies {
  indentUnit(app: App): TocIndentUnit;
  isFence(doc: Text, line: number): boolean;
}

export function tocOptionsFor(
  app: App | undefined,
  view: EditorView,
  dependencies: TocOptionsDependencies
): TocOptions {
  const unit = app?.vault
    ? dependencies.indentUnit(app)
    : { width: 4, useTab: true };
  return {
    indent: unit.useTab ? "\t" : " ".repeat(unit.width),
    skipLine: (line) => dependencies.isFence(view.state.doc, line),
  };
}

export type TocChipRange = { from: number; to: number; markerLine: number };
export type TocChipRanges = (
  state: EditorState,
  options: TocOptions,
  lines?: { from: number; to: number }
) => TocChipRange[];

const tocBlockCache = new WeakMap<Text, TocBlock[]>();

export function computeTocChipRanges(
  state: EditorState,
  options: TocOptions,
  insideCallout: (doc: Text, lineNo: number) => boolean,
  lines: { from: number; to: number } = { from: 1, to: state.doc.lines }
): TocChipRange[] {
  const doc = state.doc;
  let blocks = tocBlockCache.get(doc);
  if (!blocks) {
    blocks = findTocBlocks(doc, options);
    tocBlockCache.set(doc, blocks);
  }
  const out: TocChipRange[] = [];
  for (const block of blocks) {
    if (block.markerLine < lines.from || block.markerLine > lines.to) continue;
    if (block.prefix.includes(">") && insideCallout(doc, block.markerLine)) continue;
    const line = doc.line(block.markerLine);
    const touched = state.selection.ranges.some(
      (range) => range.from <= line.to && range.to >= line.from
    );
    if (touched) continue;
    out.push({
      from: line.from + block.prefix.length,
      to: line.to,
      markerLine: block.markerLine,
    });
  }
  return out;
}

export interface TocChipHost {
  tocOptions(view: EditorView): TocOptions;
}

export interface TocChipDependencies {
  isLivePreview(view: EditorView): boolean;
  ranges: TocChipRanges;
}

class TocChipWidget extends WidgetType {
  constructor(private readonly host: TocChipHost) {
    super();
  }

  eq(other: TocChipWidget) {
    return other instanceof TocChipWidget;
  }

  toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument;
    const chip = doc.createElement("span");
    chip.className = "nf-toc-chip";
    const icon = chip.appendChild(doc.createElement("span"));
    icon.className = "nf-toc-chip-icon";
    setIcon(icon, "list");
    const label = chip.appendChild(doc.createElement("span"));
    label.className = "nf-toc-chip-label";
    label.textContent = t("Table of contents");
    const refresh = chip.appendChild(doc.createElement("button"));
    refresh.className = "nf-toc-chip-refresh";
    refresh.type = "button";
    refresh.setAttribute("aria-label", t("Refresh table of contents"));
    setIcon(refresh, "refresh-cw");
    chip.addEventListener("mousedown", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    chip.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      guard("toc chip", () => undefined, () => {
        if (refresh.contains(event.target as Node)) {
          const options = this.host.tocOptions(view);
          applyTocRefresh(view, scanHeadings(view.state.doc, options), options);
          return;
        }
        const pos = view.posAtDOM(chip);
        view.dispatch({
          selection: { anchor: view.state.doc.lineAt(pos).to },
          scrollIntoView: true,
        });
        view.focus();
      });
    });
    return chip;
  }

  ignoreEvent() {
    return true;
  }
}

/** Draw resting TOC markers as refreshable chips in Live Preview. */
export function createTocChipExtension(
  host: TocChipHost,
  dependencies: TocChipDependencies
): Extension {
  return ViewPlugin.fromClass(
    class TocChipView {
      decorations: DecorationSet = Decoration.none;

      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }

      update(update: ViewUpdate) {
        const modeChanged =
          update.transactions.some((transaction) => transaction.reconfigured) ||
          update.startState.field(editorLivePreviewField, false) !==
            update.state.field(editorLivePreviewField, false);
        if (update.docChanged || update.viewportChanged || update.selectionSet || modeChanged) {
          this.decorations = this.build(update.view);
        }
      }

      build(view: EditorView): DecorationSet {
        return guard("toc chip decorations", () => Decoration.none, () => {
          if (!dependencies.isLivePreview(view) || view.visibleRanges.length === 0) {
            return Decoration.none;
          }
          const doc = view.state.doc;
          const first = doc.lineAt(view.visibleRanges[0].from).number;
          const last = doc.lineAt(view.visibleRanges[view.visibleRanges.length - 1].to).number;
          let seen = false;
          for (let line = first; line <= last && !seen; line++) {
            seen = doc.line(line).text.includes("nf-toc");
          }
          if (!seen) return Decoration.none;
          const chip = Decoration.replace({ widget: new TocChipWidget(host) });
          const options = host.tocOptions(view);
          const ranges = dependencies.ranges(view.state, options, { from: first, to: last });
          return Decoration.set(
            ranges
              .filter((range) => range.to > range.from)
              .map((range) => chip.range(range.from, range.to))
          );
        });
      }
    },
    { decorations: (value) => value.decorations }
  );
}
