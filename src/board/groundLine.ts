/**
 * A line laid on the ground's height. The range rings and the range check are lines of the map; over a raised shape they follow
 * what they cross as the board's drawings do (`ink3d.ts`): the line is cut at every `step` along it, each cut lifted to the
 * height there, and where the height jumps (the sheer side of a shape, found by halving the stretch it jumps in) the line
 * climbs a riser: two points at one place of the map, the foot and the top, which reads as the line going up the side. Pure,
 * so it is tested without a browser, and worked once when the marks are built, never per frame.
 */

type Point = { x: number; y: number };

/** A point of a line on the ground: its place on the map and its height above the floor (game units). */
export interface HighPoint {
  readonly x: number;
  readonly y: number;
  readonly h: number;
}

/** The height of the ground at a place of the map (game units). */
export type GroundFn = (x: number, y: number) => number;

/** A stretch is halved where its two ends differ by more than this share of a step: gentle ground is left to the straight line between samples. */
const REFINE = 0.25;
/** A halved stretch is a riser where it still differs by this share of a step, within `1 / HALVINGS` of a step. */
const RISER = 0.125;
const HALVINGS = 6;
/** A cut's height may differ from the straight line between its neighbours by this much before the cut is kept. */
const FLAT = 0.01;

/**
 * `points` as a line on `ground`: every corner kept, cuts every `step` along each side (dropped again where they sit at the height of
 * both neighbours, so ground that is flat under a stretch leaves it as it was) and a riser where the
 * height steps. `closed` joins the last point to the first.
 */
export function groundLoop(points: readonly Point[], closed: boolean, ground: GroundFn, step: number): HighPoint[] {
  const count = points.length;
  if (count === 0) return [];
  const spacing = step > 0 ? step : Infinity;
  interface Node { x: number; y: number; h: number; keep: boolean }
  const nodes: Node[] = [];
  const sides = closed ? count : count - 1;
  for (let side = 0; side < sides; side++) {
    const a = points[side]!;
    const b = points[(side + 1) % count]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const cuts = Math.max(1, Math.ceil(length / spacing));
    const at = (t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    let previous = 0;
    let previousH = ground(a.x, a.y);
    nodes.push({ x: a.x, y: a.y, h: previousH, keep: true });
    for (let cut = 1; cut <= cuts; cut++) {
      const t = cut / cuts;
      const here = at(t);
      const h = cut === cuts && !closed ? ground(b.x, b.y) : ground(here.x, here.y);
      if (Math.abs(h - previousH) > spacing * REFINE && Number.isFinite(spacing)) {
        // Halve the stretch where the height changes most until it is short: a jump that stays is a riser.
        let lo = previous, hi = t, hLo = previousH, hHi = h;
        for (let i = 0; i < HALVINGS; i++) {
          const mid = (lo + hi) / 2;
          const p = at(mid);
          const hm = ground(p.x, p.y);
          if (Math.abs(hm - hLo) >= Math.abs(hHi - hm)) { hi = mid; hHi = hm; } else { lo = mid; hLo = hm; }
        }
        if (Math.abs(hHi - hLo) >= spacing * RISER) {
          const p = at((lo + hi) / 2);
          nodes.push({ x: p.x, y: p.y, h: hLo, keep: true }, { x: p.x, y: p.y, h: hHi, keep: true });
        }
      }
      // The last cut of a side is the next corner (or, for the last side of an open line, the end), kept by its own turn.
      if (cut < cuts) nodes.push({ x: here.x, y: here.y, h, keep: false });
      previous = t;
      previousH = h;
    }
  }
  if (!closed) {
    const last = points[count - 1]!;
    nodes.push({ x: last.x, y: last.y, h: ground(last.x, last.y), keep: true });
  }
  // Drop the cuts that sit at the height of both their neighbours: ground that is flat under a stretch leaves it as it was.
  const out: HighPoint[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    if (!n.keep && out.length > 0) {
      const prev = out[out.length - 1]!;
      const next = nodes[(i + 1) % nodes.length]!;
      if (Math.abs(prev.h - n.h) < FLAT && Math.abs(next.h - n.h) < FLAT) continue;
    }
    out.push({ x: n.x, y: n.y, h: n.h });
  }
  return out;
}

/** Whether a line on the ground is all at one height. */
export function isFlat(points: readonly HighPoint[]): boolean {
  return points.every((point) => point.h === points[0]!.h);
}
