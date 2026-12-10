/**
 * Drawings selected on the GM's 3D board, as Atlas's map selects them with its Move tool: a click on a drawing (a
 * stroke, a shape, a stamp) selects it, Shift adds it or takes it out, a click on nothing lets them go. A drag moves
 * them: on the ground over the ground, on a face along the face (up it too), in one undo step. A right-click opens
 * Atlas's menu of drawings (`annotationActions`: its look, order, hide, lock, group, duplicate, delete), and the bar under
 * a selection has Atlas's buttons for them (`drawSelectionBar.tsx`). Delete removes them.
 *
 * Everything is done with Atlas's own store actions on Atlas's store, through a view whose selection is the board's: the
 * board's selection is its own, so Atlas's map keeps its own.
 */
import type { StoreApi } from 'zustand';
import { annotationActions } from '../atlasPort/app/selection/annotationActionList';
import { primaryActions, type SelectionAction } from '../atlasPort/app/selection/selectionActions';
import { selectionMenuStyles } from '../atlasPort/app/packages/components/toolbar/selectionMenuStyles';
import { annotationList } from '../atlasPort/app/annotations/annotationList';
import { isLocked } from '../atlasPort/app/annotations/annotationLock';
import { levelObjects } from '../atlasPort/app/levels/levelObjects';
import { hasLevels } from '../atlasPort/app/levels/sceneLevels';
import { runHistoryTransaction } from '../atlasPort/app/stores/history';
import { collectMapObjects, translateMapObjects } from '../atlasPort/app/clipboard/mapObjectContent';
import { marqueeSelection, picksMore, selectMoreAfter } from '../atlasPort/app/annotations/selectMore';
import { handleAt, handlesOf, mapHandles, type HandleRef } from '../atlasPort/app/annotations/annotationHandles';
import { readDrawing } from '../atlasPort/app/annotations/annotationList';
import { withPointAdded, withPointRemoved } from '../atlasPort/app/annotations/linePoints';
import { DoubleClick } from '../atlasPort/app/pixi/annotations/DoubleClick';
import { placesFreely, switchApplies } from '../atlasPort/app/types/toolSwitches';
import { stampDragOffset, type StampGrid } from './stampSnap';
import type { MenuEntry } from './atlasMenu';
import { menuOf } from './atlasMenuRows';
import type { AnnotationPlace } from '../atlasPort/app/annotations/annotationTypes';
import { alongOf, frameOfExtra, readDrawExtra, toFrame, type Point, type Point3, type WallFrame } from './drawSurface';
import {
  fromPlane, gripAt, hoverOf, liftWithin, lowestOf, planarOf, reshapedRecords, reshapeBy, reshapingOf, surfaceOf, toPlane,
  type HandlesView, type InkHover, type Placed, type Reshape, type Reshaping, type Surface,
} from './drawHandles';
import type { AtlasDrawState } from './drawTool';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Annotation = Record<string, any> & { id: string };
type Listener = (state: AtlasDrawState, previous: AtlasDrawState) => void;
/** A handle that stands on the frame or a line's points: what a drag of it reshapes. */
export type GripRef = Exclude<HandleRef, { kind: 'body' | 'edge' }>;
/** A piece of the one selected line: where a click adds a point. */
export type EdgeRef = Extract<HandleRef, { kind: 'edge' }>;

/** What the selection asks of the board. */
export interface DrawSelectionBoard {
  /** The drawing under the pointer (a stroke, a shape or a stamp) and the height there; null over none, or one hidden. */
  inkAt(clientX: number, clientY: number): { id: string; h: number } | null;
  /** Shows these drawings as selected (none: shows none). */
  showInkSelection(ids: readonly string[]): void;
  /** Where the pointer's ray meets the level plane `h` above the floor. */
  levelHit(clientX: number, clientY: number, h: number): Point | null;
  /** Where the pointer's ray meets the upright plane of `frame`. */
  faceHit(clientX: number, clientY: number, frame: WallFrame): Point3 | null;
  /** Shows drawings moved by these offsets (map pixels, `h` up), ahead of the write; null: as they lie. */
  previewInkShift(offsets: Readonly<Record<string, Point3>> | null): void;
  /** Shows drawings as these records (by id: reshaped by a handle), ahead of the write; null: as they lie. */
  previewInkRecords(records: Readonly<Record<string, Record<string, unknown>>> | null): void;
  /** How high the ground stands at a place of the map (a raised shape under it), map pixels. */
  groundAt(x: number, y: number): number;
  /** Screen pixels to a map pixel at `at`. */
  zoomAt(at: Point3): number;
  /** Whether door `id` stands shut: paint on its leaf has handles only then. */
  doorIsShut(door: string): boolean;
  /** Shows the selection's handles (null: none). */
  showInkHandles(view: HandlesView | null): void;
  /** Shows Atlas's quiet outline of the drawing the pointer is over (null: none). */
  showInkHover(hover: InkHover | null): void;
}

export interface DrawSelectionDeps {
  /** The store of the Atlas view that holds the board's map; null while none does. */
  store(): StoreApi<AtlasDrawState> | null;
  board(): DrawSelectionBoard | null;
  /** The level the board shows (null: the scene has none). */
  level(): string | null;
  /** The selection changed: the board's bar follows. */
  changed(): void;
}

/** How a drag moves the selection: over the level plane at `h`, or along a face (up it too). */
type DragPlane = { kind: 'level'; h: number; last: Point } | { kind: 'face'; frame: WallFrame; last: Point };

/**
 * The board's extra of `record` once its points are `points` and it is lifted by `up` (`moves` has kept it above the floor, so the
 * drawing keeps its shape; `max` guards rounding): the places along a face follow the points, and an extra Atlas's eraser left stale is
 * written whole again. Null for a drawing without one.
 */
function movedExtra(record: Record<string, any>, points: readonly Point[], up: number): Record<string, unknown> | null {
  const extra = readDrawExtra(record);
  if (!extra) return null;
  return {
    heights: up !== 0 ? extra.heights.map((h) => Math.max(0, h + up)) : extra.heights,
    ...(extra.holes && { holes: up !== 0 ? extra.holes.map((ring) => ring.map((h) => Math.max(0, h + up))) : extra.holes }),
    ...(!extra.top && { along: points.map((point) => alongOf(point, extra.normal)) }),
  };
}

export class BoardDrawSelection {
  private selected: string[] = [];
  /** Atlas's Select more: a press adds a drawing to the selection or takes it out, as Shift does, and a box adds what it takes. */
  private more = false;
  private readonly listeners = new Set<Listener>();
  /** The store view Atlas's actions are handed: Atlas's map, with the board's selection and level. */
  readonly view: StoreApi<AtlasDrawState>;
  /** A drag under way: how far it has gone (over the map, and up the face it is along), shown and written when let go. */
  private drag: {
    plane: DragPlane; moved: boolean; dx: number; dy: number; up: number; copy: boolean;
    /** The pointer's own travel over the map, which a lone stamp's `dx`, `dy` follow by cells. */
    rawX: number; rawY: number;
    /** A lone stamp on the ground (Atlas's `AnnotationGestures.move`): its centre and footprint; it snaps to a cell and Alt frees it, no copy. */
    stamp: { from: Point; footprint: number } | null;
  } | null = null;
  private stopWatching: (() => void) | null = null;

  constructor(private readonly deps: DrawSelectionDeps) {
    let shown: AtlasDrawState | null = null;
    const state = (): AtlasDrawState => {
      const real = deps.store()?.getState() ?? {};
      const level = deps.level();
      return {
        ...real,
        ...(level !== null && hasLevels(real.levels) ? { viewedLevel: level } : {}),
        activeTool: 'move',
        selectedIds: [...this.selected],
        selectMore: this.more,
      } as AtlasDrawState;
    };
    const view = (): AtlasDrawState => (shown ??= state());
    this.view = {
      getState: view,
      getInitialState: view,
      setState: (partial: unknown, replace?: unknown) => {
        // A write of the selection is the board's; the rest goes to Atlas's store.
        if (partial && typeof partial === 'object' && 'selectedIds' in (partial as object)) {
          const { selectedIds, ...rest } = partial as { selectedIds: string[] };
          this.set(selectedIds ?? []);
          if (Object.keys(rest).length > 0) deps.store()?.setState(rest as never, replace as never);
          return;
        }
        deps.store()?.setState(partial as never, replace as never);
      },
      subscribe: (listener: Listener) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
      },
    } as unknown as StoreApi<AtlasDrawState>;
    // Atlas's undo history is the real store's: a pick of several writes is one step there.
    Object.defineProperty(this.view, 'temporal', { get: () => (deps.store() as { temporal?: unknown } | null)?.temporal });
    this.forget = () => { shown = null; };
  }

  private readonly forget: () => void;

  /** The drawings selected now, by id. */
  get ids(): readonly string[] {
    return this.selected;
  }

  /** Watches Atlas's store while the board shows a map: a drawing gone leaves the selection, a change shows. */
  attach(): void {
    this.stopWatching?.();
    this.stopWatching = this.deps.store()?.subscribe(() => this.storeChanged()) ?? null;
  }

  private storeChanged(): void {
    const previous = this.view.getState();
    this.forget();
    const drawings = (levelObjects(this.view.getState() as never) as { drawings: Record<string, unknown> }).drawings ?? {};
    const kept = this.selected.filter((id) => Object.hasOwn(drawings, id));
    if (kept.length !== this.selected.length) { this.set(kept); return; }
    this.deps.board()?.showInkSelection(this.selected);
    if (!this.grip) this.showHandles();
    this.showHover();
    const next = this.view.getState();
    for (const listener of [...this.listeners]) listener(next, previous);
    this.deps.changed();
  }

  private set(ids: readonly string[]): void {
    if (!this.stopWatching) this.attach();
    const previous = this.view.getState();
    const had = this.selected.length;
    this.selected = [...new Set(ids)];
    // Select more switches itself off when the selection is cleared, as Atlas's does.
    this.more = selectMoreAfter(this.more, { tool: 'move', had, has: this.selected.length });
    this.forget();
    this.deps.board()?.showInkSelection(this.selected);
    this.showHandles();
    this.showHover();
    const next = this.view.getState();
    for (const listener of [...this.listeners]) listener(next, previous);
    this.deps.changed();
  }

  /** Whether Select more is on. */
  get selectMore(): boolean {
    return this.more;
  }

  /** Turns Select more on or off (the bar's switch). */
  setSelectMore(on: boolean): void {
    if (on === this.more) return;
    const previous = this.view.getState();
    this.more = on;
    this.forget();
    const next = this.view.getState();
    for (const listener of [...this.listeners]) listener(next, previous);
    this.deps.changed();
  }

  /** A box took these drawings: they join the selection (a box adds, as Select more does). */
  addAll(ids: readonly string[]): void {
    if (ids.length === 0) return;
    this.set(marqueeSelection(this.selected, ids, true, false));
  }

  /** A click on drawing `id`: it alone is selected, or (`toggle`, Shift) it joins the selection or leaves it. */
  click(id: string, toggle: boolean): void {
    // Shift or the Select more switch: it joins the selection or leaves it.
    if (!picksMore({ selectMore: this.more }, { shiftKey: toggle })) { this.set([id]); return; }
    this.set(this.selected.includes(id) ? this.selected.filter((one) => one !== id) : [...this.selected, id]);
  }

  /** Lets every drawing go. */
  clear(): void {
    if (this.selected.length > 0) this.set([]);
  }

  /** The selected drawings, as Atlas's actions take them. */
  private annotations(): Annotation[] {
    const list = annotationList(levelObjects(this.view.getState() as never) as never) as unknown as Annotation[];
    return list.filter((annotation) => this.selected.includes(annotation.id));
  }

  /** What can be done with the selection: Atlas's actions for drawings, with its rows of their look. */
  actions(): SelectionAction[] {
    const selected = this.annotations();
    if (selected.length === 0) return [];
    const store = this.view;
    return annotationActions(selected as never, selected.length === 1 ? selected[0] as never : null, store.getState() as never, () => undefined, selectionMenuStyles(selected as never, store as never), {});
  }

  /** The bar's buttons: the actions Atlas puts on the bar above a selection. */
  primary(): ReturnType<typeof primaryActions> {
    return primaryActions(this.actions());
  }

  /** Atlas's menu of drawings, for drawing `id` (selected first where it was not), as the board's menu rows. */
  menu(id?: string): MenuEntry[] {
    if (id && !this.selected.includes(id)) this.set([id]);
    return menuOf(this.actions());
  }

  /** Atlas's Delete: the selected drawings leave the map, one undo step. False with none selected. */
  remove(): boolean {
    const ids = this.annotations().filter((annotation) => !isLocked(annotation as never)).map(({ id }) => id);
    if (this.selected.length === 0) return false;
    this.set([]);
    if (ids.length > 0) this.deps.store()?.getState().removeObjects?.(ids);
    return true;
  }

  // ── Moving ─────────────────────────────────────────────────────────────────

  /**
   * A drag of drawing `id` begins at the pointer (it is selected first where it was not): the selection moves over what
   * that drawing lies on, the ground (or a wall's top) or its face.
   */
  beginDrag(id: string, clientX: number, clientY: number, pressedAt: number | null = null): boolean {
    if (!this.selected.includes(id)) this.set([id]);
    const board = this.deps.board();
    const record = this.record(id);
    if (!board || !record) return false;
    // Locked drawings stay: a drag over them is the camera's.
    if (this.annotations().every((annotation) => isLocked(annotation as never))) return false;
    const extra = readDrawExtra(record);
    const frame = extra && !extra.top ? frameOfExtra(record.points, extra) : null;
    let plane: DragPlane | null = null;
    if (frame) {
      const at = board.faceHit(clientX, clientY, frame);
      if (at) plane = { kind: 'face', frame, last: toFrame(frame, at) };
    } else {
      // Over the level the drawing was pressed at (a raised shape's top, a wall's top), so it stays under the pointer.
      const h = pressedAt ?? (extra?.top ? extra.heights[0] ?? 0 : 0);
      const at = board.levelHit(clientX, clientY, h);
      if (at) plane = { kind: 'level', h, last: at };
    }
    if (!plane || !this.deps.store()) return false;
    this.drag = { plane, moved: false, dx: 0, dy: 0, up: 0, copy: false, rawX: 0, rawY: 0, stamp: this.loneStamp(record, plane) };
    return true;
  }

  /**
   * Atlas moves one stamp by itself to a cell (with Alt it is only freed from the grid, never copied); with others, it keeps its
   * place among them. Here only a stamp on the ground does: on a wall's face or top it follows the pointer, the grid being the ground's.
   */
  private loneStamp(record: Record<string, any>, plane: DragPlane): { from: Point; footprint: number } | null {
    if (this.selected.length !== 1 || plane.kind !== 'level' || readDrawExtra(record)) return null;
    const [only] = this.annotations() as Array<Annotation & { shape?: string; width?: number; points?: Point[] }>;
    const from = only?.points?.[0];
    if (!only || only.shape !== 'stamp' || !from || typeof only.width !== 'number' || isLocked(only as never)) return null;
    return { from: { x: from.x, y: from.y }, footprint: only.width };
  }

  /** The grid a stamp snaps to: Atlas's, where its Snap is on (`snapToGrid`) and the map has one. */
  private stampGrid(): StampGrid {
    const grid = this.view.getState().grid;
    if (!grid || grid.enabled === false || grid.snapToGrid === false || !(grid.size > 0)) return null;
    return { type: grid.type, size: grid.size, offsetX: grid.offsetX ?? 0, offsetY: grid.offsetY ?? 0 };
  }

  /** The pointer moved in a drag: the selection follows it (with Alt held at the last step, the release leaves copies there, as Atlas's). */
  dragTo(clientX: number, clientY: number, alt = false): void {
    const drag = this.drag;
    const board = this.deps.board();
    if (!drag || !board) return;
    // A lone stamp is freed by Alt, not copied.
    drag.copy = alt && !drag.stamp;
    const plane = drag.plane;
    let dx = 0, dy = 0, along = 0, up = 0;
    if (plane.kind === 'face') {
      const at = board.faceHit(clientX, clientY, plane.frame);
      if (!at) return;
      const now = toFrame(plane.frame, at);
      along = now.x - plane.last.x;
      up = -(now.y - plane.last.y);
      plane.last = now;
      dx = plane.frame.along.x * along;
      dy = plane.frame.along.y * along;
    } else {
      const at = board.levelHit(clientX, clientY, plane.h);
      if (!at) return;
      dx = at.x - plane.last.x;
      dy = at.y - plane.last.y;
      plane.last = at;
    }
    if (dx === 0 && dy === 0 && up === 0) return;
    drag.moved = true;
    drag.rawX += dx;
    drag.rawY += dy;
    drag.up += up;
    if (drag.stamp) {
      const offset = stampDragOffset(this.stampGrid(), drag.stamp.from, drag.stamp.footprint, { x: drag.rawX, y: drag.rawY }, placesFreely(this.view.getState() as never, 'selectSnap', alt));
      drag.dx = offset.x;
      drag.dy = offset.y;
    } else {
      drag.dx += dx;
      drag.dy += dy;
    }
    // Shown at once by moving what the board draws; Atlas's records are written once, when let go (one undo step, and
    // no re-reading of the map at each move).
    const face = plane.kind === 'face' ? { frame: plane.frame, up: drag.up } : null;
    const offsets: Record<string, Point3> = {};
    for (const [id, lift] of Object.entries(this.moves(face))) offsets[id] = { x: drag.dx, y: drag.dy, h: lift };
    board.previewInkShift(offsets);
  }

  /** The drag let go: the selection is written where it was shown. */
  endDrag(): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    const store = this.deps.store();
    const copied: string[] = [];
    if (store && (drag.dx !== 0 || drag.dy !== 0 || drag.up !== 0)) {
      const face = drag.plane.kind === 'face' ? { frame: drag.plane.frame, up: drag.up } : null;
      // Alt: the drawings stay where they were and their copies lie where they were let go, in one undo step.
      if (drag.copy) runHistoryTransaction(store as never, () => { copied.push(...this.copyMoved(drag.dx, drag.dy, face)); });
      else runHistoryTransaction(store as never, () => this.shift(drag.dx, drag.dy, face));
    }
    this.deps.board()?.previewInkShift(null);
    // The copies are what is selected now, as after Atlas's own duplicate.
    if (copied.length > 0) this.set(copied);
  }

  /** The drag was lost: the selection stays where it lay. */
  cancelDrag(): void {
    if (!this.drag) return;
    this.drag = null;
    this.deps.board()?.previewInkShift(null);
  }

  /**
   * The selected drawings a move takes (the locked ones stay), each with how far it goes up: with `face`, those painted
   * on that face go up it by `up`; every other moves over the map alone.
   */
  private moves(face: { frame: WallFrame; up: number } | null): Record<string, number> {
    const out: Record<string, number> = {};
    for (const annotation of this.annotations()) {
      if (isLocked(annotation as never)) continue;
      const record = this.record(annotation.id);
      if (!record) continue;
      const extra = readDrawExtra(record);
      // Up the face, but never below the floor: the whole drawing stops where its lowest point meets it.
      out[annotation.id] = face && face.up !== 0 && extra && !extra.top && Math.abs(extra.normal.x * face.frame.normal.x + extra.normal.y * face.frame.normal.y) > 0.995 ? liftWithin(lowestOf(extra), face.up) : 0;
    }
    return out;
  }

  get dragging(): boolean {
    return this.drag !== null;
  }

  /**
   * Moves the selected drawings (`dx`, `dy` on the map): with `face`, those painted on that face go up it by `up` too,
   * and every other moves over the map alone. Atlas's own write of the points; the heights beside them.
   */
  private shift(dx: number, dy: number, face: { frame: WallFrame; up: number } | null): void {
    const store = this.deps.store();
    if (!store) return;
    const places: Record<string, { points: Point[] }> = {};
    const extras: Record<string, Record<string, unknown>> = {};
    for (const [id, up] of Object.entries(this.moves(face))) {
      const record = this.record(id)!;
      const points = record.points.map((point: Point) => ({ x: point.x + dx, y: point.y + dy }));
      places[id] = { points };
      const extra = movedExtra(record, points, up);
      if (extra) extras[id] = extra;
    }
    if (Object.keys(places).length === 0) return;
    store.getState().placeAnnotations?.(places);
    if (Object.keys(extras).length > 0) {
      store.setState((state: AtlasDrawState) => {
        const drawings = { ...(state.objects?.drawings ?? {}) };
        for (const [id, extra] of Object.entries(extras)) {
          const drawing = drawings[id];
          if (drawing?.tabletop) drawings[id] = { ...drawing, tabletop: { ...drawing.tabletop, ...extra } };
        }
        return { objects: { ...state.objects, drawings } };
      });
    }
  }

  /**
   * Leaves copies of the selected drawings moved as a drag moved them (Atlas's `copyAnnotationsMoved`: its own collect, translate and
   * insert, one undo step), with the board's extra moved the way `shift` moves it; returns the copies' ids. The originals stay.
   */
  private copyMoved(dx: number, dy: number, face: { frame: WallFrame; up: number } | null): string[] {
    const store = this.deps.store();
    const insert = store?.getState().insertMapObjects as ((content: unknown) => string[]) | undefined;
    if (!store || !insert) return [];
    const ups = this.moves(face);
    const ids = Object.keys(ups).filter((id) => this.record(id));
    if (ids.length === 0) return [];
    const content = translateMapObjects(collectMapObjects({ tokens: {}, pins: {}, texts: {}, ...(levelObjects(this.view.getState() as never) as object) } as never, ids), { x: dx, y: dy }) as { drawings: Record<string, any>[] };
    content.drawings.forEach((drawing, index) => {
      const extra = drawing.tabletop ? movedExtra(drawing, drawing.points, ups[ids[index]!] ?? 0) : null;
      if (extra) drawing.tabletop = { ...drawing.tabletop, ...extra };
    });
    const made = insert(content);
    // Atlas puts them on the level its view shows; the board's level is the one they were drawn on.
    const level = this.deps.level();
    if (level !== null && hasLevels(store.getState().levels) && made.length > 0) {
      store.setState((state: AtlasDrawState) => {
        const drawings = { ...(state.objects?.drawings ?? {}) };
        for (const id of made) if (drawings[id] && drawings[id].level !== level) drawings[id] = { ...drawings[id], level };
        return { objects: { ...state.objects, drawings } };
      });
    }
    return made.filter((id) => store.getState().objects?.drawings?.[id]);
  }

  // ── Handles ────────────────────────────────────────────────────────────────

  /** A handle's drag under way: the handle, the selection's handles when it began, where it was taken, and what it last showed. */
  private grip: { ref: GripRef; reshaping: Reshaping; grabbed: Point; shown: { records: Record<string, Placed> } | null } | null = null;
  /** The handle the pointer is over or holds: it is drawn lit. */
  private hot: HandleRef | null = null;
  private reshapeCache: { drawings: unknown; selected: readonly string[]; value: Reshaping | null } | null = null;

  /** The selection's handles; null where it has none (nothing selected, drawings on different surfaces, all of it locked). */
  private reshaping(): Reshaping | null {
    const board = this.deps.board();
    const drawings = this.deps.store()?.getState().objects?.drawings;
    const cache = this.reshapeCache;
    let value: Reshaping | null = null;
    if (cache && cache.drawings === drawings && cache.selected === this.selected) value = cache.value;
    else {
      if (board && this.selected.length > 0) {
        const entries = this.selected.flatMap((id) => { const record = this.record(id); return record && !isLocked(record as never) ? [{ id, record }] : []; });
        value = reshapingOf(entries, surfaceOf(entries, (at) => board.groundAt(at.x, at.y), (door) => board.doorIsShut(door)));
      }
      this.reshapeCache = { drawings, selected: this.selected, value };
    }
    // Paint on a door's leaf: handles only while the leaf stands shut, which is not what the cache is keyed by.
    return value && board && value.doors.some((door) => !board.doorIsShut(door)) ? null : value;
  }

  // ── The quiet outline of what the pointer is over ──────────────────────────

  /** The drawing the pointer is over and a press would take (not one already selected, which has its own frame). */
  private hovered: string | null = null;
  private shownHover: InkHover | null = null;

  /** The pointer is over drawing `id` (null: over none): Atlas's quiet outline of it, except for what is selected. */
  hoverInk(id: string | null): void {
    this.hovered = id;
    this.showHover();
  }

  /** The drawing whose outline shows now, if any. */
  get hoveredId(): string | null {
    return this.hovered;
  }

  private showHover(): void {
    const board = this.deps.board();
    if (!board) return;
    let hover: InkHover | null = null;
    const id = this.hovered;
    const record = id && !this.selected.includes(id) ? this.record(id) : null;
    if (id && record) {
      const entry = { id, record };
      const surface = surfaceOf([entry], (at) => board.groundAt(at.x, at.y), (door) => board.doorIsShut(door));
      hover = surface ? hoverOf(entry, surface) : null;
    }
    // The same drawing at the same place shows no new outline: nothing is told to the board.
    if (hover === null && this.shownHover === null) return;
    this.shownHover = hover;
    board.showInkHover(hover);
  }

  /** Tells the board what handles to show now. */
  private showHandles(): void {
    const reshaping = this.reshaping();
    this.deps.board()?.showInkHandles(reshaping ? { surface: reshaping.surface, handles: reshaping.handles, hot: this.hot, doors: reshaping.doors } : null);
  }

  /** Where the pointer lies in `surface`'s plane. */
  private planePoint(surface: Surface, clientX: number, clientY: number): Point | null {
    const board = this.deps.board();
    if (!board) return null;
    if (surface.kind === 'face') {
      const at = board.faceHit(clientX, clientY, surface.frame);
      return at ? toPlane(surface, at) : null;
    }
    return board.levelHit(clientX, clientY, surface.h);
  }

  /** The handle of the selection under the pointer (a corner, a side, the turn disc, a line's point); null over none. */
  gripUnder(clientX: number, clientY: number): GripRef | null {
    const reshaping = this.reshaping();
    const board = this.deps.board();
    if (!reshaping || !board) return null;
    const at = this.planePoint(reshaping.surface, clientX, clientY);
    if (!at) return null;
    return gripAt(reshaping, at, board.zoomAt(fromPlane(reshaping.surface, reshaping.handles.frame.centre)));
  }

  /** The pointer moved with no button down: the handle under it is lit; returns it. */
  hover(clientX: number, clientY: number): GripRef | null {
    const ref = this.gripUnder(clientX, clientY);
    if (JSON.stringify(ref) !== JSON.stringify(this.hot)) { this.hot = ref; this.showHandles(); }
    return ref;
  }

  /** The pointer left the board: no handle is lit. */
  unhover(): void {
    if (this.hot === null || this.grip) return;
    this.hot = null;
    this.showHandles();
  }

  /** Counts the presses on a line's points: a second one in a row removes the point (Atlas's double click). */
  private readonly doubleClicks = new DoubleClick();

  /** The piece of the selected line under the pointer, where a click adds a point; null where the selection is not one line or the pointer is not on its edge. */
  edgeUnder(clientX: number, clientY: number): EdgeRef | null {
    const reshaping = this.reshaping();
    const board = this.deps.board();
    if (!reshaping?.handles.line || !board) return null;
    const at = this.planePoint(reshaping.surface, clientX, clientY);
    if (!at) return null;
    const ref = handleAt(reshaping.handles, at, board.zoomAt(fromPlane(reshaping.surface, reshaping.handles.frame.centre)));
    return ref?.kind === 'edge' ? ref : null;
  }

  /** The line a click on its edge adds a point to: one undo step. */
  addPoint(edge: EdgeRef): boolean {
    const line = this.reshaping()?.handles.line;
    const place = line ? withPointAdded(line, edge.after, edge.at) : null;
    return line && place ? this.writeLine(line.id, place) : false;
  }

  /** Removes point `index` of the selected line where it has one to spare: one undo step. */
  removePoint(index: number): boolean {
    const line = this.reshaping()?.handles.line;
    const place = line ? withPointRemoved(line, index) : null;
    if (!line || !place) return false;
    this.hot = null;
    return this.writeLine(line.id, place);
  }

  /** Delete on a line's point under the pointer removes the point, as in Atlas; whether one went (else the key deletes the selection). */
  removeHotPoint(): boolean {
    return this.hot?.kind === 'point' && this.removePoint(this.hot.index);
  }

  /** Writes `place` (in the plane) on line `id`: heights and the places along a wall follow its points. */
  private writeLine(id: string, place: AnnotationPlace): boolean {
    const reshaping = this.reshaping();
    const store = this.deps.store();
    if (!reshaping || !store) return false;
    const records = reshapedRecords(reshaping, { place, id });
    if (!records) return false;
    runHistoryTransaction(store as never, () => this.writePlaced(records));
    return true;
  }

  /**
   * A press on the grip `ref`: false where it begins a drag as `beginGrip`; true where it was the second press on a line's point,
   * which removes the point there (the drag then is none).
   */
  removedByDoubleClick(ref: GripRef, clientX: number, clientY: number): boolean {
    return ref.kind === 'point' && this.doubleClicks.pressed(`point:${ref.index}`, { x: clientX, y: clientY }) && this.removePoint(ref.index);
  }

  /** A press on handle `ref` begins a drag of it, in one undo step when let go. */
  beginGrip(ref: GripRef, clientX: number, clientY: number): boolean {
    const reshaping = this.reshaping();
    if (!reshaping || !this.deps.store()) return false;
    const grabbed = this.planePoint(reshaping.surface, clientX, clientY);
    if (!grabbed) return false;
    this.grip = { ref, reshaping, grabbed, shown: null };
    this.hot = ref;
    this.showHandles();
    return true;
  }

  /** Whether a gesture with `held` (Shift) down constrains: Atlas's Constrain switch (`drawConstrain`), turned around while Shift is held. */
  constrains(held: boolean): boolean {
    return switchApplies(this.view.getState() as never, 'drawConstrain', held);
  }

  /** The pointer moved in a handle's drag: the drawings and the frame follow it (the Constrain switch, or Shift: in proportion, or in steps of a turn). */
  dragGrip(clientX: number, clientY: number, shift: boolean): void {
    const grip = this.grip;
    const board = this.deps.board();
    if (!grip || !board) return;
    const at = this.planePoint(grip.reshaping.surface, clientX, clientY);
    if (!at) return;
    const reshape = reshapeBy(grip.reshaping, grip.ref, grip.grabbed, at, this.constrains(shift));
    if (!reshape) return;
    // Paint on a face does not go below the floor: past it the drawings stay where they last were shown.
    const records = reshapedRecords(grip.reshaping, reshape);
    if (!records) return;
    grip.shown = { records };
    board.previewInkRecords(Object.fromEntries(Object.entries(records).map(([id, placed]) => [id, placed.record])));
    let handles = grip.reshaping.handles;
    if (reshape.transform) handles = mapHandles(handles, reshape.transform);
    else {
      const line = grip.reshaping.handles.line;
      const record = line ? this.record(line.id) : null;
      const read = line && record ? readDrawing(line.id, { ...planarOf(record, grip.reshaping.surface), ...reshape.place }) : null;
      if (read) handles = handlesOf([read]) ?? handles;
    }
    board.showInkHandles({ surface: grip.reshaping.surface, handles, hot: grip.ref, doors: grip.reshaping.doors });
  }

  /** The handle let go: what it showed is written, in one undo step. */
  endGrip(): void {
    const grip = this.grip;
    if (!grip) return;
    this.grip = null;
    const store = this.deps.store();
    if (store && grip.shown) runHistoryTransaction(store as never, () => this.writePlaced(grip.shown!.records));
    this.deps.board()?.previewInkRecords(null);
    this.hot = null;
    this.showHandles();
  }

  /** The drag was lost: the drawings stay where they lay. */
  cancelGrip(): void {
    if (!this.grip) return;
    this.grip = null;
    this.deps.board()?.previewInkRecords(null);
    this.hot = null;
    this.showHandles();
  }

  get gripping(): boolean {
    return this.grip !== null;
  }

  /** Writes drawings placed by a handle: Atlas's own write of their geometry, and the board's extra beside it. */
  private writePlaced(records: Readonly<Record<string, Placed>>): void {
    const store = this.deps.store();
    if (!store) return;
    const places: Record<string, Placed['place']> = {};
    const extras: Record<string, Record<string, unknown>> = {};
    for (const [id, placed] of Object.entries(records)) {
      places[id] = placed.place;
      if (placed.tabletop) extras[id] = placed.tabletop;
    }
    if (Object.keys(places).length === 0) return;
    store.getState().placeAnnotations?.(places);
    if (Object.keys(extras).length === 0) return;
    store.setState((state: AtlasDrawState) => {
      const drawings = { ...(state.objects?.drawings ?? {}) };
      for (const [id, tabletop] of Object.entries(extras)) {
        if (drawings[id]) drawings[id] = { ...drawings[id], tabletop };
      }
      return { objects: { ...state.objects, drawings } };
    });
  }

  private record(id: string): (Record<string, any> & { points: Point[] }) | null {
    const drawings = this.deps.store()?.getState().objects?.drawings;
    return drawings && Object.hasOwn(drawings, id) ? drawings[id] : null;
  }

  dispose(): void {
    this.cancelDrag();
    this.cancelGrip();
    this.stopWatching?.();
    this.stopWatching = null;
    this.listeners.clear();
  }
}
