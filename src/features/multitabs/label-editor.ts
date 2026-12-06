import { labelWithoutTooltip } from "./accessibility";
import { Component } from "obsidian";

/** Temporarily replaces a tab button with an input in the same layout slot. */
export class TabLabelEditor extends Component {
	private element?: HTMLInputElement;
	private error?: HTMLElement;
	private closed = false;
	private saving = false;

	constructor(
		private readonly anchor: HTMLElement,
		private readonly initial: string,
		private readonly adding: boolean,
		private readonly save: (label: string, restoreFocus: boolean) => Promise<void>,
		private readonly close: (restoreFocus: boolean) => void,
	) {
		super();
	}

	onload(): void {
		const doc = this.anchor.ownerDocument;
		const view = doc.defaultView;
		if (!view) return;
		const list = this.anchor.parentElement;
		if (!list) return;
		const rect = this.anchor.getBoundingClientRect();
		this.anchor.classList.add("multitabs__tab--editing");
		const appearance = view.getComputedStyle(this.anchor);
		const input = list.createEl("input", { cls: "multitabs__tab multitabs-label-editor__input" });
		this.element = input;
		input.type = "text";
		input.size = 1;
		input.value = this.initial;
		input.placeholder = "New tab";
		const accessibleLabel = labelWithoutTooltip(input, this.adding ? "New tab label" : "Rename tab", list.parentElement!);
		this.register(() => accessibleLabel.remove());
		input.style.width = `${rect.width}px`;
		const vertical = view.getComputedStyle(list).flexDirection.startsWith("column");
		input.style.flex = `0 1 ${vertical ? rect.height : rect.width}px`;
		input.style.height = `${rect.height}px`;
		for (const property of ["padding", "border", "background-color", "color", "font", "text-align"]) {
			input.style.setProperty(property, appearance.getPropertyValue(property));
		}
		// Match the input width to its content as the title changes.
		const measure = doc.createElement("span");
		measure.style.cssText = "position:fixed;visibility:hidden;white-space:pre;pointer-events:none";
		measure.style.font = appearance.font;
		measure.style.letterSpacing = appearance.letterSpacing;
		doc.body.appendChild(measure);
		this.register(() => measure.remove());
		const horizontal = ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"]
			.reduce((sum, key) => sum + (parseFloat(appearance[key as keyof CSSStyleDeclaration] as string) || 0), 0);
		const resize = () => {
			measure.textContent = input.value || input.placeholder;
			const contentWidth = measure.getBoundingClientRect().width || measure.textContent.length * 8;
			input.style.width = `${Math.max(40, Math.ceil(contentWidth + horizontal + 4))}px`;
			input.style.flex = "0 0 auto";
		};
		this.registerDomEvent(input, "input", resize);
		resize();
		this.anchor.replaceWith(input);
		const error = list.parentElement!.createDiv({ cls: "multitabs-label-editor__error" });
		this.error = error;
		list.after(error);
		error.id = `${this.anchor.id}-label-error`;
		error.setAttribute("role", "alert");
		input.setAttribute("aria-describedby", error.id);
		const commit = (restoreFocus: boolean) => {
			if (this.saving) return;
			if (!input.value.trim()) input.value = "New tab";
			if (!this.adding && input.value === this.initial) {
				this.close(restoreFocus);
				return;
			}
			this.saving = true;
			input.readOnly = true;
			input.setAttribute("aria-busy", "true");
			void this.save(input.value, restoreFocus).then(() => {
				if (!this.closed) this.close(restoreFocus);
			}, (reason: unknown) => {
				if (this.closed) return;
				this.saving = false;
				input.readOnly = false;
				input.removeAttribute("aria-busy");
				input.setAttribute("aria-invalid", "true");
				error.textContent = reason instanceof Error ? reason.message : String(reason);
				input.focus({ preventScroll: true });
			});
		};
		let composing = false;
		let blurredDuringComposition = false;
		this.registerDomEvent(input, "compositionstart", () => { composing = true; });
		this.registerDomEvent(input, "compositionend", () => {
			composing = false;
			if (blurredDuringComposition) {
				blurredDuringComposition = false;
				queueMicrotask(() => {
					if (!this.closed && !this.saving) {
						if (this.adding || !input.value.trim()) commit(false);
						else this.close(false);
					}
				});
			}
		});
		this.registerDomEvent(input, "keydown", (event) => {
			event.stopPropagation();
			if (event.isComposing) return;
			if (event.key === "Escape" && !this.saving) {
				event.preventDefault();
				if (this.adding) commit(true);
				else this.close(true);
			} else if (event.key === "Enter") {
				event.preventDefault();
				commit(true);
			}
		});
		this.registerDomEvent(input, "blur", () => {
			if (this.saving) return;
			if (composing) { blurredDuringComposition = true; return; }
			if (this.adding || !input.value.trim()) commit(false);
			else this.close(false);
		});
		input.focus({ preventScroll: true });
		input.select();
	}

	get isSaving(): boolean { return this.saving; }

	onunload(): void {
		this.closed = true;
		this.anchor.classList.remove("multitabs__tab--editing");
		this.element?.replaceWith(this.anchor);
		this.error?.remove();
	}
}
