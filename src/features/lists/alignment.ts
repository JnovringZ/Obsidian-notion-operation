import { type App, type EventRef } from "obsidian";
import { ViewPlugin, type EditorView, type ViewUpdate } from "@codemirror/view";
import { guard } from "../../shared/editor/safe-build";
import { formatOrderedListMarker } from "./rendering";

/** Which list indentation phase applies to a plain bullet row. */
export function bulletAlignmentPhase(text: string, phase: string | undefined): number | null {
  const match = /^[ \t]*[-+*][ \t]+(.*)$/.exec(text);
  if (!match || !/^[012]$/.test(phase ?? "")) return null;
  const body = match[1];
  if (/^(?:>|\[[^\]\r\n]\](?=[ \t]|$)|`{3,}|~{3,})/.test(body) ||
      /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,})$/.test(text.trim())) return null;
  return Number(phase);
}

export function listBulletAlignment(
  markerBox: Pick<DOMRect, "width" | "left" | "right">,
  lineBox: Pick<DOMRect, "left" | "right">,
  direction: string,
  reference: number,
  scale: number,
  border: number,
  firstInset: number
): { gap: number; hang: number; indent: number } | null {
  if (![reference, scale, border, firstInset].every(Number.isFinite) ||
      reference <= 0 || scale <= 0 || markerBox.width <= 0) return null;
  const rtl = direction === "rtl";
  const gap = reference - markerBox.width / scale;
  if (gap <= 0.05) return null;
  const offset = (rtl ? lineBox.right - markerBox.left : markerBox.right - lineBox.left) / scale;
  const hang = Math.max(0, offset - border + gap);
  return { gap, hang, indent: firstInset - hang };
}

type BulletAlignment = { gap: number; hang: number; indent: number };
type BulletPlan = { rows: Map<HTMLElement, BulletAlignment>; enabled: boolean };
type BulletHost = Pick<App, "workspace">;

/** Measure theme bullet widths and align unordered list markers with ordered labels. */
export function createListBulletAlignmentExtension(
  plugin: BulletHost,
  inColumnEditor: (view: EditorView | null | undefined) => boolean
) {
  return ViewPlugin.fromClass(class {
    rows = new Set<HTMLElement>();
    probe: { host: HTMLElement; rows: HTMLElement[] } | null = null;
    destroyed = false;
    themeRef: EventRef;
    schedule = () => { if (!this.destroyed) this.view.requestMeasure(this.measure); };
    measure = {
      key: this,
      read: (): BulletPlan | null => this.destroyed ? null : this.readSafely(),
      write: (plan: BulletPlan | null) => { if (!this.destroyed && plan) this.write(plan); },
    };

    constructor(readonly view: EditorView) {
      this.themeRef = plugin.workspace.on("css-change", this.schedule);
      view.dom.ownerDocument.fonts?.addEventListener?.("loadingdone", this.schedule);
      this.schedule();
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || update.geometryChanged ||
          update.selectionSet || update.focusChanged || update.transactions.length) this.schedule();
    }

    makeProbe() {
      const { dom, scrollDOM, contentDOM } = this.view;
      const doc = dom.ownerDocument;
      const host = scrollDOM.cloneNode(false) as HTMLElement;
      const content = contentDOM.cloneNode(false) as HTMLElement;
      host.removeAttribute("id");
      content.removeAttribute("id");
      content.removeAttribute("contenteditable");
      host.classList.add("nf-list-align-probe");
      host.setAttribute("aria-hidden", "true");
      host.inert = true;
      for (let phase = 0; phase < 3; phase++) {
        const row = doc.createElement("div");
        row.className = `cm-line HyperMD-list-line HyperMD-list-line-${phase + 1}`;
        row.dataset.nfListPhase = String(phase);
        const token = doc.createElement("span");
        token.className = `cm-formatting cm-formatting-list cm-formatting-list-ol cm-list-${phase + 1}`;
        const number = doc.createElement("span");
        number.className = "list-number";
        const label = doc.createElement("span");
        label.className = "nf-ordered-list-marker";
        label.dataset.nfMarker = formatOrderedListMarker(1, phase);
        label.textContent = "1.";
        number.append(label, " ");
        token.appendChild(number);
        row.append(token, "K");
        content.appendChild(row);
      }
      host.appendChild(content);
      dom.appendChild(host);
      this.probe = { host, rows: Array.from(content.children) as HTMLElement[] };
      this.schedule();
    }

    readSafely(): BulletPlan | null {
      return guard("bullet alignment", () => null, () => this.read());
    }

    read(): BulletPlan {
      const { view } = this;
      const { dom, contentDOM } = view;
      const pane = dom.closest(".markdown-source-view.is-live-preview");
      if (!dom.isConnected || !pane || dom.parentElement?.closest(".cm-editor") || inColumnEditor(view)) {
        return { rows: new Map(), enabled: false };
      }
      const liveRows = contentDOM.querySelectorAll<HTMLElement>(":scope > .cm-line[data-nf-list-phase]");
      if (!liveRows.length) return { rows: new Map(), enabled: false };
      const rows = new Map<HTMLElement, BulletAlignment>();
      const doc = view.state.doc;
      const win = dom.ownerDocument.defaultView;
      if (!win) return { rows, enabled: false };
      const scale = view.scaleX || 1;
      const columns = this.probe?.rows.map((row) => {
        const token = row.firstElementChild!.getBoundingClientRect();
        const range = dom.ownerDocument.createRange();
        range.selectNode(row.lastChild!);
        const body = range.getBoundingClientRect();
        return (win.getComputedStyle(row).direction === "rtl"
          ? token.right - body.right
          : body.left - token.left) / scale;
      });
      let eligible = false;
      for (const row of liveRows) {
        if (row.closest(".nf-columns-editor, .cm-embed-block, .nf-co-edit, .nf-qlist, .nf-inline-list-quote, .HyperMD-quote, .HyperMD-codeblock")) continue;
        const marker = row.querySelector<HTMLElement>(".cm-formatting-list-ul");
        if (!marker || marker.closest(".cm-line") !== row) continue;
        const line = doc.lineAt(view.posAtDOM(row));
        const phase = bulletAlignmentPhase(line.text, row.dataset.nfListPhase);
        if (phase == null) continue;
        eligible = true;
        if (!columns) continue;
        const style = win.getComputedStyle(row);
        const firstInset = (Number.parseFloat(style.paddingInlineStart) || 0) +
          (Number.parseFloat(style.textIndent) || 0);
        const data = listBulletAlignment(
          marker.getBoundingClientRect(), row.getBoundingClientRect(), style.direction,
          columns[phase], scale, Number.parseFloat(style.borderInlineStartWidth) || 0, firstInset
        );
        if (data) rows.set(row, data);
      }
      return { rows, enabled: eligible };
    }

    clearRow(row: HTMLElement) {
      row.removeAttribute("data-nf-ul-align");
      for (const key of ["--nf-ul-align-gap", "--nf-ul-align-hang", "--nf-ul-align-indent"]) {
        row.style.removeProperty(key);
      }
    }

    write({ rows, enabled }: BulletPlan) {
      if (enabled && !this.probe) this.makeProbe();
      if (!enabled && this.probe) { this.probe.host.remove(); this.probe = null; }
      for (const row of this.rows) if (!rows.has(row)) this.clearRow(row);
      const put = (row: HTMLElement, key: string, px: number) => {
        const value = `${px.toFixed(3)}px`;
        if (row.style.getPropertyValue(key) !== value) row.style.setProperty(key, value);
      };
      for (const [row, { gap, hang, indent }] of rows) {
        put(row, "--nf-ul-align-gap", gap);
        put(row, "--nf-ul-align-hang", hang);
        put(row, "--nf-ul-align-indent", indent);
        if (!row.hasAttribute("data-nf-ul-align")) row.setAttribute("data-nf-ul-align", "");
      }
      this.rows = new Set(rows.keys());
    }

    destroy() {
      this.destroyed = true;
      plugin.workspace.offref(this.themeRef);
      this.view.dom.ownerDocument.fonts?.removeEventListener?.("loadingdone", this.schedule);
      this.probe?.host.remove();
      for (const row of this.rows) this.clearRow(row);
      this.rows.clear();
    }
  });
}
