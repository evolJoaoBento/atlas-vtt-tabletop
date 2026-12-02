/**
 * The Rooms mode's shaded rock (Atlas's `RoomOverlay.drawShade`): the map darkened everywhere but the floor the walls close in
 * (`wallSpaces`). Pure: the polygons of what is shaded, which the board triangulates into one 3D mesh built when the rooms change.
 */
import { ringPoints, type RoomArea } from '../atlasPort/app/lighting/rooms';
import { normalizePolygon, shapeParts, subtractShapes, unionShapes } from '../atlasPort/app/lighting/polygonClip';
import { quantizeCoordinate } from '../atlasPort/app/lighting/quantizedPoint';
import { Q_SCALE, type QPolygon } from '../atlasPort/app/types/shapeTypes';

export interface Point { x: number; y: number }

/** A polygon with the holes cut in it. */
export interface RockShape { contour: Point[]; holes: Point[][] }

const toPoints = (flat: readonly number[]): Point[] => {
  const out: Point[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push({ x: flat[i]!, y: flat[i + 1]! });
  return out;
};

/**
 * The shapes that are shaded, for a map of `width` x `height`: the rock is the rectangle (grown to take in any room that reaches past
 * the map, so no cut lies outside it) less the floor, as Atlas fills its rooms' floor and cuts it out of the rock. The floor is every
 * room's outline less its pillars, all of them joined, so a room standing in a pillar is floor again and nothing is shaded twice.
 * Where no room is closed in, the whole map is shaded, as Atlas does.
 */
export function rockShapes(spaces: readonly RoomArea[], width: number, height: number): RockShape[] {
  const rings = spaces.flatMap((space) => [...(space as readonly QPolygon[])]);
  let minX = 0;
  let minY = 0;
  let maxX = width;
  let maxY = height;
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      minX = Math.min(minX, ring[i]! / Q_SCALE - 1);
      minY = Math.min(minY, ring[i + 1]! / Q_SCALE - 1);
      maxX = Math.max(maxX, ring[i]! / Q_SCALE + 1);
      maxY = Math.max(maxY, ring[i + 1]! / Q_SCALE + 1);
    }
  }
  const rect = [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }];
  if (rings.length === 0) return [{ contour: rect, holes: [] }];
  const rectShape = normalizePolygon(rect.flatMap((p) => [quantizeCoordinate(p.x), quantizeCoordinate(p.y)]));
  const rock = subtractShapes(rectShape, unionShapes(rings, []));
  return shapeParts(rock).map(({ outline, holes }) => ({ contour: toPoints(ringPoints(outline)), holes: holes.map((hole) => toPoints(ringPoints(hole))) }));
}

/**
 * `triangles` (flat x, y of three corners each) cut until no edge is longer than `longest`, the longest edge first, within `budget`
 * triangles: the rock follows uneven ground between its corners, which it would only at the corners as one big triangle.
 */
export function refineTriangles(triangles: readonly number[], longest: number, budget: number): number[] {
  const out: number[] = [];
  const queue: number[][] = [];
  for (let i = 0; i + 5 < triangles.length; i += 6) queue.push(triangles.slice(i, i + 6) as number[]);
  let count = queue.length;
  while (queue.length > 0) {
    const t = queue.pop()!;
    const lengths = [Math.hypot(t[2]! - t[0]!, t[3]! - t[1]!), Math.hypot(t[4]! - t[2]!, t[5]! - t[3]!), Math.hypot(t[0]! - t[4]!, t[1]! - t[5]!)];
    const widest = lengths.indexOf(Math.max(...lengths));
    if (lengths[widest]! <= longest || count >= budget) { out.push(...t); continue; }
    // Cut the longest edge at its middle: the corner opposite it is shared by both halves.
    const a = widest;
    const b = (widest + 1) % 3;
    const c = (widest + 2) % 3;
    const mx = (t[a * 2]! + t[b * 2]!) / 2;
    const my = (t[a * 2 + 1]! + t[b * 2 + 1]!) / 2;
    queue.push([t[a * 2]!, t[a * 2 + 1]!, mx, my, t[c * 2]!, t[c * 2 + 1]!], [mx, my, t[b * 2]!, t[b * 2 + 1]!, t[c * 2]!, t[c * 2 + 1]!]);
    count++;
  }
  return out;
}
