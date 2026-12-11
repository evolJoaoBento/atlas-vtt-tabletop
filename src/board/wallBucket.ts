/**
 * Atlas's Rooms bucket on the 3D board (Atlas's `RoomBucketTool` and `BucketPouring` without their Pixi layer): a bucket stroke is
 * poured on release, and the floor it finds over the map's colours (`pouredFloor`, Atlas's own, copied) is carved, or filled back with
 * Alt, as one edit and one undo step. What Atlas gives its Pixi renderer the board draws itself: the water spreading from the
 * points the bucket was poured at out to the walls the art draws (`WaterMark`, an SVG overlay drawn by the board).
 *
 * What the board adds to Atlas's logic is the pixel source: `BucketMap.window` reads the level picture the board already holds
 * (`LevelPicture`, the one the openings read), at the level of Atlas's pyramid that shows a window at about `TUNED_CELL` pixels a cell.
 * Nothing runs until the first pour: the picture is read only then, and no timer or listener is kept.
 */
import { strokePolygons } from '../atlasPort/app/lighting/exploredEdits';
import { withHolesFilled } from '../atlasPort/app/lighting/bucketFill/fillHoles';
import { areaOf, ringPoints, type RoomArea } from '../atlasPort/app/lighting/rooms';
import { NO_STRETCH, imageWorldRect } from '../atlasPort/app/grid/mapStretch';
import { pourPoints, pouredFloor, type BucketMap, type BucketOptions } from '../atlasPort/app/pixi/lighting/roomBucket';
import { MOTION_NORMAL_MS, easeOut } from '../atlasPort/app/utils/motion';
import type { LevelPicture } from './levelOpenings';
import type { Point } from './wallPick';

/** How long the water takes to reach the farthest wall (Atlas's `POUR_MS`). */
export const POUR_MS = 350;

/** The brush stroke a bucket is dragged as. */
export interface BucketTrail { type: 'brush'; points: Point[]; brushRadius: number }

/** The picture of the level shown, as the bucket reads it, and which picture it is (a pour that answers for another is dropped). */
export interface BucketPicture { found: LevelPicture; key: string }

/** The water on the floor: the area poured over, the points it spreads from, how far it has reached and how visible it is. */
export interface WaterMark {
  area: RoomArea;
  drops: Point[];
  /** World pixels the water has spread from each drop. */
  radius: number;
  alpha: number;
  filling: boolean;
}

export interface BucketHost {
  /** The shown level's picture; null where the art cannot be read. */
  picture(): BucketPicture | null;
  /** Whether the rooms mode still shows: a pour that answers after it left is dropped. */
  shown(): boolean;
  /** The rooms already carved: a carving pour fills the holes it leaves with them. */
  floor(): readonly RoomArea[];
  carve(area: RoomArea, filling: boolean): void;
  nothingFound(): void;
  /** The water moved: the marks are drawn again. */
  changed(): void;
}

/**
 * The pixels of `rect` (the image's own pixels) of `picture`, fit within `maxSide`, from the level of the pyramid that shows it so
 * (Atlas's `windowLevel` and `rectAtLevel`: halved as often as it takes, its corner rounded down to that level's pixels, which is what
 * `pouredFloor` expects). The picture may be a smaller copy of the image (`size` is the image's own).
 */
/** The level of Atlas's pyramid that shows `rect` within `maxSide` (`windowLevel`, `rectAtLevel`): how often it is halved, and the cut in that level's pixels. */
export function windowCut(size: { width: number; height: number }, rect: { x: number; y: number; width: number; height: number }, maxSide: number): { factor: number; x: number; y: number; width: number; height: number } {
  const halvings = Math.max(0, Math.ceil(Math.log2(Math.max(rect.width, rect.height) / Math.max(1, maxSide))));
  const factor = 2 ** halvings;
  const x = Math.max(0, Math.floor(rect.x / factor));
  const y = Math.max(0, Math.floor(rect.y / factor));
  const width = Math.min(Math.ceil(size.width / factor), Math.ceil((rect.x + rect.width) / factor)) - x;
  const height = Math.min(Math.ceil(size.height / factor), Math.ceil((rect.y + rect.height) / factor)) - y;
  return { factor, x, y, width: Math.max(0, width), height: Math.max(0, height) };
}

export async function pictureWindow(picture: LevelPicture['picture'], size: { width: number; height: number }, rect: { x: number; y: number; width: number; height: number }, maxSide: number): Promise<ImageBitmap | null> {
  const { factor, x, y, width, height } = windowCut(size, rect, maxSide);
  if (!(width > 0) || !(height > 0) || typeof OffscreenCanvas === 'undefined') return null;
  // The picture's pixels to the image's, and the part of the window the picture has.
  const kx = picture.width / size.width;
  const ky = picture.height / size.height;
  const sx = x * factor * kx;
  const sy = y * factor * ky;
  const sw = Math.min(width * factor * kx, picture.width - sx);
  const sh = Math.min(height * factor * ky, picture.height - sy);
  if (!(sw > 0) || !(sh > 0)) return null;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  try {
    context.drawImage(picture, sx, sy, sw, sh, 0, 0, (sw / (factor * kx)), (sh / (factor * ky)));
    return await createImageBitmap(canvas);
  } catch {
    return null;
  }
}

/** The shown level's picture as Atlas's bucket reads a map (`BucketMap`). */
export function bucketMapOf({ found, key }: BucketPicture): BucketMap {
  const stretch = found.stretch ?? NO_STRETCH;
  const box = imageWorldRect(found.size, stretch);
  return {
    imageSize: found.size,
    worldRect: { x: 0, y: 0, width: box.width, height: box.height },
    mapStretch: stretch,
    imageKey: key,
    overview: async () => null,
    window: (rect: { x: number; y: number; width: number; height: number }, maxSide: number) => pictureWindow(found.picture, found.size, rect, maxSide),
  } as unknown as BucketMap;
}

/** A pour found and being shown: carved once the water has reached its walls. */
interface Poured { area: RoomArea; drops: Point[]; filling: boolean; map: BucketMap; found: LevelPicture; key: string; reach: number }

export class BoardBucket {
  private poured: Poured | null = null;
  private watered: WaterMark | null = null;
  private motion: { kind: 'spread'; from: number; to: number; at: number } | { kind: 'fade'; at: number } | null = null;
  private frame: number | null = null;
  /** Counts pours asked for: an answer for an older one is dropped. */
  private serial = 0;
  private cached: { found: LevelPicture; key: string; map: BucketMap } | null = null;

  constructor(private readonly host: BucketHost, private readonly reduced: () => boolean) {}

  /** The water to draw now, null where there is none. */
  get water(): WaterMark | null {
    return this.watered;
  }

  /** The map as the bucket reads it, the same object while the same picture is shown (a pour compares it to know the map did not change). */
  private mapNow(): BucketMap | null {
    const picture = this.host.picture();
    if (!picture) return null;
    const { found, key } = picture;
    if (!this.cached || this.cached.found.picture !== found.picture || this.cached.key !== key || this.cached.found.stretch !== found.stretch) this.cached = { found, key, map: bucketMapOf(picture) };
    return this.cached.map;
  }

  /** Pours along `trail` (a click or a drag, in map pixels): finds the floor, lets the water spread over it, then carves or fills it. */
  async pour(trail: BucketTrail, filling: boolean, options: BucketOptions): Promise<void> {
    this.settle();
    const map = this.mapNow();
    if (!map) return;
    const key = map.imageKey ?? '';
    const serial = this.serial;
    let outline: Point[] | null;
    try {
      outline = await pouredFloor(map, trail.points, options);
    } catch (error) {
      console.error('[Tabletop] The bucket could not read the map:', error);
      outline = null;
    }
    if (serial !== this.serial || !this.host.shown() || this.mapNow() !== map || map.imageKey !== key) return;
    const drops = pourPoints(trail.points, options.cell);
    const found = this.cached!.found;
    const area = areaOf([...(outline ? [outline] : []), ...strokePolygons(trail as never)]);
    const result = filling ? area : withHolesFilled(area, this.host.floor(), trail.points, options.radius);
    if (result.length === 0) {
      this.host.nothingFound();
      return;
    }
    this.poured = { area: result, drops, filling, map, found, key, reach: farthestFrom(result, drops) + 1 };
    if (this.reduced()) {
      this.finish();
      return;
    }
    this.watered = { area: result, drops, radius: 0, alpha: 1, filling };
    this.motion = { kind: 'spread', from: 0, to: this.poured.reach, at: performance.now() };
    this.run();
    this.host.changed();
  }

  /** Carves the pour still spreading at once, and drops one not answered yet. */
  settle(): void {
    this.serial++;
    this.finish();
  }

  /** Carves the pour shown, where its map is still the one shown, and lets the water fade. */
  private finish(): void {
    const poured = this.poured;
    if (!poured) return;
    this.poured = null;
    if (this.mapNow() === poured.map && poured.map.imageKey === poured.key) this.host.carve(poured.area, poured.filling);
    if (!this.watered) return;
    this.watered = { ...this.watered, radius: poured.reach };
    this.motion = { kind: 'fade', at: performance.now() };
    this.run();
    this.host.changed();
  }

  private run(): void {
    if (this.frame === null) this.frame = window.requestAnimationFrame(this.step);
  }

  private readonly step = (): void => {
    this.frame = null;
    const motion = this.motion;
    const water = this.watered;
    if (!motion || !water) return;
    const now = performance.now();
    if (motion.kind === 'spread') {
      const progress = Math.min(1, (now - motion.at) / POUR_MS);
      this.watered = { ...water, radius: motion.from + (motion.to - motion.from) * easeOut(progress) };
      if (progress >= 1) { this.motion = null; this.finish(); return; }
    } else {
      const progress = Math.min(1, (now - motion.at) / MOTION_NORMAL_MS);
      if (progress >= 1) { this.motion = null; this.watered = null; this.host.changed(); return; }
      this.watered = { ...water, alpha: 1 - easeOut(progress) };
    }
    this.host.changed();
    this.run();
  };

  destroy(): void {
    this.serial++;
    this.poured = null;
    this.motion = null;
    this.watered = null;
    if (this.frame !== null) window.cancelAnimationFrame(this.frame);
    this.frame = null;
  }
}

/** How far the corner of `area` farthest from every drop lies: the water has arrived once it covers it. */
export function farthestFrom(area: RoomArea, drops: readonly Point[]): number {
  let farthest = 0;
  for (const outline of area) {
    const ring = ringPoints(outline);
    for (let i = 0; i + 1 < ring.length; i += 2) {
      const x = ring[i]!;
      const y = ring[i + 1]!;
      let nearest = Infinity;
      for (const drop of drops) nearest = Math.min(nearest, Math.hypot(x - drop.x, y - drop.y));
      farthest = Math.max(farthest, nearest);
    }
  }
  return farthest;
}

/** Whether the running Atlas is 0.23 or later, where the Rooms bucket is no longer experimental. */
export function bucketGraduated(app: unknown): boolean {
  const version = (app as { plugins?: { plugins?: Record<string, { manifest?: { version?: string } }> } })?.plugins?.plugins?.['atlas-vtt']?.manifest?.version;
  const [major, minor] = (version ?? '').split('.').map((part) => Number.parseInt(part, 10));
  return Number.isFinite(major) && Number.isFinite(minor) && (major > 0 || minor >= 23);
}
