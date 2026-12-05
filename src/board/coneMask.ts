/**
 * Where the cone fade is worked per pixel (`coneFadeLayer.ts`, the chunk in `zoneHook.ts`): a picture of the veil's cells that says, for each
 * shown cell, which vision-cone regions hold it (one bit a region, 16 at most). The shader then works out each pixel's share of those cones
 * (`coneShare` in GLSL: Atlas's `sightShader.ts` fade) and takes the best, so the cone's side fades smoothly instead of in steps of a cell.
 *
 * The hidden cells beside the marked ones are the veil's "ring" (`ringAround`): the veil draws them see-through where a ray lands on a shown cell, so a tilted
 * camera sees the faded strip and not the cell stair of tall blocks standing over it; what stands in them (walls, shapes) is not drawn by the shader, as the block was all that hid it.
 *
 * What is shown stays Atlas's own cell answer: a cell is marked only where it is shown and its centre lies in a cone region's polygon, as the
 * cell blocks of `coneShade.ts` were, so nothing hidden is ever shown. A cell that a sense seeing all round holds (or any region left out of the
 * 16) is left unmarked: Atlas takes the larger of the sight pictures, so it is whole there. A cell a cone holds wholly in its clear middle (every
 * pixel of it past the fade) is left unmarked too, so the shader works only along the sides. Cells shown by memory or a level below, which no
 * region holds, are not marked either (they are not darkened beyond the memory's own look), but for the ring just outside a marked cell, which
 * takes its neighbour's marks: the remembered look's smoothed edge spills over it.
 */
import { coneFade } from '../atlasPort/app/lighting/lightingConstants';
import type { SightCells } from './atlasSight';
import { within, type ConeRegion, type ConeSight } from './coneShade';

/** The most cone regions the shader takes; a sight with more falls back to the cell blocks (`coneShade.ts`). */
export const MAX_CONE_REGIONS = 16;

/** The cone regions of a sight: the ones cut to a vision cone, in the order the picture's bits count them. */
export const coneRegions = (sight: ConeSight): ConeRegion[] => sight.regions.filter((region) => region.cone !== undefined);

/** What the shader reads: two bytes a cell (the regions' bits, low byte first) and the regions the bits stand for. */
export interface ConeMask {
  cols: number;
  rows: number;
  /** A cell's size in map pixels (the picture starts at the map's corner). */
  size: number;
  bits: Uint8Array;
  regions: ConeRegion[];
  /** One byte a cell: 1 where the veil shows the cell (what a ray from the camera lands on, `sightVeil.ts`'s ring). */
  shown: Uint8Array;
  /** One byte a cell: 1 on a hidden cell within `ringCells` of a marked one (the veil's ring, drawn see-through over the side's strip; what stands in it is not drawn). */
  ring: Uint8Array;
}

/** The most cells deep the ring reaches (a very small cell size would make a huge one). */
export const MAX_RING_CELLS = 64;

/** The hidden cells (`shown` 0) within `reach` cells (a square) of a marked one: running sums along rows, then columns, so the cost does not grow with the reach. */
export function ringAround(marked: Uint8Array, shown: Uint8Array, cols: number, rows: number, reach: number): Uint8Array {
  const ring = new Uint8Array(cols * rows);
  if (reach <= 0) return ring;
  const across = new Int32Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    let count = 0;
    const base = row * cols;
    for (let col = -reach; col < cols; col++) {
      if (col + reach < cols && marked[base + col + reach]) count++;
      if (col - reach - 1 >= 0 && marked[base + col - reach - 1]) count--;
      if (col >= 0) across[base + col] = count;
    }
  }
  for (let col = 0; col < cols; col++) {
    let count = 0;
    for (let row = -reach; row < rows; row++) {
      if (row + reach < rows) count += across[(row + reach) * cols + col]! > 0 ? 1 : 0;
      if (row - reach - 1 >= 0) count -= across[(row - reach - 1) * cols + col]! > 0 ? 1 : 0;
      if (row >= 0 && count > 0 && shown[row * cols + col] !== 1) ring[row * cols + col] = 1;
    }
  }
  return ring;
}

/** Whether every point of the square of half-width `half` centred on (x, y) gets the whole of the region's picture: in the apex, or past the cone's fade. */
function whole(region: ConeRegion, x: number, y: number, half: number): boolean {
  const { cone, origin } = region;
  if (!cone) return true;
  const reach = half * Math.SQRT2;
  const d = Math.hypot(x - origin.x, y - origin.y);
  if (d + reach <= cone.apex) return true;
  if (d <= reach) return false;
  const along = ((x - origin.x) * Math.cos(cone.facing) + (y - origin.y) * Math.sin(cone.facing)) / d;
  const inside = cone.angle / 2 - Math.acos(Math.min(1, Math.max(-1, along)));
  return inside - Math.asin(Math.min(1, reach / d)) >= coneFade(cone.angle);
}

/**
 * The picture of which cone regions hold each shown cell; null where no cell needs the fade, 'many' where there are more cone regions than
 * the shader takes (the caller falls back to `coneShade`).
 */
export function coneMask(sight: ConeSight, cells: Pick<SightCells, 'cellSize' | 'cols' | 'rows'>, shown: Uint8Array, ringCells = 0): ConeMask | 'many' | null {
  const cones = coneRegions(sight);
  if (cones.length === 0) return null;
  if (cones.length > MAX_CONE_REGIONS) return 'many';
  const { cellSize, cols, rows } = cells;
  const bits = new Uint8Array(cols * rows * 2);
  const half = cellSize / 2;
  let any = false;
  // Only the cells beside a cone region's polygon can be marked.
  const box = cones.map((region) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of region.polygon) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return { x0, y0, x1, y1 };
  });
  const seen = new Uint8Array(cols * rows);
  /** The regions that hold a cell, as the cell blocks of `coneShade.ts` counted them: the centre in the polygon and within the radius. */
  const holders = (index: number): { held: boolean; free: boolean; mask: number } => {
    const x = ((index % cols) + 0.5) * cellSize;
    const y = (Math.floor(index / cols) + 0.5) * cellSize;
    let held = false;
    let mask = 0;
    for (const region of sight.regions) {
      if (Math.hypot(x - region.origin.x, y - region.origin.y) > region.radius || !within(region.polygon, x, y)) continue;
      held = true;
      if (!region.cone || whole(region, x, y, half)) return { held, free: true, mask: 0 };
      mask |= 1 << cones.indexOf(region);
    }
    return { held, free: false, mask };
  };
  const marked: number[] = [];
  for (const one of box) {
    for (let row = Math.max(0, Math.floor(one.y0 / cellSize)); row <= Math.min(rows - 1, Math.floor(one.y1 / cellSize)); row++) {
      for (let col = Math.max(0, Math.floor(one.x0 / cellSize)); col <= Math.min(cols - 1, Math.floor(one.x1 / cellSize)); col++) {
        const index = row * cols + col;
        if (shown[index] !== 1 || seen[index] === 1) continue;
        seen[index] = 1;
        const { free, mask } = holders(index);
        if (free || mask === 0) continue;
        bits[index * 2] = mask & 255;
        bits[index * 2 + 1] = mask >> 8;
        seen[index] = 3;
        marked.push(index);
        any = true;
      }
    }
  }
  // The cells just outside, which the memory or a level below shows and no region holds, take their neighbour's marks: the remembered look's
  // own soft edge (`uMemLive` is smoothed) spills half a cell over them, and the pixels there outside the cone must fade as the ones beside them.
  for (const index of marked) {
    const col = index % cols;
    const row = Math.floor(index / cols);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const c = col + dx;
        const r = row + dy;
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
        const near = r * cols + c;
        if (shown[near] !== 1 || seen[near] === 3 || (seen[near] !== 2 && holders(near).held)) continue;
        seen[near] = 2;
        bits[near * 2] |= bits[index * 2]!;
        bits[near * 2 + 1] |= bits[index * 2 + 1]!;
      }
    }
  }
  if (!any) return null;
  const onSide = new Uint8Array(cols * rows);
  for (const index of marked) onSide[index] = 1;
  return { cols, rows, size: cellSize, bits, regions: cones, shown, ring: ringAround(onSide, shown, cols, rows, Math.min(MAX_RING_CELLS, Math.max(0, Math.round(ringCells)))) };
}
