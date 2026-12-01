/**
 * The Light zones mode of Atlas's Wall tool on the 3D board: Atlas's own `PolygonAreaEditor` (corner by corner on the floor; Enter,
 * a click on the first corner or a double click closes it as one undo step; Escape drops it; a corner dragged moves it; a click on a
 * zone's handle opens its popover; Delete removes the zone whose popover is open), configured as Atlas's `LightZoneEditor` does,
 * with stand-ins for the Pixi viewport and overlay it asks for: the viewport is the zoom where the pointer is, and the overlay hands
 * the board what it would draw (`ZoneMark`s and the zone being drawn), which the board draws as 3D marks and a screen preview.
 */
import type { StoreApi } from 'zustand';
import { PolygonAreaEditor } from '../atlasPort/app/pixi/areas/PolygonAreaEditor';
import { MAX_LIGHT_ZONES, MAX_ZONE_CORNERS, lightZoneList } from '../atlasPort/app/lighting/lightZones';
import { zoneLightColor } from '../atlasPort/app/pixi/lighting/lightZoneGeometry';
import { snapToWallEnd } from '../atlasPort/app/pixi/lighting/wallEnds';
import { areaHandlePoint } from '../atlasPort/app/vision/polygonArea';
import { levelObjects } from '../atlasPort/app/levels/levelObjects';
import { placesFreely } from '../atlasPort/app/types/toolSwitches';
import type { ZoneMark } from './wallPick';

interface Point { x: number; y: number }

/** A zone's colour as `#rrggbb`: its tint at its level, as Atlas shows it on the zone's handle. */
export function zoneColor(zone: { ambient: number; ambientColor?: string }): string {
  return `#${zoneLightColor(zone).toString(16).padStart(6, '0')}`;
}

/** The light zones record of the level a store state shows. */
export const zoneRecord = (state: unknown): Record<string, unknown> | undefined => (levelObjects(state as never) as { lightZones?: Record<string, unknown> }).lightZones;

/** What kind of area the editor edits: Atlas's light zones, or the openings of its Openings mode. */
export interface AreaSpec {
  /** The records of the level a store state shows. */
  record(state: unknown): Record<string, unknown> | undefined;
  list(record: Record<string, unknown> | undefined): any[];
  /** Writes a closed area (the store's `addObject` of its collection) and returns its id. */
  create(store: StoreApi<Record<string, any>>, polygon: Point[]): string;
  /** `reshape` writes the corners to this collection. */
  collection: string;
  maxAreas: number;
  maxCorners: number;
  /** The colour (`#rrggbb`) the area's marks have. */
  color(area: any): string;
}

/** The light zones. */
export const ZONE_SPEC: AreaSpec = {
  record: zoneRecord,
  list: (record) => lightZoneList(record as never),
  // The scene's own level, and its tint: closing a zone changes nothing on the map until the GM sets its light.
  create: (store, polygon) => {
    const ambient = Math.min(1, Math.max(0, store.getState().lighting?.ambient ?? 0.1));
    return store.getState().addObject('lightZones', { polygon, ambient });
  },
  collection: 'lightZones',
  maxAreas: MAX_LIGHT_ZONES,
  maxCorners: MAX_ZONE_CORNERS,
  color: zoneColor,
};

export interface ZonesDeps {
  /** What is edited (default: the light zones). */
  spec?: AreaSpec;
  /** The tool's view of Atlas's store. */
  store: StoreApi<Record<string, any>>;
  canvas: HTMLCanvasElement;
  /** Screen pixels per map pixel where the pointer is. */
  zoom(): number;
  /** Opens or closes the popover of a zone (null: closes). */
  select(id: string | null): void;
  selected(): string | null;
  /** A zone was begun on a map that holds `MAX_LIGHT_ZONES`: none is begun, and the GM is told. */
  full(): void;
  /** What the editor draws changed. */
  changed(): void;
}

/** What the editor would have drawn: the zones, the one open, the zone being drawn and the pointer's line to its next corner. */
interface Shown { zones: readonly ZoneMark[]; draft: Point[]; cursor: Point | null }

class ZoneEditor extends PolygonAreaEditor<any> {
  activate(on: boolean): boolean {
    return this.setActive(on);
  }
}

export class BoardZones {
  private readonly editor: ZoneEditor;
  private shown: Shown = { zones: [], draft: [], cursor: null };
  private marked: { areas: readonly unknown[]; selected: string | null; marks: ZoneMark[] } | null = null;
  /** A press is held: the editor has a corner of a zone in hand, or took the press. */
  private pressed = false;

  private readonly spec: AreaSpec;

  constructor(private readonly deps: ZonesDeps) {
    const { store, canvas } = deps;
    const spec = deps.spec ?? ZONE_SPEC;
    this.spec = spec;
    const zones = (): any[] => spec.list(spec.record(store.getState()));
    const viewport = { get scale() { return { x: deps.zoom() }; }, on: () => undefined, off: () => undefined };
    const overlay = {
      view: { visible: true },
      retheme: () => undefined,
      destroy: () => undefined,
      draw: (areas: readonly any[], state: { selected: string | null; draft: Point[]; cursor: Point | null }) => {
        this.shown = { zones: this.marksOf(areas, state.selected), draft: [...state.draft], cursor: state.cursor && { ...state.cursor } };
        deps.changed();
      },
    };
    this.editor = new ZoneEditor({
      viewport: viewport as never,
      canvas,
      store: store as never,
      overlay: overlay as never,
      handleOf: (zone: { polygon: Point[] }) => areaHandlePoint(zone.polygon),
      areas: {
        list: (state: never) => spec.list(spec.record(state)),
        selected: () => deps.selected(),
        changed: (state: never, previous: never) => spec.record(state) !== spec.record(previous),
        select: (id: string | null) => deps.select(id),
        create: (polygon: Point[]) => {
          deps.select(spec.create(store, polygon));
        },
        reshape: (id: string, polygon: Point[]) => store.getState().patchObject(spec.collection, id, { polygon }),
        remove: (id: string) => store.getState().removeObjects([id]),
        mayBegin: () => {
          if (zones().length < spec.maxAreas) return true;
          deps.full();
          return false;
        },
        maxCorners: spec.maxCorners,
        snap: (point: Point, { altKey }: { altKey: boolean }) => (placesFreely(store.getState() as never, 'lightingSnap', altKey) ? point : snapToWallEnd(point, (levelObjects(store.getState() as never) as { walls: never }).walls, deps.zoom())),
      } as never,
    });
  }

  /** The zones as marks: the same list while the zones and the selection are the same. */
  private marksOf(areas: readonly any[], selected: string | null): ZoneMark[] {
    if (this.marked && this.marked.areas === areas && this.marked.selected === selected) return this.marked.marks;
    const marks = areas.map((zone): ZoneMark => ({ id: zone.id, polygon: zone.polygon, handle: areaHandlePoint(zone.polygon), color: this.spec.color(zone), selected: zone.id === selected }));
    this.marked = { areas, selected, marks };
    return marks;
  }

  /** The mode is in hand or not; leaving it ends what is under way. */
  activate(on: boolean): void {
    if (this.editor.activate(on)) this.deps.changed();
  }

  /** The zones, the zone being drawn and the pointer's line, as the editor last drew them; none while the mode is not in hand. */
  get marks(): Shown | null {
    return this.editor.active ? this.shown : null;
  }

  /** A zone is being drawn. */
  get drawing(): boolean {
    return this.editor.drawing;
  }

  get busy(): boolean {
    return this.editor.drawing || this.pressed;
  }

  down(point: Point, alt: boolean): boolean {
    this.pressed = true;
    return this.editor.pointerDown(point, { altKey: alt });
  }

  move(point: Point, alt: boolean): void {
    this.editor.pointerMove(point, { altKey: alt });
  }

  up(): void {
    this.pressed = false;
    this.editor.pointerUp();
  }

  /** The press is lost: a corner in hand goes back to where it was. */
  lose(): void {
    if (!this.pressed) return;
    this.pressed = false;
    if (!this.editor.drawing) this.editor.handleEscape();
  }

  doubleClick(): void {
    this.editor.doubleClick();
  }

  enter(): boolean {
    return this.editor.handleEnter();
  }

  escape(): boolean {
    return this.editor.handleEscape();
  }

  delete(): boolean {
    return this.editor.handleDelete();
  }

  /** Ends what is under way: a corner in hand goes back, a zone half drawn is dropped, the popover closes. */
  stop(): void {
    this.pressed = false;
    this.editor.stop();
  }

  destroy(): void {
    this.editor.destroy();
  }
}
