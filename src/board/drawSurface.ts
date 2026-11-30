/**
 * Where the Draw tool's ink lies in 3D. A drawing on the ground or on a raised shape's top is Atlas's own drawing as it
 * is, draped over whatever stands under its points. A drawing on an upright face (a wall, a door, a raised shape's side)
 * is Atlas's drawing too: its points are where it lies on the map (x, y), and its record's `tabletop` field keeps the
 * rest of it, the height of each point above the floor and the way the face looks (its normal on the map):
 *
 *   tabletop: { heights: number[], normal: { x, y }, holes?: number[][] }
 *
 * Atlas draws such a drawing as a thin line along the foot of its face, its undo and delete take it, and a copy carries
 * it. Where Atlas changed its points (its eraser cut it, a move turned it) and the heights no longer fit them, the board
 * reads it as a drawing on the ground again.
 *
 * A gesture on a face is worked in the face's own plane (`WallFrame`): along the face from where it began, and up (as
 * Atlas's y, down the screen, is up the face turned over). Atlas's own gesture, shapes and eraser then work there as on
 * the map, and what they make is taken back to the map. Pure, so it is tested without a browser.
 */

export interface Point {
  x: number;
  y: number;
}

/** A point on the board: on the map at (x, y), `h` above the floor (map pixels). */
export interface Point3 {
  x: number;
  y: number;
  h: number;
}

/** What a drawing on an upright face keeps in its record's `tabletop` field. */
export interface DrawExtra {
  /** Each point's height above the floor, map pixels: as many as the drawing has points. */
  heights: number[];
  /** The way the face looks, on the map: a unit vector. */
  normal: Point;
  /** The heights of the points of each hole cut out of its fill, ring by ring. */
  holes?: number[][];
  /**
   * It lies flat on top of something the ground's ink does not know of (a wall's top), at `heights` (all one). Its
   * `normal` is then none (0, 0): it stands in no face.
   */
  top?: true;
  /** It is painted on this door's leaf, where the leaf stands shut: it turns with the leaf as the door opens. */
  door?: string;
}

/** A face turned more than this far from upright (the cosine of its normal with the sky) is a floor the ink drapes over. */
export const FLOOR_FACING = 0.5;

/** An upright face's plane: `origin` on the map, `along` the face (a unit vector), `normal` out of it (a unit vector). */
export interface WallFrame {
  origin: Point;
  along: Point;
  normal: Point;
}

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** The frame of the upright face through `at` that looks along `normal` (on the map; its length need not be 1). */
export function wallFrame(at: Point, normal: Point): WallFrame | null {
  const length = Math.hypot(normal.x, normal.y);
  if (!(length > 1e-6)) return null;
  const n = { x: normal.x / length, y: normal.y / length };
  // Along the face to your right as you stand before it (looking along −normal; the board's world is right-handed, y up,
  // the map's y its z): a gesture drawn left to right, and a stamp, come out as drawn, not mirrored.
  return { origin: { x: at.x, y: at.y }, along: { x: n.y, y: -n.x }, normal: n };
}

/** A point of the board in the face's plane: how far along it from its origin, and up it as Atlas's y (down is up). */
export function toFrame(frame: WallFrame, point: Point3): Point {
  return { x: (point.x - frame.origin.x) * frame.along.x + (point.y - frame.origin.y) * frame.along.y, y: -point.h };
}

/** A point of the face's plane on the board. */
export function fromFrame(frame: WallFrame, point: Point): Point3 {
  return { x: frame.origin.x + frame.along.x * point.x, y: frame.origin.y + frame.along.y * point.x, h: -point.y };
}

/** A drawing's `tabletop` extra, as its record has it; null where it has none, or one that no longer fits its points. */
export function readDrawExtra(record: unknown): DrawExtra | null {
  if (!isObj(record)) return null;
  const raw = record.tabletop;
  const points = record.points;
  if (!isObj(raw) || !Array.isArray(points)) return null;
  const heights = raw.heights;
  const normal = raw.normal;
  if (!Array.isArray(heights) || heights.length !== points.length || !heights.every(finite)) return null;
  if (raw.top === true) return { heights: [...heights], normal: { x: 0, y: 0 }, top: true };
  if (!isObj(normal) || !finite(normal.x) || !finite(normal.y)) return null;
  const length = Math.hypot(normal.x, normal.y);
  if (!(length > 1e-6)) return null;
  const extra: DrawExtra = { heights: [...heights], normal: { x: normal.x / length, y: normal.y / length } };
  if (typeof raw.door === 'string' && raw.door !== '') extra.door = raw.door;
  const holes = (record as { holes?: unknown }).holes;
  if (Array.isArray(raw.holes) && Array.isArray(holes) && raw.holes.length === holes.length
    && raw.holes.every((ring, index) => Array.isArray(ring) && Array.isArray(holes[index]) && ring.length === (holes[index] as unknown[]).length && ring.every(finite))) {
    extra.holes = (raw.holes as number[][]).map((ring) => [...ring]);
  }
  return extra;
}

/** The frame of a drawing on an upright face: its first point, looking as its extra says. */
export function frameOfExtra(points: readonly Point[], extra: DrawExtra): WallFrame | null {
  const first = points[0];
  return first ? wallFrame(first, extra.normal) : null;
}

/** A drawing (its `points`, `anchors` and `holes`) as it lies in the face's plane, from the map and its extra. */
export function drawingInFrame<T extends { points: readonly Point[]; anchors?: readonly Point[] | undefined; holes?: readonly (readonly Point[])[] | undefined }>(
  drawing: T, extra: DrawExtra, frame: WallFrame,
): T {
  const pointsIn = drawing.points.map((point, index) => toFrame(frame, { ...point, h: extra.heights[index] ?? 0 }));
  const out = { ...drawing, points: pointsIn } as T;
  if (drawing.anchors) {
    // An anchor is one of the points (`DrawingAnnotation.anchors`): it takes that point's height.
    (out as { anchors?: Point[] }).anchors = drawing.anchors.map((anchor) => {
      const index = drawing.points.findIndex((point) => point.x === anchor.x && point.y === anchor.y);
      return index >= 0 ? pointsIn[index]! : toFrame(frame, { ...anchor, h: 0 });
    });
  }
  if (drawing.holes) {
    (out as { holes?: Point[][] }).holes = drawing.holes.map((ring, r) => ring.map((point, index) => toFrame(frame, { ...point, h: extra.holes?.[r]?.[index] ?? 0 })));
  }
  return out;
}

/**
 * A drawing made in the face's plane, taken to the map: its points where they lie on the map, and its record's
 * `tabletop` field with their heights and the face's normal (every other field of `drawing`, and of its extra, kept).
 */
export function drawingOnWall<T extends { points: readonly Point[]; anchors?: readonly Point[] | undefined; holes?: readonly (readonly Point[])[] | undefined; tabletop?: unknown }>(
  drawing: T, frame: WallFrame,
): T {
  const placed = drawing.points.map((point) => fromFrame(frame, point));
  const kept = isObj(drawing.tabletop) ? drawing.tabletop : {};
  const out = {
    ...drawing,
    points: placed.map(({ x, y }) => ({ x, y })),
    tabletop: { ...kept, heights: placed.map(({ h }) => h), normal: { ...frame.normal } },
  } as T & { tabletop: Record<string, unknown> };
  if (drawing.anchors) (out as { anchors?: Point[] }).anchors = drawing.anchors.map((point) => { const at = fromFrame(frame, point); return { x: at.x, y: at.y }; });
  if (drawing.holes && drawing.holes.length > 0) {
    const rings = drawing.holes.map((ring) => ring.map((point) => fromFrame(frame, point)));
    (out as { holes?: Point[][] }).holes = rings.map((ring) => ring.map(({ x, y }) => ({ x, y })));
    out.tabletop.holes = rings.map((ring) => ring.map(({ h }) => h));
  } else {
    delete out.tabletop.holes;
  }
  return out;
}

/** Whether a drawing on an upright face lies in the face of `frame`: facing the same way, in the same plane (within `slack` map pixels). */
export function onSameFace(points: readonly Point[], extra: DrawExtra, frame: WallFrame, slack: number): boolean {
  if (extra.normal.x * frame.normal.x + extra.normal.y * frame.normal.y < 0.995) return false;
  return points.every((point) => Math.abs((point.x - frame.origin.x) * frame.normal.x + (point.y - frame.origin.y) * frame.normal.y) <= slack);
}

/** A record without the board's extra: a drawing made on the ground. */
export function withoutExtra<T extends { tabletop?: unknown }>(drawing: T): T {
  if (!isObj(drawing.tabletop)) return drawing;
  const { heights: _h, normal: _n, holes: _o, ...rest } = drawing.tabletop;
  const out = { ...drawing };
  if (Object.keys(rest).length > 0) (out as { tabletop?: unknown }).tabletop = rest;
  else delete (out as { tabletop?: unknown }).tabletop;
  return out;
}
