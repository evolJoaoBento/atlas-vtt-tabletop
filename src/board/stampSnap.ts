/**
 * A lone stamp dragged with the Move tool, as Atlas's `AnnotationGestures.toCell` moves it: it comes to lie where a placed one
 * does (`snapStampPoint`: the centre of the cell under it, where cells meet for a stamp of an even number of cells), unless the
 * grid does not snap or Alt frees it, and then it follows the pointer exactly.
 */
import { snapStampPoint } from '../atlasPort/app/annotations/drawSnap';
import type { Point } from './drawSurface';

/** The grid a stamp snaps to: null where nothing snaps. */
export type StampGrid = { type: string; size: number; offsetX: number; offsetY: number } | null;

/** How far a stamp whose centre is `from` and `footprint` map pixels wide moves when it is dragged by `drag`. */
export function stampDragOffset(grid: StampGrid, from: Point, footprint: number, drag: Point, free: boolean): Point {
  if (!grid || free) return { x: drag.x, y: drag.y };
  const to = snapStampPoint(grid as never, { x: from.x + drag.x, y: from.y + drag.y }, false, footprint);
  return { x: to.x - from.x, y: to.y - from.y };
}
