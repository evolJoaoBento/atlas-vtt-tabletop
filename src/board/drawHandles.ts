/**
 * The handles of the drawings selected on the 3D board, as Atlas's select tool has them (`annotationHandles.ts`): a frame
 * about the selection with squares at its corners and sides that scale and stretch it, a disc above it that turns it, and
 * dots on the points of a line made with the Line mode. Atlas's geometry and transforms are used as they are; this module
 * only puts them on the board's surfaces, so it is pure and tested without a browser.
 *
 * A selection's handles stand in one plane, the surface its drawings lie on, which Atlas's 2D plane stands for:
 *  - the ground, or a raised shape's or wall's top: a level plane, where the map's (x, y) are the plane's;
 *  - an upright face: the face's own plane (`drawSurface.ts`: along it, and up it as Atlas's y, down), where the drawings
 *    are taken (`drawingInFrame`) and what the handles make is taken back to the map (`drawingOnWall`).
 * A selection of drawings on different surfaces has no handles (it still moves), and neither has paint on a door's leaf
 * (which turns with the leaf, so its plane is not still).
 *
 * A drawing on a face never goes below the floor: a gesture that would take any of it there is not followed past that.
 */
import { handleAt, handlesOf, HANDLE_LOOK, isGrip, type HandleRef, type HandleSet } from '../atlasPort/app/annotations/annotationHandles';
import { frameCorners, frameOfAnnotation, type Frame } from '../atlasPort/app/annotations/annotationFrame';
import { readDrawing } from '../atlasPort/app/annotations/annotationList';
import { isLocked } from '../atlasPort/app/annotations/annotationLock';
import { scaleByHandle, turnAbout, turnBetween, placedBy, type Transform } from '../atlasPort/app/annotations/annotationTransform';
import type { Annotation, AnnotationPlace, DrawingAnnotation } from '../atlasPort/app/annotations/annotationTypes';
import { withPointMoved } from '../atlasPort/app/annotations/linePoints';
import { drawingInFrame, drawingOnWall, fromFrame, frameOfExtra, onSameFace, readDrawExtra, toFrame, type Point, type Point3, type WallFrame } from './drawSurface';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Record_ = Record<string, any>;

/** How far (map pixels) a drawing on a face may lie off the face's plane and still be on it. */
const FACE_SLACK = 1.5;
/** How far (map pixels) two tops' heights may differ and still be one level. */
const LEVEL_SLACK = 1;

/** The plane a selection's handles stand in. */
export type Surface =
  | { kind: 'ground'; h: number }
  | { kind: 'top'; h: number }
  | { kind: 'face'; frame: WallFrame };

/** A selected drawing as the store keeps it. */
export interface Entry {
  id: string;
  record: Record_;
}

/**
 * The surface the unlocked `entries` all lie on; null for none, for several, or for paint on a door's leaf unless `shut` says that
 * door stands shut (its paint is kept where the leaf stands shut, so there it lies in the plane its record names). `ground` says how
 * high the ground stands at a place.
 */
export function surfaceOf(entries: readonly Entry[], ground: (at: Point) => number, shut?: (door: string) => boolean): Surface | null {
  let found: Surface | null = null;
  for (const { record } of entries) {
    const first = record.points?.[0] as Point | undefined;
    if (!first) return null;
    const extra = readDrawExtra(record);
    let own: Surface;
    if (!extra) own = { kind: 'ground', h: ground(first) };
    else if (extra.door && !shut?.(extra.door)) return null;
    else if (extra.top) own = { kind: 'top', h: extra.heights[0] ?? 0 };
    else {
      const frame = frameOfExtra(record.points, extra);
      if (!frame) return null;
      own = { kind: 'face', frame };
    }
    if (!found) { found = own; continue; }
    if (found.kind !== own.kind) return null;
    if (found.kind === 'top' && own.kind === 'top' && Math.abs(found.h - own.h) > LEVEL_SLACK) return null;
    if (found.kind === 'face' && own.kind === 'face') {
      const extraOwn = readDrawExtra(record)!;
      if (!onSameFace(record.points, extraOwn, found.frame, FACE_SLACK)) return null;
    }
  }
  return found;
}

/** Whether a surface is a level plane. */
export const isLevel = (surface: Surface): surface is Extract<Surface, { kind: 'ground' | 'top' }> => surface.kind !== 'face';

/** A place of the board in the plane (`h` is dropped for a level plane). */
export function toPlane(surface: Surface, at: Point3): Point {
  return surface.kind === 'face' ? toFrame(surface.frame, at) : { x: at.x, y: at.y };
}

/** A place of the plane on the board. */
export function fromPlane(surface: Surface, at: Point): Point3 {
  return surface.kind === 'face' ? fromFrame(surface.frame, at) : { x: at.x, y: at.y, h: surface.h };
}

/** A drawing's record as it lies in the plane. */
export function planarOf(record: Record_, surface: Surface): Record_ {
  if (surface.kind !== 'face') return record;
  const extra = readDrawExtra(record);
  return extra ? drawingInFrame(record as { points: Point[] }, extra, surface.frame) as Record_ : record;
}

/** The doors whose leaf paint the entries hold (the handles are theirs only while those stand shut). */
export function doorsOf(entries: readonly Entry[]): string[] {
  const doors = new Set<string>();
  for (const { record } of entries) { const door = readDrawExtra(record)?.door; if (door) doors.add(door); }
  return [...doors];
}

/** The selection as Atlas's handles take it: its drawings in the plane, and their handles. Null where nothing can be moved. */
export interface Reshaping {
  surface: Surface;
  entries: Entry[];
  /** The drawings in the plane, in the order of `entries`. */
  annotations: DrawingAnnotation[];
  handles: HandleSet;
  /** The doors whose leaf paint is among the drawings: the handles stand in the plane of the shut leaf, so only while these are shut. */
  doors: string[];
}

/** The handles of the drawings `entries` (those unlocked) on `surface`; null where they have none. */
export function reshapingOf(entries: readonly Entry[], surface: Surface | null): Reshaping | null {
  if (!surface) return null;
  const moved = entries.filter(({ record }) => !isLocked(record));
  const annotations: DrawingAnnotation[] = [];
  for (const entry of moved) {
    const read = readDrawing(entry.id, planarOf(entry.record, surface));
    if (!read) return null;
    annotations.push(read);
  }
  const handles = handlesOf(annotations as Annotation[]);
  return handles ? { surface, entries: moved, annotations, handles, doors: doorsOf(moved) } : null;
}

/** Screen pixels a frame must reach across a side for that side to have a handle: a flatter shape is pressed to be moved, and its corners still scale it. */
const SIDE_ROOM_PX = 8;

/**
 * Whether `ref` is a handle worth having at `zoom`: a side that stretches an axis the frame has next to no extent in (a
 * straight line's top and bottom, which lie against the line itself and would take the press meant to move it) is not.
 */
export function worthGrip(handles: HandleSet, ref: HandleRef, zoom: number): boolean {
  if (ref.kind !== 'side') return true;
  const stretched = ref.x !== 0 ? handles.frame.halfWidth : handles.frame.halfHeight;
  return stretched * 2 * zoom >= SIDE_ROOM_PX;
}

/** The handle of `reshaping` the plane's `at` takes at `zoom` (screen pixels per map pixel), if it is one to grip. */
export function gripAt(reshaping: Reshaping, at: Point, zoom: number): Exclude<HandleRef, { kind: 'body' | 'edge' }> | null {
  const ref = handleAt(reshaping.handles, at, zoom);
  return isGrip(ref) && worthGrip(reshaping.handles, ref, zoom) ? ref : null;
}

/** What a handle's drag makes of the selection: a transform of the plane, or one line's point moved. */
export type Reshape = { transform: Transform; place?: undefined } | { transform?: undefined; place: AnnotationPlace; id: string };

/**
 * What dragging `grip` from `grabbed` to `at` does, as Atlas's gestures do it: a corner scales (both ways at once; in
 * proportion with Shift), a side stretches, the disc turns about the frame's centre (in steps with Shift), a point of a
 * line moves.
 */
export function reshapeBy(reshaping: Reshaping, grip: Exclude<HandleRef, { kind: 'body' | 'edge' }>, grabbed: Point, at: Point, shift: boolean): Reshape | null {
  const { handles } = reshaping;
  const drag = { x: at.x - grabbed.x, y: at.y - grabbed.y };
  if (grip.kind === 'point') {
    const line = handles.line;
    const point = handles.points[grip.index];
    if (!line || !point) return null;
    const place = withPointMoved(line, grip.index, { x: point.x + drag.x, y: point.y + drag.y });
    return place ? { place, id: line.id } : null;
  }
  const { frame } = handles;
  if (grip.kind === 'turn') return { transform: turnAbout(frame.centre, turnBetween(frame.centre, grabbed, at, shift)) };
  return { transform: scaleByHandle(frame, grip, drag, handles.proportional || (shift && grip.kind === 'corner')) };
}

/** Where a reshape leaves each drawing, in the plane, by id. */
export function placesOf(reshaping: Reshaping, reshape: Reshape): Record<string, AnnotationPlace> {
  if (reshape.place) return { [reshape.id]: reshape.place };
  const places: Record<string, AnnotationPlace> = {};
  for (const annotation of reshaping.annotations) places[annotation.id] = placedBy(annotation, reshape.transform);
  return places;
}

/** The lowest height a drawing on a face reaches (its points, and its holes'). */
export function lowestOf(extra: { heights: readonly number[]; holes?: readonly (readonly number[])[] }): number {
  let low = Infinity;
  for (const h of extra.heights) low = Math.min(low, h);
  for (const ring of extra.holes ?? []) for (const h of ring) low = Math.min(low, h);
  return low;
}

/**
 * How far up a drawing whose lowest point is at `low` may be lifted by `up` (negative: down): never below the floor. The
 * whole drawing goes by the same, so it keeps its shape where it stops.
 */
export function liftWithin(low: number, up: number): number {
  return Number.isFinite(low) ? Math.max(up, -low) : up;
}

/** A record after `place` (in the plane) is put on `entry`: as the store keeps it, for the board and for the write. */
export interface Placed {
  /** The drawing's whole record as it would be. */
  record: Record_;
  /** The fields Atlas's `placeAnnotations` writes (the place's, taken back to the map). */
  place: AnnotationPlace;
  /** The board's extra beside it (heights, normal, holes), where the drawing has one. */
  tabletop?: Record_;
}

/**
 * The drawing `entry` once `place` (given in the plane) is put on it, back on the map; null where that would take paint on
 * a face below the floor.
 */
export function placedOn(entry: Entry, surface: Surface, place: AnnotationPlace): Placed | null {
  const keys = Object.keys(place) as (keyof AnnotationPlace)[];
  if (surface.kind === 'face') {
    const merged = { ...planarOf(entry.record, surface), ...place };
    const out = drawingOnWall(merged as { points: Point[]; tabletop?: unknown }, surface.frame) as Record_;
    const tabletop = out.tabletop as { heights: number[]; holes?: number[][] };
    if (lowestOf(tabletop) < -1e-6) return null;
    tabletop.heights = tabletop.heights.map((h) => Math.max(0, h));
    if (tabletop.holes) tabletop.holes = tabletop.holes.map((ring) => ring.map((h) => Math.max(0, h)));
    const back: Record_ = {};
    for (const key of keys) back[key] = out[key];
    // The record's own fields stay as they were where the place leaves them (a face's turn is the drawing's own).
    return { record: { ...entry.record, ...back, tabletop: out.tabletop }, place: back as AnnotationPlace, tabletop: out.tabletop };
  }
  const back: Record_ = {};
  for (const key of keys) back[key] = (place as Record_)[key];
  const points = (place.points ?? entry.record.points) as unknown[];
  if (surface.kind === 'top') {
    const kept = (entry.record.tabletop ?? {}) as Record_;
    const tabletop = { ...kept, heights: points.map(() => surface.h) };
    return { record: { ...entry.record, ...back, tabletop }, place: back as AnnotationPlace, tabletop };
  }
  return { record: { ...entry.record, ...back }, place: back as AnnotationPlace };
}

/** Every drawing of `reshaping` after `reshape`, by id; null where one would go below the floor. */
export function reshapedRecords(reshaping: Reshaping, reshape: Reshape): Record<string, Placed> | null {
  const places = placesOf(reshaping, reshape);
  const out: Record<string, Placed> = {};
  for (const entry of reshaping.entries) {
    const place = places[entry.id];
    if (!place) continue;
    const placed = placedOn(entry, reshaping.surface, place);
    if (!placed) return null;
    out[entry.id] = placed;
  }
  return out;
}

/** The frame of the handles after `reshape`, to show while it lasts (Atlas's `mapHandles`, or a line's own after a point moved). */
export { mapHandles } from '../atlasPort/app/annotations/annotationHandles';

/** What the board shows of the selection's handles: its frame and handles on `surface`, and the one lit. */
export interface HandlesView {
  surface: Surface;
  handles: HandleSet;
  hot: HandleRef | null;
  /** The doors whose paint the selection holds: the handles show only while they stand shut. */
  doors?: readonly string[];
}

/** What the board shows of the drawing under the pointer: its own frame on the plane it lies on (Atlas's quiet outline). */
export interface InkHover {
  surface: Surface;
  frame: Frame;
  /** How far the ink stands out from the frame, map pixels (half a line's width; none for a stamp). */
  ink: number;
}

/** The outline Atlas shows for `entry` alone on `surface` (`outlineOf` in its `selectionPicture`): its frame and how far its ink stands off it. Null where it cannot be read. */
export function hoverOf(entry: Entry, surface: Surface): InkHover | null {
  const read = readDrawing(entry.id, planarOf(entry.record, surface));
  if (!read) return null;
  return { surface, frame: frameOfAnnotation(read as Annotation), ink: read.shape !== 'stamp' ? read.width / 2 : 0 };
}

/** The corners of a hover's outline in its plane at `zoom` (screen pixels per map pixel), as Atlas's `outlineOf` stands them off the ink. */
export function hoverCorners(hover: InkHover, zoom: number): Point[] {
  return frameCorners(hover.frame, hover.ink + HANDLE_LOOK.gap / zoom);
}
