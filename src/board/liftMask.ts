/**
 * Where a sense perceives dim light as bright, as the small picture the materials read (`zoneHook.ts`'s lift chunk): one byte a texel over
 * the map, 255 where such a sense sees. It is Atlas's sight picture's alpha (`SightMeshes`, `sightShader.ts`) without the soft shade
 * round the corners of walls: the sense's polygon, its picture fading over the last `SENSE_FADE` of its reach (`fadeOf`) and towards the
 * sides of a vision cone (`coneFade`), the viewer's own space seen all round. Meshes combine by union (Atlas takes the larger).
 * Drawn with a canvas (polygons and gradients are what it does well) once per change of the sight, never per frame.
 */
import { SENSE_FADE, coneFade, fadeOf } from '../atlasPort/app/lighting/lightingConstants';
import type { LiftShape } from './liftSight';

/** The most texels a side of the picture has, and the least a cell has across (a coarse map gets coarser texels, not a bigger picture). */
export const LIFT_MAX_SIDE = 512;
const TEXELS_PER_CELL = 2;

export interface LiftMask {
  cols: number;
  rows: number;
  data: Uint8Array;
}

/** The picture's size for a map of `width` by `height` map pixels and a grid of `cell`. */
export function liftSize(width: number, height: number, cell: number): { cols: number; rows: number } {
  const texel = Math.max(cell / TEXELS_PER_CELL, width / LIFT_MAX_SIDE, height / LIFT_MAX_SIDE, 1);
  return { cols: Math.max(1, Math.ceil(width / texel)), rows: Math.max(1, Math.ceil(height / texel)) };
}

const STEPS = 8;

/** Opaque white to nothing as a sense's range fades: whole up to 1 - `SENSE_FADE` of it, then `fadeOf` to its edge. */
function rangeStops(gradient: CanvasGradient): void {
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(1 - SENSE_FADE, 'rgba(255,255,255,1)');
  for (let i = 1; i <= STEPS; i++) {
    const at = i / STEPS;
    gradient.addColorStop(1 - SENSE_FADE + SENSE_FADE * at, `rgba(255,255,255,${fadeOf(1 - at).toFixed(4)})`);
  }
}

/** A cone's sides as a conic gradient starting at its first side: 0 outside, rising to 1 over `coneFade` inside each side. */
function coneStops(gradient: CanvasGradient, angle: number, fade: number): void {
  const turn = 2 * Math.PI;
  const at = (radians: number): number => Math.min(1, Math.max(0, radians / turn));
  const f = Math.min(fade, angle / 2);
  gradient.addColorStop(0, 'rgba(255,255,255,0)');
  for (let i = 1; i <= STEPS; i++) gradient.addColorStop(at((f * i) / STEPS), `rgba(255,255,255,${fadeOf(i / STEPS).toFixed(4)})`);
  for (let i = 0; i < STEPS; i++) gradient.addColorStop(at(angle - f + (f * i) / STEPS), `rgba(255,255,255,${fadeOf(1 - i / STEPS).toFixed(4)})`);
  gradient.addColorStop(at(angle), 'rgba(255,255,255,0)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
}

function canvasOf(cols: number, rows: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  return canvas;
}

function trace(ctx: CanvasRenderingContext2D, polygon: LiftShape['polygon']): void {
  ctx.beginPath();
  polygon.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
}

/**
 * Draws `shapes` over a map of `map` pixels as a picture of `cols` by `rows`; null where none is left to draw. A sense that reaches the
 * whole map (`unlimited`: the map's diagonal) does not fade.
 */
export function drawLiftMask(shapes: readonly LiftShape[], map: { width: number; height: number }, cell: number): LiftMask | null {
  if (shapes.length === 0 || !(map.width > 0) || !(map.height > 0)) return null;
  const { cols, rows } = liftSize(map.width, map.height, cell);
  const unlimited = Math.hypot(map.width, map.height);
  const main = canvasOf(cols, rows);
  const ctx = main.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, cols, rows);
  ctx.setTransform(cols / map.width, 0, 0, rows / map.height, 0, 0);
  ctx.globalCompositeOperation = 'lighten';
  let scratch: HTMLCanvasElement | null = null;
  for (const shape of shapes) {
    const range = shape.radius >= unlimited - 1 ? 0 : shape.radius;
    const fillWith = (target: CanvasRenderingContext2D): void => {
      if (range > 0) {
        const gradient = target.createRadialGradient(shape.origin.x, shape.origin.y, 0, shape.origin.x, shape.origin.y, range);
        rangeStops(gradient);
        target.fillStyle = gradient;
      } else target.fillStyle = '#fff';
      trace(target, shape.polygon);
      target.fill();
    };
    const { cone } = shape;
    if (!cone || typeof cone.facing !== 'number' || !(cone.angle > 0) || typeof (ctx as CanvasRenderingContext2D & { createConicGradient?: unknown }).createConicGradient !== 'function') {
      fillWith(ctx);
      continue;
    }
    // A cone: the polygon and its range fade, times the cone's sides, and the viewer's own space whole all round.
    scratch ??= canvasOf(cols, rows);
    const draft = scratch.getContext('2d', { willReadFrequently: true })!;
    draft.setTransform(1, 0, 0, 1, 0, 0);
    draft.globalCompositeOperation = 'source-over';
    draft.clearRect(0, 0, cols, rows);
    draft.setTransform(cols / map.width, 0, 0, rows / map.height, 0, 0);
    fillWith(draft);
    const gradient = draft.createConicGradient(cone.facing - cone.angle / 2, shape.origin.x, shape.origin.y);
    coneStops(gradient, cone.angle, coneFade(cone.angle));
    draft.globalCompositeOperation = 'destination-in';
    draft.fillStyle = gradient;
    draft.fillRect(0, 0, map.width, map.height);
    if (cone.apex && cone.apex > 0) {
      draft.globalCompositeOperation = 'source-over';
      draft.save();
      draft.beginPath();
      draft.arc(shape.origin.x, shape.origin.y, cone.apex, 0, 2 * Math.PI);
      draft.clip();
      fillWith(draft);
      draft.restore();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(scratch, 0, 0);
    ctx.setTransform(cols / map.width, 0, 0, rows / map.height, 0, 0);
  }
  const pixels = ctx.getImageData(0, 0, cols, rows).data;
  const data = new Uint8Array(cols * rows);
  let any = false;
  for (let i = 0; i < data.length; i++) { data[i] = pixels[i * 4]!; if (data[i]) any = true; }
  return any ? { cols, rows, data } : null;
}
