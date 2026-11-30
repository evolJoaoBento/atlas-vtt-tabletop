/**
 * Atlas's Draw tool (B) on the GM's 3D board: Atlas 0.21's own bars, gesture, shapes, eraser and Cells mode (copied),
 * worked on the board's surfaces. Everything is drawn with Atlas's own store actions, so Atlas's map and the board show,
 * undo and erase the same drawings.
 *
 * - The pen, a line, a rectangle and an ellipse are drawn on the screen, as on a pane of glass over the board: a flat
 *   line follows the pointer (Atlas's own gesture, in screen pixels). When the shape is done it is thrown along the
 *   camera's sight onto whatever it covers (`drawProjection.ts`): a drawing on each surface it lands on, the ground's
 *   as Atlas has it, a face's with its points' heights in its record's `tabletop` field (`drawSurface.ts`), all of it
 *   one undo step. A shape lands as the camera sees it (a rectangle seen aslant lies skewed on the ground), so it is
 *   Atlas's line through its points there; it takes no grid.
 * - A stamp stands where it is pressed: on the ground as Atlas places it, in a face upright.
 * - The Cells mode fills the grid's cells on the ground (a face has no cells).
 * - The eraser cuts what it passes on whatever surface is under it, from one onto the next: on the ground the
 *   drawings there, on a face the drawings painted on it.
 *
 * The tool reads its map's store through a view: Atlas's map, with the board's tool, view and level, so taking up the
 * tool here does not change Atlas's map's, and a drawing made on the board is on the level the board shows. The bars
 * (`drawToolBar.tsx`) read the same view.
 */
import type { StoreApi } from 'zustand';
import { DrawGesture, type DrawPointer } from '../atlasPort/app/pixi/annotations/drawGesture';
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
import { isHexGridType } from '../atlasPort/app/grid/hexGeometry';
import { isClosedPath } from '../atlasPort/app/annotations/annotationFit';
import { eraserOrBack } from '../atlasPort/app/packages/components/toolbar/drawToolChoices';
import { levelObjects } from '../atlasPort/app/levels/levelObjects';
import { hasLevels, resolveLevel, viewedLevelId, type LevelView } from '../atlasPort/app/levels/sceneLevels';
import { abandonHistoryTransaction, beginHistoryTransaction, endHistoryTransaction, runHistoryTransaction } from '../atlasPort/app/stores/history';
import { placesFreely, switchApplies } from '../atlasPort/app/types/toolSwitches';
import { drawingInFrame, drawingOnWall, FLOOR_FACING, onSameFace, readDrawExtra, toFrame, type Point, type Point3 } from './drawSurface';
import { FACE_SLACK, flatten, project, projectedDrawings, surfaceOf, unflatten, type DrawHit, type Flat, type Surface } from './drawProjection';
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

export type { DrawHit } from './drawProjection';

/** The drawing under way, flat on the screen: client pixels. */
export interface ScreenInk {
  points: Point[];
  color: string;
  /** Screen pixels. */
  width: number;
  opacity: number;
  closed: boolean;
  fill: boolean;
  dash: 'dashed' | 'dotted' | null;
}

/** What the tool asks of the board. */
export interface DrawToolBoard {
  /** The surface under the pointer: the ground, a raised shape (its top or side), a wall or a door; null off the board. */
  drawHit(clientX: number, clientY: number): DrawHit | null;
  /** The place on the ground (or a raised shape's top) under the pointer, map pixels. */
  floorHit(clientX: number, clientY: number): Point | null;
  /** Screen pixels to a map pixel at `at`. */
  zoomAt(at: Point3): number;
  /** The height of the ground the ink lies on at a place of the map (a raised shape's top there). */
  groundAt(x: number, y: number): number;
  /** Shows the Cells mode's cells under way (none: hides them). */
  showDrawing(inks: readonly BoardInk[]): void;
  /** Shows the drawing under way flat on the screen, as it is drawn (null: hides it). */
  showScreenInk(ink: ScreenInk | null): void;
  /** The drawing under way became these drawings: its screen ink fades into them once they are laid. */
  holdScreenInk(ids: readonly string[]): void;
  /** Where a place of the board shows on the screen, client pixels; null where it is behind the camera. */
  toClient(at: Point3): Point | null;
  /** Names where the camera is and how it looks: it changes when the camera moves. */
  viewKey(): string;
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
  /** An eraser's sweep, or the Cells mode's, is under way: its undo step is open. */
  private sweeping = false;
  private beforeSweep: AnnotationsBefore | null = null;
  private toldFull = false;
  /** The Cells mode's drag: the cells it passed. */
  private cells: { grid: CellGrid; cells: Map<string, GridCell>; unfill: boolean } | null = null;
  /** The eraser's press is under way: where on the screen it last was. */
  private erasingFrom: Point | null = null;
  /** Where each point of the shape under way lay on the board when it was made (null: on nothing). */
  private anchors = new WeakMap<Point, Point3 | null>();
  /** The camera as it was when the shape under way began (`DrawToolBoard.viewKey`). */
  private viewAtPress = '';
  /** Screen pixels to a map pixel where the press began: the width the shape under way shows with. */
  private pressZoom = 1;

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
    // Atlas's undo history is the real store's.
    Object.defineProperty(this.view, 'temporal', { get: () => (deps.store() as { temporal?: unknown } | null)?.temporal });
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
    const client = { x: clientX, y: clientY };
    // A line waiting for its next click takes the press wherever it lands.
    if (this.gesture.active) {
      if (this.gesture.mode !== 'cells') this.apply(this.gesture.press(this.onScreen(client, keys)));
      return true;
    }
    if (mode === 'eraser') {
      this.beginSweep();
      this.erasingFrom = client;
      this.erase([client]);
      return true;
    }
    if (mode === 'stamp') {
      const hit = board.drawHit(clientX, clientY);
      if (hit) this.stamp(hit, surfaceOf(hit), keys);
      return true;
    }
    if (mode === 'cells') {
      const hit = board.drawHit(clientX, clientY);
      if (!hit || !hit.floor || !this.beginCells()) return true;
      const at = this.floorPointer(clientX, clientY, screen, keys);
      if (!at) { this.cells = null; return true; }
      this.beginSweep();
      this.apply(this.gesture.begin('cells', at));
      return true;
    }
    if (!isShapeMode(mode)) return true;
    // The pen and the shapes are drawn on the screen, as on glass, and thrown onto the board when they are done.
    const hit = board.drawHit(clientX, clientY);
    if (hit) this.pressZoom = board.zoomAt(hit.at);
    this.anchors = new WeakMap();
    this.viewAtPress = board.viewKey();
    this.apply(this.gesture.begin(mode, this.onScreen(client, keys)));
    return true;
  }

  /** The pointer moved (`pressed`: with the button down). */
  move(clientX: number, clientY: number, screen: Point, keys: DrawKeys): void {
    this.lastHover = { clientX, clientY };
    this.hovered(this.lastHover);
    if (this.erasingFrom) {
      // The eraser cuts what it passes on whatever surface is under it, from the ground onto a wall and on.
      const now = { x: clientX, y: clientY };
      this.erase([this.erasingFrom, now]);
      this.erasingFrom = now;
      return;
    }
    if (!this.gesture.active) return;
    if (this.gesture.mode === 'cells') {
      const at = this.floorPointer(clientX, clientY, screen, keys);
      if (at) this.apply(this.gesture.move(at));
      return;
    }
    this.apply(this.gesture.move(this.onScreen({ x: clientX, y: clientY }, keys)));
  }

  /** The button came up. */
  up(clientX: number, clientY: number, screen: Point, keys: DrawKeys): void {
    if (this.erasingFrom) { this.erasingFrom = null; this.endSweep(); return; }
    if (!this.gesture.active) { this.endSweep(); return; }
    if (this.gesture.mode === 'cells') {
      const at = this.floorPointer(clientX, clientY, screen, keys);
      this.apply(at ? this.gesture.release(at) : this.gesture.stop());
      return;
    }
    this.apply(this.gesture.release(this.onScreen({ x: clientX, y: clientY }, keys)));
  }

  /** The press was lost (a second finger, a cancelled pointer): a stroke, a dragged shape or a sweep is dropped with what it did. */
  lose(): void {
    if (this.erasingFrom) { this.erasingFrom = null; this.putBackSweep(); return; }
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
    this.erasingFrom = null;
    this.endSweep();
    this.cells = null;
    const board = this.deps.board();
    board?.showDrawing([]);
    board?.showScreenInk(null);
  }

  /**
   * The pointer as the gesture on the screen takes it: client pixels. A line's, a rectangle's or an ellipse's points are
   * placed where Atlas's Snap places them on what is under the pointer, shown on the screen there.
   */
  private onScreen(client: Point, keys: DrawKeys): DrawPointer {
    const state = this.view.getState();
    const constrain = switchApplies(state as never, 'drawConstrain', keys.shift);
    const snaps = state.drawTool?.mode !== 'pen' && !placesFreely(state as never, 'drawSnap', keys.alt);
    return { raw: client, placed: snaps ? this.snapped(client) : client, screen: client, zoom: 1, constrain };
  }

  /**
   * Where a shape's point under the screen's `client` snaps, on the screen: on the ground or a wall's top where Atlas's
   * grid places it (a cell's corners, middle and edges' middles); up a face by half cells, and along it to where the
   * grid's lines and the cells' middles cross it. Unmoved without a grid that snaps, or over nothing.
   */
  private snapped(client: Point): Point {
    const board = this.deps.board();
    const grid = this.snapGrid();
    if (!board || !grid) return client;
    const hit = board.drawHit(client.x, client.y);
    if (!hit) return client;
    let at: Point3;
    if (hit.floor || !hit.normal) {
      const point = snapDrawPoint(grid, { x: hit.at.x, y: hit.at.y }, false);
      at = { ...point, h: hit.top ? hit.at.h : board.groundAt(point.x, point.y) };
    } else {
      const half = grid.size / 2;
      at = { ...alongFace(grid, hit.at, hit.normal), h: Math.max(0, Math.round(hit.at.h / half) * half) };
    }
    return board.toClient(at) ?? client;
  }

  /** Where the pointer is on the ground, as the Cells mode takes it. */
  private floorPointer(clientX: number, clientY: number, screen: Point, keys: DrawKeys): DrawPointer | null {
    const board = this.deps.board();
    const state = this.view.getState();
    if (!board) return null;
    const raw = board.floorHit(clientX, clientY);
    if (!raw) return null;
    const placed = snapDrawPoint(this.snapGrid(), raw, placesFreely(state as never, 'drawSnap', keys.alt));
    return { raw, placed, screen, zoom: board.zoomAt({ ...raw, h: 0 }), constrain: switchApplies(state as never, 'drawConstrain', keys.shift) };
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

  /** What a step of the gesture does: the shape under way shown, the Cells mode's sweep worked, a shape thrown onto the board. */
  private apply(result: ReturnType<DrawGesture['move']>): void {
    const board = this.deps.board();
    switch (result.kind) {
      case 'none': return;
      case 'live': this.showLive(); return;
      case 'sweep': if (this.cells) this.sweepCells([result.from, result.to]); return;
      case 'cancel':
        board?.showDrawing([]);
        board?.showScreenInk(null);
        this.cells = null;
        this.endSweep();
        return;
      case 'finish': {
        let landed: string[] = [];
        if (this.cells) this.finishCells();
        else if (result.made) landed = this.land(result.made);
        this.endSweep();
        board?.showDrawing([]);
        board?.holdScreenInk(landed);
        return;
      }
    }
  }

  /** The shape under way, flat on the screen as it is drawn, in the tool's look (its width as it will be where the press began). */
  private showLive(): void {
    const shape = this.gesture.shape;
    const board = this.deps.board();
    if (!board) return;
    const state = this.view.getState();
    if (!shape || !state.drawTool) { board.showScreenInk(null); return; }
    this.anchor(shape.points);
    const drawing = liveDrawing({ ...shape, points: this.placed(shape.points) }, state.drawTool as never, drawCell(state.grid as never));
    if (!drawing) { board.showScreenInk(null); return; }
    const points = drawing.points.map(({ x, y }) => ({ x, y }));
    const closed = isClosedPath(points);
    board.showScreenInk({
      points,
      color: drawing.color ?? '#ffffff',
      width: Math.max(1, (drawing.width ?? 0) * this.pressZoom),
      opacity: drawing.opacity ?? 1,
      closed,
      fill: closed && !!drawing.fill,
      dash: (drawing.dash as ScreenInk['dash']) ?? null,
    });
  }

  /** Keeps where each new point of the shape under way lies on the board, while the camera is as it was when it was made. */
  private anchor(points: readonly Point[]): void {
    const board = this.deps.board();
    if (!board || board.viewKey() !== this.viewAtPress) return;
    for (const point of points) {
      if (this.anchors.has(point)) continue;
      this.anchors.set(point, board.drawHit(point.x, point.y)?.at ?? null);
    }
  }

  /** A shape's points where they show now: where the camera moved since they were made, where what they lay on shows. */
  private placed(points: readonly Point[]): Point[] {
    const board = this.deps.board();
    if (!board || board.viewKey() === this.viewAtPress) return points as Point[];
    return points.map((point) => {
      const at = this.anchors.get(point);
      return (at && board.toClient(at)) ?? point;
    });
  }

  // ── Writing ────────────────────────────────────────────────────────────────

  /** What a gesture made on the screen, thrown onto what is under it on the board: a drawing for each surface it covers, one undo step. */
  private land(made: MadeShape): string[] {
    const state = this.view.getState();
    const board = this.deps.board();
    if (!state.drawTool || !board) return [];
    const shape: MadeShape = { ...made, points: this.placed(made.points) };
    // Screen pixels: the pen's points thinned as it was drawn.
    const drawing = madeDrawing(shape, state.drawTool as never, drawCell(state.grid as never), 1) as DrawingInput | null;
    if (!drawing) return [];
    const pieces = projectedDrawings(drawing, isClosedPath(drawing.points), board);
    if (pieces.length === 0) return [];
    const objects = levelObjects(state as never) as never;
    if ((annotationRoom(objects) as { drawings: number }).drawings < pieces.length) { this.full(); return []; }
    return this.add(pieces);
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
      // On a face standing in it, on a wall's top lying on it.
      const board = this.deps.board();
      const flat = board ? flatten([hit.at], surface, board) : null;
      if (!flat) return;
      drawing = unflatten(madeStamp(flat.points[0]!, state.drawTool as never, cell) as DrawingInput, flat);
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

  /** The eraser passed along the screen's line through `path`: it cuts what it passes on each surface it covers there. */
  private erase(path: readonly Point[]): void {
    const board = this.deps.board();
    if (!board) return;
    for (const run of project(path, false, board).runs) {
      const flat = flatten(run.points, run.surface, board);
      if (flat) this.swept(flat.points.length === 1 ? { ...flat, points: [flat.points[0]!, flat.points[0]!] } : flat);
    }
  }

  /** The eraser passed along `flat`'s points on its surface (the ground's map pixels, a top's, or the face's plane). */
  private swept(flat: Flat): void {
    const { surface, points: path } = flat;
    const store = this.deps.store();
    if (!store) return;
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
      // On a wall's top it reaches what lies on that top; on a face what is painted on that face (a door's leaf: on that
      // leaf), worked in the face's plane. What is left is taken back to where it lies.
      const drawings: Record<string, any> = {};
      for (const [id, record] of Object.entries(objects.drawings)) {
        const extra = readDrawExtra(record);
        if (!extra) continue;
        if (surface.kind === 'top') {
          if (extra.top && Math.abs((extra.heights[0] ?? 0) - surface.h) <= 1) drawings[id] = record;
        } else if (surface.kind === 'wall' && flat.frame && !extra.top && extra.door === surface.door && onSameFace(record.points, extra, flat.frame, FACE_SLACK)) {
          drawings[id] = drawingInFrame(record, extra, flat.frame);
        }
      }
      const list = annotationList({ drawings, texts: {} } as never);
      if (list.length === 0) return;
      change = sweepChange(annotationIndex(list), { points: path, radius }, whole);
      added = ((change?.added ?? []) as DrawingInput[]).map((piece) => unflatten(piece, flat));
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

/**
 * The place along the upright face through `at` (looking along `normal`) nearest it where one of the grid's lines, or a
 * line through its cells' middles, crosses the face; `at` itself on a hex grid, or where none crosses near.
 */
function alongFace(grid: { type: string; size: number; offsetX: number; offsetY: number }, at: Point, normal: Point): Point {
  if (isHexGridType(grid.type)) return { x: at.x, y: at.y };
  const length = Math.hypot(normal.x, normal.y) || 1;
  const along = { x: normal.y / length, y: -normal.x / length };
  const half = grid.size / 2;
  let best: number | null = null;
  for (const [axis, offset] of [['x', grid.offsetX], ['y', grid.offsetY]] as const) {
    const d = along[axis];
    if (Math.abs(d) < 0.05) continue;
    const line = offset + Math.round((at[axis] - offset) / half) * half;
    const s = (line - at[axis]) / d;
    if (best === null || Math.abs(s) < Math.abs(best)) best = s;
  }
  if (best === null || Math.abs(best) > grid.size) return { x: at.x, y: at.y };
  return { x: at.x + along.x * best, y: at.y + along.y * best };
}

function isShapeMode(mode: string): mode is 'pen' | 'line' | 'rectangle' | 'ellipse' {
  return mode === 'pen' || mode === 'line' || mode === 'rectangle' || mode === 'ellipse';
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
