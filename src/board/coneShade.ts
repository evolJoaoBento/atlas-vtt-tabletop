/**
 * The sides of a vision cone fade, as Atlas's sight picture draws them (`sightShader.ts`: inside the cone's side the picture is
 * `fadeOf(inside / coneFade(angle))` of what it would be, 0 on the side itself and whole `coneFade` in; a viewer's own space (the
 * cone's apex) is seen all round; the meshes of a sight combine by the larger). What players are *shown* is Atlas's own answer, cell
 * by cell (`atlasSight.ts`), and it ends at the cone's side; the fade lies inside it, so it only ever darkens ground the veil already
 * shows and never shows more. This file works out how much, per cell of that answer, from the cone regions of the view's sight
 * (`clippedBy`, read like `liftSight.ts` reads them). Pure; the veil draws the result (`sightVeil.ts`).
 *
 * Nothing is read, kept or worked out while no region has a cone: `coneSightOf` answers null.
 */
import { coneFade, fadeOf } from '../atlasPort/app/lighting/lightingConstants';
import type { SightCells } from './atlasSight';

interface Point { x: number; y: number }

/** A vision cone as Atlas holds it: the facing and full width in radians, and the radius of the viewer's own space. */
export interface SightCone { facing: number; angle: number; apex: number }

/** One area a token's sense shows the map in. */
export interface ConeRegion {
  tokenId?: string;
  origin: Point;
  /** How far the sense reaches. */
  radius: number;
  /** What it reaches as walls leave it (already cut to the cone). */
  polygon: readonly Point[];
  /** The cone the polygon was cut to; none for a sense that sees all round. */
  cone?: SightCone;
}

/** The regions of a sight that show the map, where at least one is cut to a vision cone. */
export interface ConeSight {
  readonly regions: readonly ConeRegion[];
}

const field = (target: unknown, name: string): unknown => (typeof target === 'object' || typeof target === 'function') && target !== null ? (target as Record<string, unknown>)[name] : undefined;
const isPoint = (value: unknown): value is Point => typeof value === 'object' && value !== null && Number.isFinite((value as Point).x) && Number.isFinite((value as Point).y);

/**
 * The regions of `sight` (Atlas's `Sight`) that show the map (a precise sense of the eyes, `reveals: 'all'` and line of sight, as the visibility
 * reader counts them) when some is cut to a cone; null for none (and for a sight that cannot be read). With `only`, the regions of that token.
 */
export function coneSightOf(sight: unknown, only: string | null = null): ConeSight | null {
  const raw = field(sight, 'regions');
  if (!Array.isArray(raw) || field(sight, 'all') === true) return null;
  const regions: ConeRegion[] = [];
  let any = false;
  for (const region of raw) {
    try {
      const sense = field(region, 'sense');
      const polygon = field(region, 'polygon');
      const origin = field(region, 'origin');
      const radius = field(region, 'radius');
      if (only !== null && field(region, 'tokenId') !== only) continue;
      if (field(sense, 'reveals') !== 'all' || field(sense, 'lineOfSight') !== true || field(sense, 'precise') !== true) continue;
      if (!Array.isArray(polygon) || polygon.length < 3 || !isPoint(origin) || typeof radius !== 'number' || !(radius > 0)) continue;
      const clipped = field(region, 'clippedBy');
      const facing = field(clipped, 'facing');
      const angle = field(clipped, 'angle');
      const apex = field(clipped, 'apex');
      const cone = typeof facing === 'number' && typeof angle === 'number' && Number.isFinite(facing) && Number.isFinite(angle) && angle > 0 && angle < Math.PI
        ? { facing, angle, apex: typeof apex === 'number' && apex > 0 ? apex : 0 } : undefined;
      if (cone) any = true;
      const tokenId = field(region, 'tokenId');
      regions.push({ ...(typeof tokenId === 'string' && { tokenId }), origin, radius, polygon: polygon as Point[], ...(cone && { cone }) });
    } catch (error) {
      console.debug('Tabletop: a sense region could not be read for the vision cones', error);
    }
  }
  return any ? { regions } : null;
}

/** What `region` shows of the point at `(x, y)` that lies in it: whole, or as the cone's side fades it (`sightShader.ts`); 0 off the cone. */
export function coneShare(region: ConeRegion, x: number, y: number): number {
  const { cone, origin } = region;
  if (!cone) return 1;
  const vx = x - origin.x;
  const vy = y - origin.y;
  const d = Math.hypot(vx, vy);
  if (d <= cone.apex) return 1;
  const along = (vx * Math.cos(cone.facing) + vy * Math.sin(cone.facing)) / Math.max(d, 1e-4);
  const inside = cone.angle / 2 - Math.acos(Math.min(1, Math.max(-1, along)));
  return fadeOf(inside / coneFade(cone.angle));
}

/** Whether `(x, y)` lies inside `polygon` (even-odd; sight polygons are simple). */
export function within(polygon: readonly Point[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** The darkest a faded cell gets, of 255: the cell's centre sits on the cone's side at most, where Atlas's picture is 0 but the cell is shown. */
const MAX_SHADE = 230;

/**
 * How dark each cell the veil shows should be for the cone fade (0 to 255: 255 is the veil's own colour), or null where no cell is faded.
 * A shown cell whose centre lies in a cone region's fade is darkened by what the best region showing that centre leaves of it (Atlas
 * takes the larger of the sight meshes): a second token's sight, or the same token's sense that sees all round, lifts it again. A cell no
 * region holds (shown by the memory, or by a level below) is left as it is.
 */
export function coneShade(sight: ConeSight, cells: Pick<SightCells, 'cellSize' | 'cols' | 'rows'>, shown: Uint8Array): Uint8Array | null {
  const { cellSize, cols, rows } = cells;
  const faded = new Set<number>();
  for (const region of sight.regions) {
    if (!region.cone) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of region.polygon) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    for (let row = Math.max(0, Math.floor(y0 / cellSize)); row <= Math.min(rows - 1, Math.floor(y1 / cellSize)); row++) {
      for (let col = Math.max(0, Math.floor(x0 / cellSize)); col <= Math.min(cols - 1, Math.floor(x1 / cellSize)); col++) {
        const index = row * cols + col;
        if (shown[index] !== 1 || faded.has(index)) continue;
        const x = (col + 0.5) * cellSize;
        const y = (row + 0.5) * cellSize;
        if (Math.hypot(x - region.origin.x, y - region.origin.y) > region.radius) continue;
        if (coneShare(region, x, y) < 1 && within(region.polygon, x, y)) faded.add(index);
      }
    }
  }
  if (faded.size === 0) return null;
  const shade = new Uint8Array(cols * rows);
  let any = false;
  for (const index of faded) {
    const x = ((index % cols) + 0.5) * cellSize;
    const y = (Math.floor(index / cols) + 0.5) * cellSize;
    let best = 0;
    for (const region of sight.regions) {
      if (Math.hypot(x - region.origin.x, y - region.origin.y) > region.radius || !within(region.polygon, x, y)) continue;
      best = Math.max(best, coneShare(region, x, y));
      if (best >= 1) break;
    }
    const dark = Math.min(MAX_SHADE, Math.round((1 - best) * 255));
    if (dark >= 3) { shade[index] = dark; any = true; }
  }
  return any ? shade : null;
}
