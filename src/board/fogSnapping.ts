/**
 * Where the points of the fog tool's rectangle and polygon land on this map (Atlas 0.18's `pixi/fog/FogSnapping.ts`, with
 * `atlasPort/app/fog/fogSnap.ts`): on a wall's end, a point of the grid, a wall, within 10 screen pixels, in that order;
 * else the grid's nearest point while its Snap is on. The guide shows what a point snapped to.
 *
 * Atlas's 2D map has one scale every way, so it measures the reach on the map. On the board's tilted camera a screen pixel
 * down covers more of the map than one across, so Atlas's `snapPoint` is run where a unit is a screen pixel (the pixel
 * frame at the pointer, `pixelFrame.ts`), and the place it lands is brought back to the map exactly: the wall's own end,
 * the same share along the wall, the grid's own point.
 */
import { fogGridPoint, NO_SNAP, snapPoint, type FogSnap, type FogSnapCandidates, type FogSnapLine, type FogSnapTarget } from '../atlasPort/app/fog/fogSnap';
import { heldToEighth, keepsDirection } from '../atlasPort/app/fog/fogConstrain';
import type { FogKeys, FogPoint } from './fogGesture';
import type { FogWall } from './fogWalls';
import { toPixels, type PixelFrame } from './pixelFrame';

/** Screen pixels: how near the pointer must be to a corner, a wall's end or an edge to land on it. */
export const SNAP_REACH = 10;

/** A grid too wide to have a second point: the one point of the map's grid nearest the pointer, in pixels. */
const LONE_POINT = 1e12;

/** What the guide shows: a place, and the line it lies on where it snapped to one. */
export interface FogGuideMark {
  readonly point: FogPoint;
  readonly from?: FogPoint;
  readonly to?: FogPoint;
}

export interface FogSnappingDeps {
  /** The grid points snap to: null while the grid's Snap is off or there is no grid. */
  grid(): { type: string; size: number; offsetX: number; offsetY: number } | null;
  walls(): readonly FogWall[];
  /** How a screen pixel lies on the ground at `at`. */
  frame(at: FogPoint): PixelFrame;
  guide(mark: FogGuideMark | null): void;
}

export class FogSnapping {
  constructor(private readonly deps: FogSnappingDeps) {}

  /** Where a corner for the pointer at `at` lands; `from` is the polygon's corner before it, which Constrain holds the edge to eighths of a turn from. */
  corner(at: FogPoint, keys: FogKeys, from: FogPoint | null = null): FogPoint {
    const held = keys.shift && from ? from : null;
    const candidates: FogSnapCandidates = keys.ctrl ? NO_SNAP : { grid: this.deps.grid() as FogSnapCandidates['grid'], walls: this.deps.walls() };
    if (!held) return this.shown(this.snap(at, candidates));
    // Atlas's `snapHeldPoint`: the edge is held to an eighth of a turn on the map, and snaps only where that keeps its direction.
    const point = heldToEighth(held, at);
    const snapped = this.snap(point, candidates);
    return this.shown(snapped.to && keepsDirection(held, point, snapped.point) ? snapped : { point, to: null });
  }

  /** Shows a place a point will land on that is no snap of the map's: the corner a polygon closes on. */
  mark(point: FogPoint | null): void {
    this.deps.guide(point ? { point } : null);
  }

  clear(): void {
    this.deps.guide(null);
  }

  /** Atlas's `snapPoint` for `at`, its reach in screen pixels. */
  private snap(at: FogPoint, candidates: FogSnapCandidates): FogSnap {
    const frame = this.deps.frame(at);
    const inPixels = (point: FogPoint): FogPoint => toPixels(frame, { x: point.x - at.x, y: point.y - at.y });
    const walls = candidates.walls.map((wall) => ({ p1: inPixels(wall.p1), p2: inPixels(wall.p2) }));
    // The grid's nearest point is found on the map, as Atlas finds it (square corners, a hex's centre and corners), and offered alone.
    const onGrid = candidates.grid ? fogGridPoint(candidates.grid, at) : null;
    const gridAt = onGrid ? inPixels(onGrid) : null;
    const grid = gridAt ? { type: 'square', size: LONE_POINT, offsetX: gridAt.x, offsetY: gridAt.y } : null;
    const snap = snapPoint({ x: 0, y: 0 }, { grid: grid as FogSnapCandidates['grid'], walls }, SNAP_REACH);
    const to = snap.to ? this.onMap(snap.to, candidates.walls, walls, onGrid) : null;
    return to ? { point: { ...to.point }, to } : { point: { x: at.x, y: at.y }, to: null };
  }

  /** What a snap in pixels landed on, as the map's own place: null where it is not found again (it then stays under the pointer). */
  private onMap(to: FogSnapTarget, walls: readonly FogSnapLine[], seen: readonly FogSnapLine[], onGrid: FogPoint | null): FogSnapTarget | null {
    const same = (a: FogPoint, b: FogPoint): boolean => a.x === b.x && a.y === b.y;
    if (to.kind === 'grid') return onGrid ? { kind: 'grid', point: { ...onGrid } } : null;
    if (to.kind === 'wall-end') {
      for (let i = 0; i < seen.length; i += 1) {
        if (same(seen[i]!.p1, to.point)) return { kind: 'wall-end', point: { ...walls[i]!.p1 } };
        if (same(seen[i]!.p2, to.point)) return { kind: 'wall-end', point: { ...walls[i]!.p2 } };
      }
      return null;
    }
    if (to.kind !== 'wall') return null;
    const i = seen.findIndex((wall) => same(wall.p1, to.from) && same(wall.p2, to.to));
    if (i < 0) return null;
    const { p1, p2 } = seen[i]!;
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    // The same share of the way along the wall on the map: a straight line stays straight from the screen to the ground.
    const along = ((to.point.x - p1.x) * dx + (to.point.y - p1.y) * dy) / (dx * dx + dy * dy);
    const wall = walls[i]!;
    const point = { x: wall.p1.x + (wall.p2.x - wall.p1.x) * along, y: wall.p1.y + (wall.p2.y - wall.p1.y) * along };
    return { kind: 'wall', point, from: { ...wall.p1 }, to: { ...wall.p2 } };
  }

  private shown(snap: FogSnap): FogPoint {
    this.deps.guide(snap.to);
    return snap.point;
  }
}
