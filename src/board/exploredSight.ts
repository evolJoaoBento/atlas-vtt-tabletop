/**
 * What Atlas's lighting records into its explored memory while tokens see and move, worked out on the board as Atlas works it out: the
 * shapes (`exploredShapes`, Atlas's own file, called with the inputs the view's lighting hands out: the player sight, the scene's ambient
 * light and the lights' reach) and the stamp of them into the memory's texels (`StampScratch`'s: the ambient light of a scene with zones
 * and the lights' polygons, cut to the sight regions' own polygons, minus magical darkness except where a sense that sees in it perceives
 * it, merged with `max`).
 *
 * Atlas's engine records the same shapes into its own texture (and saves the mask two seconds later); this is the board's preview of
 * it, drawn at once. Nothing here writes the store: sight is never an edit of the memory, so it is never a step of Atlas's undo history.
 */
import type { ExploredShapes } from '../atlasPort/app/vision/exploredShapes';
import { exploredShapes } from '../atlasPort/app/vision/exploredShapes';
import type { Region, Stamper } from './exploredMemory';

interface Point { x: number; y: number }

/** The texels of a memory (`columns` by `rows` over a map of `width` by `height`) that stamping `shapes` can touch, or null when none. */
export function shapesRegion(shapes: Pick<ExploredShapes, 'polygons' | 'clip' | 'ambient'>, sx: number, sy: number, columns: number, rows: number): Region | null {
  const { polygons, clip, ambient } = shapes;
  const box = (list: readonly (readonly Point[])[]): { x0: number; y0: number; x1: number; y1: number } | null => {
    let out: { x0: number; y0: number; x1: number; y1: number } | null = null;
    for (const polygon of list) {
      if (polygon.length < 3) continue;
      for (const { x, y } of polygon) {
        out ??= { x0: x, y0: y, x1: x, y1: y };
        out.x0 = Math.min(out.x0, x); out.y0 = Math.min(out.y0, y); out.x1 = Math.max(out.x1, x); out.y1 = Math.max(out.y1, y);
      }
    }
    return out;
  };
  // The ambient light of a scene with zones is painted over the whole clip.
  const clipBox = clip ? box(clip) : null;
  const drawn = ambient && clip ? clipBox : box(polygons);
  const visible = clip ? clipBox : drawn;
  if (!drawn || !visible) return null;
  const x0 = Math.max(0, Math.floor(Math.max(drawn.x0, visible.x0) * sx));
  const y0 = Math.max(0, Math.floor(Math.max(drawn.y0, visible.y0) * sy));
  const x1 = Math.min(columns, Math.ceil(Math.min(drawn.x1, visible.x1) * sx));
  const y1 = Math.min(rows, Math.ceil(Math.min(drawn.y1, visible.y1) * sy));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

/**
 * The coverage (0..255) stamping `shapes` gives each texel of `region`, in the order Atlas's scratch paints them: the ambient light (the
 * scene's, then each zone's in its order, lit white and dark black) and the polygons white over it, all inside the clip when there is
 * one; then magical darkness in black over it, white again where a sense that sees in it perceives it. `raster` fills polygons.
 */
export function shapesCoverage(shapes: Pick<ExploredShapes, 'polygons' | 'clip' | 'except' | 'ambient'>, region: Region, sx: number, sy: number, raster: Stamper): Uint8Array {
  const size = region.width * region.height;
  const out = new Float32Array(size);
  const fill = (polygons: readonly (readonly Point[])[]): Float32Array => {
    const covered = raster(polygons.filter((polygon) => polygon.length >= 3), region, sx, sy);
    const share = new Float32Array(size);
    for (let i = 0; i < size; i++) share[i] = covered[i]! / 255;
    return share;
  };
  /** Paints `value` (0 or 1) over what is there, by the share a shape covers. */
  const paint = (share: Float32Array, value: number): void => { for (let i = 0; i < size; i++) out[i] = out[i]! * (1 - share[i]!) + value * share[i]!; };
  const { ambient, clip, except } = shapes;
  if (ambient) {
    if (ambient.base && clip) {
      // The scene itself, over the clip's bounds (all of the region that lies in them).
      for (let i = 0; i < size; i++) out[i] = 1;
    }
    for (const { polygon, lit } of ambient.zones) paint(fill([polygon]), lit ? 1 : 0);
  }
  paint(fill(shapes.polygons), 1);
  if (clip) {
    const inside = fill(clip);
    for (let i = 0; i < size; i++) out[i] = out[i]! * inside[i]!;
  }
  if (except && except.areas.length > 0) {
    const holes = fill(except.areas);
    paint(holes, 0);
    if (except.unless.length > 0) {
      const perceived = fill(except.unless);
      // White where the darkness lies and a sense that sees in it looks: the darkness's share, through the sense's.
      const through = new Float32Array(size);
      for (let i = 0; i < size; i++) through[i] = holes[i]! * perceived[i]!;
      paint(through, 1);
    }
  }
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = Math.round(Math.min(1, Math.max(0, out[i]!)) * 255);
  return bytes;
}

/** What the view's lighting hands out of what tokens see now: its player sight, the scene's ambient light and the lights' reach. */
interface LightingParts {
  currentSight(): unknown;
  ambientLight(): unknown;
  lightReaches(): unknown;
  sightIsCurrent(): boolean;
  isEnabled(): boolean;
}

const field = (target: unknown, name: string): unknown => (typeof target === 'object' || typeof target === 'function') && target !== null ? (target as Record<string, unknown>)[name] : undefined;

/** The view's lighting, found as the player visibility reader finds it (`lighting` of the renderer, or the experiment's feature before 0.9.1); null where there is none. */
export function lightingOf(view: { renderer?: unknown } | null): LightingParts | null {
  const own = field(view?.renderer, 'lighting');
  const controller = typeof field(own, 'playerSight') === 'function' ? own : field(field(view?.renderer, 'lightingFeature'), 'controller');
  const lighting = field(controller, 'renderer');
  const names = ['currentSight', 'ambientLight', 'lightReaches', 'sightIsCurrent', 'isEnabled'] as const;
  if (typeof lighting !== 'object' || lighting === null || names.some((name) => typeof field(lighting, name) !== 'function')) return null;
  return lighting as LightingParts;
}

/**
 * Asks the view's lighting what it records of what tokens see now: `exploredShapes` of its own sight, ambient light and lights, which Atlas's
 * engine works out itself once per change of the scene from the same three answers. Answers once per change: the same three objects as last
 * time give nothing, so asking at every poll costs a comparison.
 */
export class LiveSight {
  private inputs: readonly unknown[] = [];

  /** The shapes recorded for what tokens see now, when that is new; null where it is not new, or cannot be told (no lighting there, off, not current yet, unreadable). */
  read(view: { renderer?: unknown } | null): ExploredShapes | null {
    const lighting = lightingOf(view);
    if (!lighting) { this.inputs = []; return null; }
    try {
      if (!lighting.isEnabled() || !lighting.sightIsCurrent()) { this.inputs = []; return null; }
      const sight = lighting.currentSight();
      const ambient = lighting.ambientLight();
      const reaches = lighting.lightReaches();
      if (!sight || !ambient || !Array.isArray(reaches) || !Array.isArray(field(sight, 'regions'))) { this.inputs = []; return null; }
      if (this.inputs[0] === sight && this.inputs[1] === ambient && this.inputs[2] === reaches) return null;
      this.inputs = [sight, ambient, reaches];
      return exploredShapes(sight as never, ambient as never, reaches as never);
    } catch (error) {
      this.inputs = [];
      console.debug('Tabletop: what tokens see could not be read for the explored memory', error);
      return null;
    }
  }

  /** Forgets the last answer: the next ask answers again (the view or the map changed). */
  reset(): void {
    this.inputs = [];
  }
}
