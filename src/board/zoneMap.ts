/**
 * Atlas's light zones as one small picture of the map, worked out on the processor (not per frame: only when the zones, the scene's light
 * or the walls change) and read by the board's shaders (`zoneHook.ts`). Atlas draws each zone as ambient light over its polygon
 * (`ZoneMap.ts`): the zone's level at its tint (the scene's own tint where the zone has none), share 1 inside and a soft edge outside that
 * falls to 0 over half a cell (`sceneModel.ts`: `soft: cellSize / 2`, a smoothstep of the distance to the outline), the edge stopping
 * where a wall that blocks light lies between the point and the outline's nearest point. Zones are laid in their order, later over earlier,
 * as premultiplied light over the scene's own. What a pixel then lights as is the ratio of that light to the scene's (a darker place
 * multiplies what is lit by it; a brighter one adds to it, as the board's daylight is the scene's ambient level, not the zone's).
 *
 * Three pictures come out, all in sRGB bytes so the card reads them in linear light:
 * - `mul`: the ratio, 255 where the zones leave the scene's light;
 * - `add`: what a brighter zone adds, 0 where it adds nothing;
 * - `wall`: what a wall takes: the zones darker than the scene with no soft edge, reaching past their outline by `wallReach` so the
 *   wall a dark zone ends at is dark through and through (Atlas draws them onto the walls alone, the darkest on top). Walls take the
 *   darker of this and `mul`.
 * Pure, so it is tested without a card.
 */
import { linearColor } from '../atlasPort/app/lighting/srgb';
import { limitedMargin } from '../atlasPort/app/lighting/lightingConstants';
import { DEFAULT_LIGHTING_QUALITY, pictureTexel } from '../atlasPort/app/lighting/lightingQuality';
import { ambientLift } from '../atlasPort/app/pixi/lighting/engine/senseDrawing';

interface Point { x: number; y: number }
export interface ZoneShape { id?: string; polygon: readonly Point[]; ambient: number; ambientColor?: string }
export interface SceneLight {
  ambient: number;
  ambientColor?: string | null;
  /** Where dim and bright light begin (Atlas's `litThreshold`, `brightThreshold`); unset: Atlas's defaults. */
  litThreshold?: number;
  brightThreshold?: number;
}

/**
 * How much Atlas raises an ambient light of `ambient` where a sense perceives dim light as bright (`ambientLift`: to the bright threshold
 * while the light is dim, not at all while it is dark or bright), for a scene with these thresholds.
 */
export function ambientLiftOf(ambient: number, scene: Pick<SceneLight, 'litThreshold' | 'brightThreshold'>): number {
  return ambientLift({ ambient: Math.min(1, Math.max(0, ambient)), ...(scene.litThreshold !== undefined && { litThreshold: scene.litThreshold }), ...(scene.brightThreshold !== undefined && { brightThreshold: scene.brightThreshold }) });
}

/** The thresholds a scene's lighting sets (nothing for one it leaves to Atlas's defaults). */
export function thresholdsOf(lighting: Pick<SceneLight, 'litThreshold' | 'brightThreshold'>): Pick<SceneLight, 'litThreshold' | 'brightThreshold'> {
  return { ...(lighting.litThreshold !== undefined && { litThreshold: lighting.litThreshold }), ...(lighting.brightThreshold !== undefined && { brightThreshold: lighting.brightThreshold }) };
}

/** The most the lift picture holds (the added ambient light over the scene's): it is stored as that over this, in an sRGB byte. */
export const LIFT_MAX = 8;
export interface WallLine { p1: Point; p2: Point }

/** How much of the light a zone adds over the scene shows: the surfaces are lit by more than the ambient. */
export const ADD_GAIN = 0.6;
/** The most the picture is on a side, in texels: a big map gets coarser texels, not a bigger picture. */
export const MAX_SIDE = 1024;
/** Texels across a cell (the soft edge is half a cell wide). */
const TEXELS_PER_CELL = 8;

export interface ZoneMapInput {
  zones: readonly ZoneShape[];
  scene: SceneLight;
  /** The grid's size in map pixels. */
  cell: number;
  /** The walls that stop light (a shut door, a solid wall). */
  walls: readonly WallLine[];
  /** How far past its outline a dark zone lies on the walls. */
  wallReach: number;
  /**
   * How far from a wall's centre line the soft edge's way is blocked: Atlas traces it through the walls' capsule field, so a wall stops it
   * within `wallRadius + fieldMargin` of its line, ends included (`wallCapsuleRadius`). Unset or 0: only a path crossing the line is stopped.
   */
  wallRadius?: number;
}

export interface ZoneMapData {
  /** The corner of the picture and its size, in map pixels. */
  x0: number; y0: number; width: number; height: number;
  cols: number; rows: number;
  /** RGBA bytes, `cols` by `rows`, row 0 at `y0`. */
  mul: Uint8Array; add: Uint8Array; wall: Uint8Array;
  /**
   * How much ambient light a sense that perceives dim light as bright adds to a pixel, as a share of the scene's own ambient light (`ambientLift`):
   * the lifted ambient light there (a zone's raised by its own level, the scene's by its own) less the one given, over the scene's, as a share of
   * `LIFT_MAX`. Null where nothing lifts. The materials add it to the ambient part of their light alone (lamps are not touched).
   */
  lift: Uint8Array | null;
  /** How many zones changed the light. */
  zones: number;
}

const lum = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
/** A channel of linear light as an sRGB byte's share (0..1). */
export const encode = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** The soft edge's width, Atlas's: half a cell. */
export const softOf = (cell: number): number => cell / 2;

/** Whether the zone's light differs from the scene's. */
export function zoneLightOf(zone: Pick<ZoneShape, 'ambient' | 'ambientColor'>, scene: SceneLight): [number, number, number] {
  return linearColor(zone.ambientColor ?? scene.ambientColor ?? '#ffffff', Math.min(1, Math.max(0, zone.ambient)));
}
const sceneLightOf = (scene: SceneLight): [number, number, number] => linearColor(scene.ambientColor ?? '#ffffff', Math.min(1, Math.max(0, scene.ambient)));
const differs = (a: readonly number[], b: readonly number[]): boolean => a.some((c, i) => Math.abs(c - b[i]!) > 1e-4);

/** The zones that change the scene's light. */
export function zonesInEffect(zones: readonly ZoneShape[], scene: SceneLight): ZoneShape[] {
  const base = sceneLightOf(scene);
  return zones.filter((zone) => zone.polygon.length >= 3 && differs(zoneLightOf(zone, scene), base));
}

/** One zone's surroundings: inside, and the distance to the nearest point of the outline (and that point) for the texels within `reach`. */
interface Local {
  i0: number; j0: number; w: number; h: number;
  inside: Uint8Array;
  best: Float32Array;
  qx: Float32Array;
  qy: Float32Array;
}

function orient(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}
/** Whether the segments a-b and c-d meet, touching included. */
function meets(a: Point, b: Point, c: Point, d: Point): boolean {
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
  const on = (p: Point, q: Point, r: Point, o: number): boolean => o === 0 && Math.min(p.x, q.x) <= r.x && r.x <= Math.max(p.x, q.x) && Math.min(p.y, q.y) <= r.y && r.y <= Math.max(p.y, q.y);
  return on(a, b, c, o1) || on(a, b, d, o2) || on(c, d, a, o3) || on(c, d, b, o4);
}

function pointToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
  const t = len2 < 1e-9 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}
/** The least distance between the segments a-b and c-d: 0 where they meet. */
export function segmentGap(a: Point, b: Point, c: Point, d: Point): number {
  if (meets(a, b, c, d)) return 0;
  return Math.min(pointToSegment(a, c, d), pointToSegment(b, c, d), pointToSegment(c, a, b), pointToSegment(d, a, b));
}

/**
 * The capsule Atlas gives a wall in the walls' field (`CapsuleField`: the wall's own segment grown by `wallRadius`, and the trace is
 * stopped `fieldMargin` early, `limitedMargin`), for a map of this size and grid, at the lighting picture's texel (`pictureTexel`).
 */
export function wallCapsuleRadius(map: { width: number; height: number }, cell: number): number {
  return limitedMargin(pictureTexel(map, DEFAULT_LIGHTING_QUALITY, cell));
}

export function buildZoneMap(input: ZoneMapInput): ZoneMapData | null {
  const { scene, cell } = input;
  // A zone with the scene's own light still counts: laid over an earlier one it puts the scene's light back there.
  const zones = input.zones.filter((zone) => zone.polygon.length >= 3);
  const changing = zonesInEffect(zones, scene).length;
  if (changing === 0) return null;
  const soft = softOf(cell);
  const reach = Math.max(input.wallReach, 0);
  const margin = Math.max(soft, reach) + 1;
  // The picture: every zone with its edge (what lies outside it has the scene's light).
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const zone of zones) for (const p of zone.polygon) { minX = Math.min(minX, p.x - margin); minY = Math.min(minY, p.y - margin); maxX = Math.max(maxX, p.x + margin); maxY = Math.max(maxY, p.y + margin); }
  const texel = Math.max(cell / TEXELS_PER_CELL, Math.max(maxX - minX, maxY - minY) / MAX_SIDE);
  const cols = Math.max(1, Math.ceil((maxX - minX) / texel)), rows = Math.max(1, Math.ceil((maxY - minY) / texel));
  const x0 = minX, y0 = minY;
  const base = sceneLightOf(scene);
  const total = cols * rows;
  const light = new Float32Array(total * 3);
  const cover = new Float32Array(total);
  // The wall picture: the ratio of the darkest zone on each texel it reaches (1: none).
  const wallRatio = new Float32Array(total * 3).fill(1);
  const wallSet = new Uint8Array(total);

  const lights = zones.map((zone) => zoneLightOf(zone, scene));
  // The same light raised as a sense that perceives dim light as bright does: each zone by its own level, the scene's by its own.
  const sceneLift = ambientLiftOf(scene.ambient, scene);
  const zoneLifts = zones.map((zone) => ambientLiftOf(zone.ambient, scene));
  const lifting = sceneLift > 1 || zoneLifts.some((lift) => lift > 1);
  const raised = lifting ? new Float32Array(total * 3) : null;
  const ratioOf = (l: readonly number[]): number[] => l.map((c, i) => (base[i]! > 0 ? Math.min(1, c / base[i]!) : c > 0 ? 1 : 0));

  const locals = (zone: ZoneShape): Local => {
    const xs = zone.polygon.map((p) => p.x), ys = zone.polygon.map((p) => p.y);
    const near = Math.max(soft, reach);
    const i0 = Math.max(0, Math.floor((Math.min(...xs) - near - x0) / texel)), j0 = Math.max(0, Math.floor((Math.min(...ys) - near - y0) / texel));
    const i1 = Math.min(cols - 1, Math.ceil((Math.max(...xs) + near - x0) / texel)), j1 = Math.min(rows - 1, Math.ceil((Math.max(...ys) + near - y0) / texel));
    const w = Math.max(0, i1 - i0 + 1), h = Math.max(0, j1 - j0 + 1);
    const local: Local = { i0, j0, w, h, inside: new Uint8Array(w * h), best: new Float32Array(w * h).fill(Infinity), qx: new Float32Array(w * h), qy: new Float32Array(w * h) };
    const poly = zone.polygon;
    // Inside (even-odd), by scanline through the texel centres.
    for (let j = 0; j < h; j++) {
      const y = y0 + (j0 + j + 0.5) * texel;
      const crossings: number[] = [];
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k]!, b = poly[(k + 1) % poly.length]!;
        if ((a.y > y) !== (b.y > y)) crossings.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
      }
      crossings.sort((p, q) => p - q);
      for (let c = 0; c + 1 < crossings.length; c += 2) {
        const from = Math.max(0, Math.ceil((crossings[c]! - x0) / texel - 0.5) - i0), to = Math.min(w, Math.ceil((crossings[c + 1]! - x0) / texel - 0.5) - i0);
        for (let i = from; i < to; i++) local.inside[j * w + i] = 1;
      }
    }
    // The distance to the outline, edge by edge, for the texels that are not inside and lie within reach of it.
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k]!, b = poly[(k + 1) % poly.length]!;
      const ex0 = Math.max(local.i0, Math.floor((Math.min(a.x, b.x) - near - x0) / texel)), ex1 = Math.min(local.i0 + w - 1, Math.ceil((Math.max(a.x, b.x) + near - x0) / texel));
      const ey0 = Math.max(local.j0, Math.floor((Math.min(a.y, b.y) - near - y0) / texel)), ey1 = Math.min(local.j0 + h - 1, Math.ceil((Math.max(a.y, b.y) + near - y0) / texel));
      const dx = b.x - a.x, dy = b.y - a.y, len2 = Math.max(dx * dx + dy * dy, 1e-9);
      for (let j = ey0; j <= ey1; j++) {
        for (let i = ex0; i <= ex1; i++) {
          const at = (j - local.j0) * w + (i - local.i0);
          if (local.inside[at]) continue;
          const px = x0 + (i + 0.5) * texel, py = y0 + (j + 0.5) * texel;
          const t = Math.min(1, Math.max(0, ((px - a.x) * dx + (py - a.y) * dy) / len2));
          const qx = a.x + dx * t, qy = a.y + dy * t;
          const d = Math.hypot(px - qx, py - qy);
          if (d < local.best[at]!) { local.best[at] = d; local.qx[at] = qx; local.qy[at] = qy; }
        }
      }
    }
    return local;
  };

  const blockers = (zone: ZoneShape): WallLine[] => {
    const xs = zone.polygon.map((p) => p.x), ys = zone.polygon.map((p) => p.y);
    const grow = margin + (input.wallRadius ?? 0);
    const lo = { x: Math.min(...xs) - grow, y: Math.min(...ys) - grow }, hi = { x: Math.max(...xs) + grow, y: Math.max(...ys) + grow };
    return input.walls.filter((w) => Math.max(w.p1.x, w.p2.x) >= lo.x && Math.min(w.p1.x, w.p2.x) <= hi.x && Math.max(w.p1.y, w.p2.y) >= lo.y && Math.min(w.p1.y, w.p2.y) <= hi.y);
  };

  const darker: Array<{ zone: ZoneShape; local: Local; ratio: number[]; luma: number }> = [];
  zones.forEach((zone, n) => {
    const local = locals(zone);
    const walls = soft > 0 ? blockers(zone) : [];
    const radius = input.wallRadius ?? 0;
    const lightOf = lights[n]!;
    for (let j = 0; j < local.h; j++) {
      for (let i = 0; i < local.w; i++) {
        const at = j * local.w + i;
        let share = local.inside[at] ? 1 : 0;
        const d = local.best[at]!;
        if (!share && d < soft) {
          const px = x0 + (local.i0 + i + 0.5) * texel, py = y0 + (local.j0 + j + 0.5) * texel;
          const from = { x: px, y: py }, to = { x: local.qx[at]!, y: local.qy[at]! };
          if (!walls.some((w) => (radius > 0 ? segmentGap(from, to, w.p1, w.p2) <= radius : meets(from, to, w.p1, w.p2)))) {
            const u = 1 - d / soft;
            share = u * u * (3 - 2 * u);
          }
        }
        if (share <= 0) continue;
        const g = (local.j0 + j) * cols + local.i0 + i;
        for (let c = 0; c < 3; c++) light[g * 3 + c] = light[g * 3 + c]! * (1 - share) + lightOf[c]! * share;
        if (raised) for (let c = 0; c < 3; c++) raised[g * 3 + c] = raised[g * 3 + c]! * (1 - share) + lightOf[c]! * zoneLifts[n]! * share;
        cover[g] = cover[g]! * (1 - share) + share;
      }
    }
    if (lum(lightOf) < lum(base)) darker.push({ zone, local, ratio: ratioOf(lightOf), luma: lum(lightOf) });
  });

  // The walls: the zones darker than the scene, the brightest first so the darkest lies on top, with no soft edge and `reach` past the outline.
  darker.sort((a, b) => b.luma - a.luma);
  for (const { local, ratio } of darker) {
    for (let j = 0; j < local.h; j++) {
      for (let i = 0; i < local.w; i++) {
        const at = j * local.w + i;
        if (!local.inside[at] && !(local.best[at]! <= reach)) continue;
        const g = (local.j0 + j) * cols + local.i0 + i;
        wallSet[g] = 1;
        for (let c = 0; c < 3; c++) wallRatio[g * 3 + c] = ratio[c]!;
      }
    }
  }

  const mul = new Uint8Array(total * 4).fill(255);
  const add = new Uint8Array(total * 4);
  const wall = new Uint8Array(total * 4).fill(255);
  const lift = lifting ? new Uint8Array(total * 4) : null;
  for (let g = 0; g < total; g++) {
    if (wallSet[g]) for (let c = 0; c < 3; c++) wall[g * 4 + c] = Math.round(encode(wallRatio[g * 3 + c]!) * 255);
    const a = cover[g]!;
    if (lift) {
      // What the lift adds, channel by channel: the zones' premultiplied light and the scene's where they do not reach, raised and as given.
      for (let c = 0; c < 3; c++) {
        const given = light[g * 3 + c]! + base[c]! * (1 - a);
        const up = raised![g * 3 + c]! + base[c]! * sceneLift * (1 - a);
        const added = Math.min(LIFT_MAX, Math.max(0, (up - given) / Math.max(base[c]!, 1e-3)));
        lift[g * 4 + c] = Math.round(encode(added / LIFT_MAX) * 255);
      }
      lift[g * 4 + 3] = 255;
    }
    if (a <= 0) continue;
    // What the pixel's ambient light is: the zones' premultiplied light and the scene's where they do not reach.
    const f = [0, 1, 2].map((c) => light[g * 3 + c]! + base[c]! * (1 - a));
    if (!differs(f, base)) continue;
    if (lum(f) < lum(base)) {
      const ratio = ratioOf(f);
      for (let c = 0; c < 3; c++) mul[g * 4 + c] = Math.round(encode(ratio[c]!) * 255);
    } else {
      for (let c = 0; c < 3; c++) add[g * 4 + c] = Math.round(Math.max(0, encode(f[c]!) - encode(base[c]!)) * ADD_GAIN * 255);
    }
  }
  // Opaque: only the colour is read.
  for (let g = 0; g < total; g++) { mul[g * 4 + 3] = 255; add[g * 4 + 3] = 255; wall[g * 4 + 3] = 255; }
  return { x0, y0, width: cols * texel, height: rows * texel, cols, rows, mul, add, wall, lift, zones: changing };
}
