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
  const flat = reaches.get('measure:a')!;
  assert.ok(flat && flat.length >= 6 && flat.length <= 1200);
  const xs = flat.filter((_, i) => i % 2 === 0);
  assert.ok(Math.max(...xs) <= 141, `reach stops at the wall, got ${Math.max(...xs)}`);
  assert.ok(Math.min(...xs) < 0, 'and still runs the other way');
  assert.deepEqual(toldAreaLights(lamps, reaches)![0]!.reach, flat);
  assert.equal(toldAreaLights(lamps)![0]!.reach, undefined);
});

test('an outline light is told no reach', () => {
  const square: BoardMeasure = { id: 's', record: { shape: 'square', points: [{ x: 70, y: 70 }, { x: 210, y: 70 }], light } as never };
  assert.equal(areaReaches(areaLightsOf([square], setting), [wall], 5, 70).size, 0);
});
