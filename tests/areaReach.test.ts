import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areaLightsOf } from '../src/board/areaLights';
import { areaReaches } from '../src/board/areaReach';
import { toldAreaLights } from '../src/board/areaLights';
import type { BoardMeasure } from '../src/board/boardMeasures';
import type { BoardWall } from '../src/board/walls';

const tokens = new Map();
const setting = { tokens, measurement: { unitDistance: 5, coneAngle: 60 }, cell: 70 };
const light = { bright: 10, dim: 20, color: '#ff8800', intensity: 1, animation: 'torch' };
const circle: BoardMeasure = { id: 'a', record: { shape: 'circle', points: [{ x: 70, y: 70 }, { x: 210, y: 70 }], light } as never };
const wall = { id: 'w', type: 'wall', p1: { x: 140, y: -500 }, p2: { x: 140, y: 500 }, closed: true } as unknown as BoardWall;

test('no walls, no reach is told', () => {
  const lamps = areaLightsOf([circle], setting);
  assert.equal(areaReaches(lamps, [], 5, 70).size, 0);
});

test('a wall across the light cuts its reach, and the reach is told with the light', () => {
  const lamps = areaLightsOf([circle], setting);
  const reaches = areaReaches(lamps, [wall], 5, 70);
  const flat = reaches.get('measure:a')!.reach!;
  assert.ok(flat && flat.length >= 6 && flat.length <= 1200);
  const xs = flat.filter((_, i) => i % 2 === 0);
  assert.ok(Math.max(...xs) <= 141, `reach stops at the wall, got ${Math.max(...xs)}`);
  assert.ok(Math.min(...xs) < 0, 'and still runs the other way');
  assert.deepEqual(toldAreaLights(lamps, reaches)![0]!.reach, flat);
  assert.equal(toldAreaLights(lamps)![0]!.reach, undefined);
});

test('an outline light is told rings: its area and what its outline reaches, stopped by the wall', () => {
  const square: BoardMeasure = { id: 's', record: { shape: 'square', points: [{ x: 70, y: 70 }, { x: 210, y: 70 }], light } as never };
  const lamps = areaLightsOf([square], setting);
  assert.ok(lamps[0]!.area, 'the square gives an outline light');
  const told = areaReaches(lamps, [wall], 5, 70).get('measure:s')!;
  assert.equal(told.reach, undefined);
  assert.ok(told.rings && told.rings.length >= 1);
  const points = told.rings.flat();
  assert.ok(points.length / 2 <= 600);
  const xs = told.rings.flatMap((ring) => ring.filter((_, i) => i % 2 === 0));
  // The square straddles the wall at x = 140: each side lights its own side, so the reach runs past it only through the area itself.
  const inside = (px: number, py: number): boolean => told.rings!.reduce((odd, ring) => {
    let hit = false;
    for (let i = 0, j = ring.length / 2 - 1; i < ring.length / 2; j = i++) {
      const [xi, yi, xj, yj] = [ring[i * 2]!, ring[i * 2 + 1]!, ring[j * 2]!, ring[j * 2 + 1]!];
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit;
    }
    return hit ? !odd : odd;
  }, false);
  const area = lamps[0]!.area!;
  const cx = area.reduce((s, p) => s + p.x, 0) / area.length;
  const cy = area.reduce((s, p) => s + p.y, 0) / area.length;
  assert.ok(inside(cx, cy), 'the area itself is lit');
  assert.ok(Math.min(...xs) < 0 && Math.max(...xs) > 200, 'light runs out both sides of the wall the area straddles');
  assert.deepEqual(toldAreaLights(lamps, new Map([['measure:s', told]]))![0]!.reachRings, told.rings);
});

test('an outline light wholly on one side of a wall gives no light past it', () => {
  const square: BoardMeasure = { id: 's', record: { shape: 'square', points: [{ x: 0, y: 70 }, { x: 70, y: 70 }], light } as never };
  const lamps = areaLightsOf([square], setting);
  const told = areaReaches(lamps, [wall], 5, 70).get('measure:s')!;
  const xs = told.rings!.flatMap((ring) => ring.filter((_, i) => i % 2 === 0));
  assert.ok(Math.max(...xs) <= 141, `stops at the wall, got ${Math.max(...xs)}`);
});
