/**
 * Atlas's Wall tool (W) on the GM's 3D board, Walls mode: Atlas 0.21's own chain and stroke (`WallTool`), the session that
 * makes a chain one undo step (`WallDrawingSession`), the selection, joint drag and door placement of its walls
 * (`WallInteraction`, `DoorPlacement`), its wall menu (`lightingMenus`), the wall ends it snaps to (`wallEnds`) and its
 * bars (`wallToolBar.tsx`), all copied. What is not copied is Atlas's Pixi layer: `WallEditor`'s press handling (here, in the
 * same order and with the same rules) and `WallRenderer` (here, `WallStandIn`, which the board draws as a screen overlay).
 *
 * - Walls are drawn on the floor: a press places a corner where the pointer's ray meets the ground (or a raised shape's top)
 *   of the level shown. A press on a wall's end or line is found where the walls are seen, on the screen (`wallPick.ts`),
 *   with Atlas's reaches in screen pixels.
 * - Everything is written with Atlas's own store actions (`addObject('walls')`, `patchObject`, `removeObjects`, `editWalls`),
 *   so Atlas's map, the board and the players see the same walls, and one chain, one drag or one split is one undo step.
 * - The tool reads its map's store through a view: Atlas's map, with the board's tool, level and Walls mode, so taking up the
 *   tool here changes nothing of Atlas's map's tool; what is written lands on the board's level.
 */
import type { StoreApi } from 'zustand';
import type { App } from 'obsidian';
import { WallTool } from '../atlasPort/app/tools/WallTool';
import { t } from '../atlasPort/shims/i18n';
import { MAX_LIGHT_ZONES } from '../atlasPort/app/lighting/lightZones';
import { MAX_LEVEL_SURFACES } from '../atlasPort/app/levels/levelSurfaces';
import { WallDrawingSession } from '../atlasPort/app/pixi/lighting/WallDrawingSession';
import { WallInteraction } from '../atlasPort/app/pixi/vision/WallInteraction';
import { DoorPlacement } from '../atlasPort/app/pixi/vision/DoorPlacement';
import { showWallMenu, wallMenuAt } from '../atlasPort/app/pixi/lighting/lightingMenus';
import { splitWall } from '../atlasPort/app/pixi/lighting/wallEdits';
import { chainEndingAt, wallEndNear, wallEndReach } from '../atlasPort/app/pixi/lighting/wallEnds';
import { DEFAULT_LIGHTING_TOOL, lightingTapPlacing } from '../atlasPort/app/lighting/lightingTool';
import { openShapeOf, type OpenShape, type OpenShapeControls } from '../atlasPort/app/pixi/utils/openShape';
import { fingerReaches } from '../atlasPort/app/pixi/utils/pointerReach';
import { watchInput } from '../atlasPort/app/packages/components/primitives/lastInput';
import type { TapPlacing } from '../atlasPort/app/types/tapPlacing';
import { placesFreely } from '../atlasPort/app/types/toolSwitches';
import { levelObjects } from '../atlasPort/app/levels/levelObjects';
import { hasLevels, resolveLevel, viewedLevelId, type LevelView } from '../atlasPort/app/levels/sceneLevels';
import { EventEmitter } from '../atlasPort/app/utils/typedEmitter';
import { wallList } from '../atlasPort/app/vision/wallList';
import { abandonHistoryTransaction } from '../atlasPort/app/stores/history';
import { emissionOf, chosenLightPreset, lightPresetsOnMap } from '../atlasPort/app/lighting/lightPresetChoice';
import { mapLightPresets } from '../atlasPort/app/services/mapCollectionRules';
import { GENERIC_LIGHT_PRESETS } from '../atlasPort/app/gameSystems/lightPresets/generic';
import { lightZoneList } from '../atlasPort/app/lighting/lightZones';
import { readLight } from '../atlasPort/app/lighting/lightingObjects';
import { areaHandlePoint } from '../atlasPort/app/vision/polygonArea';
import type { PopoverAnchor, PopoverAnchors } from '../atlasPort/shims/lightPopoverPosition';
import { markOf, pickWallEnd, pickWallLine, type Project, type WallLike, type WallMarks } from './wallPick';
import { BoardLights } from './wallLights';
import { BoardZones, zoneRecord } from './wallZones';
import { OPENING_SPEC } from './wallOpenings';
import { BoardRings } from './wallRings';
import { wallSpaces } from '../atlasPort/app/lighting/wallSpaces';
import { BoardRooms } from './wallRooms';
import type { BucketPicture } from './wallBucket';
import { experimentalFeatureOn } from '../atlasPort/app/experimental/experimentalFeatures';
import { bucketGraduated } from './wallBucket';
import { SettingsService } from '../atlasPort/shims/settingsService';
import { BoardMemoryBrush } from './wallExplored';
import type { BoardExplored } from './exploredMemory';
import type { Point3 } from './drawSurface';

export type { WallMark, WallMarks } from './wallPick';

interface Point { x: number; y: number }

/** Atlas's store, as far as the Wall tool reads and writes it (any version that has the tool). */
export type AtlasWallState = Record<string, any> & LevelView;
type Listener = (state: AtlasWallState, previous: AtlasWallState) => void;

/** What the tool asks of the board. */
export interface WallToolBoard {
  /** The place on the ground (or a raised shape's top) under the pointer, map pixels. */
  floorHit(clientX: number, clientY: number): Point | null;
  /** Screen pixels to a map pixel at `at`. */
  zoomAt(at: Point3): number;
  /** The height of the ground at a place of the map. */
  groundAt(x: number, y: number): number;
  /** Where places of the map show on the screen (client pixels), at their foot: null where one is behind the camera. */
  projector(): Project;
  /** The cursor over a ring handle of the open light (null: the board's own). */
  ringCursor(cursor: string | null): void;
  /** Shows the walls' marks over the board (null: hides them). */
  showWallMarks(marks: WallMarks | null): void;
  notice(text: string): void;
  /** The light whose bulb is under the pointer. */
  lightAt(clientX: number, clientY: number): string | null;
  /** Where the bulb of a placed light is on the screen (client pixels) and how big it shows. */
  lightPoint(id: string): PopoverAnchor | null;
  /** The board's canvas (what a held zone corner watches for a lost pointer). */
  canvasElement(): HTMLCanvasElement;
  /** Names where the camera is and how it looks. */
  viewKey(): string;
  /** The picture of the level shown as the Rooms bucket pours over it; null where the art cannot be read (no picture, a video, a tainted one). */
  bucketPicture(): BucketPicture | null;
}

export interface WallToolDeps {
  /** Obsidian's app: the rules of the map's collection give the lights the Lights mode offers. */
  app(): App | null;
  /** The store of the Atlas view that holds the board's map; null while none does. */
  store(): StoreApi<AtlasWallState> | null;
  /** Whether the board shows the GM's view (not the players' look of session view). */
  gmView(): boolean;
  board(): WallToolBoard | null;
  /** The level the board shows (null: the scene has none). */
  level(): string | null;
  /** What players have explored of the board's map, which the Explored memory mode edits (`exploredMemory.ts`); absent where the board holds none. */
  explored?(): BoardExplored | null;
  /** Game units a grid square spans on this map (the light rings' scale); 5 when not given. */
  unitDistance?(): number;
  /** The tool was put down or taken up from within: the board follows. */
  changed(): void;
  /** Whether Atlas's lighting is on in the scene: its light markers then take a press with any tool. */
  lightingOn?(): boolean;
}

/** Keys held with the pointer. */
export interface WallKeys {
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
}

const EMPTY: AtlasWallState = {};

/** The walls of the level the state shows, by id. */
const wallsOf = (state: AtlasWallState): Record<string, any> => (levelObjects(state as never) as { walls?: Record<string, any> }).walls ?? {};

/**
 * What Atlas's `WallRenderer` is to its wall editor and interaction, for the board: it finds the walls under the pointer
 * (on the screen), keeps which are selected, and what is being drawn; the board draws it all (`marks`).
 */
class WallStandIn {
  /** Screen pixels per map pixel where the pointer is: what the copies' reaches in map pixels are made with. */
  zoom = 1;
  /** Where the pointer is on the screen: what a press is looked for under. */
  client: Point | null = null;
  selected: ReadonlySet<string> = new Set();
  anchor: Point | null = null;
  cursor: { x: number; y: number; snapped: boolean } | null = null;
  stroke: Point[] = [];
  door: { p1: Point; p2: Point; type: 'door' | 'secret-door' } | null = null;

  constructor(private readonly host: { walls(): readonly WallLike[]; project(): Project | null; changed(): void }) {}

  hitTestWalls(_x: number, _y: number): string | null {
    const project = this.host.project();
    return this.client && project ? pickWallLine(this.host.walls(), project, this.client) : null;
  }

  hitTestVertices(_x: number, _y: number): { wallId: string; vertex: 'p1' | 'p2' } | null {
    const project = this.host.project();
    return this.client && project ? pickWallEnd(this.host.walls(), project, this.client) : null;
  }

  setSelectedWalls(ids: readonly string[]): void {
    this.selected = new Set(ids);
    this.host.changed();
  }

  forceRedraw(): void {
    this.host.changed();
  }

  /** Atlas's `WallPreview`: the rubber line of the chain under way, the stroke, and the door being placed. */
  readonly preview = {
    setAnchor: (point: Point): void => { this.anchor = { x: point.x, y: point.y }; this.cursor = null; this.host.changed(); },
    moveCursor: (x: number, y: number, snapped: boolean): void => { this.cursor = { x, y, snapped }; this.host.changed(); },
    clear: (): void => { this.anchor = null; this.cursor = null; this.host.changed(); },
    startStroke: (x: number, y: number): void => { this.stroke = [{ x, y }]; this.host.changed(); },
    addStrokePoint: (x: number, y: number): void => { this.stroke.push({ x, y }); this.host.changed(); },
    clearStroke: (): void => { this.stroke = []; this.host.changed(); },
    showDoor: (p1: Point, p2: Point, type: 'door' | 'secret-door'): void => { this.door = { p1, p2, type }; this.host.changed(); },
    clearDoor: (): void => { this.door = null; this.host.changed(); },
  };
}

/** How long the walls must rest before the rock's shade is found anew, in milliseconds (Atlas's `ROOMS_REST_MS`). */
const ROCK_REST_MS = 120;

interface SegmentEvent { p1: Point; p2: Point; type: string; chainId: string }

/** The modes of the tool the board has: Atlas's Rooms, Walls, Lights, Light zones, Openings and Explored memory. */
export type WallMode = 'rooms' | 'draw' | 'place-light' | 'light-zone' | 'level-surface' | 'explored-memory';

export class BoardWallTool {
  private readonly listeners = new Set<Listener>();
  /** The store view the bars and the copies are handed: Atlas's map, with the board's tool, level and Walls mode. */
  readonly view: StoreApi<AtlasWallState>;
  private on = false;
  /** The mode the tool works in: Atlas's tool opens on Rooms. */
  private chosen: WallMode = 'rooms';
  /** The popovers open on a light and on a light zone (the board's own: Atlas's map keeps its own). */
  private popover: { light: string | null; zone: string | null; opening: string | null } = { light: null, zone: null, opening: null };
  private readonly lights: BoardLights;
  private readonly rings: BoardRings;
  private zones: BoardZones | null = null;
  /** Where the pointer last was on the board (client pixels) and the keys held, for the brush ring to follow the camera and the keys. */
  private tracked: { x: number; y: number; keys: WallKeys } | null = null;
  private trackedView = '';
  /** The floor of the rooms for the rock's shade: found once the walls have rested (Atlas's `ROOMS_REST_MS`), and what it was found for. */
  private rockFor: unknown = null;
  private rockSpaces: ReturnType<typeof wallSpaces> | null = null;
  private rockTimer: ReturnType<typeof setTimeout> | null = null;
  private openings: BoardZones | null = null;
  /** The lights selected, a new list each time the selection changes. */
  private selectedLights: readonly string[] = [];
  /** The light's marks with another tool in hand (`outsideMarks`): the walls' empty list and the lights are kept, so the board sees no change. */
  private readonly outsideWalls: ReturnType<typeof markOf>[] = [];
  private outsideLights: readonly string[] = [];
  private outsideFor: string | null = null;
  private outsideShown = false;
  private stopWatchingOutside: (() => void) | null = null;
  private stopSwitches: (() => void) | null = null;
  /** Atlas's note of what points, finger or mouse (`watchInput`), kept while the tool is in hand: its reaches grow under a finger. */
  private stopInput: (() => void) | null = null;
  /**
   * The chain under way goes on because a finger placed its corners, with no Shift held: a finger has no Escape to drop it by
   * either, so what ends it without a word (another mode, another tool) keeps its walls (Atlas's `WallEditor.fingerChain`).
   */
  private fingerChain = false;
  /** The shape under way as the strip above the toolbar knows it: Done and Undo point for a finger (Atlas's `OpenShape`). */
  private readonly open: OpenShape;
  private readonly openControls: OpenShapeControls = {
    finish: () => { this.tool.finishChain(); this.pushMarks(); },
    back: () => { this.tool.removeLastVertex(); this.pushMarks(); },
  };
  private readonly rooms: BoardRooms;
  private readonly memory: BoardMemoryBrush;
  private readonly events = new EventEmitter();
  private readonly tool = new WallTool(this.events);
  private readonly drawing: WallDrawingSession;
  private readonly walls: WallInteraction;
  private readonly doors: DoorPlacement;
  private readonly stand: WallStandIn;
  /** Alt was held at the last pointer move: what is drawn lands where the pointer is, not on a wall end close by. */
  private free = false;
  /** The press that is down began the chain under way: lost, it takes the chain's first corner with it. */
  private pressBeganChain = false;
  /** A press is held (the tool took it): the pointer's moves are its own. */
  private pressed = false;
  private stopWatching: (() => void) | null = null;
  /** The walls' marks as last made, and what they were made from. */
  private marked: ReturnType<typeof markOf>[] = [];
  private markedFrom: readonly WallLike[] | null = null;
  private markedSelection: ReadonlySet<string> | null = null;
  private readonly forget: () => void;
  /** Where the popovers of lights and zones stand on the screen (`lightPopoverPosition.ts`). */
  readonly anchors: PopoverAnchors = {
    anchor: (kind, id) => {
      const board = this.deps.board();
      if (!board) return null;
      if (kind === 'light') {
        const bulb = board.lightPoint(id);
        const marks = bulb ? this.rings.marks(id) : null;
        if (!bulb || !marks) return bulb;
        // The rings lie on the floor: their handles and the bright ring's reach, as they show on the screen.
        const project = board.projector();
        const handles = marks.handles.map((h) => project(h.at)).filter((spot): spot is { x: number; y: number } => spot !== null);
        const light = readLight((levelObjects(this.view.getState() as never) as { lights?: Record<string, unknown> }).lights?.[id]);
        const foot = light ? project({ x: light.x, y: light.y }) : null;
        const edge = light && marks.bright > 0 ? project({ x: light.x + marks.bright, y: light.y }) : null;
        return { ...bulb, handles, bright: foot && edge ? Math.hypot(edge.x - foot.x, edge.y - foot.y) : 0 };
      }
      if (kind === 'opening') {
        const opening = OPENING_SPEC.list(OPENING_SPEC.record(this.view.getState())).find((candidate) => candidate.id === id);
        const spot = opening ? board.projector()(areaHandlePoint(opening.polygon)) : null;
        return spot && { x: spot.x, y: spot.y, radius: 12 };
      }
      const zone = lightZoneList(zoneRecord(this.view.getState()) as never).find((candidate) => candidate.id === id);
      const at = zone ? board.projector()(areaHandlePoint(zone.polygon)) : null;
      return at && { x: at.x, y: at.y, radius: 12 };
    },
  };

  constructor(private readonly deps: WallToolDeps) {
    let shown: AtlasWallState | null = null;
    let shownFrom: AtlasWallState | null = null;
    const state = (real: AtlasWallState | null): AtlasWallState => {
      const base = real ?? EMPTY;
      const level = deps.level();
      const shownLevel = level !== null && hasLevels(base.levels) ? { viewedLevel: level } : {};
      // Atlas's store puts what it is handed on the level Atlas's view shows: on the board's instead.
      const onLevel = this.boardLevel();
      const placed = <T extends { levels?: unknown }>(data: T): T => (onLevel !== null && data.levels === undefined ? { ...data, levels: [onLevel] } : data);
      const stamped = new Set(['walls', 'lights', 'lightZones']);
      const onOne = <T extends { level?: unknown }>(data: T): T => (onLevel !== null && data.level === undefined ? { ...data, level: onLevel } : data);
      return {
        ...base,
        ...shownLevel,
        // The bars show the board's own mode (Rooms or Walls) whatever Atlas's map has chosen: the board has no other, and
        // taking one here must not change the tool Atlas's own map has.
        lightingTool: { ...DEFAULT_LIGHTING_TOOL, ...base.lightingTool, mode: this.boardMode(base) },
        setLightingTool: (changes: Record<string, unknown>) => {
          const { mode, ...rest } = changes;
          if (Object.keys(rest).length > 0) base.setLightingTool?.(rest);
          if (mode === 'rooms' || mode === 'draw' || mode === 'place-light' || mode === 'light-zone' || mode === 'level-surface' || mode === 'explored-memory') this.setMode(mode);
        },
        // Which of the tool's modes the running Atlas has, for the bars.
        wallModes: { rooms: this.modeAvailable('rooms', base), draw: true, 'place-light': this.modeAvailable('place-light', base), 'light-zone': this.modeAvailable('light-zone', base), 'level-surface': this.modeAvailable('level-surface', base), 'explored-memory': this.modeAvailable('explored-memory', base) },
        // Why the Explored memory mode cannot take a stroke now (the scene remembers nothing, no lighting engine, another level in Atlas's view), or null.
        memoryWhy: ((): string | null => { const explored = this.deps.explored?.(); return explored ? explored.why() : 'memory'; })(),
        // The menu's Reveal all: the whole map explored, one edit like any other.
        revealAllExplored: () => { this.deps.explored?.()?.edit({ mode: 'reveal', area: 'everything' }); },
        // The popovers of a light and of a zone are the board's own: Atlas's map keeps its own open or shut.
        lightPopover: this.popover.light,
        lightZonePopover: this.popover.zone,
        levelSurfacePopover: this.popover.opening,
        openLightPopover: (id: string) => this.setPopover({ light: id, zone: null, opening: null }),
        closeLightPopover: () => this.setPopover({ ...this.popover, light: null }),
        openLightZonePopover: (id: string) => this.setPopover({ light: null, zone: id, opening: null }),
        closeLightZonePopover: () => this.setPopover({ ...this.popover, zone: null }),
        openLevelSurfacePopover: (id: string) => this.setPopover({ light: null, zone: null, opening: id }),
        closeLevelSurfacePopover: () => this.setPopover({ ...this.popover, opening: null }),
        // The Rooms bucket is offered where Atlas's experimental switch is on and the map's art can be read; the shape is the rectangle
        // where it is not (Atlas's own bar takes the first shape again when the switch goes off).
        bucketOn: this.bucketOn(),
        ...(base.roomTool?.shape === 'bucket' && !this.bucketOn() ? { roomTool: { ...base.roomTool, shape: 'rectangle' } } : {}),
        addObject: (kind: string, data: Record<string, unknown>) => base.addObject(kind, stamped.has(kind) ? placed(data) : kind === 'levelSurfaces' ? onOne(data) : data),
        editWalls: (remove: readonly string[], add: readonly Record<string, unknown>[]) => base.editWalls(remove, add.map(placed)),
        activeTool: this.on ? 'wall' : 'move',
        isGMView: deps.gmView(),
        isPlayerView: false,
        isToolbarEditing: false,
        isMapLoading: false,
      };
    };
    // One object while nothing changed: React's external stores read it again and again.
    const view = (): AtlasWallState => {
      const real = deps.store()?.getState() ?? null;
      if (shown === null || shownFrom !== real) { shownFrom = real; shown = state(real); }
      return shown;
    };
    this.view = {
      getState: view,
      getInitialState: view,
      setState: (partial, replace) => deps.store()?.setState(partial as never, replace as never),
      subscribe: (listener: Listener) => {
        this.listeners.add(listener);
        const stop = deps.store()?.subscribe(() => { const previous = view(); shown = null; listener(view(), previous); });
        return () => { this.listeners.delete(listener); stop?.(); };
      },
    } as StoreApi<AtlasWallState>;
    // Atlas's undo history is the real store's.
    Object.defineProperty(this.view, 'temporal', { get: () => (deps.store() as { temporal?: unknown } | null)?.temporal });
    this.forget = () => { shown = null; };

    this.stand = new WallStandIn({
      walls: () => this.levelWalls(),
      project: () => this.deps.board()?.projector() ?? null,
      changed: () => this.pushMarks(),
    });
    this.rooms = new BoardRooms({
      state: () => this.view.getState(),
      zoom: () => this.stand.zoom,
      changed: () => this.pushMarks(),
      bucket: {
        picture: () => (this.bucketOn() ? this.deps.board()?.bucketPicture() ?? null : null),
        shown: () => this.mode() === 'rooms',
        nothingFound: () => this.deps.board()?.notice(t('rooms.bucketFoundNothing')),
        reduced: () => this.deps.board()?.canvasElement().ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches === true,
      },
    });
    this.memory = new BoardMemoryBrush({ state: () => this.view.getState(), explored: () => this.deps.explored?.() ?? null, notice: (text) => this.deps.board()?.notice(text), changed: () => this.pushMarks() });
    this.drawing = new WallDrawingSession(this.view as never);
    this.open = openShapeOf(this.view);
    this.walls = new WallInteraction(this.view as never, this.stand as never, (ids: string[]) => { this.selectedLights = ids; this.pushMarks(); });
    this.lights = new BoardLights({
      store: this.view as never,
      select: (id, add) => this.walls.selectLight(id, add),
      open: (id) => this.view.getState().openLightPopover(id),
      changed: () => this.pushMarks(),
    });
    this.rings = new BoardRings({ store: this.view as never, unitDistance: () => deps.unitDistance?.() ?? 5, changed: () => this.pushMarks() });
    this.doors = new DoorPlacement(this.view as never, this.stand as never, this.walls);
    this.listen();
  }

  /**
   * Whether the Rooms bucket is offered: the shown level's art can be read, and Atlas offers the bucket (always from
   * 0.23, where it left the experimental switches; before, only while its experimental `roomBucket` switch is on).
   */
  bucketOn(): boolean {
    const app = this.deps.app();
    let on = false;
    try { on = !!app && (bucketGraduated(app) || experimentalFeatureOn(app, 'roomBucket')); } catch { on = false; }
    return on && this.deps.board()?.bucketPicture() != null;
  }

  /** Reads the view again: the board's tool, level or view changed. */
  refresh(): void {
    const previous = this.view.getState();
    this.forget();
    const next = this.view.getState();
    for (const listener of [...this.listeners]) listener(next, previous);
    this.zones?.activate(this.mode() === 'light-zone');
    this.openings?.activate(this.mode() === 'level-surface');
    this.pushMarks();
  }

  /** The popovers open now: a light's or a zone's (never both). */
  private setPopover(next: { light: string | null; zone: string | null; opening: string | null }): void {
    if (next.light === this.popover.light && next.zone === this.popover.zone && next.opening === this.popover.opening) return;
    if (this.rings.held && this.rings.lightId !== next.light) this.rings.cancel();
    this.popover = next;
    this.watchOutside();
    this.refresh();
  }

  /** With another tool in hand, an open light's popover closes when its light is taken away (an undo, Atlas's own map). */
  private watchOutside(): void {
    const wanted = !this.on && this.popover.light !== null;
    if (!wanted) { this.stopWatchingOutside?.(); this.stopWatchingOutside = null; return; }
    if (this.stopWatchingOutside) return;
    this.stopWatchingOutside = this.deps.store()?.subscribe(() => { if (this.popover.light !== null) { this.checkPopovers(); this.pushMarks(); } }) ?? null;
  }

  /** The popovers of a light or a zone that is gone (taken off, or put back by an undo) close. */
  private checkPopovers(): void {
    const state = this.view.getState();
    const { lights, lightZones } = levelObjects(state as never) as { lights?: Record<string, unknown>; lightZones?: Record<string, unknown> };
    const light = this.popover.light !== null && !readLight(lights?.[this.popover.light]) ? null : this.popover.light;
    const zone = this.popover.zone !== null && !lightZoneList(lightZones as never).some((candidate) => candidate.id === this.popover.zone) ? null : this.popover.zone;
    const opening = this.popover.opening !== null && !OPENING_SPEC.list(OPENING_SPEC.record(state)).some((candidate) => candidate.id === this.popover.opening) ? null : this.popover.opening;
    this.setPopover({ light, zone, opening });
  }

  /** The lights the Lights mode offers: those of the map's collection, else the generic ones. */
  private lightPresets(): ReturnType<typeof mapLightPresets> {
    const app = this.deps.app();
    const real = this.deps.store()?.getState();
    try {
      if (app && real) return mapLightPresets(app, { mapPath: real.mapPath, grid: real.grid });
    } catch { /* a map whose rules cannot be read: the generic lights */ }
    return lightPresetsOnMap(GENERIC_LIGHT_PRESETS, { unitType: 'feet', ruleDistance: 5 } as never, Infinity);
  }

  get active(): boolean { return this.on; }

  /**
   * The board shows the players' look now (session view), or the GM's again: what is under way ends where it is, keeping the walls it placed
   * (Atlas's editor does the same when its layer is hidden), and the marks and bars follow.
   */
  viewChanged(): void {
    if (this.on && !this.deps.gmView()) {
      this.walls.cancelDrag();
      this.walls.handlePointerUp();
      this.doors.cancel();
      this.finishStroke();
      this.tool.finishChain();
      this.stand.preview.clearStroke();
      this.rooms.stop();
      this.memory.stop();
    }
    if (!this.on && !this.deps.gmView()) this.dropOutside();
    this.refresh();
  }

  /** A light held or opened with another tool in hand goes: the players' look shows, or the map is another. */
  private dropOutside(): void {
    this.lights.cancel();
    this.rings.cancel();
    this.rings.setHovered(null);
    this.deps.board()?.ringCursor(null);
    this.pressed = false;
    if (this.popover.light !== null) this.setPopover({ ...this.popover, light: null });
  }

  /** Whether the running Atlas has a Wall tool to drive: its store's tool choices and wall actions. */
  available(): boolean {
    const state = this.deps.store()?.getState();
    return !!state?.lightingTool && typeof state.setLightingTool === 'function'
      && ['addObject', 'patchObject', 'removeObjects', 'editWalls'].every((name) => typeof state[name] === 'function');
  }

  setOn(on: boolean): void {
    const next = on && this.available();
    if (next === this.on) return;
    if (!next) this.stop();
    this.on = next;
    this.stopWatching?.();
    this.stopWatching = null;
    this.stopWatchingOutside?.();
    this.stopWatchingOutside = null;
    this.stopInput?.();
    this.stopInput = null;
    this.stopSwitches?.();
    this.stopSwitches = null;
    this.zones?.destroy();
    this.zones = null;
    this.openings?.destroy();
    this.openings = null;
    if (this.rockTimer !== null) { clearTimeout(this.rockTimer); this.rockTimer = null; }
    this.tracked = null;
    if (next) {
      this.syncMode();
      // The GM switching the bucket on or off in Atlas's settings shows in the bar at once.
      const app = this.deps.app();
      this.stopSwitches = (app ? SettingsService.forApp(app as never)?.onChange(() => this.refresh()) : null) ?? null;
      const board = this.deps.board();
      const store = this.deps.store();
      if (board) this.stopInput = watchInput(board.canvasElement().ownerDocument);
      if (board && store) {
        this.zones = new BoardZones({
          store: this.view as never,
          canvas: board.canvasElement(),
          zoom: () => this.stand.zoom,
          select: (id) => (id ? this.view.getState().openLightZonePopover(id) : this.view.getState().closeLightZonePopover()),
          selected: () => this.popover.zone,
          full: () => this.deps.board()?.notice(t('light.zonesFull', { count: MAX_LIGHT_ZONES })),
          changed: () => this.pushMarks(),
        });
        this.openings = new BoardZones({
          spec: OPENING_SPEC,
          store: this.view as never,
          canvas: board.canvasElement(),
          zoom: () => this.stand.zoom,
          select: (id) => (id ? this.view.getState().openLevelSurfacePopover(id) : this.view.getState().closeLevelSurfacePopover()),
          selected: () => this.popover.opening,
          full: () => this.deps.board()?.notice(t('openings.full', { count: MAX_LEVEL_SURFACES })),
          changed: () => this.pushMarks(),
        });
      }
      // The walls change under the tool (an undo, Atlas's own map, a door opened): its marks follow; so does a mode picked in the bars.
      this.stopWatching = this.deps.store()?.subscribe((state, previous) => {
        if (state.lightingTool !== previous.lightingTool) { this.syncMode(); this.deps.changed(); }
        if (state.roomTool !== previous.roomTool || state.roomSizes !== previous.roomSizes) this.rooms.choicesChanged();
        if (state.exploredBrush !== previous.exploredBrush) this.memory.choicesChanged();
        if (this.popover.light !== null || this.popover.zone !== null || this.popover.opening !== null) this.checkPopovers();
        this.pushMarks();
      }) ?? null;
    }
    this.refresh();
  }

  /** The mode the tool works in now; null while it is put down, or the board shows the players' look. */
  mode(): WallMode | null {
    if (!this.on || !this.deps.gmView()) return null;
    return this.boardMode(this.deps.store()?.getState() ?? EMPTY);
  }

  /** The mode in the bars: Rooms where Atlas's store has its rooms mode, else Walls. */
  private boardMode(real: AtlasWallState): WallMode {
    // The Explored memory mode is left for the tool's first (Rooms) while the scene cannot be edited, as Atlas's bar does.
    if (this.chosen === 'explored-memory' && this.deps.explored?.()?.why() === 'memory') return this.modeAvailable('rooms', real) ? 'rooms' : 'draw';
    return this.modeAvailable(this.chosen, real) ? this.chosen : 'draw';
  }

  /** Whether the running Atlas has what a mode needs: Rooms, its rooms mode; Lights and Light zones, its popovers and the writes they make. */
  modeAvailable(mode: WallMode, real: AtlasWallState | undefined = this.deps.store()?.getState()): boolean {
    if (mode === 'rooms') return this.hasRooms(real);
    if (mode === 'place-light') return typeof real?.openLightPopover === 'function' && typeof real?.patchObject === 'function' && typeof real?.removeObjects === 'function';
    if (mode === 'light-zone') return typeof real?.openLightZonePopover === 'function' && typeof real?.patchObject === 'function' && typeof real?.removeObjects === 'function';
    if (mode === 'level-surface') return typeof real?.openLevelSurfacePopover === 'function' && typeof real?.patchObject === 'function' && typeof real?.removeObjects === 'function';
    // Explored memory: its choices in the store (Atlas 0.18), and the board holding the memory to edit.
    if (mode === 'explored-memory') return !!real?.exploredBrush && typeof real.setExploredBrush === 'function' && !!this.deps.explored?.();
    return true;
  }

  /** Whether the running Atlas has the rooms mode (its choices in the store, and the write it makes). */
  hasRooms(real: AtlasWallState | undefined = this.deps.store()?.getState()): boolean {
    return !!real?.roomTool && typeof real.setRoomTool === 'function' && typeof real.editWalls === 'function';
  }

  /** Takes Rooms or Walls: what the other had under way ends, and the bars, marks and keys follow. */
  setMode(mode: WallMode): void {
    if (mode === this.chosen || !this.modeAvailable(mode)) return;
    if (this.on) this.leaveMode();
    this.chosen = mode;
    this.refresh();
    this.deps.changed();
  }

  /** What the mode had under way (a chain, a stroke, a held joint, a door, a selection, a shape) is dropped. */
  private leaveMode(): void {
    this.walls.cancelDrag();
    this.walls.handlePointerUp();
    this.doors.cancel();
    this.leaveChain();
    this.tool.cancelDrawing();
    this.walls.clearSelection();
    this.stand.preview.clear();
    this.stand.preview.clearStroke();
    this.rooms.stop();
    this.memory.stop();
    this.lights.cancel();
    this.rings.cancel();
    this.rings.setHovered(null);
    this.deps.board()?.ringCursor(null);
    this.zones?.stop();
    this.openings?.stop();
    this.popover = { light: null, zone: null, opening: null };
    this.pressed = false;
    this.pressBeganChain = false;
  }

  /** The tool or its mode is left with a chain under way: a finger's chain ends there and keeps its walls; a keyboard's is dropped by what follows. */
  private leaveChain(): void {
    if (this.fingerChain && this.drawingChain) this.tool.finishChain();
  }

  /** A chain that waits for its next corner is known to the strip's buttons, which end it and take a corner back. */
  private tellOpen(): void {
    if (this.on && this.drawingChain) this.open.show(this, this.openControls, { canFinish: true, canGoBack: this.tool.getCurrentChain().length > 1 });
    else this.open.end(this);
  }

  /**
   * What a finger's press places with the tool now, as Atlas tells its gestures (`TapPlacing`): 'taps' while a chain waits for its next
   * corner or a zone's corners are placed (nothing is dragged: a finger that moves pans, a tap places), 'press' where a press places or drags
   * something (held back until the finger lifts or leaves its place); null where a press begins a stroke, or the tool is down.
   */
  tapPlacing(): TapPlacing | null {
    const mode = this.mode();
    if (mode === null) return null;
    const underWay = this.drawingChain || (this.zones?.drawing ?? false) || (this.openings?.drawing ?? false);
    return lightingTapPlacing(this.view.getState().lightingTool as never, underWay);
  }

  /** A chain, a stroke, a joint or a door is under way: a press, the keys and the pointer are the tool's. */
  get underWay(): boolean {
    return this.tool.isCurrentlyDrawing() || this.walls.isDragging() || this.doors.active || this.rooms.busy || this.memory.busy || this.lights.held || this.rings.held || (this.zones?.busy ?? false) || (this.openings?.busy ?? false);
  }

  /** Atlas's wall selection holds walls. */
  get hasSelection(): boolean {
    return this.walls.hasSelection();
  }

  // ── The pointer ────────────────────────────────────────────────────────────

  /** The primary button went down at the pointer: true when the tool took the press. */
  down(clientX: number, clientY: number, keys: WallKeys): boolean {
    const board = this.deps.board();
    if (this.mode() === null || !board || !this.deps.store()) return false;
    this.syncMode();
    const point = this.aim(clientX, clientY);
    if (!point) return true;
    if (this.mode() === 'rooms') {
      this.pressed = true;
      this.rooms.pointerDown(point, { alt: keys.alt, shift: keys.shift });
      return true;
    }
    // Explored memory: the brush takes every press, across lights and walls alike.
    if (this.mode() === 'explored-memory') {
      this.pressed = this.memory.pointerDown(point);
      return true;
    }
    // Light zones: the editor takes every press, across lights and walls alike.
    if (this.mode() === 'light-zone') {
      if (!this.zones) return true;
      this.pressed = true;
      this.zones.down(point, keys.alt);
      return true;
    }
    // Openings: the same editor on the level's openings.
    if (this.mode() === 'level-surface') {
      if (!this.openings) return true;
      this.pressed = true;
      this.openings.down(point, keys.alt);
      return true;
    }
    const alt = this.placesFreely(keys.alt);
    // The handles of the open light's rings take the press before anything else (Atlas's `LightInteraction`).
    const ring = this.popover.light !== null && !this.doors.active && !this.walls.isDragging() && !this.tool.isCurrentlyDrawing() ? this.rings.pick(this.popover.light, { x: clientX, y: clientY }, board.projector()) : null;
    if (ring && this.popover.light !== null && this.rings.press(this.popover.light, ring, point)) { this.pressed = true; this.pushMarks(); return true; }
    if (this.doors.active) { this.doors.confirm(); this.pressed = true; this.pushMarks(); return true; }
    const { shift, ctrl } = keys;
    // A light's bulb is the light's (Atlas's markers take the press before the walls do), unless a wall's end is under the pointer, Shift
    // draws past it, or a chain is under way. Ctrl on a bulb is the board's own height gesture, which the tool leaves.
    const bulb = board.lightAt(clientX, clientY);
    if (bulb && ctrl) return false;
    const lightsFree = !this.tool.isCurrentlyDrawing() && !this.walls.isDragging();
    if (bulb && lightsFree && !(shift && !ctrl) && !this.stand.hitTestVertices(point.x, point.y)) {
      this.pressed = true;
      this.lights.press(bulb, { x: clientX, y: clientY }, point, false);
      this.pushMarks();
      return true;
    }
    this.pressed = true;
    // A press that closes a light's popover only closes it, and lets go of the selection: it places no light and draws no wall.
    if (this.popover.light !== null && lightsFree) {
      this.view.getState().closeLightPopover();
      if (!ctrl) this.walls.clearSelection();
      this.pushMarks();
      return true;
    }
    // A chain under way takes every press, also on a wall or its end: that is where it joins them.
    if (this.drawingChain && !ctrl) { this.placeCorner(point, shift, alt); this.pushMarks(); return true; }
    if (shift && !ctrl && this.drawsChains) {
      // Shift on a wall's end continues from it; Shift on a wall's line splits the wall there.
      const end = this.vertexAt(point);
      if (end) { this.startChainAt(end); this.pushMarks(); return true; }
      const wallId = this.stand.hitTestWalls(point.x, point.y);
      if (wallId) { this.split(wallId, point); this.pushMarks(); return true; }
    }
    // Without Shift (or with Ctrl to multi-select), existing walls take the click.
    if ((!shift || ctrl) && this.walls.handlePointerDown(point.x, point.y, ctrl)) { this.stand.preview.clear(); this.pushMarks(); return true; }
    if (this.mode() === 'place-light') {
      const emission = emissionOf(chosenLightPreset(this.lightPresets(), this.view.getState().lightingTool.lightPreset));
      this.view.getState().addObject('lights', { x: point.x, y: point.y, emission });
      this.pushMarks();
      return true;
    }
    if (this.tool.getSettings().mode === 'point-to-point') {
      this.tool.addVertex(point.x, point.y, shift);
      this.pressBeganChain = true;
    } else {
      const start = this.vertexAt(point) ?? point;
      this.tool.startFreeform(start.x, start.y);
      this.stand.preview.startStroke(start.x, start.y);
    }
    this.pushMarks();
    return true;
  }

  /** The handle of the open light's rings under the pointer lifts and shows Atlas's cursor for it (`LightInteraction.cursorAt`). */
  private hoverRings(clientX: number, clientY: number): void {
    const board = this.deps.board();
    if (!board) return;
    const light = this.popover.light;
    const handle = light !== null && (this.mode() === 'draw' || this.mode() === 'place-light') && !this.doors.active && !this.walls.isDragging() && !this.tool.isCurrentlyDrawing() ? this.rings.pick(light, { x: clientX, y: clientY }, board.projector()) : null;
    this.rings.setHovered(handle);
    board.ringCursor(handle && light !== null ? this.rings.cursor(light, handle) : null);
  }

  /** The pointer moved. */
  move(clientX: number, clientY: number, keys: WallKeys): void {
    if (this.mode() === null) { if (!this.on) this.lightsMove(clientX, clientY, keys.alt); return; }
    const point = this.aim(clientX, clientY);
    if (!point) return;
    if (this.mode() === 'rooms') { this.rooms.pointerMove(point, { alt: keys.alt, shift: keys.shift }); return; }
    if (this.mode() === 'explored-memory') { this.memory.pointerMove(point); return; }
    if (this.mode() === 'light-zone') { this.zones?.move(point, keys.alt); return; }
    if (this.mode() === 'level-surface') { this.openings?.move(point, keys.alt); return; }
    if (this.rings.held) { this.rings.move(point, this.placesFreely(keys.alt)); return; }
    this.hoverRings(clientX, clientY);
    if (this.lights.held) { this.lights.move({ x: clientX, y: clientY }, point); return; }
    const alt = this.placesFreely(keys.alt);
    this.free = alt;
    if (this.doors.active) { this.doors.move(point); return; }
    if (this.walls.isDragging()) { this.walls.handlePointerMove(point.x, point.y, alt); this.pushMarks(); return; }
    if (!this.tool.isCurrentlyDrawing()) return;
    if (this.tool.getSettings().mode === 'point-to-point') {
      const end = alt ? null : this.wallEndNear(point);
      this.stand.preview.moveCursor((end ?? point).x, (end ?? point).y, end !== null);
    } else {
      this.tool.addFreeformPoint(point.x, point.y);
      this.stand.preview.addStrokePoint(point.x, point.y);
    }
  }

  /** The button came up: a wall end clicked in place starts a chain there, joined to it; pressed and dragged, it moved. */
  up(): void {
    if (this.mode() === null) { if (!this.on) this.lightsUp(); return; }
    this.pressBeganChain = false;
    this.pressed = false;
    if (this.mode() === 'rooms') { this.rooms.pointerUp(); return; }
    if (this.mode() === 'explored-memory') { this.memory.pointerUp(); return; }
    if (this.mode() === 'light-zone') { this.zones?.up(); return; }
    if (this.mode() === 'level-surface') { this.openings?.up(); return; }
    if (this.rings.held) { this.rings.up(); return; }
    if (this.lights.held) { this.lights.up(); return; }
    const clicked = this.walls.handlePointerUp();
    if (clicked && this.drawsChains && !this.tool.isCurrentlyDrawing()) {
      this.walls.clearSelection();
      this.startChainAt(clicked);
    }
    this.finishStroke();
    this.pushMarks();
  }

  /**
   * The press is lost (a second finger, a touch the system took): a stroke drawn freehand goes and a held joint goes back.
   * A chain placed corner by corner stays, but for one this very press began: its first corner goes with it.
   */
  lose(): void {
    this.rooms.abort();
    this.memory.abort();
    this.lights.cancel();
    this.rings.cancel();
    this.zones?.lose();
    this.openings?.lose();
    this.walls.cancelDrag();
    this.pressed = false;
    const began = this.pressBeganChain;
    this.pressBeganChain = false;
    if (this.tool.isCurrentlyDrawing()) {
      if (this.tool.getSettings().mode !== 'freeform') {
        if (began && this.tool.getCurrentChain().length === 1) this.tool.cancelDrawing();
      } else {
        this.tool.cancelDrawing();
        this.stand.preview.clearStroke();
      }
    }
    this.pushMarks();
  }

  /** The pointer left the board: the Rooms mode's brush ring goes. */
  pointerLeft(): void {
    this.tracked = null;
    if (this.on && this.mode() === 'rooms') this.rooms.pointerLeft();
    if (this.on && this.mode() === 'explored-memory') this.memory.pointerLeft();
    if (this.on) { this.rings.setHovered(null); this.deps.board()?.ringCursor(null); }
  }

  /** Where the pointer is on the board, whatever has the press (a camera drag too): the brush ring keeps its place under it when the camera moves. */
  track(clientX: number, clientY: number, keys: WallKeys): void {
    if (this.on) this.tracked = { x: clientX, y: clientY, keys };
  }

  /** Once a frame: the Rooms mode's ring under a pointer that rests follows the camera moving under it (the view is read only then). */
  frame(): void {
    const resting = this.mode() === 'rooms' ? !this.rooms.busy : this.mode() === 'explored-memory' ? !this.memory.busy : false;
    if (!this.tracked || !resting) return;
    const key = this.deps.board()?.viewKey() ?? '';
    if (key === this.trackedView) return;
    this.trackedView = key;
    this.reaim();
  }

  /** Alt or Shift went down or up with the pointer at rest: the ring and the shape follow the keys, as Atlas's watching the window does. */
  modifiers(keys: { alt: boolean; shift: boolean }): void {
    if (!this.tracked) return;
    this.tracked = { ...this.tracked, keys: { ...this.tracked.keys, alt: keys.alt, shift: keys.shift } };
    if (this.mode() === 'rooms' && !this.rooms.busy) this.reaim();
  }

  private reaim(): void {
    const at = this.tracked;
    if (!at) return;
    const point = this.aim(at.x, at.y);
    if (!point) return;
    if (this.mode() === 'explored-memory') this.memory.pointerMove(point);
    else this.rooms.pointerMove(point, { alt: at.keys.alt, shift: at.keys.shift });
  }

  /** The floor of the rooms, once the walls of the level have rested a moment (finding them takes tens of milliseconds on a large map). */
  private rockOf(): ReturnType<typeof wallSpaces> | null {
    const walls = wallsOf(this.view.getState());
    if (walls !== this.rockFor && this.rockTimer === null) {
      this.rockTimer = setTimeout(() => {
        this.rockTimer = null;
        if (!this.on) return;
        this.rockFor = wallsOf(this.view.getState());
        this.rockSpaces = wallSpaces(this.rockFor as never);
        this.pushMarks();
      }, ROCK_REST_MS);
    }
    return this.rockSpaces;
  }

  /** A double click ends the chain being drawn. */
  doubleClick(): boolean {
    if (this.mode() === null) return false;
    if (this.mode() === 'rooms') { this.rooms.doubleClick(); return true; }
    if (this.mode() === 'explored-memory') return true;
    if (this.mode() === 'light-zone') { this.zones?.doubleClick(); return true; }
    if (this.mode() === 'level-surface') { this.openings?.doubleClick(); return true; }
    this.tool.finishChain();
    this.pushMarks();
    return true;
  }

  /**
   * The keys of the tool: Enter ends the chain, Backspace takes its last corner back, Delete (and Backspace without a chain)
   * removes the selected walls, Escape drops the chain or the door being placed, then clears the selection. True when the tool took the key.
   */
  key(event: { key: string }): boolean {
    if (this.mode() === null) return false;
    if (this.mode() === 'rooms') return event.key === 'Enter' ? this.rooms.handleEnter() : event.key === 'Escape' ? this.rooms.handleEscape() : false;
    if (this.mode() === 'explored-memory') return event.key === 'Escape' ? this.memory.handleEscape() : false;
    if (this.mode() === 'light-zone') {
      const done = event.key === 'Enter' ? this.zones?.enter() : event.key === 'Escape' ? this.zones?.escape() : event.key === 'Delete' || event.key === 'Backspace' ? this.zones?.delete() : false;
      if (done) this.pushMarks();
      return done === true;
    }
    if (this.mode() === 'level-surface') {
      const done = event.key === 'Enter' ? this.openings?.enter() : event.key === 'Escape' ? this.openings?.escape() : event.key === 'Delete' || event.key === 'Backspace' ? this.openings?.delete() : false;
      if (done) this.pushMarks();
      return done === true;
    }
    const taken = ((): boolean => {
      switch (event.key) {
        case 'Escape':
          // A light being dragged goes back; the light's popover closes; else the chain, the door, the selection.
          if (this.rings.held) this.rings.cancel();
          else if (this.lights.held) this.lights.cancel();
          else if (this.popover.light !== null) this.view.getState().closeLightPopover();
          else if (this.doors.active) this.doors.cancel();
          else if (this.tool.isCurrentlyDrawing()) this.tool.cancelDrawing();
          else if (this.walls.hasSelection()) this.walls.clearSelection();
          else return false;
          return true;
        case 'Enter':
          if (!this.drawingChain) return false;
          this.tool.finishChain();
          return true;
        case 'Backspace':
        case 'Delete':
          if (event.key === 'Backspace' && this.drawingChain) { this.tool.removeLastVertex(); return true; }
          if (!this.walls.hasSelection()) return false;
          this.walls.deleteSelected();
          return true;
        default:
          return false;
      }
    })();
    if (taken) this.pushMarks();
    return taken;
  }

  /** Atlas's wall menu where a right-click landed: on a wall, a wall's end, or anywhere while walls are selected. */
  menuTakes(clientX: number, clientY: number): boolean {
    if (this.mode() !== 'draw' && this.mode() !== 'place-light') return false;
    const point = this.aim(clientX, clientY);
    return point !== null && wallMenuAt(this.menuContext(), point.x, point.y);
  }

  /** Opens Atlas's wall menu at a right-click (where `menuTakes` says it has one). */
  menu(clientX: number, clientY: number): void {
    const point = this.aim(clientX, clientY);
    if (!point || (this.mode() !== 'draw' && this.mode() !== 'place-light')) return;
    showWallMenu(this.menuContext(), point.x, point.y, clientX, clientY);
    this.pushMarks();
  }

  /** The tool is put away, or the map changes under it: a chain or stroke under way is dropped with the walls it placed, a joint held goes back. */
  stop(): void {
    this.walls.cancelDrag();
    this.walls.handlePointerUp();
    this.doors.cancel();
    this.leaveChain();
    this.tool.cancelDrawing();
    this.walls.clearSelection();
    this.stand.preview.clear();
    this.stand.preview.clearStroke();
    this.rooms.stop();
    this.memory.stop();
    this.lights.cancel();
    this.rings.cancel();
    this.zones?.stop();
    this.openings?.stop();
    this.popover = { light: null, zone: null, opening: null };
    this.pressed = false;
    this.pressBeganChain = false;
    this.open.end(this);
    this.deps.board()?.showWallMarks(null);
  }

  /** The map is another now: nothing of the old one's chain, selection or marks is kept. */
  reset(): void {
    if (this.on) this.stop();
    else { this.forget(); this.dropOutside(); }
  }

  // ── What the board draws ───────────────────────────────────────────────────

  /** Every wall of the level shown, the selection, and what is being drawn; null while the tool is put down. */
  marks(): WallMarks | null {
    // The players' look has no marks of the GM's.
    if (!this.deps.gmView()) return null;
    if (!this.on) return this.outsideMarks();
    // The walls' marks are made again only where the walls or the selection changed: the board builds its 3D marks from this list.
    const list = this.levelWalls();
    if (this.markedFrom !== list || this.markedSelection !== this.stand.selected) {
      this.markedFrom = list;
      this.markedSelection = this.stand.selected;
      this.marked = list.map((wall) => markOf(wall as never, this.stand.selected));
    }
    // The areas drawn: the light zones in their mode, the openings in theirs (one editor each; the marks are the same).
    const areas = this.mode() === 'light-zone' ? this.zones?.marks : this.mode() === 'level-surface' ? this.openings?.marks : null;
    return {
      walls: this.marked,
      anchor: this.stand.anchor,
      cursor: this.stand.cursor,
      stroke: [...this.stand.stroke],
      door: this.stand.door ?? this.rooms.doorPreview(),
      rooms: this.mode() === 'rooms' ? this.rooms.preview() : this.mode() === 'explored-memory' ? this.memory.preview() : null,
      lights: this.selectedLights,
      rock: this.mode() === 'rooms' ? this.rockOf() : null,
      rings: (this.mode() === 'draw' || this.mode() === 'place-light') && this.popover.light !== null ? this.rings.marks(this.popover.light) : null,
      zones: areas?.zones ?? null,
      zoneDraft: areas && areas.draft.length > 0 ? { points: areas.draft, cursor: areas.cursor } : null,
    };
  }

  private pushMarks(): void {
    if (!this.on && !this.outside()) { if (this.outsideShown) { this.outsideShown = false; this.deps.board()?.showWallMarks(null); } return; }
    if (!this.on) this.outsideShown = true;
    this.deps.board()?.showWallMarks(this.marks());
  }

  // ── Lights with any tool ───────────────────────────────────────────────────

  /** A light's popover or a press on a bulb is open with another tool in hand (Atlas's `LightInteraction`, whatever the tool). */
  private outside(): boolean {
    return !this.on && (this.popover.light !== null || this.lights.held || this.rings.held);
  }

  /** The tool is down, a light's popover is open: the light, its rings and nothing of the walls (an empty list that stays the same). */
  private outsideMarks(): WallMarks | null {
    if (!this.outside()) return null;
    const light = this.popover.light;
    if (this.outsideFor !== light) { this.outsideFor = light; this.outsideLights = light === null ? [] : [light]; }
    return {
      walls: this.outsideWalls, anchor: null, cursor: null, stroke: [], door: null, rooms: null,
      lights: this.outsideLights, rock: null, rings: light !== null ? this.rings.marks(light) : null, zones: null, zoneDraft: null,
    };
  }

  /** Whether a press on a light's bulb is the light's with the tool in hand (the tool is down, the board shows the GM's look in Edit mode, Atlas's lighting is on). */
  private takesLights(): boolean {
    return !this.on && this.deps.gmView() && this.deps.lightingOn?.() === true && this.modeAvailable('place-light') && !!this.deps.store();
  }

  /** Whether a light's popover is open with the tool down (the board asks the pointer's moves of it only then). */
  get lightsOpen(): boolean {
    return !this.on && (this.popover.light !== null || this.lights.held || this.rings.held);
  }

  /**
   * A left press with another tool in hand: a ring handle of the open light, then a light's bulb (a click opens its popover, a drag moves it
   * with the Move or Select tool), as Atlas's map pointer gives lights to every tool. Elsewhere the press closes the popover and the
   * tool goes on with it (false). Ctrl on a bulb stays the board's height gesture.
   */
  lightsDown(clientX: number, clientY: number, moves: boolean, ctrl: boolean): boolean {
    const board = this.deps.board();
    if (!board || !this.takesLights()) return false;
    const point = this.aim(clientX, clientY);
    const light = this.popover.light;
    const ring = light !== null && point ? this.rings.pick(light, { x: clientX, y: clientY }, board.projector()) : null;
    if (ring && light !== null && point && this.rings.press(light, ring, point)) { this.pushMarks(); return true; }
    const bulb = ctrl ? null : board.lightAt(clientX, clientY);
    if (bulb && point && this.lights.press(bulb, { x: clientX, y: clientY }, point, false, { select: false, moves })) { this.pushMarks(); return true; }
    if (light !== null) this.view.getState().closeLightPopover();
    return false;
  }

  /** The pointer moved with another tool in hand: a ring handle or a bulb held follows it; else the open light's handles lift under it. */
  lightsMove(clientX: number, clientY: number, alt: boolean): void {
    const board = this.deps.board();
    if (!board || this.on) return;
    const point = this.aim(clientX, clientY);
    if (this.rings.held) { if (point) this.rings.move(point, this.placesFreely(alt)); return; }
    if (this.lights.held) { this.lights.move({ x: clientX, y: clientY }, point); return; }
    const light = this.popover.light;
    const handle = light !== null ? this.rings.pick(light, { x: clientX, y: clientY }, board.projector()) : null;
    this.rings.setHovered(handle);
    board.ringCursor(handle && light !== null ? this.rings.cursor(light, handle) : null);
  }

  /** The button came up on a light of another tool. */
  private lightsUp(): void {
    this.pressed = false;
    if (this.rings.held) this.rings.up();
    else if (this.lights.held) this.lights.up();
  }

  /** Escape with another tool in hand: a light being dragged goes back, else its popover closes. */
  lightsKey(event: { key: string }): boolean {
    if (this.on || event.key !== 'Escape' || !this.lightsOpen) return false;
    if (this.rings.held) this.rings.cancel();
    else if (this.lights.held) this.lights.cancel();
    else this.view.getState().closeLightPopover();
    this.pushMarks();
    return true;
  }

  // ── Atlas's WallEditor, on the board ───────────────────────────────────────

  /** The walls of the level shown. */
  private levelWalls(): readonly WallLike[] {
    const state = this.view.getState();
    return state.objects ? wallList(wallsOf(state)) : [];
  }

  /** The point of the floor under the pointer, with the pointer's place and the zoom there handed to what is copied; null off the board. */
  private aim(clientX: number, clientY: number): Point | null {
    const board = this.deps.board();
    if (!board) return null;
    this.stand.client = { x: clientX, y: clientY };
    const point = board.floorHit(clientX, clientY);
    if (point) this.stand.zoom = board.zoomAt({ x: point.x, y: point.y, h: board.groundAt(point.x, point.y) });
    return point;
  }

  private syncMode(): void {
    const drawMode = this.view.getState().lightingTool?.drawMode;
    if (drawMode === 'point-to-point' || drawMode === 'freeform') this.tool.setMode(drawMode);
  }

  /** The tool draws walls corner by corner. */
  private get drawsChains(): boolean {
    return this.tool.getSettings().mode === 'point-to-point';
  }

  /** A chain waits for its next corner: every press places one, and nothing is dragged meanwhile. */
  private get drawingChain(): boolean {
    return this.drawsChains && this.tool.isCurrentlyDrawing();
  }

  /** Whether a press lands where it is: the tool's Snap switch is off, or Alt turns it around. */
  private placesFreely(altHeld: boolean): boolean {
    return placesFreely(this.view.getState() as never, 'lightingSnap', altHeld);
  }

  private wallEndNear(point: Point, also: readonly Point[] = []): Point | null {
    return wallEndNear(point, wallsOf(this.view.getState()), this.stand.zoom, { also });
  }

  private vertexAt(point: Point): Point | null {
    const hit = this.stand.hitTestVertices(point.x, point.y);
    return hit ? (wallsOf(this.view.getState())[hit.wallId] as { p1: Point; p2: Point } | undefined)?.[hit.vertex] ?? null : null;
  }

  /**
   * The chain's next corner, on the wall end close by unless `free`. A click on its last corner adds nothing, and one that
   * closes the chain on its first ends it.
   */
  private placeCorner(point: Point, shift: boolean, free: boolean): void {
    const at = free ? point : this.wallEndNear(point) ?? point;
    const chain = this.tool.getCurrentChain();
    const same = (other: Point | undefined): boolean => !!other && other.x === at.x && other.y === at.y;
    const last = chain[chain.length - 1];
    // A finger's tap on the last corner ends the chain (the second tap of a double tap), and its chain goes on from corner to corner as with Shift (Atlas's `placeCorner`).
    if (fingerReaches() && last && Math.hypot(point.x - last.x, point.y - last.y) <= wallEndReach(this.stand.zoom)) {
      this.tool.finishChain();
      return;
    }
    if (same(last)) return;
    if (!shift && fingerReaches()) this.fingerChain = true;
    this.tool.addVertex(at.x, at.y, (shift || fingerReaches()) && !same(chain[0]));
  }

  /** Starts a chain at a wall end; it continues the chain of the one wall ending there. */
  private startChainAt(point: Point): void {
    this.tool.continueFromEndpoint(point.x, point.y, chainEndingAt(point, wallsOf(this.view.getState())));
  }

  /** Ends the stroke being drawn, on a wall end close to where it stopped (or its own start) unless Alt was held. */
  private finishStroke(): void {
    if (!this.tool.isCurrentlyDrawing() || this.tool.getSettings().mode !== 'freeform') return;
    const stroke = this.tool.getCurrentChain();
    const last = stroke[stroke.length - 1];
    const end = last && !this.free ? this.wallEndNear(last, stroke.slice(0, 1)) : null;
    if (end) this.tool.addFreeformPoint(end.x, end.y);
    // A stroke's segments arrive together; one session makes them one undo step.
    this.drawing.start();
    this.tool.finishFreeform();
    this.drawing.finish();
    this.stand.preview.clearStroke();
  }

  private split(wallId: string, at: Point): void {
    const state = this.view.getState();
    const wall = wallsOf(state)[wallId];
    const halves = wall ? splitWall(wall as never, at) : null;
    if (!halves) return;
    state.editWalls([wallId], halves);
  }

  private menuContext(): Parameters<typeof showWallMenu>[0] {
    return { store: this.view as never, walls: this.walls, doors: this.doors, wallRenderer: this.stand as never, lightAt: () => { const at = this.stand.client; return at ? this.deps.board()?.lightAt(at.x, at.y) ?? null : null; } };
  }

  /** The tool's chain and stroke events: Atlas's `WallEditor.listen`, into the session that makes a chain one undo step. */
  private listen(): void {
    const on = <Args extends unknown[]>(event: string, handler: (...args: Args) => void): void => { this.events.on(event, handler); };
    on('wall-chain-start', (point: Point) => {
      this.fingerChain = false;
      this.drawing.start();
      this.stand.preview.setAnchor(point);
      this.tellOpen();
    });
    on('wall-segment-created', ({ p1, p2, type, chainId }: SegmentEvent) => {
      this.drawing.add({ type, p1, p2, chainId, closed: true } as never);
      if (this.tool.isCurrentlyDrawing()) this.stand.preview.setAnchor(p2);
      this.tellOpen();
    });
    on('wall-segment-removed', (anchor: Point) => {
      this.drawing.removeLast();
      this.stand.preview.setAnchor(anchor);
      this.tellOpen();
    });
    on('wall-chain-finish', () => {
      this.drawing.finish();
      this.stand.preview.clear();
      this.tellOpen();
    });
    on('wall-drawing-cancelled', () => {
      this.drawing.cancel();
      this.stand.preview.clear();
      this.stand.preview.clearStroke();
      this.tellOpen();
    });
  }

  /** The level the board shows where Atlas's view shows another: where what is drawn here goes. Null: Atlas's own. */
  private boardLevel(): string | null {
    const real = this.deps.store()?.getState();
    const level = this.deps.level();
    if (!real || level === null || !hasLevels(real.levels)) return null;
    const wanted = resolveLevel(real.levels, level);
    return wanted === null || wanted === viewedLevelId(real) ? null : wanted;
  }

  /** Drops what a held joint or an open chain left open in Atlas's history (the board's map changed under it). */
  abandon(): void {
    const store = this.deps.store();
    if (store) abandonHistoryTransaction(store as never);
  }

  dispose(): void {
    this.stop();
    this.stopWatching?.();
    this.stopWatching = null;
    this.stopWatchingOutside?.();
    this.stopWatchingOutside = null;
    this.open.end(this);
    this.walls.destroy();
    this.listeners.clear();
  }
}

/** The reach of a wall end in map pixels at a zoom (Atlas's `wallEndReach`), for the board's marks to size handles by. */
export { wallEndReach };
