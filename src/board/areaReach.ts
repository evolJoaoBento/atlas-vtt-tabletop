/**
 * Where the light a kept area gives reaches once the walls that block light have had their say (Atlas's own sweep, as for every
 * light, `computeVisibility`; `gmDarkness.ts` cuts a magical darkness the same way). Connect's 2D page has no walls, so the board
 * tells it each such light's reach (a tenth of a pixel) with the light, and the page clips the glow to it.
 *
 * A point light's reach is one polygon, star-shaped round the light (`reach`, flat `x, y`). A light shaped as an outline (a
 * square's or a line's) shines from its whole area: Atlas's rule traces it from points along the outline (`areaParts`, a quarter
 * of a cell apart, its corners too) and lights the area and every part those points reach. The board unions them (clipper2) into
 * rings (`rings`, each flat `x, y`; holes are rings too, read even-odd). A darkness has no area in Atlas (`surface` is for light
 * alone), so a darkness's outline is traced from its middle as a point light's. Nothing is told where no wall blocks light, or
 * where a reach has too many points for the wire (the light is then drawn whole, as before).
 */
import { FillRule, simplifyPaths, union, type Paths64 } from 'clipper2-ts';
import { areaParts, AREA_SAMPLE_SPACING } from '../atlasPort/app/vision/areaReach';
import { computeVisibility } from '../atlasPort/app/vision/visibility';
import { fogWalls } from './fogWalls';
import { unitsToPx, type BoardLight, type BoardWall } from './walls';

/** The most points one light's reach has on the wire, and every reach together (as `measureCuts.ts` bounds the cuts). */
export const MAX_REACH_POINTS = 600;
export const MAX_REACH_TOTAL = 4_000;
/** The most rings one outline light's reach is told in. */
export const MAX_REACH_RINGS = 32;

/** Where one light reaches: one polygon round a point light, or rings round an outline light. */
export interface LightReachTold {
  reach?: number[];
  rings?: number[][];
}

const tenth = (value: number): number => Math.round(value * 10) / 10;
/** Clipper works on whole numbers: tenths of a pixel. */
const Q = 10;
/** How far the union's outline may stray, in pixels, tried in turn until the rings fit the wire. */
const SIMPLIFY = [0.5, 2, 6];

/** The rings an outline light lights: its area and the parts its outline reaches, as one union, flat `x, y`; null where it will not fit. */
export function outlineRings(area: readonly { x: number; y: number }[], dim: number, segments: never, cell: number, budget: number): number[][] | null {
  const sampling = { spacing: AREA_SAMPLE_SPACING * cell, clearance: (3 * cell) / 70 };
  const parts = areaParts(area as never, dim, segments, sampling);
  const paths: Paths64 = [area, ...parts.map((part) => part.polygon)]
    .filter((polygon) => polygon.length >= 3)
    .map((polygon) => polygon.map((point) => ({ x: Math.round(point.x * Q), y: Math.round(point.y * Q) })));
  const whole = union(paths, FillRule.NonZero);
  for (const epsilon of SIMPLIFY) {
    const rings = simplifyPaths(whole, epsilon * Q, true).filter((ring) => ring.length >= 3);
    const points = rings.reduce((sum, ring) => sum + ring.length, 0);
    if (rings.length === 0 || rings.length > MAX_REACH_RINGS || points > Math.min(MAX_REACH_POINTS, budget)) continue;
    return rings.map((ring) => ring.flatMap((point) => [point.x / Q, point.y / Q]));
  }
  return null;
}

/** The reach of each light that has one, by the light's id. Empty where there is nothing to cut. */
export function areaReaches(lights: readonly BoardLight[], walls: readonly BoardWall[], unitDistance: number, cell: number): Map<string, LightReachTold> {
  const out = new Map<string, LightReachTold>();
  if (lights.length === 0 || walls.length === 0) return out;
  const segments = fogWalls(walls) as never;
  let total = 0;
  for (const light of lights) {
    if (light.hidden) continue;
    const radius = unitsToPx(Math.max(light.dim, light.bright), unitDistance, cell);
    if (!(radius > 0)) continue;
    if (light.area && !light.darkness) {
      const rings = outlineRings(light.area, radius, segments, cell, MAX_REACH_TOTAL - total);
      if (!rings) continue;
      total += rings.reduce((sum, ring) => sum + ring.length / 2, 0);
      out.set(light.id, { rings });
      continue;
    }
    const reach = computeVisibility({ x: light.x, y: light.y }, radius, segments, undefined, 'light');
    if (reach.length < 3 || reach.length > MAX_REACH_POINTS || total + reach.length > MAX_REACH_TOTAL) continue;
    total += reach.length;
    out.set(light.id, { reach: reach.flatMap((point) => [tenth(point.x), tenth(point.y)]) });
  }
  return out;
}
