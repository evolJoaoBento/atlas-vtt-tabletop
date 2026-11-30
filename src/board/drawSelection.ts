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
import type { MenuEntry } from './atlasMenu';
import { menuOf } from './atlasMenuRows';
import { frameOfExtra, readDrawExtra, toFrame, type Point, type Point3, type WallFrame } from './drawSurface';
import type { AtlasDrawState } from './drawTool';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Annotation = Record<string, any> & { id: string };
type Listener = (state: AtlasDrawState, previous: AtlasDrawState) => void;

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

export class BoardDrawSelection {
  private selected: string[] = [];
  private readonly listeners = new Set<Listener>();
  /** The store view Atlas's actions are handed: Atlas's map, with the board's selection and level. */
  readonly view: StoreApi<AtlasDrawState>;
  /** A drag under way: how far it has gone (over the map, and up the face it is along), shown and written when let go. */
  private drag: { plane: DragPlane; moved: boolean; dx: number; dy: number; up: number } | null = null;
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
    const next = this.view.getState();
    for (const listener of [...this.listeners]) listener(next, previous);
    this.deps.changed();
  }

  private set(ids: readonly string[]): void {
    if (!this.stopWatching) this.attach();
    const previous = this.view.getState();
    this.selected = [...new Set(ids)];
    this.forget();
    this.deps.board()?.showInkSelection(this.selected);
    const next = this.view.getState();
    for (const listener of [...this.listeners]) listener(next, previous);
    this.deps.changed();
  }

  /** A click on drawing `id`: it alone is selected, or (`toggle`, Shift) it joins the selection or leaves it. */
  click(id: string, toggle: boolean): void {
    if (!toggle) { this.set([id]); return; }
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
    this.drag = { plane, moved: false, dx: 0, dy: 0, up: 0 };
    return true;
  }

  /** The pointer moved in a drag: the selection follows it. */
  dragTo(clientX: number, clientY: number): void {
    const drag = this.drag;
    const board = this.deps.board();
    if (!drag || !board) return;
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
    drag.dx += dx;
    drag.dy += dy;
    drag.up += up;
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
    if (store && (drag.dx !== 0 || drag.dy !== 0 || drag.up !== 0)) {
      const face = drag.plane.kind === 'face' ? { frame: drag.plane.frame, up: drag.up } : null;
      runHistoryTransaction(store as never, () => this.shift(drag.dx, drag.dy, face));
    }
    this.deps.board()?.previewInkShift(null);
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
      out[annotation.id] = face && face.up !== 0 && extra && !extra.top && Math.abs(extra.normal.x * face.frame.normal.x + extra.normal.y * face.frame.normal.y) > 0.995 ? face.up : 0;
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
    const lifts: Record<string, number[]> = {};
    for (const [id, up] of Object.entries(this.moves(face))) {
      const record = this.record(id)!;
      places[id] = { points: record.points.map((point: Point) => ({ x: point.x + dx, y: point.y + dy })) };
      const extra = readDrawExtra(record);
      if (up !== 0 && extra) lifts[id] = extra.heights.map((h) => Math.max(0, h + up));
    }
    if (Object.keys(places).length === 0) return;
    store.getState().placeAnnotations?.(places);
    if (Object.keys(lifts).length > 0) {
      store.setState((state: AtlasDrawState) => {
        const drawings = { ...(state.objects?.drawings ?? {}) };
        for (const [id, heights] of Object.entries(lifts)) {
          const drawing = drawings[id];
          if (drawing?.tabletop) drawings[id] = { ...drawing, tabletop: { ...drawing.tabletop, heights } };
        }
        return { objects: { ...state.objects, drawings } };
      });
    }
  }

  private record(id: string): (Record<string, any> & { points: Point[] }) | null {
    const drawings = this.deps.store()?.getState().objects?.drawings;
    return drawings && Object.hasOwn(drawings, id) ? drawings[id] : null;
  }

  dispose(): void {
    this.cancelDrag();
    this.stopWatching?.();
    this.stopWatching = null;
    this.listeners.clear();
  }
}
