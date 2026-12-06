/** Shared positioning primitives for floating cards and pickers. */

/** Viewport rectangle the card hangs below (or above, when short of room). */
export interface PopoverAnchorRect {
  left: number;
  top: number;
  bottom: number;
}

/** A viewport box a floating card stays inside (a `DOMRect` is one). */
export interface PopoverBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Distance a card keeps from the edges of its box. */
const EDGE = 8;
/** Distance between a card and the text it is anchored to. */
const GAP = 8;

/** One axis of the area a card may use: the box's span (clipped to the
 * window) when the card fits inside it, else the whole window's. */
function span(from: number, to: number, windowSize: number, size: number): [number, number] {
  const lo = Math.max(0, from);
  const hi = Math.min(windowSize, to);
  return hi - lo - 2 * EDGE >= size ? [lo, hi] : [0, windowSize];
}

function spans(
  size: { w: number; h: number },
  viewport: { w: number; h: number },
  bounds: PopoverBox | null
): PopoverBox {
  const [left, right] = bounds ? span(bounds.left, bounds.right, viewport.w, size.w) : [0, viewport.w];
  const [top, bottom] = bounds ? span(bounds.top, bounds.bottom, viewport.h, size.h) : [0, viewport.h];
  return { left, top, right, bottom };
}

/** Where a card of `size` may sit: `bounds` inset by 8px and intersected
 * with the window — or, on an axis where that box is too small for the
 * card, the window inset by 8px. */
export function popoverArea(
  size: { w: number; h: number },
  viewport: { w: number; h: number },
  bounds: PopoverBox | null
): PopoverBox {
  const area = spans(size, viewport, bounds);
  return { left: area.left + EDGE, top: area.top + EDGE, right: area.right - EDGE, bottom: area.bottom - EDGE };
}

/** Placement shared by feature popovers and pickers: below the anchor when
 * it fits, else above when that fits, else on the side with more room —
 * then clamped into the area (see popoverArea). Without an anchor the
 * card is centred, 30% down the box. */
export function placePopover(
  anchor: PopoverAnchorRect | null,
  size: { w: number; h: number },
  viewport: { w: number; h: number },
  bounds: PopoverBox | null
): { left: number; top: number; below: boolean } {
  const box = spans(size, viewport, bounds);
  const area = popoverArea(size, viewport, bounds);
  if (!anchor) {
    return {
      left: Math.max(area.left, Math.round(box.left + (box.right - box.left - size.w) / 2)),
      top: Math.max(area.top, Math.round(box.top + (box.bottom - box.top) * 0.3)),
      below: true,
    };
  }
  const left = Math.min(Math.max(area.left, anchor.left - 12), area.right - size.w);
  const belowTop = anchor.bottom + GAP;
  const aboveTop = anchor.top - GAP - size.h;
  const below =
    belowTop + size.h <= area.bottom
      ? true
      : aboveTop >= area.top
        ? false
        : area.bottom - belowTop >= anchor.top - GAP - area.top;
  // An anchor scrolled out of view (the editor still reports its
  // coordinates) must not take the focused card out of its box with it.
  const top = Math.min(
    Math.max(area.top, below ? belowTop : aboveTop),
    Math.max(area.top, area.bottom - size.h)
  );
  return { left, top, below };
}

