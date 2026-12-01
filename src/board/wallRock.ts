/**
 * The Rooms mode's shaded rock (Atlas's `RoomOverlay.drawShade`): the map darkened everywhere but the floor the walls close in
 * (`wallSpaces`). Pure: the polygons of what is shaded, which the board triangulates into one 3D mesh built when the rooms change.
 * The rock is the map's rectangle with every room's outline cut out of it, and the pillars (a room's holes) put back.
 */
import { outlinesWithHoles, ringPoints, type RoomArea } from '../atlasPort/app/lighting/rooms';

export interface Point { x: number; y: number }

/** A polygon with the holes cut in it. */
export interface RockShape { contour: Point[]; holes: Point[][] }

const toPoints = (flat: readonly number[]): Point[] => {
  const out: Point[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push({ x: flat[i]!, y: flat[i + 1]! });
  return out;
};

/**
 * The shapes that are shaded, for a map of `width` x `height`: the rectangle (grown to take in any room that reaches past the
 * map, so no cut lies outside it) with the rooms' outlines as its holes, then each pillar standing in a room. Where no room is
 * closed in, the whole map is shaded, as Atlas does.
 */
export function rockShapes(spaces: readonly RoomArea[], width: number, height: number): RockShape[] {
  const outlines: Point[][] = [];
  const pillars: Point[][] = [];
  for (const space of spaces) {
    for (const { outline, holes } of outlinesWithHoles(space as never)) {
      outlines.push(toPoints(ringPoints(outline)));
      for (const hole of holes) pillars.push(toPoints(ringPoints(hole)));
    }
  }
  let minX = 0;
  let minY = 0;
  let maxX = width;
  let maxY = height;
  for (const ring of outlines) {
    for (const p of ring) {
      minX = Math.min(minX, p.x - 1);
      minY = Math.min(minY, p.y - 1);
      maxX = Math.max(maxX, p.x + 1);
      maxY = Math.max(maxY, p.y + 1);
    }
  }
  const rect = [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }];
  return [{ contour: rect, holes: outlines }, ...pillars.map((contour) => ({ contour, holes: [] }))];
}
