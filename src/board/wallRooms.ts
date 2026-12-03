/**
 * Atlas's Wall tool, Rooms mode, on the 3D board: Atlas 0.21's `RoomEditor` press logic without its Pixi layer. Rooms are
 * carved out of the rock or filled back with a rectangle, corner by corner (points), a lasso or a brush, and a door is dragged
 * across an opening. Everything that decides what a stroke does is Atlas's own, copied: the stroke (`ShapeStroke`), the area it
 * covers (`strokePolygons`, `areaOf`), the walls it writes (`carvedWalls`, `filledWalls`), the door (`roomDoor`), the closing of
 * a polygon (`closesDraft`), the brush's steadying (`pulled`, `AxisLock`) and the sizes (`roomSizesOf`). A room is its walls and
 * nothing else: a stroke is one `editWalls` write, so one undo step. What the board adds is where the pointer lands (the floor
 * point it is handed) and the preview of the shape (`RoomsPreview`, drawn by the board on the floor).
 *
 * The bucket (Atlas's experimental `roomBucket`) is a brush stroke that pours on release instead of carving its trail
 * (`wallBucket.ts`), unless Alt turns it into its brush alone; the tool's view hands the shape over as `bucket` only where the
 * switch is on and the map's art can be read.
 */
import { strokePolygons } from '../atlasPort/app/lighting/exploredEdits';
import { roomDoor } from '../atlasPort/app/lighting/roomDoor';
import { areaOf, type RoomArea } from '../atlasPort/app/lighting/rooms';
import { carvedWalls, filledWalls } from '../atlasPort/app/lighting/wallCarving';
import { wallSpaces } from '../atlasPort/app/lighting/wallSpaces';
import { levelObjects } from '../atlasPort/app/levels/levelObjects';
import { closesDraft } from '../atlasPort/app/pixi/areas/areaGeometry';
import { wallEndReach } from '../atlasPort/app/pixi/lighting/wallEnds';
import { DEFAULT_CELL } from '../atlasPort/app/pixi/lighting/roomBucket';
import { roomSizesOf } from '../atlasPort/app/stores/roomsSlice';
import { AxisLock } from '../atlasPort/app/tools/axisLock';
import { pulled } from '../atlasPort/app/tools/stabilizer';
import { ShapeStroke } from '../atlasPort/app/tools/shapeStroke';
import { switchApplies } from '../atlasPort/app/types/toolSwitches';
import { wallList } from '../atlasPort/app/vision/wallList';
import type { Point, RoomsPreview } from './wallPick';
import { BoardBucket, type BucketHost, type BucketTrail } from './wallBucket';

/** Atlas's store as far as the Rooms mode reads and writes it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RoomsState = Record<string, any>;

/** What a press needs of the pointer event (Atlas's `RoomKeys`). */
export interface RoomKeys { alt: boolean; shift: boolean }

/** How far, in screen pixels, a door must be dragged to be one. */
export const DOOR_DRAG = 5;
/** Screen pixels a Shift-held brush stroke moves before it knows whether its line is level or upright. */
const AXIS_SLACK = 6;

export interface RoomsHost {
  /** The map's store as the tool sees it (the board's level and choices). */
  state(): RoomsState;
  /** Screen pixels per map pixel where the pointer is. */
  zoom(): number;
  /** What is under way changed: the preview is made again. */
  changed(): void;
  /** The bucket's side of the board (the picture it pours over, the notice, reduced motion); absent where the board has none. */
  bucket?: Omit<BucketHost, 'floor' | 'carve' | 'changed'> & { reduced(): boolean };
}

export class BoardRooms {
  private readonly stroke = new ShapeStroke();
  private readonly axisLock = new AxisLock();
  /** Corners of a polygon being placed. */
  private draft: Point[] = [];
  /** Where the pointer is on the map (snapped or steadied as the mode wants); null off the board. */
  private pointer: Point | null = null;
  /** Where a brush stroke's brush is (it trails the pointer on a rope with Stabilization). */
  private brush: Point | null = null;
  private lead: Point | null = null;
  /** Where a door being dragged starts, and whether it is a secret door (Alt). */
  private door: { from: Point; secret: boolean } | null = null;
  /** The stroke under way fills rock back in. */
  private filling = false;
  /** Alt was held at the last press or move: the bucket pours nothing, its brush alone does the opposite. */
  private altHeld = false;
  /** The bucket, made at the first pour. */
  private bucket: BoardBucket | null = null;

  constructor(private readonly host: RoomsHost) {}

  /** The shape chosen is the bucket and Alt does not hold it back: a stroke's release pours. */
  private get pours(): boolean {
    return this.host.state().roomTool.shape === 'bucket' && !this.altHeld && !!this.host.bucket;
  }

  /** A shape, a polygon's corners or a door is under way: the presses until it ends are the mode's own. */
  get busy(): boolean {
    return this.stroke.active || this.draft.length > 0 || this.door !== null;
  }

  /** A stroke or a door is held by the pointer (a polygon's corners are not: they wait for clicks). */
  get held(): boolean {
    return this.stroke.active || this.door !== null;
  }

  // ── The pointer ────────────────────────────────────────────────────────────

  pointerDown(point: Point, keys: RoomKeys): void {
    const state = this.host.state();
    const { roomTool } = state;
    const shape = shapeOf(roomTool);
    const at = this.snapped(point, keys.shift);
    if (roomTool.action === 'door') {
      this.door = { from: at, secret: keys.alt };
      this.pointer = at;
      this.host.changed();
      return;
    }
    this.filling = (roomTool.action === 'fill') !== keys.alt;
    this.altHeld = keys.alt;
    if (shape === 'polygon') {
      if (closesDraft(this.draft, point, this.host.zoom())) this.closeDraft();
      else this.draft.push(at);
    } else {
      // A bucket is dragged like a brush: it pours from every point of the path on release, and carves the brush's trail too.
      this.stroke.mode = shape === 'bucket' ? 'brush' : shape;
      this.stroke.brushRadius = roomSizesOf(state).brushSize;
      this.stroke.begin(at);
      this.brush = at;
      this.lead = null;
      this.axisLock.reset();
      if (this.stroke.mode === 'brush') this.pointer = at;
    }
    this.host.changed();
  }

  pointerMove(point: Point, keys: RoomKeys): void {
    const brushing = this.stroke.mode === 'brush' && this.stroke.active;
    if (this.stroke.active) this.altHeld = keys.alt;
    this.pointer = brushing ? this.follow(point, keys.shift) : this.snapped(point, keys.shift);
    this.takeAlt(keys.alt);
    if (this.stroke.active) this.stroke.extend(this.stroke.mode === 'rectangle' || brushing ? this.pointer : point);
    this.host.changed();
  }

  pointerUp(): void {
    if (this.door) {
      const { from, secret } = this.door;
      this.door = null;
      if (this.pointer && Math.hypot(this.pointer.x - from.x, this.pointer.y - from.y) * this.host.zoom() > DOOR_DRAG) this.placeDoor(from, this.pointer, secret);
      this.host.changed();
      return;
    }
    if (!this.stroke.active) return;
    const shape = this.stroke.finish();
    // The stroke ended where the brush trailed to; the brush goes back under the pointer.
    this.brush = null;
    this.lead = null;
    if (shape && this.pours && shape.type === 'brush') this.pour(shape);
    else if (shape) this.apply(areaOf(strokePolygons(shape)));
    this.host.changed();
  }

  /** The pointer left the board: its brush ring goes. */
  pointerLeft(): void {
    this.pointer = null;
    this.host.changed();
  }

  doubleClick(): void {
    this.closeDraft();
  }

  handleEnter(): boolean {
    if (this.draft.length === 0) return false;
    this.closeDraft();
    return true;
  }

  /** Escape drops the shape under way. */
  handleEscape(): boolean {
    if (!this.busy) return false;
    this.stop();
    return true;
  }

  stop(): void {
    // A pour still spreading is carved at once, and one not answered yet is dropped (Atlas's `RoomEditor.stop`).
    this.bucket?.settle();
    this.door = null;
    this.stroke.cancel();
    this.brush = null;
    this.lead = null;
    this.draft = [];
    this.host.changed();
  }

  /** The press is lost (a second finger, a touch the system took): a stroke or door under way goes, corners placed stay. */
  abort(): void {
    this.door = null;
    this.stroke.cancel();
    this.brush = null;
    this.lead = null;
    this.host.changed();
  }

  /** The mode's choices changed under a shape: it is dropped (Atlas's `RoomEditor` does the same). */
  choicesChanged(): void {
    if (this.busy) this.stop();
  }

  // ── What a stroke does ─────────────────────────────────────────────────────

  private closeDraft(): void {
    // The second click of a double click lands on the corner the first one placed.
    const corners = this.draft.filter((p, i) => i === 0 || p.x !== this.draft[i - 1]!.x || p.y !== this.draft[i - 1]!.y);
    this.draft = [];
    if (corners.length >= 3) this.apply(areaOf([corners]));
    this.host.changed();
  }

  /**
   * A closed door from `a` to `b`, in one write and one undo step (`roomDoor`): its ends reach a wall as close as a wall end
   * snaps, and never a quarter cell away.
   */
  private placeDoor(a: Point, b: Point, secret: boolean): void {
    const state = this.host.state();
    const reach = Math.min(wallEndReach(this.host.zoom()), (state.grid?.size ?? 70) / 4);
    const { remove, add } = roomDoor(a, b, wallList(wallsOf(state)), reach, secret ? 'secret-door' : 'door');
    state.editWalls(remove, add);
  }

  /** Pours the bucket along a finished stroke at the scene's sizes: carved or filled once the water has reached its walls, one edit. */
  private pour(trail: BucketTrail): void {
    const state = this.host.state();
    const options = { radius: roomSizesOf(state).bucketRadius, cell: state.grid?.size ?? DEFAULT_CELL, sensitivity: state.roomTool.bucketSensitivity };
    this.bucketOf().pour(trail, this.filling, options).catch((error: unknown) => console.error('[Tabletop] The bucket failed:', error));
  }

  private bucketOf(): BoardBucket {
    const side = this.host.bucket!;
    return this.bucket ??= new BoardBucket({
      ...side,
      floor: () => wallSpaces(wallsOf(this.host.state())),
      carve: (area, filling) => this.apply(area, filling),
      changed: () => this.host.changed(),
    }, side.reduced);
  }

  destroy(): void {
    this.bucket?.destroy();
    this.bucket = null;
  }

  /** Carves `area` or fills it in, as one edit of the level's walls and one undo step. */
  private apply(area: RoomArea, filling = this.filling): void {
    if (area.length === 0) return;
    const state = this.host.state();
    const walls = wallsOf(state);
    const chain = `room_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const { remove, add } = (filling ? filledWalls : carvedWalls)(area, wallList(walls), wallSpaces(walls), chain);
    if (remove.length === 0 && add.length === 0) return;
    state.editWalls(remove, add);
  }

  // ── Where the pointer lands ────────────────────────────────────────────────

  /** With Shift (Atlas's `roomSnap` switch), a corner or a door's end lands on the nearest crossing of a square grid. */
  snapped(point: Point, shift: boolean | undefined): Point {
    const state = this.host.state();
    const { grid, roomTool } = state;
    // The brush takes Shift for a straight stroke (`AxisLock`), never the grid.
    const freehand = roomTool.action !== 'door' && ['brush', 'bucket'].includes(shapeOf(roomTool));
    if (!switchApplies(state as never, 'roomSnap', shift) || freehand || !grid || grid.type !== 'square' || !(grid.size > 0)) return point;
    const snap = (v: number, offset: number): number => Math.round((v - offset) / grid.size) * grid.size + offset;
    return { x: snap(point.x, grid.offsetX), y: snap(point.y, grid.offsetY) };
  }

  /** Where the stroke's brush goes for a pointer at `point`: steadied on Stabilization's rope, on a level or upright line with Shift. */
  private follow(point: Point, straight: boolean): Point {
    const state = this.host.state();
    const rope = state.roomTool.stabilize ? 2 * roomSizesOf(state).brushSize : 0;
    const from = this.brush ?? point;
    const steadied = rope > 0 ? pulled(from, point, rope) : point;
    const next = this.axisLock.follow(steadied, straight, from, AXIS_SLACK / this.host.zoom());
    this.brush = next;
    this.lead = rope > 0 ? point : null;
    return next;
  }

  /** Alt held or not while nothing is under way: what the next stroke does. A stroke keeps what its press chose. */
  private takeAlt(alt: boolean): void {
    if (this.stroke.active || this.draft.length > 0) return;
    this.altHeld = alt;
    this.filling = (this.host.state().roomTool.action === 'fill') !== alt;
  }

  // ── What the board draws ───────────────────────────────────────────────────

  /** The door being dragged, for the board's door preview. */
  doorPreview(): { p1: Point; p2: Point; type: 'door' | 'secret-door' } | null {
    return this.door && this.pointer ? { p1: this.door.from, p2: this.pointer, type: this.door.secret ? 'secret-door' : 'door' } : null;
  }

  /** The shape under way and the brush under the pointer, null while there is nothing to show. */
  preview(): RoomsPreview | null {
    const state = this.host.state();
    const { roomTool } = state;
    const shape = shapeOf(roomTool);
    const door = roomTool.action === 'door';
    const out: RoomsPreview = { filling: this.filling, polygon: null, line: [], dots: [], trail: null, ring: null, lead: this.lead };
    let any = false;
    if (!door && this.pointer && (shape === 'brush' || shape === 'bucket')) {
      const pours = this.pours;
      const sizes = roomSizesOf(state);
      // The brush's ring, or the reach of the bucket about to be poured with the brush's ring inside it.
      out.ring = { at: this.pointer, radius: pours ? sizes.bucketRadius : this.stroke.active ? this.stroke.brushRadius : sizes.brushSize };
      if (pours) out.inner = sizes.brushSize;
      any = true;
    }
    const water = this.bucket?.water ?? null;
    if (water) { out.water = water; any = true; }
    if (!door && this.draft.length > 0) {
      out.dots = [...this.draft];
      out.line = this.pointer ? [...this.draft, this.pointer] : [...this.draft];
      if (out.line.length >= 3) out.polygon = out.line;
      any = true;
    }
    const covered = this.stroke.active ? this.stroke.shape() : null;
    if (this.stroke.active && this.stroke.mode === 'lasso') { out.line = [...this.stroke.outline()]; any = true; }
    if (covered?.type === 'rectangle') {
      const { x, y, width, height } = covered;
      out.polygon = [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];
      any = true;
    } else if (covered?.type === 'lasso') {
      out.polygon = covered.points;
      out.line = covered.points;
      any = true;
    } else if (covered?.type === 'brush') {
      out.trail = { points: covered.points, radius: covered.brushRadius };
      any = true;
    }
    return any ? out : null;
  }
}

/** The walls of the level the state shows, by id. */
const wallsOf = (state: RoomsState): Record<string, any> => (levelObjects(state as never) as { walls?: Record<string, any> }).walls ?? {};

/** The shape a stroke has (the tool's view makes the bucket a rectangle where the board cannot pour one). */
function shapeOf(roomTool: { shape: string }): 'rectangle' | 'polygon' | 'lasso' | 'brush' | 'bucket' {
  return roomTool.shape === 'polygon' || roomTool.shape === 'lasso' || roomTool.shape === 'brush' || roomTool.shape === 'bucket' ? roomTool.shape : 'rectangle';
}
