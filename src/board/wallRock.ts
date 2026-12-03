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

/** The longest side of a triangle (flat x, y of its three corners) and which side it is (the one from corner `i` to `i + 1`). */
function longestSide(t: readonly number[]): { length: number; side: number } {
  const lengths = [Math.hypot(t[2]! - t[0]!, t[3]! - t[1]!), Math.hypot(t[4]! - t[2]!, t[5]! - t[3]!), Math.hypot(t[0]! - t[4]!, t[1]! - t[5]!)];
  const side = lengths.indexOf(Math.max(...lengths));
  return { length: lengths[side]!, side };
}

/**
 * `triangles` (flat x, y of three corners each) cut until no edge is longer than `longest`, the longest edge first, within `budget`
 * triangles in all: the rock follows uneven ground between its corners, which it would only at the corners as one big triangle. The
 * longest edge of all is always the next to be cut, so when the budget runs out every triangle is cut about as fine as the others and
 * no one long edge is left straight while the rest of the rock is cut small.
 */
export function refineTriangles(triangles: readonly number[], longest: number, budget: number): number[] {
  // A heap of the triangles by their longest side, the longest at the top.
  const heap: { t: number[]; length: number; side: number }[] = [];
  const push = (t: number[]): void => {
    const { length, side } = longestSide(t);
    let at = heap.push({ t, length, side }) - 1;
    while (at > 0) {
      const up = (at - 1) >> 1;
      if (heap[up]!.length >= heap[at]!.length) break;
      [heap[up], heap[at]] = [heap[at]!, heap[up]!];
      at = up;
    }
  };
  const pop = (): { t: number[]; length: number; side: number } => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let at = 0;
      for (;;) {
        const left = at * 2 + 1;
        const right = left + 1;
        let big = at;
        if (left < heap.length && heap[left]!.length > heap[big]!.length) big = left;
        if (right < heap.length && heap[right]!.length > heap[big]!.length) big = right;
        if (big === at) break;
        [heap[big], heap[at]] = [heap[at]!, heap[big]!];
        at = big;
      }
    }
    return top;
  };
  for (let i = 0; i + 5 < triangles.length; i += 6) push(triangles.slice(i, i + 6) as number[]);
  while (heap.length > 0 && heap.length < budget && heap[0]!.length > longest) {
    const { t, side } = pop();
    // Cut the longest edge at its middle: the corner opposite it is shared by both halves.
    const a = side;
    const b = (side + 1) % 3;
    const c = (side + 2) % 3;
    const mx = (t[a * 2]! + t[b * 2]!) / 2;
    const my = (t[a * 2 + 1]! + t[b * 2 + 1]!) / 2;
    push([t[a * 2]!, t[a * 2 + 1]!, mx, my, t[c * 2]!, t[c * 2 + 1]!]);
    push([mx, my, t[b * 2]!, t[b * 2 + 1]!, t[c * 2]!, t[c * 2 + 1]!]);
  }
  return heap.flatMap((item) => item.t);
}
