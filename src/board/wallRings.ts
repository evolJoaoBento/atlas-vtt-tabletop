/**
 * The range rings and the beam handle of the light whose popover is open (Atlas's `LightRangeRings`, and the ring part of its
 * `LightInteraction`), on the 3D board's floor: the bright ring a solid line, the dim ring dashed (a source of magical darkness
 * has solid rings only), arcs between the two edges of a beam with the beam's edges and a handle beyond the dim arc that turns it,
 * an area light's rings its area grown by each range. Each ring has a handle that resizes it; dragging one writes the light's
 * emission as Atlas does, one undo step per drag, and Escape or a lost press puts the light back. The lines and handle places are
 * pure (`ringLines`, `ringHandles`); the board draws them as 3D marks, built when the light changes, never per frame.
 */
import type { StoreApi } from 'zustand';
import { readLight } from '../atlasPort/app/lighting/lightingObjects';
import { beamOf, directionTo, snapDirection } from '../atlasPort/app/lighting/lightBeam';
import { gameUnitsToWorld, unitScaleOf, worldToGameUnits, type UnitScale } from '../atlasPort/app/lighting/lightingUnits';
import { RANGE_FIELDS, dragRange, maxLightRange, type RangeField } from '../atlasPort/app/lighting/lightRanges';
import { grownOutline } from '../atlasPort/app/lighting/polygonClip';
import { levelObjects } from '../atlasPort/app/levels/levelObjects';
import { HANDLE_HIT_RADIUS, ringHandleCursor, ringHandlePoint, ringRadiusAt, rotationHandlePoint, type RingGeometry, type RingHandle } from '../atlasPort/app/pixi/lighting/lightRingGeometry';
import { pointerReach } from '../atlasPort/app/pixi/utils/pointerReach';
import { abandonHistoryTransaction, beginHistoryTransaction, endHistoryTransaction } from '../atlasPort/app/stores/history';

export interface Point { x: number; y: number }
type Light = NonNullable<ReturnType<typeof readLight>>;

/** Atlas's pixels in map pixels: its 3 px wall line is the 3D marks' strip, which is `cell * 0.09` wide. */
export const markScale = (cell: number): number => Math.max(0.5, cell * 0.03);

/** Atlas's dashes, in its own pixels. */
const DASH = 7;
const DASH_GAP = 6;
const MAX_DASHES = 240;
/** Points round a full circle. */
const CIRCLE_STEPS = 96;

/** What the board draws of the rings: lines (map pixels) and where the handles are. */
export interface RingMarks {
  lightId: string;
  /** How far the bright ring reaches, in map pixels, and where the light is. */
  bright: number;
  center: Point;
  /** `#rrggbb`: the light's colour. */
  color: string;
  solid: Point[][];
  dashed: Point[][];
  handles: { handle: RingHandle; at: Point; held: boolean; hovered: boolean }[];
}

/** The rings of `light` for `scale` (game units to map pixels). */
export function ringGeometry(light: Light, scale: UnitScale): RingGeometry {
  const cone = beamOf(light);
  return {
    center: { x: light.x, y: light.y },
    radius: { bright: gameUnitsToWorld(light.emission.bright, scale), dim: gameUnitsToWorld(light.emission.dim, scale) },
    ...(cone && { cone }),
    ...(light.area && { area: light.area }),
  };
}

/** Points along the arc of `radius` from `start` over `sweep` radians. */
export function arcPoints(center: Point, radius: number, start: number, sweep: number): Point[] {
  const steps = Math.max(2, Math.ceil((Math.abs(sweep) / (2 * Math.PI)) * CIRCLE_STEPS));
  const out: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = start + (sweep * i) / steps;
    out.push({ x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius });
  }
  return out;
}

/** The dim ring's dashes of a constant length (in Atlas's pixels) around a circle, or along a beam's arc, as many as fit. */
function dashedArc(center: Point, radius: number, cone: { facing: number; angle: number } | undefined, scale: number): Point[][] {
  const sweep = cone?.angle ?? 2 * Math.PI;
  const length = (sweep * radius) / scale;
  const count = Math.min(MAX_DASHES, Math.max(cone ? 2 : 8, Math.round(length / (DASH + DASH_GAP))));
  // Around a circle a gap follows every dash; on a beam's arc a dash ends at each edge.
  const unit = sweep / (count * DASH + (cone ? count - 1 : count) * DASH_GAP);
  const dash = unit * DASH;
  // Centred on the handle's axis, so a dash, not a gap, sits under the handle.
  const first = cone ? cone.facing - cone.angle / 2 : Math.PI / 2 - dash / 2;
  const out: Point[][] = [];
  for (let i = 0; i < count; i++) out.push(arcPoints(center, radius, first + i * unit * (DASH + DASH_GAP), dash));
  return out;
}

/** Dashes of `dash` map pixels every `period` along the closed path `ring`. */
export function dashAlong(ring: readonly Point[], dash: number, period: number): Point[][] {
  const out: Point[][] = [];
  let current: Point[] | null = null;
  let phase = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    let s = 0;
    while (s < length) {
      const inDash = phase < dash;
      const left = (inDash ? dash : period) - phase;
      const step = Math.min(left, length - s);
      const t0 = s / length;
      const t1 = (s + step) / length;
      if (inDash) {
        if (!current) { current = [{ x: a.x + (b.x - a.x) * t0, y: a.y + (b.y - a.y) * t0 }]; out.push(current); }
        current.push({ x: a.x + (b.x - a.x) * t1, y: a.y + (b.y - a.y) * t1 });
      } else current = null;
      s += step;
      phase += step;
      if (phase >= period - 1e-9) phase = 0;
    }
  }
  return out;
}

/**
 * The lines of the rings of a light (`ringScale`: map pixels to each of Atlas's pixels): solid ones and dashed ones. `outlines`
 * gives an area light's area grown by a radius.
 */
export function ringLines(light: Light, geometry: RingGeometry, ringScale: number, outlines: (radius: number) => Point[][] = () => []): { solid: Point[][]; dashed: Point[][] } {
  const solid: Point[][] = [];
  const dashed: Point[][] = [];
  const { center, radius, cone } = geometry;
  for (const field of RANGE_FIELDS) {
    if (radius[field] <= 0) continue;
    if (geometry.area) {
      for (const ring of outlines(radius[field])) {
        if (ring.length < 2) continue;
        if (field === 'bright') { solid.push([...ring, ring[0]!]); continue; }
        let length = 0;
        ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]!; length += Math.hypot(b.x - a.x, b.y - a.y); });
        const period = Math.max((DASH + DASH_GAP) * ringScale, length / MAX_DASHES);
        dashed.push(...dashAlong(ring, (period * DASH) / (DASH + DASH_GAP), period));
      }
    } else if (field === 'bright' || light.emission.darkness) {
      solid.push(cone ? arcPoints(center, radius[field], cone.facing - cone.angle / 2, cone.angle) : arcPoints(center, radius[field], 0, 2 * Math.PI));
    } else {
      dashed.push(...dashedArc(center, radius.dim, cone, ringScale));
    }
    // The beam's two edges and the stem of the handle that turns it belong to its outer arc.
    if (field === 'dim' && cone) {
      for (const side of [-1, 1]) {
        const angle = cone.facing + (side * cone.angle) / 2;
        solid.push([center, { x: center.x + Math.cos(angle) * radius.dim, y: center.y + Math.sin(angle) * radius.dim }]);
      }
      const turn = rotationHandlePoint(geometry, 1 / ringScale);
      if (turn) solid.push([{ x: center.x + Math.cos(cone.facing) * radius.dim, y: center.y + Math.sin(cone.facing) * radius.dim }, turn]);
    }
  }
  return { solid, dashed };
}

/** The handles the rings show, as map points: a range with no reach has none, a beam has the one that turns it. */
export function ringHandles(geometry: RingGeometry, ringScale: number): { handle: RingHandle; at: Point }[] {
  const out: { handle: RingHandle; at: Point }[] = RANGE_FIELDS.filter((field) => geometry.radius[field] > 0).map((field) => ({ handle: field, at: ringHandlePoint(geometry, field) }));
  const turn = rotationHandlePoint(geometry, 1 / ringScale);
  if (turn) out.push({ handle: 'rotation', at: turn });
  return out;
}

/** The handle nearest `client` within reach (`HANDLE_HIT_RADIUS` screen pixels, further for a finger), given where each stands on the screen. */
export function pickRingHandle(handles: readonly { handle: RingHandle; spot: Point | null }[], client: Point, reach = pointerReach(HANDLE_HIT_RADIUS)): RingHandle | null {
  let best = reach;
  let found: RingHandle | null = null;
  for (const { handle, spot } of handles) {
    if (!spot) continue;
    const distance = Math.hypot(spot.x - client.x, spot.y - client.y);
    if (distance <= best) { best = distance; found = handle; }
  }
  return found;
}

export interface RingsDeps {
  /** The tool's view of Atlas's store: its writes, its undo history. */
  store: StoreApi<Record<string, any>>;
  /** Game units to a grid square. */
  unitDistance(): number;
  changed(): void;
}

interface Gesture {
  id: string;
  handle: RingHandle;
  /** The light as it was, for Escape. */
  light: Light;
  /** The handle keeps its distance (or its angle) to the pointer, so it does not jump when taken off-centre. */
  offset: number;
}

export class BoardRings {
  private gesture: Gesture | null = null;
  private cached: { record: unknown; held: RingHandle | null; hovered: RingHandle | null; cell: number; unit: number; marks: RingMarks | null } | null = null;
  private outlines: { area: readonly Point[] | null; byRadius: Map<number, Point[][]> } = { area: null, byRadius: new Map() };

  /** The handle under the pointer: it lifts, as Atlas's does. */
  private hovered: RingHandle | null = null;

  constructor(private readonly deps: RingsDeps) {}

  /** A ring or the beam is being dragged. */
  get held(): boolean {
    return this.gesture !== null;
  }

  /** The light the drag is on. */
  get lightId(): string | null {
    return this.gesture?.id ?? null;
  }

  private unitScale(): UnitScale {
    return unitScaleOf({ unitDistance: this.deps.unitDistance() }, (this.deps.store.getState() as { grid?: { size: number } }).grid ?? null);
  }

  private cell(): number {
    const size = (this.deps.store.getState() as { grid?: { size: number } }).grid?.size;
    return size && size > 0 ? size : 70;
  }

  private read(id: string): Light | null {
    return readLight((levelObjects(this.deps.store.getState() as never) as { lights?: Record<string, unknown> }).lights?.[id]) ?? null;
  }

  /** An area grown by `radius`, kept while the area and the radius stay. */
  private grown(area: readonly Point[], radius: number): Point[][] {
    if (this.outlines.area !== area) this.outlines = { area, byRadius: new Map() };
    let rings = this.outlines.byRadius.get(radius);
    if (!rings) {
      rings = grownOutline(area, radius);
      if (this.outlines.byRadius.size > 4) this.outlines.byRadius.clear();
      this.outlines.byRadius.set(radius, rings);
    }
    return rings;
  }

  /** The rings of the light `id`, for the board to draw; the same marks while the light, the drag and the map are the same. Null: no such light. */
  marks(id: string): RingMarks | null {
    const record = (levelObjects(this.deps.store.getState() as never) as { lights?: Record<string, unknown> }).lights?.[id];
    const held = this.gesture?.id === id ? this.gesture.handle : null;
    const hovered = this.hovered;
    const cell = this.cell();
    const unit = this.deps.unitDistance();
    if (this.cached && this.cached.record === record && this.cached.held === held && this.cached.hovered === hovered && this.cached.cell === cell && this.cached.unit === unit && this.cached.marks?.lightId === id) return this.cached.marks;
    const light = this.read(id);
    let marks: RingMarks | null = null;
    if (light) {
      const geometry = ringGeometry(light, this.unitScale());
      const ringScale = markScale(cell);
      const { solid, dashed } = ringLines(light, geometry, ringScale, (radius) => (geometry.area ? this.grown(geometry.area, radius) : []));
      marks = { lightId: id, bright: geometry.radius.bright, center: geometry.center, color: light.emission.color, solid, dashed, handles: ringHandles(geometry, ringScale).map((h) => ({ ...h, held: h.handle === held, hovered: h.handle === hovered })) };
    }
    this.cached = { record, held, hovered, cell, unit, marks };
    return marks;
  }

  /** The handle of the light `id` at `client`, given the projection of map points to the screen. */
  pick(id: string, client: Point, project: (at: Point) => Point | null): RingHandle | null {
    const marks = this.marks(id);
    return marks ? pickRingHandle(marks.handles.map((h) => ({ handle: h.handle, spot: project(h.at) })), client) : null;
  }

  /** Lifts the handle under the pointer (null: none); true when that changed what the rings show. */
  setHovered(handle: RingHandle | null): boolean {
    if (this.hovered === handle) return false;
    this.hovered = handle;
    this.deps.changed();
    return true;
  }

  /** The cursor over a handle of the light `id`, Atlas's: a range handle moves along its edge, the beam's turns (`ringHandleCursor`). */
  cursor(id: string, handle: RingHandle): string {
    const light = this.read(id);
    return light ? ringHandleCursor(ringGeometry(light, this.unitScale()), handle) : 'pointer';
  }

  /** A press on a handle of the light `id`, with the floor under the pointer. One undo step opens, as Atlas's does. */
  press(id: string, handle: RingHandle, floor: Point): boolean {
    this.cancel();
    const light = this.read(id);
    if (!light) return false;
    const geometry = ringGeometry(light, this.unitScale());
    const offset = handle === 'rotation' ? (light.rotation ?? 0) - directionTo(light, floor) : ringRadiusAt(geometry, handle, floor) - geometry.radius[handle];
    beginHistoryTransaction(this.deps.store as never);
    this.gesture = { id, handle, light, offset };
    this.deps.changed();
    return true;
  }

  /** The pointer moved over the floor: the range or the beam follows. `free`: fine steps (Alt, or the tool's Snap off). */
  move(floor: Point, free: boolean): void {
    const gesture = this.gesture;
    if (!gesture) return;
    const light = this.read(gesture.id);
    if (!light) return;
    const state = this.deps.store.getState();
    if (gesture.handle === 'rotation') {
      const next = snapDirection(directionTo(light, floor) + gesture.offset, free);
      if (next !== (light.rotation ?? 0)) state.patchObject('lights', gesture.id, { rotation: next });
      return;
    }
    const scale = this.unitScale();
    const radius = Math.max(0, ringRadiusAt(ringGeometry(light, scale), gesture.handle, floor) - gesture.offset);
    const next = dragRange(light.emission, gesture.handle as RangeField, worldToGameUnits(radius, scale), free, maxLightRange(scale));
    if (next !== light.emission) state.patchObject('lights', gesture.id, { emission: next });
  }

  /** The button came up: what the drag changed is one undo step. */
  up(): void {
    if (!this.gesture) return;
    this.gesture = null;
    endHistoryTransaction(this.deps.store as never);
    this.deps.changed();
  }

  /** The press is lost, Escape, the popover left the light, or the tool goes: the light goes back and no step is left. */
  cancel(): void {
    const gesture = this.gesture;
    if (!gesture) return;
    this.gesture = null;
    if (this.read(gesture.id)) {
      const state = this.deps.store.getState();
      state.patchObject('lights', gesture.id, gesture.handle === 'rotation' ? { rotation: gesture.light.rotation } : { emission: gesture.light.emission });
    }
    abandonHistoryTransaction(this.deps.store as never);
    this.deps.changed();
  }
}
