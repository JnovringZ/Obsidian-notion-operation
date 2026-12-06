let nextLabelId = 0;

/** Keep the accessible name without Obsidian's aria-label hover tooltip. */
export function labelWithoutTooltip(target: HTMLElement, text: string, host: HTMLElement = target): HTMLElement {
  const label = target.ownerDocument.createElement("span");
  label.id = `multitabs-accessible-label-${++nextLabelId}`;
  label.textContent = text;
  label.style.cssText = "position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0";
  host.appendChild(label);
  target.removeAttribute("aria-label");
  target.setAttribute("aria-labelledby", label.id);
  return label;
}
