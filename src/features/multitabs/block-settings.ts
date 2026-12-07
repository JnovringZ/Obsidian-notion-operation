import { Menu, type MenuItem, Notice } from "obsidian";
import type { MultitabsConfig } from "./config";
import type { TabEdit } from "./source";

export type SaveBlockSettings = (options: MultitabsConfig | TabEdit) => Promise<void>;

export const INTERACTIVE_SELECTOR =
	'a, audio, button, iframe, webview, .nf-html-embed, input, label, select, summary, textarea, video, [contenteditable]:not([contenteditable="false"]), [tabindex]:not([tabindex="-1"]), [role="button"], [role="checkbox"], [role="link"], [role="menuitem"], [role="switch"]';

const fields = [
	["Overflow", "layout", [["one", "Scroll — one row"], ["multi", "Wrap — multiple rows"]]],
] as const;

const icons: Record<string, string> = { layout: "wrap-text", one: "move-horizontal", multi: "wrap-text" };

interface MenuItemWithSubmenu extends MenuItem {
	setSubmenu(): Menu;
}

function restoreScroll(
	parent: HTMLElement,
	doc: Document,
): () => void {
	const scroller = parent.closest<HTMLElement>(".cm-scroller, .markdown-preview-view")
		?? doc.scrollingElement;
	const top = scroller?.scrollTop ?? 0;
	const left = scroller?.scrollLeft ?? 0;
	return () => {
		if (!scroller) return;
		scroller.scrollTop = top;
		scroller.scrollLeft = left;
	};
}

export function addBlockSettingsContextMenu(
	parent: HTMLElement,
	options: MultitabsConfig,
	open: (
		trigger: HTMLElement,
		available: () => boolean,
	) => Promise<SaveBlockSettings>,
	available: () => boolean,
	register: (element: HTMLElement, type: "contextmenu", callback: EventListener) => void,
	ownMenu: (menu: Menu, cleanup: () => void) => void,
	editLabel?: (trigger: HTMLElement, save: Promise<SaveBlockSettings>, index?: number) => void,
	deleteTab?: (trigger: HTMLElement, save: Promise<SaveBlockSettings>, index: number) => void,
): void {
	let pending = false;
	register(parent, "contextmenu", (event) => {
		const view = parent.ownerDocument.defaultView;
		if (!view || !(event instanceof view.MouseEvent)) return;
		const eventTarget = event.target instanceof view.Element ? event.target : null;
		if (!eventTarget || eventTarget.closest(".multitabs") !== parent) return;
		if (eventTarget.closest(".multitabs-label-editor__input")) return;
		const interactive = eventTarget.closest(INTERACTIVE_SELECTOR);
		const panel = eventTarget.closest(".multitabs__panel");
		if (interactive && panel?.closest(".multitabs") === parent) return;
		event.preventDefault();
		event.stopPropagation();
		const trigger = eventTarget.closest<HTMLElement>("button, .multitabs") ?? parent;
		const prepared = open(trigger, available).then(
			(save) => ({ save }),
			(error: unknown) => ({ error }),
		);
		const menuHost = parent.ownerDocument.createElement("div");
		menuHost.className = "nf-block-menu-anchor";
		parent.ownerDocument.body.appendChild(menuHost);
		const menu = new Menu().setUseNativeMenu(false).setParentElement(menuHost);
		const styleMenu = (target: Menu) => {
			const dom = (target as unknown as { dom?: HTMLElement }).dom;
			dom?.classList.add("nf-handle-menu", "nf-block-menu");
		};
		styleMenu(menu);
		if (editLabel) {
			const save = (): Promise<SaveBlockSettings> => prepared.then((result) => {
				if ("error" in result) throw result.error;
				return result.save;
			});
			const button = eventTarget.closest(".multitabs__tab");
			const buttons = Array.from(parent.querySelectorAll(":scope > .multitabs__tablist > [role=tab]"));
			const index = button ? buttons.indexOf(button) : -1;
			if (index >= 0) {
				menu.addItem((item) => item.setTitle("Rename tab").setIcon("pencil").onClick(() => {
					if (available()) editLabel(trigger, save(), index);
				}));
				if (deleteTab) {
					menu.addItem((item) => item.setTitle("Delete tab").setIcon("trash-2")
						.setWarning(true).setDisabled(buttons.length < 1).onClick(() => {
							if (available() && buttons.length > 0) deleteTab(trigger, save(), index);
						}));
				}
			}
			if (index >= 0) menu.addSeparator();
		}
		menu.addItem((item) => item.setTitle("Follow Obsidian theme")
			.setChecked(options.theme === "obsidian")
			.onClick(async () => {
				if (pending) return;
				pending = true;
				const restore = restoreScroll(parent, trigger.ownerDocument);
				try {
					const result = await prepared;
					if ("error" in result) throw result.error;
					if (!available()) throw new Error("This Multitabs block is no longer available.");
					const next = { ...options };
					if (next.theme === "obsidian") delete next.theme;
					else next.theme = "obsidian";
					await result.save(next);
					options.theme = next.theme;
				} catch (error) {
					new Notice(error instanceof Error ? error.message : String(error));
				} finally {
					restore();
					trigger.ownerDocument.defaultView?.requestAnimationFrame(restore);
					pending = false;
				}
			}));
		for (const [label, key, choices] of fields) {
			const values = choices;
			menu.addItem((item) => {
				const addChoice = (
					choice: MenuItem,
					value: string,
					title: string,
					prefix = "",
				): void => {
						choice.setTitle(`${prefix}${title}`);
						choice.setIcon(icons[value] ?? icons[key]!);
						choice.setChecked((options[key] ?? "one") === value);
						choice.onClick(async () => {
							if (pending || (options[key] ?? "one") === value) return;
							pending = true;
							const restore = restoreScroll(parent, trigger.ownerDocument);
							try {
								const result = await prepared;
								if ("error" in result) throw result.error;
								if (!available()) {
									throw new Error("This Multitabs block is no longer available.");
								}
								const next = { ...options };
								Object.assign(next, { [key]: value });
								await result.save(next);
								Object.assign(options, { [key]: value });
							} catch (error) {
								new Notice(error instanceof Error ? error.message : String(error));
							} finally {
								restore();
								trigger.ownerDocument.defaultView?.requestAnimationFrame(restore);
								pending = false;
							}
						});
				};
				const setSubmenu = (item as Partial<MenuItemWithSubmenu>).setSubmenu;
				if (typeof setSubmenu === "function") {
					item.setTitle(label);
					item.setIcon(icons[key]!);
					const submenu = setSubmenu.call(item).setUseNativeMenu(false);
					styleMenu(submenu);
					for (const [value, title] of values) {
						submenu.addItem((choice) => addChoice(choice, value, title));
					}
					return;
				}
				const [[value, title], ...remaining] = values;
				addChoice(item, value, title, `${label}: `);
				for (const [remainingValue, remainingTitle] of remaining) {
					menu.addItem((choice) => addChoice(
						choice,
						remainingValue,
						remainingTitle,
						`${label}: `,
					));
				}
			});
		}
		ownMenu(menu, () => menuHost.remove());
		try {
			if (event.clientX !== 0 || event.clientY !== 0) {
				menu.showAtMouseEvent(event);
			} else {
				const rect = trigger.getBoundingClientRect();
				menu.showAtPosition(
					{ x: rect.left, y: rect.bottom, width: rect.width },
					trigger.ownerDocument,
				);
			}
		} catch (error) {
			menuHost.remove();
			throw error;
		}
	});
}
