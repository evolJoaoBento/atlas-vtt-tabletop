/**
 * The lights of Atlas's Wall tool on the 3D board (Atlas's `LightInteraction`, without its Pixi markers and range rings): a press on a
 * light's bulb selects it (Atlas's `WallInteraction.selectLight`), a drag moves it on the floor as one undo step (Atlas's history
 * transaction, opened only once the drag starts), and a click that moved nothing opens its popover. Escape, a lost press or the tool
 * put away puts a dragged light back and leaves no step. A light that glows from an area (lava, acid) stays where its surface is.
 */
import type { StoreApi } from 'zustand';
import { readLight } from '../atlasPort/app/lighting/lightingObjects';
import { lightMovedTo } from '../atlasPort/app/lighting/lightArea';
import { levelObjects } from '../atlasPort/app/levels/levelObjects';
import { abandonHistoryTransaction, beginHistoryTransaction, endHistoryTransaction } from '../atlasPort/app/stores/history';

interface Point { x: number; y: number }

/** Screen pixels the pointer may move before a press on a bulb is a drag, not a click (Atlas's `LIGHT_DRAG_THRESHOLD`). */
export const LIGHT_DRAG_PX = 5;

/** Whether a pointer that moved from `from` to `to` (client pixels) has begun a drag. */
export function dragBegun(from: Point, to: Point, threshold = LIGHT_DRAG_PX): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) > threshold;
}

export interface LightsDeps {
  /** The tool's view of Atlas's store: its writes, its undo history. */
  store: StoreApi<Record<string, any>>;
  /** Selects the light (Atlas's wall interaction: with `add`, toggles it in the selection). */
  select(lightId: string, add: boolean): void;
  /** Opens the light's popover. */
  open(lightId: string): void;
  changed(): void;
}

interface Gesture {
  id: string;
  start: Point;
  /** Where the light lay, and where on the floor the pointer took hold of it. */
  origin: Point;
  grabbed: Point | null;
  light: NonNullable<ReturnType<typeof readLight>>;
  dragging: boolean;
  moved: boolean;
  /** A drag moves the light (the Wall, Move and Select tools); with another tool a press only opens its popover. */
  moves: boolean;
}

export class BoardLights {
  private gesture: Gesture | null = null;

  constructor(private readonly deps: LightsDeps) {}

  /** A light is being moved. */
  get dragging(): boolean {
    return this.gesture?.dragging === true;
  }

  /** A press on a light is held. */
  get held(): boolean {
    return this.gesture !== null;
  }

  /** The light `id`, as the tool's view holds it now. */
  private read(id: string): ReturnType<typeof readLight> {
    return readLight((levelObjects(this.deps.store.getState() as never) as { lights?: Record<string, unknown> }).lights?.[id]);
  }

  /** A press on the bulb of `id` at `client`, with the floor under the pointer (`floor`, null where it meets none). */
  press(id: string, client: Point, floor: Point | null, add: boolean, how: { select?: boolean; moves?: boolean } = {}): boolean {
    this.cancel();
    const light = this.read(id);
    if (!light) return false;
    if (how.select !== false) this.deps.select(id, add);
    this.gesture = { id, start: { x: client.x, y: client.y }, origin: { x: light.x, y: light.y }, grabbed: floor && { ...floor }, light, dragging: false, moved: false, moves: how.moves !== false };
    return true;
  }

  move(client: Point, floor: Point | null): void {
    const gesture = this.gesture;
    if (!gesture) return;
    if (!gesture.dragging) {
      if (!dragBegun(gesture.start, client)) return;
      gesture.moved = true;
      // An area light stays on its surface, and a press that cannot move anything opens nothing on release.
      if (gesture.light.area || !gesture.moves) return;
      gesture.dragging = true;
      beginHistoryTransaction(this.deps.store as never);
    }
    if (!floor || !gesture.grabbed) return;
    const state = this.deps.store.getState();
    state.patchObject('lights', gesture.id, lightMovedTo(gesture.light, gesture.origin.x + floor.x - gesture.grabbed.x, gesture.origin.y + floor.y - gesture.grabbed.y));
  }

  /** The button came up: a drag is one undo step, a click that moved nothing opens the popover. */
  up(): void {
    const gesture = this.gesture;
    if (!gesture) return;
    this.gesture = null;
    if (gesture.dragging) endHistoryTransaction(this.deps.store as never);
    else if (!gesture.moved) this.deps.open(gesture.id);
    this.deps.changed();
  }

  /** The press is lost, Escape, or the tool goes: a dragged light goes back and leaves no undo step. */
  cancel(): void {
    const gesture = this.gesture;
    if (!gesture) return;
    this.gesture = null;
    if (gesture.dragging) {
      if (this.read(gesture.id)) this.deps.store.getState().patchObject('lights', gesture.id, lightMovedTo(gesture.light, gesture.origin.x, gesture.origin.y));
      abandonHistoryTransaction(this.deps.store as never);
    }
    this.deps.changed();
  }
}
