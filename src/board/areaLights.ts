/**
 * The light the kept areas of the map give (a kept measurement's `light`, Atlas 0.19: `measureLights.ts`), as lamps of the
 * board. Atlas turns each area into a light of the scene (an aura's from its token, a circle's from its middle, a cone as
 * a beam from its apex, a square's and a line's from the whole area; a magical darkness fills a circle) and feeds it to its
 * lighting and its sight among the placed lights. The board draws the same lights with its own lamps (`lightRig.ts`: the
 * falloff, colour and flicker every Atlas light has); its sight is Atlas's own reader, which reads these lights itself.
 * Pure but for Atlas's memo of what it worked out.
 */
import { unitScaleOf } from '../atlasPort/app/lighting/lightingUnits';
import { readMeasure } from '../atlasPort/app/measure/keptMeasures';
import { measureLights, type MeasureLight } from '../atlasPort/app/measure/measureLights';
import type { KeptMeasure } from '../atlasPort/app/measure/measureTypes';
import type { BoardMeasure } from './boardMeasures';
import { readBoardEmission, type BoardLight } from './walls';
import type { LightReachTold } from './areaReach';

/** What of the map's tokens an area's light is placed by. */
export interface AreaLightToken {
  x: number;
  y: number;
  size: number;
  rotation: number;
}

export interface AreaLightSetting {
  /** The map's tokens by id (an aura shines from its token; one grouped with a token is placed round it). */
  tokens: ReadonlyMap<string, AreaLightToken>;
  /** Game units one cell spans, and a cone's full opening in degrees. */
  measurement: { unitDistance: number; coneAngle: number };
  /** The map's cell size, map pixels. */
  cell: number;
  /** Measures that give no lamp of their own here: a cast spell with rules stands its own light (`spellRuleLights`). */
  skip?: ReadonlySet<string>;
}

export const NO_AREA_LIGHTS: readonly BoardLight[] = Object.freeze([]);

/** One of Atlas's area lights as a lamp of the board. Its id is Atlas's key (`measure:<id>`), which no placed light's id can be. */
export function boardLightOf(light: MeasureLight): BoardLight | null {
  const made = readBoardEmission(light.emission, light.key, light, null, light.rotation ?? 0, false, null);
  if (!made) return null;
  // A light over an area has no beam (Atlas's rule); a magical darkness fills its circle and has no flame.
  const bulbless = { ...made, bulbless: true as const };
  return light.area ? { ...bulbless, area: light.area.map((corner) => ({ x: corner.x, y: corner.y })), angle: null, innerAngle: null } : bulbless;
}

/**
 * The lights `measures` give on a lit map, hidden areas' too (the GM hid the mark, not the fire). Nothing, as the same frozen
 * list, where no area gives light.
 */
export function areaLightsOf(measures: readonly BoardMeasure[], setting: AreaLightSetting): readonly BoardLight[] {
  const kept: KeptMeasure[] = [];
  for (const { id, record } of measures) {
    if ((record as { light?: unknown }).light === undefined || setting.skip?.has(id)) continue;
    const measure = readMeasure(id, record);
    if (measure) kept.push(measure);
  }
  if (kept.length === 0) return NO_AREA_LIGHTS;
  const tokens: Record<string, AreaLightToken> = {};
  for (const [id, token] of setting.tokens) tokens[id] = token;
  const scale = unitScaleOf({ unitDistance: setting.measurement.unitDistance }, { size: setting.cell });
  const lights = measureLights({ measures: kept, scale, coneAngle: setting.measurement.coneAngle }, tokens);
  const out: BoardLight[] = [];
  for (const light of lights) {
    const made = boardLightOf(light);
    if (made) out.push(made);
  }
  return out.length === 0 ? NO_AREA_LIGHTS : out;
}

/** Whether two lists of lamps are the same lamps in the same places: what the board need not put up again. */
export function sameAreaLights(a: readonly BoardLight[], b: readonly BoardLight[]): boolean {
  if (a === b) return true;
  return a.length === b.length && a.every((light, index) => JSON.stringify(light) === JSON.stringify(b[index]));
}

/** A light a kept area gives as Connect is handed it: the shape of one of Atlas's placed lights (`objects.lights`), which Connect projects as it does those. */
export interface ToldAreaLight {
  id: string;
  x: number;
  y: number;
  rotation: number;
  /** The outline of a square's or a line's light (its middle is `x`, `y`). */
  area?: Array<{ x: number; y: number }>;
  emission: { bright: number; dim: number; color: string; intensity: number; animation: string; angle?: number; innerAngle?: number; darkness?: true };
  /** Where the light reaches past the walls that block it (`areaReach.ts`): flat `x, y`; absent for a light no wall cuts, or one told whole. */
  reach?: number[];
}

const tenth = (value: number): number => Math.round(value * 10) / 10;

/** What Connect's players are told of the lights the areas give (the lamps of `areaLightsOf`, in Atlas's light record's shape); null for none. */
export function toldAreaLights(lights: readonly BoardLight[], reaches?: ReadonlyMap<string, LightReachTold>): ToldAreaLight[] | null {
  if (lights.length === 0) return null;
  return lights.map((light) => ({
    id: light.id, x: tenth(light.x), y: tenth(light.y), rotation: light.rotation,
    ...(light.area ? { area: light.area.map((corner) => ({ x: tenth(corner.x), y: tenth(corner.y) })) } : {}),
    emission: {
      bright: light.bright, dim: light.dim, color: light.color, intensity: light.intensity, animation: light.animation,
      ...(light.angle !== null ? { angle: light.angle } : {}), ...(light.innerAngle != null ? { innerAngle: light.innerAngle } : {}), ...(light.darkness ? { darkness: true as const } : {}),
    },
    ...(reaches?.get(light.id)?.reach ? { reach: reaches.get(light.id)!.reach! } : {}),
    ...(reaches?.get(light.id)?.rings ? { reachRings: reaches.get(light.id)!.rings! } : {}),
  }));
}
