/** A point on the stage, in pixels from its top left corner. */
export type Point = readonly [x: number, y: number];

/** An SVG path through the points: straight runs, with every corner rounded by the same radius. */
export function linePath(points: readonly Point[], radius: number): string {
  const [first] = points;
  const last = points.at(-1);
  if (!first || !last) return "";
  let d = `M${first[0]} ${first[1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i - 1]!;
    const [cx, cy] = points[i]!;
    const [nx, ny] = points[i + 1]!;
    const before = Math.hypot(cx - px, cy - py);
    const after = Math.hypot(nx - cx, ny - cy);
    if (!before || !after) continue;
    const r = Math.min(radius, before / 2, after / 2);
    d += `L${cx + ((px - cx) * r) / before} ${cy + ((py - cy) * r) / before}`;
    d += `Q${cx} ${cy} ${cx + ((nx - cx) * r) / after} ${cy + ((ny - cy) * r) / after}`;
  }
  return `${d}L${last[0]} ${last[1]}`;
}

export function centreOf(el: Element, stage: Element): Point {
  const a = el.getBoundingClientRect();
  const b = stage.getBoundingClientRect();
  return [a.left - b.left + a.width / 2, a.top - b.top + a.height / 2];
}

/** How far along the path the point nearest to `point` is. */
export function lengthAt(path: SVGPathElement, [x, y]: Point): number {
  const total = path.getTotalLength();
  let best = 0;
  let nearest = Infinity;
  for (let length = 0; length <= total; length += 3) {
    const p = path.getPointAtLength(length);
    const distance = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (distance < nearest) {
      nearest = distance;
      best = length;
    }
  }
  return best;
}
