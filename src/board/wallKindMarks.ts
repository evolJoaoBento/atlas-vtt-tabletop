/**
 * Atlas's look of a wall that is not a plain wall, for the board's 3D marks: the dashes of a wall that blocks one thing only (long
 * for sight, dash and dot for light, short for movement), the row of dots of a limited wall, and the arrow of a one-way wall on the
 * side light passes through. Atlas lays them out in screen pixels; on the 3D board's floor they are laid out in map pixels, `scale`
 * map pixels to each of Atlas's pixels (a grid square of 70 pixels is Atlas's own look at its normal zoom), so the look reads the
 * same on any map and is built once, not per frame. Pure: no three.js.
 */
import { kindDots, kindStrokes } from '../atlasPort/app/pixi/vision/wallKindLook';

export interface Point { x: number; y: number }

export interface KindLook {
  blocks?: 'sight' | 'light' | 'movement';
  limited: boolean;
}

/** The pieces a wall is drawn in: lengths of the line, and the dots of a limited wall. Null: a plain line. */
export function kindPieces(p1: Point, p2: Point, look: KindLook, scale: number): { strokes: [Point, Point][]; dots: Point[] } | null {
  if (look.blocks === undefined && !look.limited) return null;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const length = Math.hypot(dx, dy);
  if (!(length > 0) || !(scale > 0)) return null;
  const at = (d: number): Point => ({ x: p1.x + (dx / length) * d, y: p1.y + (dy / length) * d });
  const zoom = 1 / scale;
  if (look.limited) return { strokes: [], dots: kindDots(length, zoom, look.blocks, true).map(at) };
  return { strokes: kindStrokes(length, zoom, look.blocks).map(([from, to]) => [at(from), at(to)] as [Point, Point]), dots: [] };
}

/** Atlas's arrow of a one-way wall: a filled arrow at the wall's middle pointing to the side light passes through; null for a short wall. */
export function arrowOf(p1: Point, p2: Point, direction: 'left' | 'right', scale: number): { tip: Point; left: Point; stem: Point; right: Point } | null {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const length = Math.hypot(dx, dy);
  if (length < 10) return null;
  const nx = (direction === 'left' ? -dy : dy) / length;
  const ny = (direction === 'left' ? dx : -dx) / length;
  const mx = (p1.x + p2.x) / 2;
  const my = (p1.y + p2.y) / 2;
  const tx = dx / length;
  const ty = dy / length;
  const reach = 12 * scale;
  const half = 7 * scale;
  const notch = 3 * scale;
  return {
    tip: { x: mx + nx * reach, y: my + ny * reach },
    left: { x: mx - tx * half, y: my - ty * half },
    stem: { x: mx + nx * notch, y: my + ny * notch },
    right: { x: mx + tx * half, y: my + ty * half },
  };
}
