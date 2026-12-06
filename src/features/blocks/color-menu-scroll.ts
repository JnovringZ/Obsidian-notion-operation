/** Follow vertical mouse movement inside the hovered color column. */
export function installColorMenuPointerScroll(root: HTMLElement): void {
  if (typeof root.addEventListener !== "function") return;
  let previousY: number | null = null;
  let previousGroup: HTMLElement | null = null;
  let pendingScroll = 0;
  const scrollFactor = 0.5;

  const reset = () => {
    previousY = null;
    previousGroup = null;
    pendingScroll = 0;
  };

  root.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse") previousY = event.clientY;
  });
  root.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || event.buttons !== 0) return reset();
    const target = event.target as Element | null;
    const group = target?.closest<HTMLElement>(".menu-group");
    if (!group || !root.contains(group) || !group.querySelector(".nf-color-menu-item")) return reset();

    const delta = previousY !== null && (!previousGroup || previousGroup === group)
      ? event.clientY - previousY
      : 0;
    if (previousGroup && previousGroup !== group) pendingScroll = 0;
    previousY = event.clientY;
    previousGroup = group;
    if (group.scrollHeight <= group.clientHeight) {
      pendingScroll = 0;
      return;
    }
    // Browsers can round scrollTop to whole pixels. Retain the fraction so
    // a run of small mouse movements still produces smooth, slower scrolling.
    pendingScroll += delta * scrollFactor;
    const pixels = Math.trunc(pendingScroll);
    pendingScroll -= pixels;
    if (pixels) group.scrollTop += pixels;
  });
  root.addEventListener("pointerleave", reset);
  root.addEventListener("pointercancel", reset);
}
