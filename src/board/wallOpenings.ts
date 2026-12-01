/**
 * The Openings mode of Atlas's Wall tool on the 3D board (Atlas's `LevelSurfaceEditor`): holes cut in the floor of a level to look
 * down to the level below (an opening), and floor laid back over one. The editor is the one the Light zones mode uses (Atlas's
 * `PolygonAreaEditor`, corner by corner on the floor, closed by Enter, a click on the first corner or a double click as one undo step,
 * Escape drops it), configured here as `LevelSurfaceEditor` configures it: what is drawn is a `levelSurfaces` record, a new one is an
 * opening, and its popover (open or floor, delete) opens beside its badge.
 */
import { levelObjects } from '../atlasPort/app/levels/levelObjects';
import { MAX_LEVEL_SURFACES, MAX_SURFACE_CORNERS, levelSurfaceList } from '../atlasPort/app/levels/levelSurfaces';
import type { AreaSpec } from './wallZones';

/** An opening's marks are blue (a hole in the floor), a floor's tan. */
export const OPENING_COLOR = '#5aa9e6';
export const FLOOR_COLOR = '#d9a441';

/** The level surfaces record of the level a store state shows. */
export const surfaceRecord = (state: unknown): Record<string, unknown> | undefined => (levelObjects(state as never) as { levelSurfaces?: Record<string, unknown> }).levelSurfaces;

export const OPENING_SPEC: AreaSpec = {
  record: surfaceRecord,
  list: (record) => levelSurfaceList(record as never),
  // A new area is an opening; its level is stamped by the tool's view (the level the board shows).
  create: (store, polygon) => store.getState().addObject('levelSurfaces', { polygon, open: true }),
  collection: 'levelSurfaces',
  maxAreas: MAX_LEVEL_SURFACES,
  maxCorners: MAX_SURFACE_CORNERS,
  color: (surface: { open?: boolean }) => (surface.open ? OPENING_COLOR : FLOOR_COLOR),
};
