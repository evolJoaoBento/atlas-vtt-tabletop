/**
 * Where Atlas perceives dim light as bright (`ambientLift`), as the board takes it from the view's lighting: the sight regions of senses
 * that see dim light as bright (low-light vision and the like: `sightChannels`' alpha, Atlas's own file), with the reach and cone each is
 * drawn with. Atlas lifts the ambient light, the scene's and a zone's, only there (the composite's `litAsBright`, mixed by the sight
 * picture's alpha); `liftMask.ts` draws these shapes into the small picture the materials read.
 *
 * Two pictures of sight exist in Atlas's lighting, and each shows in its own view: the players' (`currentSight()`, the one the shared
 * visibility reader reads: every vision token that is not hidden) in the players' window and the session view, and the GM's (the engine's
 * scene sight, which also holds hidden vision tokens) in the GM's own picture. Both are read the way the explored memory reads the view's
 * lighting (`exploredSight.ts`), and the answer is by identity: the same sight objects as last time give nothing, so asking at every poll
 * costs two comparisons. A sight that cannot be read gives no lift (nothing is lifted that Atlas might not lift).
 */
import { sightChannels } from '../atlasPort/app/pixi/lighting/engine/senseDrawing';
import { lightingOf } from './exploredSight';

interface Point { x: number; y: number }

/** A vision cone as Atlas holds it: the facing and full width in radians, and the radius of the viewer's own space. */
export interface LiftCone { facing: number; angle: number; apex?: number }

/** One area where a sense perceives dim light as bright. */
export interface LiftShape {
  /** What the sense reaches as walls leave it. */
  polygon: readonly Point[];
  origin: Point;
  /** How far the sense reaches (map pixels); its picture fades over the last `SENSE_FADE` of it, unless that is the whole map (`unlimited`). */
  radius: number;
  /** The cone the polygon was cut to: its picture fades towards the cone's sides. */
  cone?: LiftCone;
}

/** What the two pictures of sight hold: the players' and the GM's (null where it cannot be read). */
export interface LiftShapes {
  players: readonly LiftShape[];
  gm: readonly LiftShape[];
}

const field = (target: unknown, name: string): unknown => (typeof target === 'object' || typeof target === 'function') && target !== null ? (target as Record<string, unknown>)[name] : undefined;

/** The areas of `sight` where a sense perceives dim light as bright, one per polygon (senses of a token that reach as far share one). */
export function liftShapesOf(sight: unknown): LiftShape[] {
  const regions = field(sight, 'regions');
  if (!Array.isArray(regions) || field(sight, 'all') === true) return [];
  const shapes = new Map<unknown, LiftShape>();
  for (const region of regions) {
    try {
      const channels = sightChannels(region as never);
      const polygon = field(region, 'polygon');
      if (!channels || channels[3] !== 1 || !Array.isArray(polygon) || polygon.length < 3) continue;
      const origin = field(region, 'origin') as Point | undefined;
      const radius = field(region, 'radius');
      if (!origin || !Number.isFinite(origin.x) || !Number.isFinite(origin.y) || typeof radius !== 'number') continue;
      const kept = shapes.get(polygon);
      // The widest reach of the senses that share the polygon draws the picture.
      if (kept && kept.radius >= radius) continue;
      const cone = field(region, 'clippedBy') as LiftCone | undefined;
      shapes.set(polygon, { polygon: polygon as Point[], origin, radius, ...(cone && Number.isFinite(cone.facing) && Number.isFinite(cone.angle) && { cone: { facing: cone.facing, angle: cone.angle, ...(cone.apex ? { apex: cone.apex } : {}) } }) });
    } catch (error) {
      console.debug('Tabletop: a sense region could not be read for the ambient lift', error);
    }
  }
  return [...shapes.values()];
}

/** The two answers when nothing can be read: no lift in either picture. */
export const NO_LIFT: LiftShapes = Object.freeze({ players: [], gm: [] });

/** Reads, from the view's lighting, where senses perceive dim light as bright; answers only when the sight changed. */
export class LiftSight {
  private inputs: readonly unknown[] = [];
  /** Nothing was answered since the view (or the map) changed: the next answer is given even when it is "no lift". */
  private fresh = true;

  /** The shapes, when they are new; undefined where nothing changed; `NO_LIFT` where there is no lighting to read or it is not current. */
  read(view: { renderer?: unknown } | null): LiftShapes | undefined {
    const lighting = lightingOf(view);
    if (!lighting) return this.fail();
    try {
      if (!lighting.isEnabled() || !lighting.sightIsCurrent()) return this.fail();
      const players = lighting.currentSight();
      const scene = field(lighting, 'lastScene');
      const gm = field(scene, 'sight');
      if (!players || !Array.isArray(field(players, 'regions'))) return this.fail();
      if (this.inputs[0] === players && this.inputs[1] === gm) return undefined;
      this.inputs = [players, gm];
      this.fresh = false;
      return { players: liftShapesOf(players), gm: gm ? liftShapesOf(gm) : [] };
    } catch (error) {
      console.debug('Tabletop: where dim light is perceived as bright could not be read', error);
      return this.fail();
    }
  }

  private fail(): LiftShapes | undefined {
    const answer = this.inputs.length > 0 || this.fresh;
    this.inputs = [];
    this.fresh = false;
    return answer ? NO_LIFT : undefined;
  }

  /** Forgets the last answer: the next ask answers again (the view or the map changed). */
  reset(): void {
    this.inputs = [];
    this.fresh = true;
  }
}
