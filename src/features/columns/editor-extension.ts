import { EditorView, Decoration, type DecorationSet, type WidgetType } from "@codemirror/view";
import { EditorState, StateField, Prec, type StateEffectType } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import type { ColumnsSourceLayout } from "./types";

interface ActiveVisualColumn { from: number; to: number; column: number; cursor?: number }
interface VisualColumnFieldValue { active: ActiveVisualColumn | null; decorations: DecorationSet }
type EntryPlan = { kind: "past"; pos: number } | { kind: "open"; from: number; to: number; column: number; cursor: number };

export interface VisualColumnExtensionDependencies {
  parseColumnsSource(text: string[]): ColumnsSourceLayout | null;
  columnInnerSource(layout: ColumnsSourceLayout, index: number): unknown | null;
  setVisualColumnEffect: StateEffectType<ActiveVisualColumn | null>;
  editorLivePreviewField: unknown;
  cachedFences(doc: EditorState["doc"]): unknown[];
  guard<T>(label: string, fallback: () => T, run: () => T): T;
  columnsEntryPlan(doc: EditorState["doc"], from: number, to: number, fences: unknown[]): EntryPlan | null;
  VisualColumnWidget: new (...args: any[]) => WidgetType;
}

export function createVisualColumnEditorExtension(deps: VisualColumnExtensionDependencies) {
  return function makeVisualColumnEditor(plugin: { settings: { columnLayout: boolean } }): Extension[] {
    const empty = Decoration.none;
    const buildDecorations = (state: EditorState, active: ActiveVisualColumn | null): DecorationSet => {
      if (!active || active.from < 0 || active.to > state.doc.length || active.from >= active.to) return empty;
      const text = state.doc.sliceString(active.from, active.to);
      const layout = deps.parseColumnsSource(text.split("\n"));
      if (!layout || layout.columns.length < 2 || active.column >= layout.columns.length ||
          layout.columns.some((_column, index) => !deps.columnInnerSource(layout, index))) return empty;
      return Decoration.set([
        Decoration.replace({
          block: true,
          widget: new deps.VisualColumnWidget(plugin, active.from, active.to, active.column, text, active.cursor),
        }).range(active.from, active.to),
      ]);
    };
    const field = StateField.define<VisualColumnFieldValue>({
      create: () => ({ active: null, decorations: empty }),
      update: (value, transaction) => {
        let active = value.active;
        if (active && transaction.docChanged) {
          active = { ...active, from: transaction.changes.mapPos(active.from, -1), to: transaction.changes.mapPos(active.to, 1) };
        }
        let explicit = false;
        for (const effect of transaction.effects) {
          if (!effect.is(deps.setVisualColumnEffect)) continue;
          active = effect.value;
          explicit = true;
        }
        if (!explicit && active && transaction.selection) {
          const head = transaction.newSelection.main.head;
          if (head < active.from || head > active.to) active = null;
        }
        const decorations = buildDecorations(transaction.state, active);
        if (active && decorations.size === 0) active = null;
        return { active, decorations };
      },
      provide: (source) => [
        Prec.highest(EditorView.decorations.from(source, (value) => value.decorations)),
        EditorView.atomicRanges.of((view) => view.state.field(source).decorations),
      ],
    });
    return [
      field,
      EditorView.domEventHandlers({
        mousedown: (evt, view) => {
          const active = view.state.field(field).active;
          if (!active) return false;
          const target = evt.target as Element | null;
          if (target?.closest?.(".nf-columns-editor")) return false;
          view.dispatch({ effects: deps.setVisualColumnEffect.of(null) });
          return false;
        },
      }),
      EditorState.transactionFilter.of((tr) => {
        if (!plugin.settings.columnLayout || tr.docChanged || !tr.selection) return tr;
        if (!tr.isUserEvent("select") || tr.effects.some((effect) => effect.is(deps.setVisualColumnEffect))) return tr;
        const start = tr.startState;
        if (!start.field(deps.editorLivePreviewField as never, false) || start.field(field).active) return tr;
        if (start.selection.ranges.length !== 1 || tr.selection.ranges.length !== 1 || !tr.selection.main.empty) return tr;
        const plan = deps.guard("columns entry", () => null, () =>
          deps.columnsEntryPlan(start.doc, start.selection.main.head, tr.selection!.main.head, deps.cachedFences(start.doc))
        );
        if (!plan) return tr;
        if (plan.kind === "past") return [tr, { selection: { anchor: plan.pos }, sequential: true }];
        return [tr, {
          effects: deps.setVisualColumnEffect.of({ from: plan.from, to: plan.to, column: plan.column, cursor: plan.cursor }),
          selection: { anchor: plan.from },
          sequential: true,
        }];
      }),
    ];
  };
}
