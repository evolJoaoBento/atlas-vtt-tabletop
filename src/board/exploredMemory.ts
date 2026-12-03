/**
 * What players have explored of the board's map, as the board holds it to draw (Atlas 0.18's explored memory). Atlas's own memory is
 * a texture on the graphics device of the Atlas view that holds the map, which records what the tokens see and saves it as a PNG
 * mask (`exploredMask`, `exploredMasks` by level) two seconds after it changes; the board reads that saved mask, one coverage byte per
 * texel (white with the coverage as alpha, texel for texel the memory's own: Atlas's `exploredGrid`).
 *
 * The board does not record what tokens see (that is Atlas's engine's; live exploration shows once the engine has saved it). What it
 * does on its own is the hand's edits: a stroke of the Wall tool's Explored memory mode is Atlas's own edit (`editExplored` of the
 * view's lighting, one undo step in Atlas's history: the store's count of edits, `exploredEdits`), and the same edit is applied here
 * at once, to the coverage the board draws, so it shows ahead of the engine's save. Each such edit is kept as the texels it changed
 * (Atlas's `ExploredEditStack`, `packCoverage`, `travelledCoverage`), so undo and redo of it show at once too; what Atlas's own
 * window did, or what sight recorded since, shows when its next save changes the mask (the board then reads that mask anew).
 *
 * Nothing is read or held while the scene is unlit or keeps no memory, and a scene with no saved mask holds no coverage at all.
 */
import { decodeExploredMask } from '../../packages/atlas-host/src/lighting/exploredMemory';
import { editPolygons, ExploredEditStack, MAX_STEP_SERIAL, packCoverage, travelledCoverage, unpackCoverage, type ExploredEdit, type ExploredStep } from '../atlasPort/app/lighting/exploredEdits';
import type { ExploredShapes } from '../atlasPort/app/vision/exploredShapes';
import { shapesCoverage, shapesRegion } from './exploredSight';
import { exploredMemoryEditable } from '../atlasPort/app/lighting/sceneLightingOptions';
import { exploredMaskOf, hasLevels, resolveLevel, viewedLevelId } from '../atlasPort/app/levels/sceneLevels';
import { HISTORY_LIMIT } from '../atlasPort/app/stores/history';

interface Point { x: number; y: number }

/** A texel counts as explored from this coverage (0..255) on: more than half (the players' reader's rule, `EXPLORED_COVERAGE`). */
const EXPLORED_COVERAGE = 128;
/** Sight is stamped at most this often (ms), as Atlas stamps a drag's (`EXPLORED_STAMP_MS`). */
const SIGHT_STAMP_MS = 100;
/** What sight saw while a mask decodes is kept to stamp again over it, at most this much (Atlas's `MAX_RECORDED_WHILE_LOADING`). */
const MAX_SIGHT_WHILE_LOADING = 64;

/** Longest side of the memory in texels (Atlas's `MAX_TEXELS`): the memory is drawn dim and soft, so this is plenty. */
const MAX_TEXELS = 2048;

/** The memory's texels over a map of `size`, as Atlas's `exploredGrid` has them. */
export function exploredGrid(size: { width: number; height: number }): { columns: number; rows: number; scale: number } {
  const scale = Math.min(1, MAX_TEXELS / Math.max(size.width, size.height, 1));
  return { columns: Math.max(1, Math.ceil(size.width * scale)), rows: Math.max(1, Math.ceil(size.height * scale)), scale };
}

/** What the board draws of the memory: one coverage byte per texel over the map, `version` changing with every change of it. */
export interface ExploredSnapshot {
  readonly coverage: Uint8Array;
  readonly columns: number;
  readonly rows: number;
  readonly version: number;
  /**
   * The texels that what tokens saw (`sighted`) gave the memory since the memory was last taken from Atlas's save or edited (1 where
   * so, else 0), null where there are none. Players are shown these before Atlas's own save of them reaches the picture they see.
   */
  readonly fresh: Uint8Array | null;
}

/** A rectangle of texels. */
export interface Region { x: number; y: number; width: number; height: number }

/** Atlas's store as far as the memory reads it (any version; a missing member reads as "no memory"). */
export type ExploredState = Record<string, any>;

interface HostStore {
  getState(): ExploredState;
  subscribe(listener: (state: ExploredState, previous: ExploredState) => void): () => void;
}

/** What the memory asks of the board's view. */
export interface ExploredDeps {
  /** The store of the Atlas view that holds the board's map, and the view itself (for its lighting); null while none does. */
  view(): { atlasStore: HostStore; renderer?: unknown } | null;
  /** The level the board shows (null: the scene has none). */
  level(): string | null;
  /** The map's size in map pixels; null while none is loaded. */
  size(): { width: number; height: number } | null;
  /** The coverage the board draws changed (null: there is none to draw). */
  changed(snapshot: ExploredSnapshot | null): void;
  /** Reads a saved mask into coverage (tests give their own; the browser's decoder is the default). */
  decode?(dataUrl: string): Promise<{ width: number; height: number; coverage: Uint8Array }>;
  /** The clock sight's pacing reads, in ms (the page's by default); tests give their own. */
  now?(): number;
}

type Editor = (edit: ExploredEdit) => boolean;

/**
 * The edit of Atlas's explored memory by hand on a view's lighting (`LightingRenderer.editExplored`, reached as the player visibility
 * reader reaches the lighting: duck-typed, since it is private). Null where the view has no lighting engine that remembers.
 */
export function exploredEditorOf(view: { renderer?: unknown } | null): Editor | null {
  const field = (target: unknown, name: string): unknown => (typeof target === 'object' || typeof target === 'function') && target !== null ? (target as Record<string, unknown>)[name] : undefined;
  const own = field(view?.renderer, 'lighting');
  const controller = typeof field(own, 'playerSight') === 'function' ? own : field(field(view?.renderer, 'lightingFeature'), 'controller');
  const lighting = field(controller, 'renderer');
  const edit = field(lighting, 'editExplored');
  return typeof edit === 'function' ? (change) => (edit as Editor).call(lighting, change) === true : null;
}

/** How a shape's coverage (0..255) over a region of the memory is worked out; tests give a pure one (the canvas is the browser's). */
export type Stamper = (polygons: readonly (readonly Point[])[], region: Region, sx: number, sy: number) => Uint8Array;

/** The rasterised coverage (0..255) of `polygons` over `region` of a memory scaled by `sx` and `sy`, anti-aliased as Atlas's stamps are. */
const canvasStamp: Stamper = (polygons, region, sx, sy) => {
  const canvas = new OffscreenCanvas(region.width, region.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return new Uint8Array(region.width * region.height);
  context.translate(-region.x, -region.y);
  context.scale(sx, sy);
  context.fillStyle = '#fff';
  // One path, filled non-zero: the capsules of a brush stroke overlap and are one area.
  context.beginPath();
  for (const polygon of polygons) {
    polygon.forEach((point, index) => (index === 0 ? context.moveTo(point.x, point.y) : context.lineTo(point.x, point.y)));
    context.closePath();
  }
  context.fill('nonzero');
  const { data } = context.getImageData(0, 0, region.width, region.height);
  const out = new Uint8Array(region.width * region.height);
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4 + 3]!;
  return out;
};

let stamp: Stamper = canvasStamp;

/** Replaces how coverage is rasterised (null: the canvas again). */
export function setStamper(stamper: Stamper | null): void {
  stamp = stamper ?? canvasStamp;
}

/** The texels the polygons touch, cut to the memory; null when they lie outside it. */
function regionOf(polygons: readonly (readonly Point[])[], sx: number, sy: number, columns: number, rows: number): Region | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const polygon of polygons) {
    for (const { x, y } of polygon) {
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
  }
  if (!Number.isFinite(minX)) return null;
  const x0 = Math.max(0, Math.floor(minX * sx));
  const y0 = Math.max(0, Math.floor(minY * sy));
  const x1 = Math.min(columns, Math.ceil(maxX * sx));
  const y1 = Math.min(rows, Math.ceil(maxY * sy));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

const read = (coverage: Uint8Array, columns: number, region: Region): Uint8Array => {
  const out = new Uint8Array(region.width * region.height);
  for (let row = 0; row < region.height; row++) out.set(coverage.subarray((region.y + row) * columns + region.x, (region.y + row) * columns + region.x + region.width), row * region.width);
  return out;
};

const write = (coverage: Uint8Array, columns: number, region: Region, texels: Uint8Array): void => {
  for (let row = 0; row < region.height; row++) coverage.set(texels.subarray(row * region.width, (row + 1) * region.width), (region.y + row) * columns + region.x);
};

/**
 * Takes `edit` into `coverage` (a memory of `columns` by `rows` texels over a map of `size`) as Atlas's stamps do: Reveal keeps the larger
 * coverage (`max`), Forget takes away the share the shape covers (`erase`), edges anti-aliased. Returns the texels it changed, before and
 * after (null where it changed none: outside the map, or nothing to change).
 */
export function applyEditTo(coverage: Uint8Array, columns: number, rows: number, size: { width: number; height: number }, edit: ExploredEdit): { region: Region; before: Uint8Array; after: Uint8Array } | null {
  const sx = columns / Math.max(size.width, 1);
  const sy = rows / Math.max(size.height, 1);
  const polygons = editPolygons(edit, size);
  const region = regionOf(polygons, sx, sy, columns, rows);
  if (!region) return null;
  const covered = stamp(polygons, region, sx, sy);
  const before = read(coverage, columns, region);
  const after = new Uint8Array(before.length);
  for (let i = 0; i < after.length; i++) {
    after[i] = edit.mode === 'reveal' ? Math.max(before[i]!, covered[i]!) : Math.round(before[i]! * (1 - covered[i]! / 255));
  }
  if (after.every((value, i) => value === before[i])) return null;
  write(coverage, columns, region, after);
  return { region, before, after };
}

type LocalStep = ExploredStep<Region>;

export class BoardExplored {
  private coverage: Uint8Array | null = null;
  private columns = 0;
  private rows = 0;
  private version = 0;
  /** Which map and level the coverage is of, and the saved mask it was read from (undefined: none read). */
  private scene = '';
  private loaded: string | null | undefined = undefined;
  /** Bumped by every change of the coverage that outruns a decode in flight, so a mask decoded too late is dropped. */
  private generation = 0;
  private readonly steps = new ExploredEditStack<LocalStep>(HISTORY_LIMIT);
  /**
   * Which edit of the scene last changed what, per texel while steps are held: sight stamps the newest edit's serial (scaled by how much
   * of the texel it covers) into it, so a texel reads "last seen while edit n was the newest" and undo never takes away what the party
   * has seen since (Atlas's `ExploredSteps.seen`). Held only while there are steps.
   */
  private seen: Uint8Array | null = null;
  /** What sight stamped since the coverage was last taken from Atlas's save or an edit (`ExploredSnapshot.fresh`). */
  private fresh: Uint8Array | null = null;
  private freshCount = 0;
  /** Sight recorded and not yet stamped (its turn has not come), the clock of the last stamp, and what stamps cost. */
  private waitingSight: ExploredShapes | null = null;
  private lastStamp = -Infinity;
  private stampCost = 0;
  private sightTimer: ReturnType<typeof setTimeout> | null = null;
  /** What sight saw while a saved mask was being read, to stamp over it once it is in (Atlas's `recordedWhileLoading`). */
  private sightWhileLoading: ExploredShapes[] = [];
  /** The store's count of edits the coverage stands at. */
  private revision = 0;
  private serial = 0;
  /** A saved mask is being decoded, and the edits made meanwhile (they are applied over it once it is in). */
  private decoding = false;
  private waiting: { edit: ExploredEdit; count: number }[] = [];
  private stop: (() => void) | null = null;
  private watched: HostStore | null = null;
  private disposed = false;

  constructor(private readonly deps: ExploredDeps) {}

  /** Follows the store of the view that holds the map; asked again whenever the view, the map, the level or the store may have changed. */
  refresh(): void {
    if (this.disposed) return;
    const view = this.deps.view();
    const store = view?.atlasStore ?? null;
    if (store !== this.watched) {
      this.stop?.();
      this.stop = null;
      this.watched = store;
      if (store) this.stop = store.subscribe((state, previous) => this.follow(state, previous));
    }
    this.read(store?.getState() ?? null);
  }

  /** The coverage as it is now (none: nothing explored, or the scene remembers nothing). */
  get snapshot(): ExploredSnapshot | null {
    return this.coverage ? { coverage: this.coverage, columns: this.columns, rows: this.rows, version: this.version, fresh: this.freshCount > 0 ? this.fresh : null } : null;
  }

  /** The store's count of edits of the memory (what Atlas's undo history moves). */
  get count(): number {
    return this.watched?.getState().exploredEdits ?? 0;
  }

  /** The scene keeps explored memory the board can show: lit, and remembering. */
  get keeps(): boolean {
    const state = this.watched?.getState();
    return !!state?.lighting && exploredMemoryEditable(state.lighting);
  }

  /** The level whose memory this is: the board's own, for a scene with levels. */
  private levelId(state: ExploredState): string | null {
    return hasLevels(state.levels) ? resolveLevel(state.levels, this.deps.level()) : null;
  }

  /**
   * Whether a stroke can be edited here now: the scene keeps memory, Atlas's lighting is running in the view that holds the map, and
   * that view shows the level the board shows (Atlas's memory is the texture of the level its view shows).
   */
  get editable(): boolean {
    return this.why() === null;
  }

  /** Why a stroke cannot be edited now, or null: 'memory' (the scene does not remember), 'engine' (no lighting engine to edit), 'level' (another level than Atlas's view shows). */
  why(): 'memory' | 'engine' | 'level' | null {
    const view = this.deps.view();
    const state = view?.atlasStore.getState();
    if (!state?.lighting || !exploredMemoryEditable(state.lighting)) return 'memory';
    if (!exploredEditorOf(view)) return 'engine';
    if (hasLevels(state.levels) && this.levelId(state) !== viewedLevelId(state)) return 'level';
    return null;
  }

  /**
   * Edits the memory by hand, as Atlas does: the view's lighting applies it (one undo step of Atlas's history), and the board's
   * coverage takes the same edit at once. False where Atlas changed nothing (outside the map, the memory not in yet) or cannot edit here.
   */
  edit(edit: ExploredEdit): boolean {
    const view = this.deps.view();
    const store = view?.atlasStore;
    const size = this.deps.size();
    const editor = exploredEditorOf(view);
    if (!store || !size || !editor || this.why() !== null) return false;
    this.read(store.getState());
    const before = store.getState().exploredEdits ?? 0;
    if (!editor(edit)) return false;
    // The view's lighting wrote the count (a step of Atlas's history); the board's coverage follows the same edit.
    const count = store.getState().exploredEdits ?? before;
    this.revision = count;
    this.apply(edit, size, count);
    return true;
  }

  /**
   * Forget explored areas was asked and Atlas's lighting answered with an edit (the count moved from `before`): the board's coverage is
   * cleared at once, as one step of its own. Where the count did not move, Atlas dropped the saved mask and the board reads that.
   */
  forgot(before: number): void {
    const store = this.deps.view()?.atlasStore;
    const state = store?.getState();
    const size = this.deps.size();
    if (!state || !size || (state.exploredEdits ?? 0) === before) { if (state) this.read(state); return; }
    this.read(state);
    this.revision = state.exploredEdits ?? 0;
    this.apply({ mode: 'forget', area: 'everything' }, size, this.revision);
  }

  /** Applies `edit` to the coverage and keeps what it changed as step `count`. */
  private apply(edit: ExploredEdit, size: { width: number; height: number }, count: number): void {
    // A saved mask is still being read: the edit goes on top of it once it is in.
    if (this.decoding) { this.waiting.push({ edit, count }); return; }
    // Nothing explored: nothing to forget.
    if (!this.coverage && edit.mode === 'forget') return;
    // The steps can tell only so many edits apart (Atlas's `ExploredSteps.full`): before that runs out, the older ones can no longer be undone.
    if (this.serial >= MAX_STEP_SERIAL) this.clearSteps();
    const created = !this.coverage;
    if (!this.coverage) {
      const grid = exploredGrid(size);
      this.columns = grid.columns;
      this.rows = grid.rows;
      this.coverage = new Uint8Array(grid.columns * grid.rows);
    }
    const changed = applyEditTo(this.coverage, this.columns, this.rows, size, edit);
    if (!changed) {
      // Nothing marked on a memory that held nothing: it still holds nothing.
      if (created) this.coverage = null;
      return;
    }
    const { region, before, after } = changed;
    this.generation++;
    this.steps.record(count, { region, before: packCoverage(before), after: packCoverage(after), serial: ++this.serial });
    this.version++;
    this.deps.changed(this.snapshot);
  }

  /** The steps go, with what was known of sight since (`ExploredSteps.clear`). */
  private clearSteps(): void {
    this.steps.clear();
    this.seen = null;
    this.serial = 0;
  }

  /** What tokens see now is recorded in Atlas's memory: stamped in at once when it is its turn, else the last waits for it. Sight is never an edit: no step, no write. */
  sighted(shapes: ExploredShapes | null): void {
    if (this.disposed || !shapes || !this.keeps) return;
    const now = (this.deps.now ?? (() => performance.now()))();
    // Atlas stamps a drag's sight at most every EXPLORED_STAMP_MS (100): each stamp is some work, which a long one raises.
    const gap = Math.max(SIGHT_STAMP_MS, this.stampCost * 4);
    if (now - this.lastStamp < gap) {
      this.waitingSight = shapes;
      this.sightTimer ??= setTimeout(() => { this.sightTimer = null; this.stampWaiting(); }, gap - (now - this.lastStamp) + 5);
      return;
    }
    this.waitingSight = null;
    this.stampSight(shapes);
  }

  /** Stamps the sight that waited for its turn; true when it did. */
  stampWaiting(): boolean {
    const shapes = this.waitingSight;
    this.waitingSight = null;
    if (!shapes || this.disposed || !this.keeps) return false;
    this.stampSight(shapes);
    return true;
  }

  private stampSight(shapes: ExploredShapes): void {
    const size = this.deps.size();
    const store = this.watched?.getState();
    if (!size || !store || this.why() !== null) return;
    this.read(store);
    // A saved mask is on its way in: what is seen meanwhile is drawn again over it (the oldest go past the cap).
    if (this.decoding) { this.sightWhileLoading = [...this.sightWhileLoading.slice(1 - MAX_SIGHT_WHILE_LOADING), shapes]; return; }
    const started = (this.deps.now ?? (() => performance.now()))();
    this.lastStamp = started;
    if (this.stampInto(shapes, size)) {
      this.version++;
      this.deps.changed(this.snapshot);
    }
    this.stampCost = (this.deps.now ?? (() => performance.now()))() - started;
  }

  /** Takes `shapes` into the coverage as Atlas's stamp does (`max`), marking what it recorded as seen and fresh; true when the coverage changed. */
  private stampInto(shapes: ExploredShapes, size: { width: number; height: number }): boolean {
    const created = !this.coverage;
    if (!this.coverage) {
      const grid = exploredGrid(size);
      this.columns = grid.columns;
      this.rows = grid.rows;
      this.coverage = new Uint8Array(grid.columns * grid.rows);
    }
    const sx = this.columns / Math.max(size.width, 1);
    const sy = this.rows / Math.max(size.height, 1);
    const region = shapesRegion(shapes, sx, sy, this.columns, this.rows);
    const covered = region ? shapesCoverage(shapes, region, sx, sy, stamp) : null;
    if (!region || !covered) {
      if (created) this.coverage = null;
      return false;
    }
    const { columns } = this;
    // The newest edit's serial, scaled by how much of a texel the sight covers: `seen >= step.serial` reads "seen since that edit".
    if (this.steps.size > 0) {
      this.seen ??= new Uint8Array(this.columns * this.rows);
      for (let row = 0; row < region.height; row++) {
        for (let col = 0; col < region.width; col++) {
          const at = (region.y + row) * columns + region.x + col;
          this.seen[at] = Math.max(this.seen[at]!, Math.round(covered[row * region.width + col]! / 255 * this.serial));
        }
      }
    }
    let changed = false;
    for (let row = 0; row < region.height; row++) {
      for (let col = 0; col < region.width; col++) {
        const mine = covered[row * region.width + col]!;
        if (mine === 0) continue;
        const at = (region.y + row) * columns + region.x + col;
        if (mine > this.coverage[at]!) { this.coverage[at] = mine; changed = true; }
        if (this.coverage[at]! >= EXPLORED_COVERAGE && (this.fresh?.[at] ?? 0) !== 1) {
          this.fresh ??= new Uint8Array(this.columns * this.rows);
          if (this.fresh[at] === 0) this.freshCount++;
          this.fresh[at] = 1;
          changed = true;
        }
      }
    }
    if (!changed && created) this.coverage = null;
    if (changed) this.generation++;
    return changed;
  }

  /** What sight stamped no longer counts as given before Atlas's save of it reaches the players' picture (the memory was taken from the mask, or edited). */
  private forgetFresh(): void {
    if (this.freshCount === 0) return;
    this.fresh = null;
    this.freshCount = 0;
    this.version++;
  }

  /** The store changed: the count of edits (undo and redo move it), or the saved mask. */
  private follow(state: ExploredState, previous: ExploredState): void {
    if (state.exploredEdits !== previous.exploredEdits) {
      this.forgetFresh();
      this.travel(state.exploredEdits ?? 0);
    }
    // Most writes of the store (a token dragged, a drawing) change none of what the memory reads: they cost it nothing.
    if (state.lighting === previous.lighting && state.mapPath === previous.mapPath && state.mapLoaded === previous.mapLoaded && state.isMapLoading === previous.isMapLoading
      && state.exploredMask === previous.exploredMask && state.exploredMasks === previous.exploredMasks && state.levels === previous.levels && state.viewedLevel === previous.viewedLevel) return;
    this.read(state);
  }

  /** The count of edits changed without an edit here: undo or redo. Each step of ours between is taken back or made again. */
  private travel(count: number): void {
    const from = this.revision;
    this.revision = count;
    if (count === from || !this.coverage) return;
    const steps = this.steps.path(from, count);
    if (steps.length === 0) return;
    for (const step of steps) {
      const length = step.region.width * step.region.height;
      const texels = { before: unpackCoverage(step.before, length), after: unpackCoverage(step.after, length), serial: step.serial };
      const current = read(this.coverage, this.columns, step.region);
      const seen = this.seen && read(this.seen, this.columns, step.region);
      write(this.coverage, this.columns, step.region, travelledCoverage(texels, current, seen, count < from));
    }
    this.generation++;
    this.version++;
    this.deps.changed(this.snapshot);
  }

  /** Reads the saved mask of the level shown, when the scene, the level or the mask changed. */
  private read(state: ExploredState | null): void {
    const keeps = !!state?.lighting && exploredMemoryEditable(state.lighting) && state.mapLoaded !== false && state.isMapLoading !== true;
    if (!state || !keeps) {
      if (this.coverage || this.loaded !== undefined) this.release();
      return;
    }
    const level = this.levelId(state);
    const scene = `${state.mapPath ?? ''}|${level ?? ''}`;
    if (scene !== this.scene) {
      this.scene = scene;
      this.clearSteps();
      this.forgetFresh();
      this.sightWhileLoading = [];
      this.revision = state.exploredEdits ?? 0;
      this.loaded = undefined;
      this.generation++;
      // Another map or level: nothing of the last one's memory stays while this one's mask is read.
      if (this.coverage) { this.coverage = null; this.version++; this.deps.changed(null); }
    }
    const mask = exploredMaskOf(state as never, level);
    const saved = typeof mask === 'string' ? mask : null;
    if (saved === this.loaded) return;
    this.loaded = saved;
    const generation = ++this.generation;
    this.decoding = false;
    this.waiting = [];
    if (saved === null) {
      // The saved memory is gone (forgotten): so is the coverage.
      if (this.coverage) { this.coverage = null; this.version++; this.deps.changed(null); }
      return;
    }
    this.decoding = true;
    void (this.deps.decode ?? decodeExploredMask)(saved).then((image) => {
      if (this.disposed || generation !== this.generation || saved !== this.loaded) return;
      this.decoding = false;
      // What sight stamped that the saved mask does not hold (yet) stays fresh; what it holds is the memory's own now.
      if (this.fresh && (image.width !== this.columns || image.height !== this.rows)) this.forgetFresh();
      if (this.seen && (image.width !== this.columns || image.height !== this.rows)) this.seen = null;
      const held = this.coverage;
      this.coverage = image.coverage;
      this.columns = image.width;
      this.rows = image.height;
      if (this.fresh && held) {
        // What sight stamped since the save the mask is of stays in the coverage; a texel the mask holds now is retired from the picture's
        // lift one save later (it is Atlas's own then), not at once: the players' reader decodes the same mask a moment after this does.
        let count = 0;
        for (let i = 0; i < this.fresh.length; i++) {
          const mark = this.fresh[i]!;
          if (mark === 0) continue;
          if (mark === 2) { this.fresh[i] = 0; continue; }
          if (image.coverage[i]! >= EXPLORED_COVERAGE) this.fresh[i] = 2;
          else image.coverage[i] = Math.max(image.coverage[i]!, held[i]!);
          count++;
        }
        this.freshCount = count;
      }
      this.version++;
      this.deps.changed(this.snapshot);
      const size = this.deps.size();
      const waiting = this.waiting.splice(0);
      if (size) for (const { edit, count } of waiting) this.apply(edit, size, count);
      const sights = this.sightWhileLoading.splice(0);
      if (size && sights.length > 0 && sights.reduce((changed, shapes) => this.stampInto(shapes, size) || changed, false)) { this.version++; this.deps.changed(this.snapshot); }
    }, (error: unknown) => {
      if (generation === this.generation) this.decoding = false;
      console.error('Tabletop: could not read the explored areas of this scene', error);
    });
  }

  private release(): void {
    this.decoding = false;
    this.waiting = [];
    this.loaded = undefined;
    this.scene = '';
    this.generation++;
    this.clearSteps();
    this.forgetFresh();
    this.sightWhileLoading = [];
    this.waitingSight = null;
    if (this.coverage) { this.coverage = null; this.version++; this.deps.changed(null); }
  }

  dispose(): void {
    this.disposed = true;
    this.stop?.();
    this.stop = null;
    this.watched = null;
    this.coverage = null;
    this.fresh = null;
    this.freshCount = 0;
    this.waitingSight = null;
    if (this.sightTimer !== null) clearTimeout(this.sightTimer);
    this.sightTimer = null;
    this.clearSteps();
  }
}
