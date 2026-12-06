/**
 * What players are told of where walls cut the GM's kept areas (`api.measureCuts`). Atlas Online's players get an area's
 * body already cut by the GM's walls, laid under their lighting so only what they see of it shows; the wire carries no
 * walls. A 2D page has no walls to cut with, so the board that does tells it the outline each cut area was left with, by
 * the area's id in Atlas's measures: its rings as flat `x, y` numbers, to a tenth of a pixel. An area no wall touches, one
 * that passes walls (`walls: false`) and a ruler have no entry, and are drawn whole.
 *
 * Bounded as a scene is: a ring is at least three points, an area has at most `MAX_CUT_POINTS` of them in all, and the
 * whole holds at most `MAX_CUT_NUMBERS` numbers (the areas that do not fit go whole, the newest first).
 */
export const MAX_CUT_POINTS = 600;
export const MAX_CUT_NUMBERS = 8_000;

type Point = { x: number; y: number };
export type ToldCuts = Record<string, number[][]>;

const tenth = (value: number): number => Math.round(value * 10) / 10;

export function toldCuts(cuts: ReadonlyMap<string, ReadonlyArray<ReadonlyArray<Point>>>): ToldCuts | null {
  const told: ToldCuts = {};
  let numbers = 0;
  for (const [id, rings] of cuts) {
    const kept = rings.filter((ring) => ring.length >= 3);
    const points = kept.reduce((sum, ring) => sum + ring.length, 0);
    if (points > MAX_CUT_POINTS || numbers + points * 2 > MAX_CUT_NUMBERS) continue;
    numbers += points * 2;
    told[id] = kept.map((ring) => ring.flatMap((point) => [tenth(point.x), tenth(point.y)]));
  }
  return Object.keys(told).length > 0 ? told : null;
}
