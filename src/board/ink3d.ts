/**
 * Atlas's drawings as triangles on the 3D board. A line is a band through its points, round at its ends and corners
 * (`inkTriangles`), cut into Atlas's dashes or dots and ended with Atlas's arrowheads (`strokeLook`, copied); a closed
 * one's inside is filled (`fillTriangles`). A drawing on the ground lies on what stands under it: its triangles are cut
 * finer than a quarter cell and every corner lifted to the height there, so a stroke over a raised shape climbs it. A
 * drawing on an upright face is worked in the face's own plane (`drawSurface.ts`) and stands up in it, just off it.
 * Pure, so it is tested without a browser.
 */
import { arrowHead, dashes, shaft } from '../atlasPort/app/annotations/strokeLook';
import { fillTriangles, inkTriangles } from './ink';
import { drawingInFrame, frameOfExtra, fromFrame, type DrawExtra, type Point } from './drawSurface';

/** What of a drawing its triangles are made from. */
export interface InkShape {
  points: readonly Point[];
  width: number;
  closed: boolean;
  fill: 'solid' | 'soft' | null;
  holes: ReadonlyArray<readonly Point[]>;
  dash: 'dashed' | 'dotted' | null;
  ends: 'end' | 'both' | null;
  /** On an upright face: the heights of its points and the face's normal; null on the ground. */
  wall: DrawExtra | null;
}

/** Where the ink lies: the height of the ground at a place of the map (null: flat at 0), and how far it stands off what it lies on. */
export interface InkGround {
  height: ((x: number, y: number) => number) | null;
  /** The finest a triangle on uneven ground is cut, map pixels. */
  step: number;
  lift: number;
}

/** The triangles of a drawing, 3D (x, y up, z the map's y), three corners each: its line and, apart, its inside. */
export interface InkTriangles {
  line: Float32Array;
  fill: Float32Array;
}

/** Most triangles one drawing is cut into on uneven ground; a larger one is cut coarser. */
const MOST_TRIANGLES = 120_000;

/** A line's triangles in its own plane (x, y pairs): its shaft, dashed or not, and its arrowheads. */
function lineTriangles(points: readonly Point[], width: number, closed: boolean, dash: InkShape['dash'], ends: InkShape['ends']): Float32Array {
  if (!(width > 0) || points.length === 0) return new Float32Array(0);
  const arrowed = !closed && ends !== null && points.length >= 2;
  const body = arrowed ? shaft(points, width, ends) : [...points];
  const pieces = dash ? dashes(body, width, dash) : [body];
  const parts: Float32Array[] = pieces.map((piece) => inkTriangles(piece, width));
  if (arrowed) {
    const heads = [arrowHead(points, width, 'end'), ends === 'both' ? arrowHead(points, width, 'start') : null];
    for (const head of heads) if (head) parts.push(fillTriangles(head, []));
  }
  return concat(parts);
}

function concat(parts: readonly Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/** Triangles (x, y pairs) cut until no edge is longer than `step`: each split at the middle of its longest edge. */
export function cutFiner(flat: Float32Array, step: number): Float32Array {
  return cutFinerBy(flat, step, 2);
}

/**
 * Triangles cut until no edge is longer than `step`, each corner `stride` numbers (x, y, then what goes with it, which a
 * split takes halfway too): each split at the middle of its longest edge.
 */
function cutFinerBy(flat: Float32Array, step: number, stride: number): Float32Array {
  const corner = stride, tri = stride * 3;
  if (!(step > 0) || flat.length === 0) return flat;
  let longest = 0;
  for (let i = 0; i < flat.length; i += tri) {
    for (let k = 0; k < 3; k++) {
      const a = i + k * corner, b = i + ((k + 1) % 3) * corner;
      longest = Math.max(longest, Math.hypot(flat[b]! - flat[a]!, flat[b + 1]! - flat[a + 1]!));
    }
  }
  if (longest <= step) return flat;
  // Every split doubles a triangle: what the finest cut would make, kept within the most one drawing is cut into.
  let area = 0;
  for (let i = 0; i < flat.length; i += tri) {
    const x0 = flat[i]!, y0 = flat[i + 1]!, x1 = flat[i + corner]!, y1 = flat[i + corner + 1]!, x2 = flat[i + 2 * corner]!, y2 = flat[i + 2 * corner + 1]!;
    area += Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)) / 2;
  }
  const wanted = area / ((step * step) / 2) + flat.length / tri;
  const fine = wanted > MOST_TRIANGLES ? step * Math.sqrt(wanted / MOST_TRIANGLES) : step;
  const out: number[] = [];
  const stack: number[][] = [];
  for (let i = 0; i < flat.length; i += tri) stack.push(Array.from(flat.subarray(i, i + tri)));
  while (stack.length > 0) {
    const t = stack.pop()!;
    const edges = [0, 1, 2].map((k) => Math.hypot(t[((k + 1) % 3) * corner]! - t[k * corner]!, t[((k + 1) % 3) * corner + 1]! - t[k * corner + 1]!));
    const k = edges.indexOf(Math.max(...edges));
    if (edges[k]! <= fine || out.length / tri + stack.length >= MOST_TRIANGLES * 2) { out.push(...t); continue; }
    const a = k, b = (k + 1) % 3, c = (k + 2) % 3;
    const at = (n: number): number[] => t.slice(n * corner, n * corner + corner);
    const mid = at(a).map((value, index) => (value + at(b)[index]!) / 2);
    stack.push([...at(a), ...mid, ...at(c)]);
    stack.push([...mid, ...at(b), ...at(c)]);
  }
  return Float32Array.from(out);
}

/** Sides of each round end and corner (as `inkTriangles` draws them). */
const ROUND_SIDES = 12;

/**
 * A line's triangles on the ground, each corner with the point of the line's middle it belongs to (x, y, then that
 * point): a corner lies at the height of the ground under the line's middle there, not under itself, so a line along a
 * ledge stays on it whole, and only one crossing an edge climbs it.
 */
function anchoredLine(points: readonly Point[], width: number, closed: boolean, dash: InkShape['dash'], ends: InkShape['ends']): Float32Array {
  if (!(width > 0) || points.length === 0) return new Float32Array(0);
  const arrowed = !closed && ends !== null && points.length >= 2;
  const body = arrowed ? shaft(points, width, ends) : [...points];
  const pieces = dash ? dashes(body, width, dash) : [body];
  const out: number[] = [];
  const half = width / 2;
  for (const piece of pieces) {
    for (let i = 1; i < piece.length; i++) {
      const a = piece[i - 1]!, b = piece[i]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length === 0) continue;
      const nx = (-(b.y - a.y) / length) * half, ny = ((b.x - a.x) / length) * half;
      out.push(a.x + nx, a.y + ny, a.x, a.y, b.x + nx, b.y + ny, b.x, b.y, b.x - nx, b.y - ny, b.x, b.y);
      out.push(a.x + nx, a.y + ny, a.x, a.y, b.x - nx, b.y - ny, b.x, b.y, a.x - nx, a.y - ny, a.x, a.y);
    }
    for (const point of piece) {
      for (let side = 0; side < ROUND_SIDES; side++) {
        const from = (side / ROUND_SIDES) * Math.PI * 2, to = ((side + 1) / ROUND_SIDES) * Math.PI * 2;
        out.push(point.x, point.y, point.x, point.y,
          point.x + Math.cos(from) * half, point.y + Math.sin(from) * half, point.x, point.y,
          point.x + Math.cos(to) * half, point.y + Math.sin(to) * half, point.x, point.y);
      }
    }
  }
  if (arrowed) {
    for (const head of [arrowHead(points, width, 'end'), ends === 'both' ? arrowHead(points, width, 'start') : null]) {
      if (!head) continue;
      // Its tip on the line's end, its barbs on the line where the head begins.
      const tip = head[0]!, base = { x: (head[1]!.x + head[2]!.x) / 2, y: (head[1]!.y + head[2]!.y) / 2 };
      out.push(tip.x, tip.y, tip.x, tip.y, head[1]!.x, head[1]!.y, base.x, base.y, head[2]!.x, head[2]!.y, base.x, base.y);
    }
  }
  return Float32Array.from(out);
}

/** Triangles (x, y pairs) each corner its own anchor: a fill lies on the ground under each of its corners. */
function selfAnchored(flat: Float32Array): Float32Array {
  const out = new Float32Array(flat.length * 2);
  for (let i = 0, j = 0; i < flat.length; i += 2, j += 4) { out[j] = flat[i]!; out[j + 1] = flat[i + 1]!; out[j + 2] = flat[i]!; out[j + 3] = flat[i + 1]!; }
  return out;
}

/** Anchored triangles (x, y, anchor x, anchor y) on the ground in 3D: each corner at the height of the ground under its anchor. */
function onGround(anchored: Float32Array, ground: InkGround): Float32Array {
  const cut = ground.height ? cutFinerBy(anchored, ground.step, 4) : anchored;
  const out = new Float32Array((cut.length / 4) * 3);
  for (let i = 0, j = 0; i < cut.length; i += 4, j += 3) {
    out[j] = cut[i]!;
    out[j + 1] = (ground.height ? ground.height(cut[i + 2]!, cut[i + 3]!) : 0) + ground.lift;
    out[j + 2] = cut[i + 1]!;
  }
  return out;
}

/** Triangles in an upright face's plane (x, y pairs there) in 3D, just in front of the face. */
function onFace(flat: Float32Array, extra: DrawExtra, frame: NonNullable<ReturnType<typeof frameOfExtra>>, lift: number): Float32Array {
  const out = new Float32Array((flat.length / 2) * 3);
  for (let i = 0, j = 0; i < flat.length; i += 2, j += 3) {
    const at = fromFrame(frame, { x: flat[i]!, y: flat[i + 1]! });
    out[j] = at.x + extra.normal.x * lift;
    out[j + 1] = at.h;
    out[j + 2] = at.y + extra.normal.y * lift;
  }
  return out;
}

/** A drawing's triangles on the board. */
export function inkTriangles3d(ink: InkShape, ground: InkGround): InkTriangles {
  if (ink.wall?.top) {
    // Flat on a wall's top, at its height.
    const lift = ground.lift + (ink.wall.heights[0] ?? 0);
    const line = anchoredLine(ink.points, ink.width, ink.closed, ink.dash, ink.ends);
    const fill = ink.closed && ink.fill ? selfAnchored(fillTriangles(ink.points, ink.holes)) : new Float32Array(0);
    return { line: onGround(line, { height: null, step: 0, lift }), fill: onGround(fill, { height: null, step: 0, lift: lift - ground.lift * 0.1 }) };
  }
  const frame = ink.wall ? frameOfExtra(ink.points, ink.wall) : null;
  if (ink.wall && frame) {
    const inFrame = drawingInFrame({ points: ink.points, holes: ink.holes }, ink.wall, frame);
    const holes = inFrame.holes ?? [];
    const line = lineTriangles(inFrame.points, ink.width, ink.closed, ink.dash, ink.ends);
    const fill = ink.closed && ink.fill ? fillTriangles(inFrame.points, holes) : new Float32Array(0);
    return { line: onFace(line, ink.wall, frame, ground.lift), fill: onFace(fill, ink.wall, frame, ground.lift * 0.5) };
  }
  const line = anchoredLine(ink.points, ink.width, ink.closed, ink.dash, ink.ends);
  const fill = ink.closed && ink.fill ? selfAnchored(fillTriangles(ink.points, ink.holes)) : new Float32Array(0);
  return { line: onGround(line, ground), fill: onGround(fill, { ...ground, lift: ground.lift * 0.9 }) };
}
