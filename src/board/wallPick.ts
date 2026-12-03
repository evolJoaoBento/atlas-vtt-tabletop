/**
 * What the board's Wall tool finds under the pointer, and what it draws of the level's walls. Pure: no three.js, no DOM.
 *
 * Atlas hit-tests its walls on the 2D map in map pixels, with reaches given in screen pixels (`WallRenderer`: a wall's
 * line 6 px, a wall's end 12 px). On the 3D board a map pixel is no fixed number of screen pixels, so the same tests are
 * made where the walls are seen: each wall's foot is thrown onto the screen (`Project`) and the pointer's distance to
 * it is measured there, with Atlas's own reaches and its own rules for what a press takes (`ReachPick`, copied): a
 * mouse the first within reach, a finger the nearest.
 */
import { ReachPick, pointerReach } from '../atlasPort/app/pixi/utils/pointerReach';
import type { RingMarks } from './wallRings';
import type { WaterMark } from './wallBucket';

export interface Point { x: number; y: number }

/** A wall as far as picking goes. */
export interface WallLike { id: string; p1: Point; p2: Point }

/** A place of the map on the screen (client pixels), null where it is behind the camera. */
export type Project = (at: Point) => Point | null;

/** Screen pixels: how near a wall's line a press is on it (Atlas's `HIT_TOLERANCE`). */
export const WALL_HIT_PX = 6;
/** Screen pixels: how near a wall's end a press is on it (Atlas's `VERTEX_HIT`). */
export const VERTEX_HIT_PX = 12;

/** Distance from `p` to the segment `a`-`b`. */
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** The wall end at `client` on the screen: its wall and which end of it (Atlas's `hitTestVertices`), or null. */
export function pickWallEnd(walls: readonly WallLike[], project: Project, client: Point): { wallId: string; vertex: 'p1' | 'p2' } | null {
  const reach = pointerReach(VERTEX_HIT_PX);
  const pick = new ReachPick<string>().begin(reach * reach, false);
  let vertex: 'p1' | 'p2' = 'p1';
  for (const wall of walls) {
    const a = project(wall.p1);
    const b = project(wall.p2);
    if (a && pick.offer(wall.id, (client.x - a.x) ** 2 + (client.y - a.y) ** 2)) vertex = 'p1';
    if (!pick.over && b && pick.offer(wall.id, (client.x - b.x) ** 2 + (client.y - b.y) ** 2)) vertex = 'p2';
    if (pick.over) break;
  }
  const wallId = pick.taken;
  return wallId === null ? null : { wallId, vertex };
}

/** The wall whose line is at `client` on the screen (Atlas's `hitTestWalls`), or null. */
export function pickWallLine(walls: readonly WallLike[], project: Project, client: Point): string | null {
  const pick = new ReachPick<string>().begin(pointerReach(WALL_HIT_PX), false);
  for (const wall of walls) {
    const a = project(wall.p1);
    const b = project(wall.p2);
    if (!a || !b) continue;
    if (pick.offer(wall.id, distanceToSegment(client, a, b)) && pick.over) break;
  }
  return pick.taken;
}

/** One wall as the board marks it: its line at its foot, in the colours of Atlas's wall editor. */
export interface WallMark {
  id: string;
  p1: Point;
  p2: Point;
  type: 'solid' | 'door' | 'secret-door';
  selected: boolean;
  /** A door that stands open. */
  open: boolean;
  /** A wall that stops one thing only, or a limited one: Atlas draws it dashed. */
  dashed: boolean;
  /** What a wall that stops one thing only blocks, and whether it is limited (Atlas's look of the wall, `kindMarks`). */
  look: { blocks?: 'sight' | 'light' | 'movement'; limited: boolean };
  /** A one-way wall: the side light passes through (Atlas draws an arrow to it). */
  direction: 'left' | 'right' | null;
}

/** What the Wall tool has the board draw over the 3D view: every wall of the level, and what is being drawn. */
export interface WallMarks {
  walls: WallMark[];
  /** Where the chain under way goes on from, and where the pointer is (`snapped`: on a wall end). */
  anchor: Point | null;
  cursor: { x: number; y: number; snapped: boolean } | null;
  /** The freehand stroke under way. */
  stroke: Point[];
  /** The door being placed. */
  door: { p1: Point; p2: Point; type: 'door' | 'secret-door' } | null;
  /** The Rooms mode's shape under way, and its brush under the pointer. */
  rooms: RoomsPreview | null;
  /** The lights selected (their bulbs are drawn marked). */
  lights: readonly string[];
  /** The light zones of the level, while the Light zones mode is in hand (null: not shown). */
  zones: readonly ZoneMark[] | null;
  /** The zone being drawn: its corners and where the pointer is. */
  zoneDraft: { points: Point[]; cursor: Point | null } | null;
  /** The Rooms mode's floor (`wallSpaces`), whose rock the board shades; null outside the mode (and before the walls have rested). */
  rock: readonly (readonly (readonly number[])[])[] | null;
  /** The range rings and beam handle of the light whose popover is open (null: none shown). */
  rings: RingMarks | null;
}

/** A light zone as the board marks it: its outline on the floor, its handle (where its popover opens), in the zone's own light. */
export interface ZoneMark {
  id: string;
  polygon: readonly Point[];
  handle: Point;
  /** `#rrggbb`: the light the zone gives. */
  color: string;
  selected: boolean;
}

/** The Rooms mode's shape under way, in map pixels: drawn on the floor, red where it fills rock back in. */
export interface RoomsPreview {
  filling: boolean;
  /** The area the shape covers, closed (a rectangle, a lasso, the corners placed with the pointer). */
  polygon: Point[] | null;
  /** The outline drawn open (corners placed and the pointer, a lasso's path). */
  line: Point[];
  /** The corners placed. */
  dots: Point[];
  /** The brush's path under way, and its radius. */
  trail: { points: Point[]; radius: number } | null;
  /** The brush's ring under the pointer. */
  ring: { at: Point; radius: number } | null;
  /** The pointer itself while the brush trails behind it on a rope (Stabilization). */
  lead: Point | null;
  /** The bucket about to pour (not one Alt turned into its brush): its ring is the reach, and the brush's ring inside it what is carved whatever the art shows. */
  inner?: number;
  /** The bucket's water spreading over the floor it found (null: none). */
  water?: WaterMark | null;
}

/**
 * `points` with every stretch longer than `step` cut into pieces no longer than it (at most `cap` per stretch), so a line drawn
 * on uneven ground follows it. `closed` also cuts the stretch from the last point back to the first.
 */
export function resampled(points: readonly Point[], step: number, closed: boolean, cap = 48): Point[] {
  const out: Point[] = [];
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const pieces = Math.max(1, Math.min(cap, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, step))));
    for (let k = 0; k < pieces; k++) out.push({ x: a.x + ((b.x - a.x) * k) / pieces, y: a.y + ((b.y - a.y) * k) / pieces });
  }
  if (!closed && points.length > 0) out.push(points[points.length - 1]!);
  return out;
}

/** At most `limit` of `points`, evenly spread and always with the first and the last (a long brush path drawn cheaply). */
export function thinnedTo(points: readonly Point[], limit: number): Point[] {
  if (points.length <= limit) return [...points];
  const out: Point[] = [];
  const stride = (points.length - 1) / (limit - 1);
  for (let i = 0; i < limit; i++) out.push(points[Math.round(i * stride)]!);
  return out;
}

/** A raw wall of Atlas's store as a mark; null for a record that is no wall. */
export function markOf(wall: { id: string; type?: string; p1: Point; p2: Point; closed?: boolean; blocks?: unknown; limited?: boolean; direction?: unknown }, selected: ReadonlySet<string>): WallMark {
  const type = wall.type === 'door' || wall.type === 'secret-door' ? wall.type : 'solid';
  return {
    id: wall.id, p1: wall.p1, p2: wall.p2, type,
    selected: selected.has(wall.id),
    open: type !== 'solid' && wall.closed === false,
    dashed: type === 'solid' && (wall.blocks !== undefined && wall.blocks !== null || wall.limited === true),
    look: {
      ...(wall.blocks === 'sight' || wall.blocks === 'light' || wall.blocks === 'movement' ? { blocks: wall.blocks } : {}),
      limited: wall.limited === true,
    },
    direction: wall.direction === 'left' || wall.direction === 'right' ? wall.direction : null,
  };
}

/** The colour a wall is drawn in (Atlas's wall editor: grey wall, blue door, orange secret door; open doors green). */
export function markColor(mark: WallMark, accent: string): string {
  if (mark.selected) return accent;
  if (mark.open) return '#44dd44';
  return mark.type === 'door' ? '#44aaff' : mark.type === 'secret-door' ? '#ff8844' : '#aaaaaa';
}
