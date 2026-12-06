import { Decoration, EditorView, ViewPlugin, keymap, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { EditorSelection, Prec } from "@codemirror/state";
import type { Range } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";

type OperationLikePlugin = any;
export function createMarkdownConcealment(deps: Record<string, any>) {
  const { collectInlineSyntaxGroups, isInlineSyntaxGroupBeingEdited,
    concealedTagPairs, concealBoundaryProtectionEnabled, planConcealedBoundaryDelete,
    isLivePreviewEditor, graphemeBoundary } = deps;
function activeConcealedRanges(
  view: EditorView,
  plugin: OperationLikePlugin
): { from: number; to: number }[] {
  const ranges: { from: number; to: number }[] = [];
  if (view.visibleRanges.length === 0) return ranges;
  const first = view.visibleRanges[0];
  const last = view.visibleRanges[view.visibleRanges.length - 1];
  const selections = view.state.selection.ranges;
  if (plugin.settings.concealMarkdown) {
    for (const group of collectInlineSyntaxGroups(
      syntaxTree(view.state),
      view.state.doc,
      first.from,
      last.to
    )) {
      if (!isInlineSyntaxGroupBeingEdited(group, selections)) {
        ranges.push(...group.markers);
      }
    }
  }
  // Heading markers are deliberately absent here. This protection skips
  // ACROSS a concealed range and deletes beyond it, which is right for an
  // inline marker mid-line and wrong for one at a line start: it would
  // reach past the marker to the line break and join the heading onto the
  // paragraph above. Backspace at a heading's text is handled instead by
  // headingMarkerDeletePlan, which removes the marker itself.
  //
  // HTML and Markdown markers can be directly adjacent, for example
  // <u>**text**</u>. Protect the union or deletion can cross one atomic
  // range only to remove the neighbouring hidden range.
  if (plugin.settings.concealHtml || plugin.settings.commenting) {
    for (const visible of view.visibleRanges) {
      const text = view.state.doc.sliceString(visible.from, visible.to);
      for (const pair of concealedTagPairs(text, plugin.settings)) {
        ranges.push(
          { from: visible.from + pair.open.from, to: visible.from + pair.open.to },
          { from: visible.from + pair.close.from, to: visible.from + pair.close.to }
        );
      }
    }
  }
  return ranges;
}

function makeMarkdownConcealPlugin(plugin: OperationLikePlugin) {
  const concealView = ViewPlugin.fromClass(
    class MarkdownConcealView {
      decorations: DecorationSet = Decoration.none;
      hidden: DecorationSet = Decoration.none;

      constructor(view: EditorView) {
        this.build(view);
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged || update.selectionSet) {
          this.build(update.view);
        }
      }

      build(view: EditorView) {
        this.decorations = Decoration.none;
        this.hidden = Decoration.none;
        if (!plugin.settings.concealMarkdown) return;
        if (!isLivePreviewEditor(view)) return;
        if (view.visibleRanges.length === 0) return;

        const first = view.visibleRanges[0];
        const last = view.visibleRanges[view.visibleRanges.length - 1];
        const groups = collectInlineSyntaxGroups(
          syntaxTree(view.state),
          view.state.doc,
          first.from,
          last.to
        );
        const selections = view.state.selection.ranges;
        const seen = new Set<string>();
        const hidden: Range<Decoration>[] = [];
        for (const group of groups) {
          if (isInlineSyntaxGroupBeingEdited(group, selections)) continue;
          for (const marker of group.markers) {
            const key = `${marker.from}:${marker.to}`;
            if (seen.has(key)) continue;
            seen.add(key);
            hidden.push(Decoration.replace({}).range(marker.from, marker.to));
          }
        }
        this.hidden = Decoration.set(hidden, true);
        this.decorations = this.hidden;
      }
    },
    {
      decorations: (view) => view.decorations,
      provide: (extension) =>
        EditorView.atomicRanges.of(
          (view) => view.plugin(extension)?.hidden ?? Decoration.none
        ),
    }
  );
  const protectBoundaryDelete = (view: EditorView, direction: -1 | 1): boolean => {
    if (
      !concealBoundaryProtectionEnabled(plugin.settings) ||
      !isLivePreviewEditor(view)
    )
      return false;
    if (view.state.selection.ranges.some((range) => !range.empty)) return false;
    const concealed = activeConcealedRanges(view, plugin);
    const plans = view.state.selection.ranges.map((range) =>
      planConcealedBoundaryDelete(view.state.doc, range.head, direction, concealed)
    );
    if (!plans.some(Boolean)) return false;
    const spec = view.state.changeByRange((range) => {
      const protectedPlan = planConcealedBoundaryDelete(
        view.state.doc,
        range.head,
        direction,
        concealed
      );
      const target = protectedPlan
        ? null
        : graphemeBoundary(view.state.doc, range.head, direction);
      const plan =
        protectedPlan ??
        (direction < 0
          ? { from: target!, to: range.head, anchor: target! }
          : { from: range.head, to: target!, anchor: range.head });
      return plan.from === plan.to
        ? { range: EditorSelection.cursor(plan.anchor) }
        : {
            changes: { from: plan.from, to: plan.to },
            range: EditorSelection.cursor(plan.anchor),
          };
    });
    if (!spec.changes.empty) {
      view.dispatch({
        ...spec,
        scrollIntoView: true,
        userEvent: direction < 0 ? "delete.backward" : "delete.forward",
      });
    }
    return true;
  };
  return [
    concealView,
    Prec.highest(
      keymap.of([
        { key: "Backspace", run: (view) => protectBoundaryDelete(view, -1) },
        { key: "Delete", run: (view) => protectBoundaryDelete(view, 1) },
      ])
    ),
  ];
}


  return { makeMarkdownConcealPlugin };
}
