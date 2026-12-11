/**
 * Where the light a kept area gives reaches once the walls that block light have had their say (Atlas's own sweep, as for every
 * light, `computeVisibility`; `gmDarkness.ts` cuts a magical darkness the same way). Connect's 2D page has no walls, so the board
 * tells it each such light's reach polygon (flat `x, y`, a tenth of a pixel) with the light, and the page clips the glow to it.
 * A light shaped as an outline (a square's or a line's) is told none: it shines from its whole area, not from one point, so a
 * wall between its middle and a corner would wrongly hide light that is really there. Nothing is told where no wall blocks
 * light, or where a reach has too many points for the wire (the light is then drawn whole, as before).
 */
import { computeVisibility } from '../atlasPort/app/vision/visibility';
import { fogWalls } from './fogWalls';
import { unitsToPx, type BoardLight, type BoardWall } from './walls';

/** The most points one light's reach has on the wire, and every reach together (as `measureCuts.ts` bounds the cuts). */
export const MAX_REACH_POINTS = 600;
export const MAX_REACH_TOTAL = 4_000;

const tenth = (value: number): number => Math.round(value * 10) / 10;

/** The reach of each light that has one, by the light's id, as flat `x, y` numbers. Empty where there is nothing to cut. */
export function areaReaches(lights: readonly BoardLight[], walls: readonly BoardWall[], unitDistance: number, cell: number): Map<string, number[]> {
  const out = new Map<string, number[]>();
  if (lights.length === 0 || walls.length === 0) return out;
  const segments = fogWalls(walls) as never;
  let total = 0;
  for (const light of lights) {
    if (light.area || light.hidden) continue;
    const radius = unitsToPx(Math.max(light.dim, light.bright), unitDistance, cell);
    if (!(radius > 0)) continue;
    const reach = computeVisibility({ x: light.x, y: light.y }, radius, segments, undefined, 'light');
    if (reach.length < 3 || reach.length > MAX_REACH_POINTS || total + reach.length > MAX_REACH_TOTAL) continue;
    total += reach.length;
    out.set(light.id, reach.flatMap((point) => [tenth(point.x), tenth(point.y)]));
  }
  return out;
}
