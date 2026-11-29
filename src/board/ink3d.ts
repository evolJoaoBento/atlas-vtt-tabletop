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
  if (!(step > 0) || flat.length === 0) return flat;
  let longest = 0;
  for (let i = 0; i < flat.length; i += 6) {
    for (let k = 0; k < 3; k++) {
      const a = i + k * 2, b = i + ((k + 1) % 3) * 2;
      longest = Math.max(longest, Math.hypot(flat[b]! - flat[a]!, flat[b + 1]! - flat[a + 1]!));
    }
  }
  if (longest <= step) return flat;
  // Every split doubles a triangle: what the finest cut would make, kept within the most one drawing is cut into.
  let area = 0;
  for (let i = 0; i < flat.length; i += 6) area += Math.abs((flat[i + 2]! - flat[i]!) * (flat[i + 5]! - flat[i + 1]!) - (flat[i + 4]! - flat[i]!) * (flat[i + 3]! - flat[i + 1]!)) / 2;
  const wanted = area / ((step * step) / 2) + flat.length / 6;
  const fine = wanted > MOST_TRIANGLES ? step * Math.sqrt(wanted / MOST_TRIANGLES) : step;
  const out: number[] = [];
  const stack: number[][] = [];
  for (let i = 0; i < flat.length; i += 6) stack.push([flat[i]!, flat[i + 1]!, flat[i + 2]!, flat[i + 3]!, flat[i + 4]!, flat[i + 5]!]);
  while (stack.length > 0) {
    const t = stack.pop()!;
    const edges = [0, 1, 2].map((k) => Math.hypot(t[((k + 1) % 3) * 2]! - t[k * 2]!, t[((k + 1) % 3) * 2 + 1]! - t[k * 2 + 1]!));
    const k = edges.indexOf(Math.max(...edges));
    if (edges[k]! <= fine || out.length / 6 + stack.length >= MOST_TRIANGLES * 2) { out.push(...t); continue; }
    const a = k, b = (k + 1) % 3, c = (k + 2) % 3;
    const mx = (t[a * 2]! + t[b * 2]!) / 2, my = (t[a * 2 + 1]! + t[b * 2 + 1]!) / 2;
    stack.push([t[a * 2]!, t[a * 2 + 1]!, mx, my, t[c * 2]!, t[c * 2 + 1]!]);
    stack.push([mx, my, t[b * 2]!, t[b * 2 + 1]!, t[c * 2]!, t[c * 2 + 1]!]);
  }
  return Float32Array.from(out);
}

/** Triangles on the ground (x, y pairs on the map) in 3D, each corner on the ground there. */
function onGround(flat: Float32Array, ground: InkGround): Float32Array {
  const cut = ground.height ? cutFiner(flat, ground.step) : flat;
  const out = new Float32Array((cut.length / 2) * 3);
  for (let i = 0, j = 0; i < cut.length; i += 2, j += 3) {
    const x = cut[i]!, y = cut[i + 1]!;
    out[j] = x;
    out[j + 1] = (ground.height ? ground.height(x, y) : 0) + ground.lift;
    out[j + 2] = y;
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
  const frame = ink.wall ? frameOfExtra(ink.points, ink.wall) : null;
  if (ink.wall && frame) {
    const inFrame = drawingInFrame({ points: ink.points, holes: ink.holes }, ink.wall, frame);
    const holes = inFrame.holes ?? [];
    const line = lineTriangles(inFrame.points, ink.width, ink.closed, ink.dash, ink.ends);
    const fill = ink.closed && ink.fill ? fillTriangles(inFrame.points, holes) : new Float32Array(0);
    return { line: onFace(line, ink.wall, frame, ground.lift), fill: onFace(fill, ink.wall, frame, ground.lift * 0.5) };
  }
  const line = lineTriangles(ink.points, ink.width, ink.closed, ink.dash, ink.ends);
  const fill = ink.closed && ink.fill ? fillTriangles(ink.points, ink.holes) : new Float32Array(0);
  return { line: onGround(line, ground), fill: onGround(fill, { ...ground, lift: ground.lift * 0.9 }) };
}
