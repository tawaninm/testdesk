export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Size {
  width: number;
  height: number;
}

const PAD = 8; // of light around the target
const EDGE = 16; // between the card and the edge of the screen
const GAP = 32; // between the light and the card: the length of the line that joins them
const LINE = 10;

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(value, max));

/** The target with some light around it, as far as it is on screen. */
export function spotOf(target: DOMRect, view: Size): Box {
  const left = clamp(target.left - PAD, 0, view.width);
  const top = clamp(target.top - PAD, 0, view.height);
  return {
    left,
    top,
    width: clamp(target.right + PAD, left, view.width) - left,
    height: clamp(target.bottom + PAD, top, view.height) - top,
  };
}

/**
 * Where the card goes: below the spot, above it, or to its right, whichever has room first, joined to it by a line.
 * A spot that leaves no room is covered in part by the card at the bottom of the screen, without a line.
 */
export function placeCard(spot: Box, card: Size, view: Size): { left: number; top: number; line: Box | null } {
  const right = spot.left + spot.width;
  const bottom = spot.top + spot.height;
  const maxLeft = Math.max(EDGE, view.width - card.width - EDGE);
  const maxTop = Math.max(EDGE, view.height - card.height - EDGE);

  const below = view.height - bottom >= card.height + GAP + EDGE;
  if (below || spot.top >= card.height + GAP + EDGE) {
    const centre = spot.left + spot.width / 2;
    const left = clamp(centre - card.width / 2, EDGE, maxLeft);
    const x = clamp(centre, left + LINE * 2, left + card.width - LINE * 2);
    const line = { left: x - LINE / 2, top: below ? bottom : spot.top - GAP, width: LINE, height: GAP };
    return { left, top: below ? bottom + GAP : spot.top - GAP - card.height, line };
  }
  if (view.width - right >= card.width + GAP + EDGE) {
    const top = clamp(spot.top, EDGE, maxTop);
    const y = clamp(spot.top + spot.height / 2, top + LINE * 2, top + card.height - LINE * 2);
    return { left: right + GAP, top, line: { left: right, top: y - LINE / 2, width: GAP, height: LINE } };
  }
  return { left: clamp(spot.left, EDGE, maxLeft), top: maxTop, line: null };
}
