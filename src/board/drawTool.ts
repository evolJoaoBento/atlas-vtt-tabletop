/**
 * Atlas's Draw tool (B) on the GM's 3D board: Atlas 0.21's own bars, gesture, shapes, eraser and Cells mode (copied),
 * worked on the board's surfaces. Everything is drawn with Atlas's own store actions, so Atlas's map and the board show,
 * undo and erase the same drawings.
 *
 * - On the ground, or the top of a raised shape, a press works as on Atlas's map: the place under the pointer is the
 *   drawing's point, and what is drawn is Atlas's drawing as it is; the board lays it over what stands under it.
 * - On an upright face (a wall, a door, a raised shape's side) the gesture is worked in the face's own plane
 *   (`drawSurface.ts`): Atlas's gesture, shapes and eraser work there as on the map, and what they make is taken back to
 *   the map with the heights of its points in its record's `tabletop` field. A line, a rectangle, an ellipse and a stamp
 *   stay in the face their press began on; a pen stroke that passes onto another surface goes on there as a new stroke,
 *   as a spray goes on over what it meets.
 * - The Cells mode fills the grid's cells on the ground (a face has no cells).
 * - The eraser cuts what it passes on the surface under it: on the ground the drawings there, on a face the drawings
 *   painted on it.
 *
 * The tool reads its map's store through a view: Atlas's map, with the board's tool, view and level, so taking up the
 * tool here does not change Atlas's map's, and a drawing made on the board is on the level the board shows. The bars
 * (`drawToolBar.tsx`) read the same view.
 */
import type { StoreApi } from 'zustand';
import { DrawGesture, sweeps, type DrawPointer, type GestureMode } from '../atlasPort/app/pixi/annotations/drawGesture';
import { madeDrawing, madeStamp, liveDrawing, type MadeShape } from '../atlasPort/app/annotations/madeDrawing';
import { sweepChange } from '../atlasPort/app/annotations/eraseSweep';
import { annotationIndex } from '../atlasPort/app/annotations/annotationHit';
import { annotationList, annotationRoom } from '../atlasPort/app/annotations/annotationList';
import { annotationsNow, putAnnotationsBack, type AnnotationsBefore } from '../atlasPort/app/annotations/annotationsBefore';
import { cleanFillsWritten } from '../atlasPort/app/annotations/cleanFills';
import { cellsFilled, cellsUnfilled } from '../atlasPort/app/annotations/cellFill';
import { cellGrid, cellsCrossed, type CellGrid, type GridCell } from '../atlasPort/app/annotations/cellGrid';
import { fillsCells } from '../atlasPort/app/annotations/cellsMode';
import { orderOnTop } from '../atlasPort/app/annotations/annotationStack';
import { drawCell, eraserRadius, stampSize, steppedSize } from '../atlasPort/app/annotations/drawSizes';
import { snapDrawPoint, snapStampPoint } from '../atlasPort/app/annotations/drawSnap';
import { isClosedPath } from '../atlasPort/app/annotations/annotationFit';
import { eraserOrBack } from '../atlasPort/app/packages/components/toolbar/drawToolChoices';
import { levelObjects } from '../atlasPort/app/levels/levelObjects';
import { hasLevels, resolveLevel, viewedLevelId, type LevelView } from '../atlasPort/app/levels/sceneLevels';
import { abandonHistoryTransaction, beginHistoryTransaction, endHistoryTransaction, runHistoryTransaction } from '../atlasPort/app/stores/history';
import { placesFreely, switchApplies } from '../atlasPort/app/types/toolSwitches';
import { drawingInFrame, drawingOnWall, FLOOR_FACING, onSameFace, readDrawExtra, toFrame, wallFrame, type Point, type Point3, type WallFrame } from './drawSurface';
import type { BoardInk } from './mapModel';

/* eslint-disable @typescript-eslint/no-explicit-any */
type DrawingInput = Record<string, any> & { points: Point[] };

/** The part of Atlas's map state the tool and its bars read and write: Atlas's own `ViewAtlasState`. */
export type AtlasDrawState = Record<string, any> & LevelView & {
  activeTool?: string;
  isGMView?: boolean;
  grid?: { enabled?: boolean; type: string; size: number; offsetX?: number; offsetY?: number; snapToGrid?: boolean } | null;
  drawTool?: Record<string, any> & { mode: string; size: string };
  objects?: { drawings?: Record<string, any>; texts?: Record<string, any> };
  selectedIds?: string[];
  setDrawTool?(changes: Record<string, unknown>): void;
  addDrawing?(data: DrawingInput): string;
  addDrawings?(data: readonly DrawingInput[]): string[];
  replaceDrawings?(removed: readonly string[], added: readonly DrawingInput[]): string[];
  removeObjects?(ids: readonly string[]): void;
  setSelection?(ids: string[]): void;
};
type Listener = (state: AtlasDrawState, previous: AtlasDrawState) => void;

/** What lies under the pointer on the board: where (`at`), and whether it faces up (the ground, a top) or is upright. */
export interface DrawHit {
  at: Point3;
  /** Faces up: the ground or a raised shape's top, which the ink lies over as Atlas's map has it. */
  floor: boolean;
  /** An upright face's normal on the map (not `floor`). */
  normal: Point | null;
}

/** What the tool asks of the board. */
export interface DrawToolBoard {
  /** The surface under the pointer: the ground, a raised shape (its top or side), a wall or a door; null off the board. */
  drawHit(clientX: number, clientY: number): DrawHit | null;
  /** Where the pointer's ray meets the upright plane of `frame`; null where it runs along it or away. */
  faceHit(clientX: number, clientY: number, frame: WallFrame): Point3 | null;
  /** The place on the ground (or a raised shape's top) under the pointer, map pixels. */
  floorHit(clientX: number, clientY: number): Point | null;
  /** Screen pixels to a map pixel at `at`. */
  zoomAt(at: Point3): number;
  /** The height of the ground the ink lies on at a place of the map (a raised shape's top there). */
  groundAt(x: number, y: number): number;
  /** Shows the drawing under way (null: none). */
  showDrawing(inks: readonly BoardInk[]): void;
  /** Shows the eraser's ring at `hit`, `radius` map pixels (null: hides it). */
  showEraser(hit: DrawHit | null, radius: number): void;
  /** The map's rectangle, at whose edge a filled cell ends; null without one. */
  mapRect(): { x: number; y: number; width: number; height: number } | null;
  notice(text: string): void;
}

export interface DrawToolDeps {
  /** The store of the Atlas view that holds the board's map; null while none does. */
  store(): StoreApi<AtlasDrawState> | null;
  /** Whether the board shows the GM's view (not the players' look of session view). */
  gmView(): boolean;
  board(): DrawToolBoard | null;
  /** The level the board shows (null: the scene has none). */
  level(): string | null;
  /** The tool was put down or taken up from within (its key, Escape): the board follows. */
  changed(): void;
}

/** The surface a gesture works on: the ground (and the raised tops over it), or one upright face. */
type Surface = { kind: 'floor' } | { kind: 'wall'; frame: WallFrame };

/** How far off its face a drawing painted on it may lie and still be its (map pixels): a wall's face and a door's. */
const FACE_SLACK = 2;

/** How near the pen two surfaces must meet, in screen pixels, for a stroke passing from one to the other to join there. */
const REACH_PIXELS = 40;

const EMPTY: AtlasDrawState = {};

/** Keys held with the pointer. */
export interface DrawKeys {
  shift: boolean;
  alt: boolean;
}

export class BoardDrawTool {
  private readonly listeners = new Set<Listener>();
  /** The store view the bars are handed: Atlas's map, with the board's tool, view and level. */
  readonly view: StoreApi<AtlasDrawState>;
  private on = false;
  private readonly gesture = new DrawGesture();
  /** The surface the gesture under way works on. */
  private surface: Surface | null = null;
  /** An eraser's sweep, or the Cells mode's, is under way: its undo step is open. */
  private sweeping = false;
  private beforeSweep: AnnotationsBefore | null = null;
  private toldFull = false;
  /** The Cells mode's drag: the cells it passed. */
  private cells: { grid: CellGrid; cells: Map<string, GridCell>; unfill: boolean } | null = null;
  /** The pen's strokes made so far in the gesture under way, as it passed from surface to surface. */
  private penIds: string[] = [];

  constructor(private readonly deps: DrawToolDeps) {
    const state = (): AtlasDrawState => {
      const real = deps.store()?.getState() ?? EMPTY;
      const level = deps.level();
      const shown = level !== null && hasLevels(real.levels) ? { viewedLevel: level } : {};
      // The board has no Text mode of its own (Text is a tool of its own there): a text in hand draws with the pen.
      const drawTool = real.drawTool && real.drawTool.mode === 'text' ? { ...real.drawTool, mode: 'pen' } : real.drawTool;
      return {
        ...real,
        ...shown,
        ...(drawTool && { drawTool }),
        activeTool: this.on ? 'draw' : 'move',
        isGMView: deps.gmView(),
        isPlayerView: false,
        isToolbarEditing: false,
        isMapLoading: false,
        // The board selects no drawings: the bars change what is drawn next, never what Atlas's map has selected.
        selectedIds: [],
      };
    };
    let shown: AtlasDrawState | null = null;
    const view = (): AtlasDrawState => {
      // One object while nothing changed: React's external stores read it again and again.
      shown ??= state();
      return shown;
    };
    this.view = {
      getState: view,
      getInitialState: view,
      setState: (partial, replace) => deps.store()?.setState(partial as never, replace as never),
      subscribe: (listener: Listener) => {
        this.listeners.add(listener);
        const real = deps.store();
        const stop = real?.subscribe(() => { const previous = view(); shown = null; listener(view(), previous); });
        return () => { this.listeners.delete(listener); stop?.(); };
      },
    } as StoreApi<AtlasDrawState>;
    this.forget = () => { shown = null; };
  }

  /** Reads the view again: the board's tool, view or level changed. */
  private readonly forget: () => void;

  /** Tells the bars that the board's side of the view changed. */
  refresh(): void {
    const previous = this.view.getState();
    this.forget();
    const next = this.view.getState();
    for (const listener of [...this.listeners]) listener(next, previous);
  }

  get active(): boolean { return this.on; }

  /** Whether the running Atlas has a Draw tool to drive: its store's draw choices and actions. */
  available(): boolean {
    const state = this.deps.store()?.getState();
    return !!state?.drawTool && typeof state.addDrawing === 'function' && typeof state.replaceDrawings === 'function';
  }

  setOn(on: boolean): void {
    const next = on && this.available();
    if (next === this.on) return;
    if (!next) this.stop();
    this.on = next;
    this.stopWatching?.();
    this.stopWatching = null;
    // While it is in hand, a mode or a size picked (here or on Atlas's map) shows at once: the toolbar's face, the eraser's ring.
    if (next) {
      this.stopWatching = this.deps.store()?.subscribe((state, previous) => {
        if (state.drawTool === previous.drawTool) return;
        this.forget();
        this.deps.changed();
        this.hovered(this.lastHover);
      }) ?? null;
    }
    this.refresh();
    this.deps.board()?.showEraser(null, 0);
  }

  private stopWatching: (() => void) | null = null;

  /** The mode the tool draws in now; null while it is put down, or the board shows the players' look. */
  mode(): string | null {
    if (!this.on || !this.deps.gmView()) return null;
    return this.view.getState().drawTool?.mode ?? null;
  }

  /** A gesture is under way: a press, the keys and the pointer are the tool's. */
  get drawing(): boolean {
    return this.gesture.active || this.sweeping;
  }

  /** Atlas's eraser key (E): the eraser, and from it back to the mode before. */
  toggleEraser(): void {
    const state = this.view.getState();
    const tool = state.drawTool;
    if (!tool) return;
    state.setDrawTool?.({ mode: eraserOrBack(tool.mode as never, (this.beforeEraser ?? 'pen') as never, state.grid as never) });
    if (tool.mode !== 'eraser') this.beforeEraser = tool.mode;
  }

  private beforeEraser: string | null = null;

  /** Atlas's draw size keys (, and .): the size a step smaller or larger. */
  stepSize(step: 1 | -1): void {
    const state = this.view.getState();
    if (state.drawTool) state.setDrawTool?.({ size: steppedSize(state.drawTool.size as never, step) });
    this.hovered(this.lastHover);
  }

  // ── The pointer ────────────────────────────────────────────────────────────

  private lastHover: { clientX: number; clientY: number } | null = null;

  /** The primary button went down at the pointer: true when the tool took the press. */
  down(clientX: number, clientY: number, screen: Point, keys: DrawKeys): boolean {
    const mode = this.mode();
    const board = this.deps.board();
    if (mode === null || !board || !this.deps.store()) return false;
    // A line waiting for its next click takes the press wherever it lands.
    if (this.gesture.active && this.surface) {
      const at = this.pointer(clientX, clientY, screen, keys, this.surface);
      if (at) this.apply(this.gesture.press(at));
      return true;
    }
    const hit = board.drawHit(clientX, clientY);
    if (!hit) return true;
    const surface = surfaceOf(hit);
    if (mode === 'stamp') { this.stamp(hit, surface, keys); return true; }
    if (mode === 'cells' && surface.kind !== 'floor') return true;
    if (!isGestureMode(mode)) return true;
    if (mode === 'cells' && !this.beginCells()) return true;
    this.surface = surface;
    this.penIds = [];
    const at = this.pointer(clientX, clientY, screen, keys, surface);
    if (!at) { this.surface = null; return true; }
    if (sweeps(mode)) this.beginSweep();
    // A pen stroke may go on over several surfaces, a drawing each: all of it is one undo step, as Atlas's stroke is.
    if (mode === 'pen') { this.beginStroke(); this.lastAt = hit.at; }
    this.apply(this.gesture.begin(mode, at));
    return true;
  }

  /** The pointer moved (`pressed`: with the button down). */
  move(clientX: number, clientY: number, screen: Point, keys: DrawKeys): void {
    this.lastHover = { clientX, clientY };
    this.hovered(this.lastHover);
    if (!this.gesture.active || !this.surface) return;
    // A pen stroke passing onto another surface goes on there as a new stroke. The two meet at the edge: the stroke
    // ends where the pointer now is, taken onto its own surface (on a face, at the height of what the pointer met; on
    // the ground, at its place there), and the new one begins where the last left off, taken onto the new surface.
    // Atlas's pen trails the pointer to steady it; at an edge it must not, or a gap is left there.
    if (this.gesture.mode === 'pen') {
      const hit = this.deps.board()?.drawHit(clientX, clientY);
      // Over nothing the pen paints (off the board, or behind something drawn in front): no point; the stroke goes on
      // from where the surface shows again.
      if (!hit) return;
      const next = surfaceOf(hit);
      if (!sameSurface(next, this.surface)) {
        const board = this.deps.board()!;
        const from = this.surface;
        const zoom = board.zoomAt(hit.at);
        const pointerAt = (raw: Point): DrawPointer => ({ raw, placed: raw, screen, zoom, constrain: false });
        // Where the two surfaces meet near the pen (a face's foot on the ground, a gable under its roof, two walls at a
        // corner), the pieces end and begin on one point of that edge; where they do not (the pen went over a wall's
        // top onto the ground far behind it), each piece ends and begins where the pen was on it.
        const start = this.lastAt ?? hit.at;
        // Near the pen: about a quick pointer move on screen there (a step of the pointer seldom goes further), at most
        // most of a cell.
        const reach = Math.min(drawCell(this.view.getState().grid as never) * 0.75, REACH_PIXELS / Math.max(1e-6, zoom));
        const edge = meeting(from, next, start, hit.at, board, reach, drawCell(this.view.getState().grid as never));
        const ended = this.gesture.release(pointerAt(onSurface(from, edge?.old ?? start)));
        if (ended.kind === 'finish' && ended.made && ended.made.points.length > 1) this.write(ended.made, from, true);
        this.gesture.cancel();
        this.surface = next;
        this.apply(this.gesture.begin('pen', pointerAt(onSurface(next, edge?.fresh ?? hit.at))));
        if (edge) this.apply(this.gesture.move(pointerAt(onSurface(next, hit.at))));
        this.lastAt = hit.at;
        return;
      }
      this.lastAt = hit.at;
    }
    const at = this.pointer(clientX, clientY, screen, keys, this.surface);
    if (at) this.apply(this.gesture.move(at));
  }

  /** The button came up. */
  up(clientX: number, clientY: number, screen: Point, keys: DrawKeys): void {
    if (!this.gesture.active || !this.surface) { this.endSweep(); this.endStroke(); return; }
    const at = this.pointer(clientX, clientY, screen, keys, this.surface);
    if (at) this.apply(this.gesture.release(at));
    else this.apply(this.gesture.stop());
  }

  /** The press was lost (a second finger, a cancelled pointer): a stroke, a dragged shape or a sweep is dropped with what it did. */
  lose(): void {
    if (this.sweeping && this.gesture.mode === 'eraser') this.putBackSweep();
    this.apply(this.gesture.lose());
  }

  /** The keys of a shape under way (Enter, Escape, Backspace, Space): true when the tool took the key. */
  key(event: KeyboardEvent): boolean {
    if (!this.gesture.active) return false;
    switch (event.key) {
      case 'Escape': this.apply(this.gesture.cancel()); return true;
      case 'Enter': this.apply(this.gesture.finish()); return true;
      case 'Backspace': this.apply(this.gesture.back()); return true;
      case ' ': this.apply(this.gesture.corner()); return true;
      default: return false;
    }
  }

  /** The work ends by something else than its own keys: a shape under way is dropped, a sweep ends where it is. */
  stop(): void {
    if (this.gesture.active) this.apply(this.gesture.stop());
    this.endSweep();
    this.endStroke();
    this.cells = null;
    this.surface = null;
    this.deps.board()?.showDrawing([]);
  }

  /** Where the pointer is, as the gesture takes it, on `surface`: the map's point on the ground, the face's plane on a face. */
  private pointer(clientX: number, clientY: number, screen: Point, keys: DrawKeys, surface: Surface): DrawPointer | null {
    const board = this.deps.board();
    const state = this.view.getState();
    if (!board) return null;
    const constrain = switchApplies(state as never, 'drawConstrain', keys.shift);
    if (surface.kind === 'floor') {
      const raw = board.floorHit(clientX, clientY);
      if (!raw) return null;
      const placed = snapDrawPoint(this.snapGrid(), raw, placesFreely(state as never, 'drawSnap', keys.alt));
      return { raw, placed, screen, zoom: board.zoomAt({ ...raw, h: 0 }), constrain };
    }
    const at = board.faceHit(clientX, clientY, surface.frame);
    if (!at) return null;
    const raw = toFrame(surface.frame, at);
    return { raw, placed: raw, screen, zoom: board.zoomAt(at), constrain };
  }

  /** The grid points snap to; null without a grid, or where Atlas's grid says not to snap. */
  private snapGrid(): { type: string; size: number; offsetX: number; offsetY: number } | null {
    const grid = this.view.getState().grid;
    if (!grid || grid.enabled === false || grid.snapToGrid === false || !(grid.size > 0)) return null;
    return { type: grid.type, size: grid.size, offsetX: grid.offsetX ?? 0, offsetY: grid.offsetY ?? 0 };
  }

  private hovered(at: { clientX: number; clientY: number } | null): void {
    const board = this.deps.board();
    if (!board) return;
    if (this.mode() !== 'eraser' || !at) { board.showEraser(null, 0); return; }
    const state = this.view.getState();
    const hit = board.drawHit(at.clientX, at.clientY);
    board.showEraser(hit, eraserRadius(state.drawTool!.size as never, drawCell(state.grid as never)));
  }

  /** What a step of the gesture does: the shape under way shown, a sweep worked, a shape written. */
  private apply(result: ReturnType<DrawGesture['move']>): void {
    const board = this.deps.board();
    switch (result.kind) {
      case 'none': return;
      case 'live': this.showLive(); return;
      case 'sweep': this.swept([result.from, result.to]); return;
      case 'cancel':
        board?.showDrawing([]);
        this.endSweep();
        this.endStroke();
        this.surface = null;
        return;
      case 'finish':
        if (this.cells) this.finishCells();
        else if (result.made && this.surface) this.write(result.made, this.surface, false);
        this.endSweep();
        this.endStroke();
        this.surface = null;
        this.penIds = [];
        board?.showDrawing([]);
    }
  }

  private showLive(): void {
    const shape = this.gesture.shape;
    const surface = this.surface;
    const board = this.deps.board();
    if (!board) return;
    const state = this.view.getState();
    if (!shape || !surface || !state.drawTool) { board.showDrawing([]); return; }
    const drawing = liveDrawing(shape, state.drawTool as never, drawCell(state.grid as never));
    board.showDrawing(drawing ? [inkOf({ ...drawing, points: [...drawing.points] } as DrawingInput, surface)] : []);
  }

  // ── Writing ────────────────────────────────────────────────────────────────

  /** Writes what a gesture made on `surface`; `going` while the pen goes on onto another surface. */
  private write(made: MadeShape, surface: Surface, _going: boolean): void {
    const state = this.view.getState();
    const board = this.deps.board();
    if (!state.drawTool || !board) return;
    // The pen's points are thinned to what its line needs on screen where it was drawn.
    const first = made.points[0] ?? { x: 0, y: 0 };
    const zoom = board.zoomAt(surface.kind === 'wall' ? { x: surface.frame.origin.x, y: surface.frame.origin.y, h: -first.y } : { ...first, h: 0 });
    const drawing = madeDrawing(made, state.drawTool as never, drawCell(state.grid as never), zoom) as DrawingInput | null;
    if (!drawing || !this.hasRoom()) return;
    const placed = surface.kind === 'wall' ? drawingOnWall(drawing, surface.frame) : drawing;
    const [id] = this.add([placed]);
    if (id && made.mode === 'pen') this.penIds.push(id);
  }

  /** A stamp of the tool's symbol at `hit`: on the ground as Atlas places it, on a face standing in it. */
  private stamp(hit: DrawHit, surface: Surface, keys: DrawKeys): void {
    const state = this.view.getState();
    if (!state.drawTool || !this.hasRoom()) return;
    const cell = drawCell(state.grid as never);
    let drawing: DrawingInput;
    if (surface.kind === 'floor') {
      const at = snapStampPoint(this.snapGrid(), { x: hit.at.x, y: hit.at.y }, placesFreely(state as never, 'drawSnap', keys.alt), stampSize(state.drawTool.size as never, cell));
      drawing = madeStamp(at, state.drawTool as never, cell) as DrawingInput;
    } else {
      drawing = drawingOnWall(madeStamp(toFrame(surface.frame, hit.at), state.drawTool as never, cell) as DrawingInput, surface.frame);
    }
    this.add([drawing]);
  }

  /** Whether the level shown takes one more drawing; tells the GM where it does not. */
  private hasRoom(): boolean {
    const objects = levelObjects(this.view.getState() as never) as never;
    if ((annotationRoom(objects) as { drawings: number }).drawings > 0) return true;
    this.full();
    return false;
  }

  private full(): void {
    this.deps.board()?.notice("This level holds as many drawings as it may.");
  }

  /** The level the board shows where Atlas's view shows another: where what is drawn here goes. Null: Atlas's own. */
  private boardLevel(): string | null {
    const real = this.deps.store()?.getState();
    const level = this.deps.level();
    if (!real || level === null || !hasLevels(real.levels)) return null;
    const wanted = resolveLevel(real.levels, level);
    return wanted === null || wanted === viewedLevelId(real) ? null : wanted;
  }

  /** Atlas's store puts what it is handed on the level Atlas's view shows: on the board's instead, in the same undo step. */
  private onBoardLevel(ids: readonly string[], level: string): void {
    const store = this.deps.store();
    if (!store || ids.length === 0) return;
    store.setState((state: AtlasDrawState) => {
      const drawings = { ...(state.objects?.drawings ?? {}) };
      for (const id of ids) if (drawings[id]) drawings[id] = { ...drawings[id], level };
      return { objects: { ...state.objects, drawings } };
    });
  }

  /** Adds drawings on the board's level, one undo step. */
  private add(drawings: readonly DrawingInput[]): string[] {
    const store = this.deps.store();
    const real = store?.getState();
    if (!store || !real?.addDrawing) return [];
    const level = this.boardLevel();
    const add = (): string[] => {
      const state = store.getState();
      return drawings.length === 1 || !state.addDrawings ? drawings.map((drawing) => state.addDrawing!(drawing)) : state.addDrawings(drawings);
    };
    if (level === null) return add();
    return runHistoryTransaction(store as never, () => {
      const ids = add();
      this.onBoardLevel(ids, level);
      return ids;
    });
  }

  // ── The eraser and the Cells mode ──────────────────────────────────────────

  /** Where the pen last was on the board (3D): where a stroke passing onto another surface begins again. */
  private lastAt: Point3 | null = null;

  /** A pen stroke's undo step is open while it goes on. */
  private stroking = false;

  private beginStroke(): void {
    const store = this.deps.store();
    if (!store || this.stroking) return;
    this.stroking = true;
    beginHistoryTransaction(store as never);
  }

  private endStroke(): void {
    if (!this.stroking) return;
    this.stroking = false;
    const store = this.deps.store();
    if (store) endHistoryTransaction(store as never);
  }

  private beginSweep(): void {
    const store = this.deps.store();
    if (!store || this.sweeping) return;
    this.sweeping = true;
    this.toldFull = false;
    this.beforeSweep = annotationsNow(store.getState() as never);
    // One sweep cuts many drawings, a step at a time: all of it is one undo step.
    beginHistoryTransaction(store as never);
  }

  private endSweep(): void {
    if (!this.sweeping) return;
    this.sweeping = false;
    this.beforeSweep = null;
    const store = this.deps.store();
    if (store) endHistoryTransaction(store as never);
    this.deps.board()?.showDrawing([]);
  }

  /** The eraser's press was lost: the drawings and texts are again what the sweep found, and its undo step is never recorded. */
  private putBackSweep(): void {
    const store = this.deps.store();
    const before = this.beforeSweep;
    if (!this.sweeping || !before || !store) return;
    this.sweeping = false;
    this.beforeSweep = null;
    putAnnotationsBack(store.getState() as never, before);
    abandonHistoryTransaction(store as never);
  }

  /** The eraser, or the Cells mode, passed along `path` on the gesture's surface. */
  private swept(path: readonly Point[]): void {
    if (this.cells) { this.sweepCells(path); return; }
    const surface = this.surface;
    const store = this.deps.store();
    if (!surface || !store) return;
    const state = this.view.getState();
    if (!state.drawTool) return;
    const objects = levelObjects(state as never) as { drawings: Record<string, any>; texts: Record<string, any> };
    const radius = eraserRadius(state.drawTool.size as never, drawCell(state.grid as never));
    const whole = state.drawTool.eraseWhole === true;
    let change: ReturnType<typeof sweepChange>;
    let added: DrawingInput[];
    if (surface.kind === 'floor') {
      // On the ground the eraser reaches what lies on the ground (and the texts), never what is painted on a face.
      const drawings = Object.fromEntries(Object.entries(objects.drawings).filter(([, record]) => !readDrawExtra(record)));
      const list = annotationList({ drawings, texts: objects.texts } as never);
      if (list.length === 0) return;
      change = sweepChange(annotationIndex(list), { points: path, radius }, whole);
      added = (change?.added ?? []) as DrawingInput[];
    } else {
      // On a face it reaches what is painted on that face, worked in the face's plane, then taken back to it.
      const frame = surface.frame;
      const drawings: Record<string, any> = {};
      for (const [id, record] of Object.entries(objects.drawings)) {
        const extra = readDrawExtra(record);
        if (extra && onSameFace(record.points, extra, frame, FACE_SLACK)) drawings[id] = drawingInFrame(record, extra, frame);
      }
      const list = annotationList({ drawings, texts: {} } as never);
      if (list.length === 0) return;
      change = sweepChange(annotationIndex(list), { points: path, radius }, whole);
      added = ((change?.added ?? []) as DrawingInput[]).map((piece) => drawingOnWall(piece, frame));
    }
    if (!change) return;
    if (added.length - change.removed.length > (annotationRoom(objects as never) as { drawings: number }).drawings) {
      if (!this.toldFull) this.full();
      this.toldFull = true;
      return;
    }
    if (change.removed.length > 0) {
      const ids = store.getState().replaceDrawings!(change.removed, added);
      const level = this.boardLevel();
      if (level !== null) this.onBoardLevel(ids, level);
      if (surface.kind === 'floor') cleanFillsWritten(added as never, ids, (levelObjects(this.view.getState() as never) as { drawings: never }).drawings);
    }
    if (change.texts.length > 0) store.getState().removeObjects?.(change.texts);
  }

  /** A drag of the Cells mode begins, with the tool's choices as they are now; false where the map has no cells. */
  private beginCells(): boolean {
    const state = this.view.getState();
    const grid = this.snapGridAny();
    const cells = grid && fillsCells(state.grid as never) ? cellGrid(grid as never) : null;
    if (!cells) return false;
    this.cells = { grid: cells, cells: new Map(), unfill: state.drawTool?.cellsUnfill === true };
    return true;
  }

  /** The grid whether it snaps or not: the Cells mode fills its cells. */
  private snapGridAny(): { type: string; size: number; offsetX: number; offsetY: number } | null {
    const grid = this.view.getState().grid;
    if (!grid || grid.enabled === false || !(grid.size > 0)) return null;
    return { type: grid.type, size: grid.size, offsetX: grid.offsetX ?? 0, offsetY: grid.offsetY ?? 0 };
  }

  private sweepCells(path: readonly Point[]): void {
    const drag = this.cells;
    const first = path[0];
    if (!drag || !first) return;
    let entered = false;
    for (let i = 0; i < Math.max(1, path.length - 1); i++) {
      for (const cell of cellsCrossed(drag.grid, path[i]!, path[i + 1] ?? first)) {
        if (drag.cells.has(cell.key)) continue;
        drag.cells.set(cell.key, cell);
        entered = true;
      }
    }
    if (!entered) return;
    const state = this.view.getState();
    const color = drag.unfill ? '#e05252' : (state.drawTool?.color ?? '#ffffff');
    this.deps.board()?.showDrawing([...drag.cells.values()].map((cell) => cellInk(cell, color, !drag.unfill)));
  }

  /** The Cells mode's drag is over: its cells are written, in one step. */
  private finishCells(): void {
    const drag = this.cells;
    this.cells = null;
    const store = this.deps.store();
    if (!drag || drag.cells.size === 0 || !store) return;
    const state = this.view.getState();
    const tool = state.drawTool!;
    const objects = levelObjects(state as never) as never;
    const list = annotationList(objects);
    const cells = [...drag.cells.values()];
    const rect = this.deps.board()?.mapRect() ?? null;
    const bounds = rect ? { minX: rect.x, minY: rect.y, maxX: rect.x + rect.width, maxY: rect.y + rect.height } : null;
    const change = drag.unfill
      ? cellsUnfilled(cells, list)
      : cellsFilled(cells, { color: tool.color, layer: tool.cellsLayer, hidden: !tool.players }, list, orderOnTop(state as never), bounds);
    if (!change) return;
    if (change.added.length - change.removed.length > (annotationRoom(objects) as { drawings: number }).drawings) { this.full(); return; }
    const ids = store.getState().replaceDrawings!(change.removed, change.added as never);
    const level = this.boardLevel();
    if (level !== null) this.onBoardLevel(ids, level);
  }

  dispose(): void {
    this.setOn(false);
    this.listeners.clear();
  }
}

function isGestureMode(mode: string): mode is GestureMode {
  return mode === 'pen' || mode === 'line' || mode === 'rectangle' || mode === 'ellipse' || mode === 'cells' || mode === 'eraser';
}

/** The surface a hit lies on: the ground (a top), or the upright face it struck. */
function surfaceOf(hit: DrawHit): Surface {
  if (hit.floor || !hit.normal) return { kind: 'floor' };
  const frame = wallFrame({ x: hit.at.x, y: hit.at.y }, hit.normal);
  return frame ? { kind: 'wall', frame } : { kind: 'floor' };
}

/** A point of the board taken onto a surface, as the gesture there takes it: its place on the ground, or in the face's plane. */
function onSurface(surface: Surface, at: Point3): Point {
  return surface.kind === 'floor' ? { x: at.x, y: at.y } : toFrame(surface.frame, at);
}

/**
 * Where a pen stroke passing from surface `from` (last at `last`) onto `next` (now at `now`) crosses the edge between
 * them, as each piece takes it (`old` for the piece that ends, `fresh` for the one that begins); null where the two do
 * not meet within `reach` of the pen. A face and the ground (or a raised top) meet on the face's foot line, at the
 * height of what lies against the face there; the ground's piece takes it a step off the face, on that side, so it
 * lies on what is there, and the face's piece never stands up past the edge into what lies behind. Two faces meet
 * where their planes cross.
 */
function meeting(from: Surface, next: Surface, last: Point3, now: Point3, board: DrawToolBoard, reach: number, cell: number): { old: Point3; fresh: Point3 } | null {
  if (from.kind === 'wall' && next.kind === 'wall') {
    const a = from.frame, b = next.frame;
    const det = a.along.x * b.along.y - a.along.y * b.along.x;
    if (Math.abs(det) < 0.1) return null;
    const t = ((b.origin.x - a.origin.x) * b.along.y - (b.origin.y - a.origin.y) * b.along.x) / det;
    const corner = { x: a.origin.x + a.along.x * t, y: a.origin.y + a.along.y * t };
    if (Math.hypot(corner.x - last.x, corner.y - last.y) > reach || Math.hypot(corner.x - now.x, corner.y - now.y) > reach) return null;
    const at = { ...corner, h: (last.h + now.h) / 2 };
    return { old: at, fresh: at };
  }
  const face = from.kind === 'wall' ? from.frame : next.kind === 'wall' ? next.frame : null;
  if (!face) return null;
  const ground = from.kind === 'floor' ? last : now;
  const onFace = from.kind === 'wall' ? last : now;
  const off = (ground.x - face.origin.x) * face.normal.x + (ground.y - face.origin.y) * face.normal.y;
  if (Math.abs(off) > reach) return null;
  const foot = { x: ground.x - face.normal.x * off, y: ground.y - face.normal.y * off };
  // The side of the face the ground lies on; where the pen was on the face itself, the side whose ground is at its height.
  const sides = (off > 1e-6 ? [1] : off < -1e-6 ? [-1] : [1, -1]).map((side) => ({ x: foot.x + face.normal.x * side, y: foot.y + face.normal.y * side }));
  const side = sides.reduce((best, one) => (Math.abs(board.groundAt(one.x, one.y) - ground.h) < Math.abs(board.groundAt(best.x, best.y) - ground.h) ? one : best));
  const h = board.groundAt(side.x, side.y);
  // The pen on the face must have been near that edge along it. Before the face (the side it looks to, the pointer's)
  // the ground meets it at its foot, which the pen came down to. Behind it, what the pen passed onto meets the face
  // only where it reaches up to where the pen was (a roof over its gable); the ground far behind a wall's top does not.
  if (Math.hypot(onFace.x - foot.x, onFace.y - foot.y) > reach) return null;
  if (off >= 0 ? onFace.h - h > reach : h < onFace.h - Math.min(reach, cell / 4)) return null;
  const onEdge = { ...foot, h }, offEdge = { ...side, h };
  return from.kind === 'floor' ? { old: offEdge, fresh: onEdge } : { old: onEdge, fresh: offEdge };
}

/** Whether two surfaces are one: the ground, or the same face (facing the same way, in one plane). */
function sameSurface(a: Surface, b: Surface): boolean {
  if (a.kind === 'floor' || b.kind === 'floor') return a.kind === b.kind;
  const na = a.frame.normal, nb = b.frame.normal;
  if (na.x * nb.x + na.y * nb.y < 0.995) return false;
  return Math.abs((b.frame.origin.x - a.frame.origin.x) * na.x + (b.frame.origin.y - a.frame.origin.y) * na.y) <= FACE_SLACK;
}

/** A drawing under way as the board draws it: on the ground, or (worked in a face's plane) taken to its face. */
function inkOf(drawing: DrawingInput, surface: Surface): BoardInk {
  const placed = surface.kind === 'wall' ? drawingOnWall(drawing, surface.frame) : drawing;
  const points = placed.points.map(({ x, y }: Point) => ({ x, y }));
  const closed = isClosedPath(points);
  return {
    id: 'drawing-under-way',
    points,
    color: placed.color ?? '#ffffff',
    width: placed.width ?? 0,
    opacity: placed.opacity ?? 1,
    closed,
    fill: closed && (placed.fill === 'solid' || placed.fill === 'soft') ? placed.fill : null,
    holes: [],
    hidden: false,
    rank: 1e5,
    layer: 'above',
    dash: placed.dash ?? null,
    ends: !closed ? placed.ends ?? null : null,
    wall: readDrawExtra(placed),
  };
}

/** A cell the Cells mode passed, shown as it will be filled (or, clearing, marked). */
function cellInk(cell: GridCell, color: string, fill: boolean): BoardInk {
  const points = [...cell.outline.map(({ x, y }) => ({ x, y })), { x: cell.outline[0]!.x, y: cell.outline[0]!.y }];
  return {
    id: `cell-under-way-${cell.key}`, points, color, width: fill ? 0 : 3, opacity: fill ? 0.4 : 0.8,
    closed: true, fill: fill ? 'solid' : null, holes: [], hidden: false, rank: 1e5, layer: 'above', wall: null,
  };
}

/** Whether a face's normal counts as facing up (the ground, a top) rather than upright. */
export function facesUp(normalUp: number): boolean {
  return normalUp >= FLOOR_FACING;
}
