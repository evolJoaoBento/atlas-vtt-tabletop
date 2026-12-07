/**
 * Atlas's walls, doors and lights (0.8.0's `wallTypes.ts` and `lightingTypes.ts`) as the 3D board reads them from a
 * map file, and the arithmetic of drawing them: where a wall segment stands and how it turns, how a door swings on its
 * hinge, a light's reach in map pixels and how its flame flickers. Atlas keeps walls under `state.objects.walls` and
 * lights under `state.objects.lights` (a token may carry one too, as `light`), keyed by id; the scene's own light is
 * `state.lighting`. Pure, so it is tested without Obsidian.
 */
import { readLightHeight, readWallExtra, type WallExtra } from './recordExtras';
import { beamInner } from '../atlasPort/app/lighting/lightBeam';

export type WallType = 'solid' | 'door' | 'secret-door';

export interface Point {
  x: number;
  y: number;
}

export interface BoardWall {
  id: string;
  type: WallType;
  p1: Point;
  p2: Point;
  /**
   * A one-way wall (Atlas's `direction`): light and sight coming from that side (`left` is the side of the normal
   * (−dy, dx) of p1 → p2) are stopped, from the other side they pass; null stops both ways.
   */
  direction: 'left' | 'right' | null;
  /** A door: shut (the default) or open. */
  closed: boolean;
  locked: boolean;
  /**
   * The one thing it stops (a curtain stops sight, glass light, a window (`movement`) only tokens: sight and light pass
   * it both ways); null stops both.
   */
  blocks: 'sight' | 'light' | 'movement' | null;
  /** A hedge or low wall: drawn half as tall. */
  limited: boolean;
  /** The segments drawn in one stroke share a chain. */
  chain: string | null;
  /** On a wall the rooms mode made: the side a room's floor lies on (Atlas's `floor`); the fog tool's rooms read it. */
  floor?: 'left' | 'right';
  /** What the GM set on it in 3D (`recordExtras.ts`: the record's `tabletop` field); absent or null when nothing. */
  extra?: WallExtra | null;
}

export type LightAnimation = 'none' | 'torch' | 'candle' | 'pulse' | 'magic' | 'smoulder';

export interface BoardLight {
  /** The light's id, or the id of the token carrying it. */
  id: string;
  x: number;
  y: number;
  /** Radii in game units (feet, metres): full light, and where the light ends. */
  bright: number;
  dim: number;
  color: string;
  intensity: number;
  animation: LightAnimation;
  /** A beam this many degrees wide (a bullseye lantern), facing `rotation`; null shines all around. */
  angle: number | null;
  /** The width in degrees of the beam's full brightness (Atlas's `innerAngle`, as `beamInner` reads it); absent or null: it fades from its soft edge only. */
  innerAngle?: number | null;
  /** Degrees as a token's rotation: 0 faces up on the map, 90 right. */
  rotation: number;
  /** Switched off by the GM. */
  hidden: boolean;
  /** Magical darkness: it gives no light. */
  darkness: boolean;
  /** Shines only while the ambient light is at or below this; null always. */
  activeBelowAmbient: number | null;
  /** The token that carries it; null for a light placed on the map. */
  tokenId: string | null;
  /** Its height above the map as the GM set it, grid squares (the record's `tabletop` field; a carried light's is its token's); absent or null when never set. */
  ownHeight?: number | null;
  /** A light that glows from a whole surface (lava): its corners in map pixels; its radii are counted from that outline. */
  area?: Point[];
  /** Drawn with no bulb: not the GM's to pick or move (the light a kept area gives, `areaLights.ts`). */
  bulbless?: true;
}

export interface SceneLighting {
  enabled: boolean;
  /** 0 is pitch black, 1 is daylight. */
  ambient: number;
  ambientColor: string | null;
  /** The colour a remembered place is tinted by, and the one ground never seen takes (Atlas's `exploredColor`, `unexploredColor`); unset: white and black. */
  exploredColor?: string | null;
  unexploredColor?: string | null;
  /** Atlas's `litThreshold` and `brightThreshold` where the scene sets them (`sceneLightingOptions.ts`): where dim and bright light begin. Unset: Atlas's defaults. */
  litThreshold?: number;
  brightThreshold?: number;
}

type Raw = Record<string, unknown>;
const isObj = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);
const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const items = (value: unknown): Raw[] => (isObj(value) ? Object.values(value).filter(isObj) : []);

function point(raw: unknown): Point | null {
  return isObj(raw) && typeof raw.x === 'number' && typeof raw.y === 'number' && Number.isFinite(raw.x) && Number.isFinite(raw.y) ? { x: raw.x, y: raw.y } : null;
}

/** What the chain of a wall Atlas holds for a kept spell begins with (`SPELL_CHAIN`, `packages/atlas-host`). */
export const SPELL_WALL_CHAIN = 'spell:';

/** A record's 3D extras, where it has any (a record with none reads as it always did). */
function extraOf(tabletop: unknown): { extra?: WallExtra } {
  const extra = readWallExtra(tabletop);
  return extra ? { extra } : {};
}

function heightOf(tabletop: unknown, key: 'height' | 'lightHeight'): { ownHeight?: number } {
  const ownHeight = readLightHeight(tabletop, key);
  return ownHeight !== null ? { ownHeight } : {};
}

function readWall(raw: Raw): BoardWall | null {
  const id = str(raw.id);
  const p1 = point(raw.p1);
  const p2 = point(raw.p2);
  if (!id || !p1 || !p2 || (p1.x === p2.x && p1.y === p2.y)) return null;
  // A wall Atlas holds for a kept spell (`spellReconciler.ts`) is no wall of the map: the board stands a spell's walls
  // from the spell itself (`spellRuleWalls`), for sight and movement alone, and builds nothing for them.
  if (str(raw.chainId)?.startsWith(SPELL_WALL_CHAIN)) return null;
  return {
    id,
    type: raw.type === 'door' || raw.type === 'secret-door' ? raw.type : 'solid',
    p1, p2,
    direction: raw.direction === 'left' || raw.direction === 'right' ? raw.direction : null,
    closed: raw.closed !== false,
    locked: raw.locked === true,
    blocks: raw.blocks === 'sight' || raw.blocks === 'light' || raw.blocks === 'movement' ? raw.blocks : null,
    limited: raw.limited === true,
    chain: str(raw.chainId),
    ...(raw.floor === 'left' || raw.floor === 'right' ? { floor: raw.floor } : {}),
    ...extraOf(raw.tabletop),
  };
}

/** Atlas's window: a wall (not a door) that stops only tokens. The board stands it as a sill and a lintel with an opening between. */
export function isWindow(wall: Pick<BoardWall, 'type' | 'blocks'>): boolean {
  return wall.type === 'solid' && wall.blocks === 'movement';
}

/** A window's opening, in grid squares from the floor: where the sill ends and where the lintel begins. */
export interface WindowSpan {
  bottom: number;
  top: number;
}

/** The smallest step of a window's edges, and the narrowest opening, in grid squares. */
export const WINDOW_STEP = 0.25;

/**
 * A window's opening in a wall `height` squares tall: as the GM set it, else a sill at about a third of the wall and a
 * lintel at four fifths. Kept inside the wall, with at least a step of opening (a wall too short for one has none).
 */
export function windowSpan(height: number, saved: Partial<WindowSpan> | null): WindowSpan {
  const quarter = (value: number): number => Math.round(value / WINDOW_STEP) * WINDOW_STEP;
  if (height <= WINDOW_STEP) return { bottom: 0, top: Math.max(0, height) };
  const bottom = Math.min(height - WINDOW_STEP, Math.max(0, saved?.bottom ?? quarter(height * 0.35)));
  const top = Math.min(height, Math.max(bottom + WINDOW_STEP, saved?.top ?? quarter(height * 0.8)));
  return { bottom, top };
}

/** The map's walls and doors (`state.objects.walls`); a segment of no length is left out. */
export function readWalls(raw: unknown): BoardWall[] {
  return items(raw).map(readWall).filter((wall): wall is BoardWall => wall !== null);
}

export const isDoor = (wall: Pick<BoardWall, 'type'>): boolean => wall.type !== 'solid';

export function readBoardEmission(raw: unknown, id: string, at: Point, tokenId: string | null, rotation: number, hidden: boolean, activeBelowAmbient: number | null): BoardLight | null {
  if (!isObj(raw)) return null;
  const dim = Math.max(0, num(raw.dim, 0));
  const bright = Math.min(dim, Math.max(0, num(raw.bright, 0)));
  const angle = num(raw.angle, 360);
  const animation = raw.animation;
  const inner = angle > 0 && angle < 360 ? beamInner({ angle, innerAngle: raw.innerAngle }) : undefined;
  return {
    id, x: at.x, y: at.y, bright, dim,
    color: str(raw.color) ?? '#ffffff',
    intensity: Math.max(0, num(raw.intensity, 1)),
    animation: animation === 'torch' || animation === 'candle' || animation === 'pulse' || animation === 'magic' || animation === 'smoulder' ? animation : 'none',
    angle: angle > 0 && angle < 360 ? angle : null,
    ...(inner !== undefined && { innerAngle: inner }),
    rotation, hidden, darkness: raw.darkness === true, activeBelowAmbient, tokenId,
  };
}

/** The corners of a light's area (Atlas's `LightSource.area`: three to 256 places); null for anything else. */
function areaOf(raw: unknown): Point[] | null {
  if (!Array.isArray(raw) || raw.length < 3 || raw.length > 256) return null;
  const ring: Point[] = [];
  for (const corner of raw) { const at = point(corner); if (!at) return null; ring.push(at); }
  return ring;
}

/** The lights placed on the map (`state.objects.lights`) and those its tokens carry (`token.light`). */
export function readLights(lights: unknown, tokens: unknown): BoardLight[] {
  const out: BoardLight[] = [];
  for (const raw of items(lights)) {
    const id = str(raw.id);
    const at = point(raw);
    if (!id || !at) continue;
    const gate = typeof raw.activeBelowAmbient === 'number' && raw.activeBelowAmbient < 1 ? raw.activeBelowAmbient : null;
    const light = readBoardEmission(raw.emission, id, at, null, num(raw.rotation, 0), raw.hidden === true, gate);
    const area = areaOf(raw.area);
    // A light over an area has no beam (Atlas's rule).
    if (light) out.push({ ...light, ...heightOf(raw.tabletop, 'height'), ...(area && { area, angle: null, innerAngle: null }) });
  }
  for (const raw of items(tokens)) {
    const id = str(raw.id);
    const at = point(raw);
    // A combatant kept beside the map (Atlas 0.9) lights nothing.
    if (!id || !at || !isObj(raw.light) || raw.offMap === true) continue;
    const light = readBoardEmission(raw.light, id, at, id, num(raw.rotation, 0), false, null);
    if (light) out.push({ ...light, ...heightOf(raw.tabletop, 'lightHeight') });
  }
  return out;
}

/** The scene's own light (`state.lighting`), as Atlas defaults it: off, at 0.1. */
export function readSceneLighting(raw: unknown): SceneLighting {
  const lighting = isObj(raw) ? raw : {};
  return {
    enabled: lighting.enabled === true, ambient: Math.min(1, Math.max(0, num(lighting.ambient, 0.1))), ambientColor: str(lighting.ambientColor),
    ...(str(lighting.exploredColor) && { exploredColor: str(lighting.exploredColor) }), ...(str(lighting.unexploredColor) && { unexploredColor: str(lighting.unexploredColor) }),
    ...(typeof lighting.litThreshold === 'number' && Number.isFinite(lighting.litThreshold) && { litThreshold: lighting.litThreshold }),
    ...(typeof lighting.brightThreshold === 'number' && Number.isFinite(lighting.brightThreshold) && { brightThreshold: lighting.brightThreshold }),
  };
}

// ── Drawing ─────────────────────────────────────────────────────────────────

/** A segment's middle, length and heading on the map: radians from the map's x axis toward its y axis. */
export function segmentFrame(p1: Point, p2: Point): { cx: number; cy: number; length: number; heading: number } {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  return { cx: (p1.x + p2.x) / 2, cy: (p1.y + p2.y) / 2, length: Math.hypot(dx, dy), heading: Math.atan2(dy, dx) };
}

/** A door opens a quarter turn. */
export const DOOR_SWING = Math.PI / 2;

/**
 * Which way a door swings on its hinge (at `p1`): +1 turns its far end toward heading − 90° on the map (the left of
 * p1 → p2 as drawn, y down), −1 toward heading + 90°. A one-way door opens the way light passes through it, away
 * from the side it stops.
 */
export function swingSide(wall: Pick<BoardWall, 'direction'>, flip?: DoorFlip): 1 | -1 {
  const side: 1 | -1 = wall.direction === 'left' ? -1 : 1;
  return flip?.side ? (side === 1 ? -1 : 1) : side;
}

/**
 * How a door was turned by the GM from the way Atlas draws it: `hinge` puts its hinge at the segment's second end instead
 * of the first, `side` makes it swing to the other side of the wall. Rotating it 180 degrees does both, mirroring it
 * (its pivot switched, the side it opens to kept) only the hinge.
 */
export interface DoorFlip {
  hinge: boolean;
  side: boolean;
}

export const NO_FLIP: DoorFlip = Object.freeze({ hinge: false, side: false });

/** The door turned a half turn (a point reflection): the hinge goes to the other end and it opens to the other side. */
export const rotatedDoor = (flip: DoorFlip): DoorFlip => ({ hinge: !flip.hinge, side: !flip.side });

/** The door mirrored across its middle: the hinge goes to the other end, and it opens to the side it did. */
export const mirroredDoor = (flip: DoorFlip): DoorFlip => ({ hinge: !flip.hinge, side: flip.side });

/** The heading (radians on the map) light passes a one-way wall in: away from the side it stops. */
export function passHeading(wall: Pick<BoardWall, 'p1' | 'p2' | 'direction'>): number | null {
  if (!wall.direction) return null;
  // Atlas's stopping side for `left` is the normal (−dy, dx), heading + 90°; light passes toward it.
  return segmentFrame(wall.p1, wall.p2).heading + (wall.direction === 'left' ? 1 : -1) * (Math.PI / 2);
}

/**
 * The whole wall a segment belongs to: the segments drawn with it in one stroke (its chain), or, for a wall drawn
 * without one, the run of segments joined end to end with it, up to where three or more meet or a door stands.
 */
export function wholeWall(walls: readonly BoardWall[], id: string): string[] {
  const start = walls.find((wall) => wall.id === id);
  if (!start || isDoor(start)) return start ? [start.id] : [];
  if (start.chain) return walls.filter((wall) => wall.chain === start.chain && !isDoor(wall)).map((wall) => wall.id);
  const key = (point: Point): string => `${Math.round(point.x)},${Math.round(point.y)}`;
  const at = new Map<string, BoardWall[]>();
  for (const wall of walls) for (const end of [wall.p1, wall.p2]) at.set(key(end), [...(at.get(key(end)) ?? []), wall]);
  const run = new Set<string>([start.id]);
  const queue: BoardWall[] = [start];
  while (queue.length > 0) {
    const wall = queue.shift()!;
    for (const end of [wall.p1, wall.p2]) {
      const meeting = at.get(key(end)) ?? [];
      // A junction, or a door, ends the run.
      if (meeting.length !== 2 || meeting.some(isDoor)) continue;
      for (const next of meeting) if (!run.has(next.id)) { run.add(next.id); queue.push(next); }
    }
  }
  return walls.filter((wall) => run.has(wall.id)).map((wall) => wall.id);
}

/**
 * The door's leaf heading on the map at `openness` (0 shut, 1 open): its own heading turned toward the swing side.
 * On the map (y down) the left of a heading is a turn of −90°.
 */
export function leafHeading(wall: Pick<BoardWall, 'p1' | 'p2' | 'direction'>, openness: number, flip?: DoorFlip): number {
  const { heading } = segmentFrame(wall.p1, wall.p2);
  const swing = swingSide(wall, flip) * DOOR_SWING * Math.min(1, Math.max(0, openness));
  // A hinge at the far end: the leaf lies back along the wall, and turns toward the same side of it.
  return flip?.hinge ? heading + Math.PI + swing : heading - swing;
}

/** Eases a door toward its goal: about half a second from shut to open. */
export function stepOpenness(now: number, goal: number, dt: number): number {
  const step = dt / 0.5;
  return goal > now ? Math.min(goal, now + step) : Math.max(goal, now - step);
}

/** Smooth start and stop of a swing. */
export const easeSwing = (t: number): number => t * t * (3 - 2 * t);

/** Game units to map pixels: `unitDistance` units to a cell of `cellPx`. */
export function unitsToPx(units: number, unitDistance: number, cellPx: number): number {
  return unitDistance > 0 ? (units / unitDistance) * cellPx : 0;
}

/** A cheap smooth noise in [0, 1] for a flame: the sum of three out-of-step waves. */
function waver(t: number, seed: number): number {
  return (Math.sin(t * 7.3 + seed) + Math.sin(t * 13.1 + seed * 2.1) * 0.6 + Math.sin(t * 23.7 + seed * 3.7) * 0.3 + 1.9) / 3.8;
}

/** How strongly an animated light shines at time `t` (seconds), as a share of its intensity; `seed` keeps lights apart. */
export function flicker(animation: LightAnimation, t: number, seed: number): number {
  switch (animation) {
    case 'torch': return 0.78 + 0.32 * waver(t, seed);
    case 'candle': return 0.88 + 0.16 * waver(t * 1.4, seed);
    case 'pulse': return 0.75 + 0.25 * Math.sin((t / 2) * Math.PI * 2 + seed);
    case 'magic': return 0.8 + 0.2 * Math.sin(t * 1.3 + seed) * Math.sin(t * 0.7 + seed * 1.7);
    // Lava's slow, deep breathing.
    case 'smoulder': return 0.88 + 0.12 * (Math.sin(t * 0.9 + seed) * 0.6 + Math.sin(t * 1.7 + seed * 1.3) * 0.4);
    default: return 1;
  }
}

/** A number from an id, to keep two lights' flames out of step. */
export function seedOf(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return (Math.abs(hash) % 1000) / 100;
}
