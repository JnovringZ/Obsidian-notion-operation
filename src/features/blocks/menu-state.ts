import { Menu } from "obsidian";

export const BLOCK_MENU_OPEN_CLASS = "nf-block-menu-open";
export const BLOCK_MENU_OPEN_EVENT = "nf:block-menu-open";

export const TRANSIENT_BODY_CLASSES = [
  BLOCK_MENU_OPEN_CLASS,
  "nf-dragging",
  "nf-resizing-columns",
  "nf-selecting-blocks",
] as const;

export const OPEN_PLUGIN_MENUS = new Set<Menu>();

export function trackMenu<M extends Menu>(menu: M, onHide?: () => void): M {
  const hookable = menu as unknown as { onHide?: (callback: () => void) => unknown };
  if (typeof hookable.onHide !== "function") return menu;
  OPEN_PLUGIN_MENUS.add(menu);
  hookable.onHide(() => {
    OPEN_PLUGIN_MENUS.delete(menu);
    onHide?.();
  });
  return menu;
}

export function hideTrackedMenus(): void {
  for (const menu of [...OPEN_PLUGIN_MENUS]) {
    try {
      menu.hide();
    } catch {
      // Its window is already gone.
    }
    OPEN_PLUGIN_MENUS.delete(menu);
  }
}

export function tagBlockMenu<M extends Menu>(menu: M): M {
  const dom = (menu as unknown as { dom?: HTMLElement }).dom;
  if (dom && typeof dom.addClass === "function") dom.addClass("nf-block-menu");
  else dom?.classList?.add("nf-block-menu");
  return menu;
}

export function styleHandleSubmenu<M extends Menu>(menu: M): M {
  tagBlockMenu(menu);
  menu.setUseNativeMenu(false);
  (menu as unknown as { dom?: HTMLElement }).dom?.classList.add("nf-handle-menu", "nf-handle-submenu");
  return menu;
}

export function isBlockMenuTarget(target: EventTarget | null): boolean {
  const element = target as Element | null;
  return typeof element?.closest === "function" &&
    !!element.closest(".nf-block-menu-anchor, .nf-block-menu");
}
