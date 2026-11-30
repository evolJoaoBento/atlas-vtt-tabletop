/**
 * The Draw tool's projector. On the 3D board a drawing is made on the screen, as on a pane of glass over the board, and
 * is then thrown along the camera's sight onto whatever it covers there: the ground, a raised shape's top or side, a
 * wall, a door. Each surface it lands on gets its own piece (Atlas's drawing, with the heights of a piece on an upright
 * face in its record's `tabletop` field, `drawSurface.ts`).
 *
 * The screen's line is followed a few pixels at a time. Where what lies under it changes (another surface, or the same
 * one far off, as the ground behind a roof's ridge is), the place is closed in on until it is a hair wide: where the two
 * meet (a wall's foot, a roof over its gable) the two pieces end and begin on that edge, and where one only hides the
 * other they end apart, as a projector's light does. Where nothing takes paint (the sky, a wall's top, something solid
 * drawn in front) the line leaves a gap.
 *
 * Pure but for what it asks of the board (`ProjectorBoard`), so it is tested without a browser.
 */
import { MAX_STROKE_POINTS } from '../atlasPort/app/annotations/annotationTypes';
import { THIN_TOLERANCE, thinned } from '../atlasPort/app/annotations/penStroke';
import { drawingOnWall, toFrame, wallFrame, type Point, type Point3, type WallFrame } from './drawSurface';

/** What lies under the pointer on the board: where (`at`), and whether it faces up (the ground, a top) or is upright. */
export interface DrawHit {
  at: Point3;
  /** Faces up: the ground or a raised shape's top, which the ink lies over as Atlas's map has it. */
  floor: boolean;
  /** An upright face's normal on the map (not `floor`). */
  normal: Point | null;
  /** Faces up on something the ground's ink does not know of (a wall's top): paint lies flat there at its height. */
  top?: boolean;
  /** On a door's leaf: the door's id. */
  door?: string;
}

/** What the projector asks of the board. */
export interface ProjectorBoard {
  /** The surface under a point of the screen (client pixels); null where nothing there takes paint. */
  drawHit(clientX: number, clientY: number): DrawHit | null;
  /** Screen pixels to a map pixel at `at`. */
  zoomAt(at: Point3): number;
  /** The height of the ground the ink lies on at a place of the map (a raised shape's top there). */
  groundAt(x: number, y: number): number;
  /** Where a place on a door's leaf as it stands now lies when the door is shut; null where there is no such door. */
  doorShut?(door: string, at: Point3): Point3 | null;
}

/** A surface paint lands on: the ground (and the raised tops over it), a wall's top at height `h`, or one upright face (a door's leaf's, `door`). */
export type Surface = { kind: 'floor' } | { kind: 'top'; h: number } | { kind: 'wall'; frame: WallFrame; door?: string };

/** How far off its face a drawing painted on it may lie and still be its (map pixels): a wall's face and a door's. */
export const FACE_SLACK = 2;

/** The screen's line is looked under every this many pixels. */
const STEP = 3;
/** At most this many looks along one line (a longer line is looked under further apart). */
const MOST_SAMPLES = 2000;
/** How many times a change under the line is halved to find where it is. */
const HALVINGS = 10;
/** Two places this near (map pixels) are one: the edge two surfaces meet on. */
const MEETS = 1.5;
/** How much further than its share of the screen two neighbouring places on one surface may lie apart and still be one stretch of it (a surface seen edge-on is stretched). */
const STRETCH = 8;
/** How far (map pixels) a place on the ground may lie off the height the ink lies at there and still take it. */
const GROUND_SLACK = 2;

/** The surface a hit lies on: the ground (a top), or the upright face it struck. */
export function surfaceOf(hit: DrawHit): Surface {
  if (hit.top) return { kind: 'top', h: hit.at.h };
  if (hit.floor || !hit.normal) return { kind: 'floor' };
  const frame = wallFrame({ x: hit.at.x, y: hit.at.y }, hit.normal);
  if (!frame) return { kind: 'floor' };
  return hit.door ? { kind: 'wall', frame, door: hit.door } : { kind: 'wall', frame };
}

/** Whether two surfaces are one: the ground, or the same face (facing the same way, in one plane). */
export function sameSurface(a: Surface, b: Surface): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'floor') return true;
  if (a.kind === 'top') return Math.abs(a.h - (b as { h: number }).h) <= 1;
  if (b.kind !== 'wall' || a.door !== b.door) return false;
  const na = a.frame.normal, nb = b.frame.normal;
  if (na.x * nb.x + na.y * nb.y < 0.995) return false;
  return Math.abs((b.frame.origin.x - a.frame.origin.x) * na.x + (b.frame.origin.y - a.frame.origin.y) * na.y) <= FACE_SLACK;
}

/** A place on the screen and what takes paint under it. */
interface Sample {
  screen: Point;
  at: Point3;
  surface: Surface;
  zoom: number;
}

/** A stretch of the line that lands on one surface: the places it lands on, in order. */
export interface Run {
  surface: Surface;
  points: Point3[];
}

/** What a line lands on: its runs, and whether it all landed on one surface without a break (`whole`). */
export interface Projection {
  runs: Run[];
  whole: boolean;
}

const dist3 = (a: Point3, b: Point3): number => Math.hypot(a.x - b.x, a.y - b.y, a.h - b.h);
const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function look(board: ProjectorBoard, screen: Point): Sample | null {
  const hit = board.drawHit(screen.x, screen.y);
  if (!hit) return null;
  // The ground's ink lies at the height of what is under it on the map: a place on a top the ink does not know of (or
  // a top's edge seen from below it) takes none.
  if (hit.floor && !hit.top && Math.abs(board.groundAt(hit.at.x, hit.at.y) - hit.at.h) > GROUND_SLACK) return null;
  return { screen, at: hit.at, surface: surfaceOf(hit), zoom: Math.max(1e-6, board.zoomAt(hit.at)) };
}

/** Whether two places on the screen land on one stretch of one surface. */
function joined(a: Sample, b: Sample): boolean {
  if (!sameSurface(a.surface, b.surface)) return false;
  const screen = Math.hypot(a.screen.x - b.screen.x, a.screen.y - b.screen.y);
  return dist3(a.at, b.at) <= MEETS + (STRETCH * screen) / Math.min(a.zoom, b.zoom);
}

/** From `from` towards the screen point `toward`, the last place still on `from`'s stretch (`from` itself if none is). */
function edgeOf(board: ProjectorBoard, from: Sample, toward: Point): Sample {
  let inside = from;
  let outside = toward;
  for (let i = 0; i < HALVINGS; i++) {
    const half = mid(inside.screen, outside);
    const sample = look(board, half);
    if (sample && joined(inside, sample)) inside = sample;
    else outside = half;
  }
  return inside;
}

/** The screen's line through `path` (closed: back to its first point), a place every few pixels. */
function along(path: readonly Point[], closed: boolean): Point[] {
  const corners = closed && path.length > 1 ? [...path, path[0]!] : [...path];
  let length = 0;
  for (let i = 1; i < corners.length; i++) length += Math.hypot(corners[i]!.x - corners[i - 1]!.x, corners[i]!.y - corners[i - 1]!.y);
  const step = Math.max(STEP, length / MOST_SAMPLES);
  const out: Point[] = corners.length > 0 ? [{ ...corners[0]! }] : [];
  for (let i = 1; i < corners.length; i++) {
    const a = corners[i - 1]!, b = corners[i]!;
    const span = Math.hypot(b.x - a.x, b.y - a.y);
    const count = Math.max(1, Math.ceil(span / step));
    for (let k = 1; k <= count; k++) out.push({ x: a.x + ((b.x - a.x) * k) / count, y: a.y + ((b.y - a.y) * k) / count });
  }
  return out;
}

/**
 * Where the screen's line through `path` lands: a run for each stretch of a surface it covers. A closed line goes back
 * to its first point; its first and last runs are one where they meet there.
 */
export function project(path: readonly Point[], closed: boolean, board: ProjectorBoard): Projection {
  const places = along(path, closed);
  const runs: { surface: Surface; samples: Sample[] }[] = [];
  let current: { surface: Surface; samples: Sample[] } | null = null;
  let breaks = 0;
  const begin = (sample: Sample): void => {
    current = { surface: sample.surface, samples: [sample] };
    runs.push(current);
  };
  const push = (sample: Sample): void => {
    const run = current!;
    if (run.samples[run.samples.length - 1] !== sample) run.samples.push(sample);
  };
  let previous: Sample | null = null;
  for (let i = 0; i < places.length; i++) {
    const sample = look(board, places[i]!);
    if (i === 0) {
      if (sample) begin(sample);
      previous = sample;
      continue;
    }
    if (previous && sample && joined(previous, sample)) { push(sample); previous = sample; continue; }
    if (previous && sample) {
      const end = edgeOf(board, previous, sample.screen);
      const start = edgeOf(board, sample, previous.screen);
      if (joined(end, start)) { push(end); push(start); push(sample); previous = sample; continue; }
      breaks++;
      push(end);
      begin(start);
      push(sample);
    } else if (previous) {
      breaks++;
      push(edgeOf(board, previous, places[i]!));
      current = null;
    } else if (sample) {
      breaks++;
      begin(edgeOf(board, sample, places[i - 1]!));
      push(sample);
    }
    previous = sample;
  }
  // A closed line's last place is its first again: the run it ends in goes on into the one it began with.
  if (closed && runs.length > 1 && breaks > 0) {
    const first = runs[0]!, last = runs[runs.length - 1]!;
    const a = last.samples[last.samples.length - 1]!, b = first.samples[0]!;
    if (a.screen.x === b.screen.x && a.screen.y === b.screen.y && sameSurface(a.surface, b.surface)) {
      first.samples = [...last.samples.slice(0, -1), ...first.samples];
      runs.pop();
    }
  }
  return {
    runs: runs.map((run) => ({ surface: run.surface, points: run.samples.map((sample) => sample.at) })),
    whole: runs.length === 1 && breaks === 0,
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type DrawingInput = Record<string, any> & { points: Point[] };

/** Points thinned to what a line needs at `zoom`, and further where they would still be more than a drawing may hold. */
function thinnedAt(points: readonly Point[], zoom: number): Point[] {
  let tolerance = THIN_TOLERANCE / (zoom > 0 && Number.isFinite(zoom) ? zoom : 1);
  let kept = thinned(points, tolerance);
  while (kept.length > MAX_STROKE_POINTS) {
    tolerance *= 2;
    kept = thinned(points, tolerance);
  }
  return kept;
}

/** A stretch of a surface as a drawing there is made: its points on the map (the ground, a top) or in its face's plane. */
export interface Flat {
  surface: Surface;
  points: Point[];
  /** A face's plane, where the face stands (a door's: where its leaf stands shut). */
  frame: WallFrame | null;
}

/** Places on `surface` as a drawing there takes them; null where a door's leaf is gone. */
export function flatten(points: readonly Point3[], surface: Surface, board: ProjectorBoard): Flat | null {
  if (surface.kind !== 'wall') return { surface, points: points.map(({ x, y }) => ({ x, y })), frame: null };
  let placed: readonly Point3[] = points;
  let frame = surface.frame;
  if (surface.door) {
    // A door's paint is kept where its leaf stands shut: taken there from where the leaf stands now.
    const shut = (at: Point3): Point3 | null => board.doorShut?.(surface.door!, at) ?? null;
    const moved = points.map(shut);
    const origin = shut({ ...frame.origin, h: points[0]?.h ?? 0 });
    const out = shut({ x: frame.origin.x + frame.normal.x, y: frame.origin.y + frame.normal.y, h: points[0]?.h ?? 0 });
    if (moved.some((at) => !at) || !origin || !out) return null;
    const turned = wallFrame(origin, { x: out.x - origin.x, y: out.y - origin.y });
    if (!turned) return null;
    placed = moved as Point3[];
    frame = turned;
  }
  return { surface, points: placed.map((point) => toFrame(frame, point)), frame };
}

/** A drawing made in a flat's terms, as its record keeps it: on a face with its heights and normal, on a top at its height. */
export function unflatten(drawing: DrawingInput, flat: Flat): DrawingInput {
  const { surface } = flat;
  if (surface.kind === 'top') return { ...drawing, tabletop: { heights: drawing.points.map(() => surface.h), top: true } };
  if (surface.kind !== 'wall' || !flat.frame) return drawing;
  const placed = drawingOnWall(drawing, flat.frame) as DrawingInput & { tabletop: Record<string, unknown> };
  if (surface.door) placed.tabletop = { ...placed.tabletop, door: surface.door };
  return placed;
}

/** A piece's drawing: its points on its surface (closed: back to its first), in `look`. */
function piece(points: readonly Point3[], surface: Surface, closed: boolean, look: Record<string, any>, board: ProjectorBoard): DrawingInput | null {
  const first = points[0];
  if (!first) return null;
  const flatOf = flatten(points, surface, board);
  if (!flatOf) return null;
  const flat = flatOf.points;
  if (closed && flat.length >= 3) flat.push({ ...flat[0]! });
  const kept = flat.length > 1 ? thinnedAt(flat, board.zoomAt(first)) : flat;
  const drawing: DrawingInput = { ...look, points: kept };
  if (!closed || kept.length < 4) delete drawing.fill;
  return unflatten(drawing, flatOf);
}

/**
 * The drawings `drawing` (made on the screen, its points client pixels) leaves where it lands on the board: one for
 * each stretch of a surface it covers. A filled shape fills each face it covers, its stretches there one outline (they
 * meet along the face's straight edges), and the ground in each stretch it covers. A projected line, rectangle or
 * ellipse is Atlas's line through its points (it is no longer a box where it lands); a pen's stroke stays a pen's.
 * Arrowheads go on the ends of the line that has them.
 */
export function projectedDrawings(drawing: DrawingInput, closed: boolean, board: ProjectorBoard): DrawingInput[] {
  const { points, anchors: _anchors, type, ends, ...look } = drawing;
  const path = closed ? points.slice(0, -1) : points;
  const kind = type === 'pen' ? 'pen' : 'line';
  const base = { ...look, type: kind };
  // A dot: where the press landed.
  if (path.length === 1) {
    const { runs } = project(path, false, board);
    const run = runs[0];
    if (!run) return [];
    const one = piece([run.points[0]!], run.surface, false, base, board);
    return one ? [one] : [];
  }
  const { runs, whole } = project(path, closed, board);
  const out: DrawingInput[] = [];
  if (closed && whole) {
    const one = piece(runs[0]!.points, runs[0]!.surface, true, base, board);
    return one ? [one] : [];
  }
  const filled = closed && !!look.fill;
  if (filled) {
    // Each face's stretches are one outline; each of the ground's its own.
    const faces: Run[] = [];
    for (const run of runs) {
      if (run.points.length < 2) continue;
      if (run.surface.kind !== 'wall') { const one = piece(run.points, run.surface, true, base, board); if (one) out.push(one); continue; }
      const same = faces.find((face) => sameSurface(face.surface, run.surface));
      if (same) same.points.push(...run.points);
      else faces.push({ surface: run.surface, points: [...run.points] });
    }
    for (const face of faces) { const one = piece(face.points, face.surface, true, base, board); if (one) out.push(one); }
    return out;
  }
  const kept = runs.filter((run) => run.points.length >= 2);
  kept.forEach((run, index) => {
    const last = index === kept.length - 1;
    const firstOne = index === 0;
    let points3 = run.points;
    const look2: Record<string, any> = { ...base };
    if (!closed && ends && kept.length === 1) look2.ends = ends;
    else if (!closed && ends) {
      if (last) look2.ends = 'end';
      else if (firstOne && ends === 'both') { points3 = [...points3].reverse(); look2.ends = 'end'; }
    }
    const one = piece(points3, run.surface, false, look2, board);
    if (one) out.push(one);
  });
  return out;
}
