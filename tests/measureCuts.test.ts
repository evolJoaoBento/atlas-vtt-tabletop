import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_CUT_NUMBERS, MAX_CUT_POINTS, toldCuts } from '../src/board/measureCuts';

const square = (x: number, size = 10) => [{ x, y: 0 }, { x: x + size, y: 0.04 }, { x: x + size, y: size }, { x, y: size + 0.06 }];

test('a cut area is told by its id as flat numbers, to a tenth of a pixel', () => {
  const told = toldCuts(new Map([['a', [square(100.04)]]]));
  assert.deepEqual(told, { a: [[100, 0, 110, 0, 110, 10, 100, 10.1]] });
});

test('nothing is told while no area is cut', () => {
  assert.equal(toldCuts(new Map()), null);
});

test('an area the walls leave nothing of is told with no ring; a ring of fewer than three points is dropped', () => {
  const told = toldCuts(new Map([['gone', []], ['sliver', [[{ x: 0, y: 0 }, { x: 5, y: 5 }], square(0)]]]));
  assert.deepEqual(told?.gone, []);
  assert.equal(told?.sliver.length, 1);
});

test('an area of too many points is left out (drawn whole), and so is one that would pass the whole\'s budget, the later first', () => {
  const big = [Array.from({ length: MAX_CUT_POINTS + 1 }, (_, i) => ({ x: i, y: i % 7 }))];
  assert.equal(toldCuts(new Map([['big', big]])), null);
  const medium = [Array.from({ length: MAX_CUT_POINTS }, (_, i) => ({ x: i, y: i % 7 }))];
  const fits = Math.floor(MAX_CUT_NUMBERS / (MAX_CUT_POINTS * 2));
  const many = new Map(Array.from({ length: fits + 2 }, (_, i) => [`m${i}`, medium] as const));
  const told = toldCuts(many) ?? {};
  assert.equal(Object.keys(told).length, fits);
  assert.ok(Object.hasOwn(told, 'm0') && !Object.hasOwn(told, `m${fits + 1}`));
});
