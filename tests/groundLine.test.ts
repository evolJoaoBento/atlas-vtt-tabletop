import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { groundLoop, type GroundFn } from '../src/board/groundLine';
import { dashAlong, lineGeometry } from '../src/board/screenLine';

const STEP = 17.5;
/** A raised block of 70 over x 200..400, y 0..200: sheer sides, as a shape whose outline stands above the floor. */
const block: GroundFn = (x, y) => (x >= 200 && x <= 400 && y >= 0 && y <= 200 ? 70 : 0);
/** A slope rising 0.3 for each unit of x. */
const slope: GroundFn = (x) => x * 0.3;

test('flat ground leaves a line as it was: the same corners, all at height 0', () => {
  const open = groundLoop([{ x: 0, y: 0 }, { x: 500, y: 0 }], false, () => 0, STEP);
  assert.deepEqual(open, [{ x: 0, y: 0, h: 0 }, { x: 500, y: 0, h: 0 }]);
  const square = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  assert.deepEqual(groundLoop(square, true, () => 0, STEP), square.map((p) => ({ ...p, h: 0 })));
});

test('a line over a stretch that is flat at the same height elsewhere than 0 gets no extra points', () => {
  const top = groundLoop([{ x: 220, y: 100 }, { x: 380, y: 100 }], false, block, STEP);
  assert.deepEqual(top, [{ x: 220, y: 100, h: 70 }, { x: 380, y: 100, h: 70 }]);
});

test('a line crossing a raised block climbs a riser at each side and runs on its top', () => {
  const line = groundLoop([{ x: 100, y: 100 }, { x: 500, y: 100 }], false, block, STEP);
  assert.deepEqual([line[0]!.x, line[0]!.h], [100, 0]);
  assert.deepEqual([line.at(-1)!.x, line.at(-1)!.h], [500, 0]);
  const up = line.findIndex((point, at) => at > 0 && point.h > line[at - 1]!.h);
  assert.ok(up > 0, 'it climbs');
  assert.equal(line[up]!.x, line[up - 1]!.x, 'the riser stands at one place of the map');
  assert.equal(line[up]!.y, line[up - 1]!.y);
  assert.equal(line[up - 1]!.h, 0);
  assert.equal(line[up]!.h, 70);
  assert.ok(Math.abs(line[up]!.x - 200) < STEP / 32, `its foot is at the block's side (${line[up]!.x})`);
  const down = line.findIndex((point, at) => at > up && point.h < line[at - 1]!.h);
  assert.ok(down > up);
  assert.equal(line[down]!.x, line[down - 1]!.x);
  assert.ok(Math.abs(line[down]!.x - 400) < STEP / 32, `and it comes down at the other side (${line[down]!.x})`);
  assert.deepEqual(line.slice(up, down).map((p) => p.h), line.slice(up, down).map(() => 70), 'between the sides it is on the top');
  assert.equal(line.length, 6, 'ends, two risers of two points: nothing else is kept on flat stretches');
});

test('a closed outline is cut along its sides where the height changes, and a riser stands where a side meets the block', () => {
  const square = [{ x: 100, y: 50 }, { x: 300, y: 50 }, { x: 300, y: 150 }, { x: 100, y: 150 }];
  const line = groundLoop(square, true, block, STEP);
  // Two sides cross the block's left side at x 200, the loop closes (no point is repeated).
  const risers = line.filter((point, at) => at > 0 && point.x === line[at - 1]!.x && point.y === line[at - 1]!.y);
  assert.equal(risers.length, 2);
  assert.deepEqual(line[0], { x: 100, y: 50, h: 0 });
  assert.notDeepEqual(line.at(-1), line[0]);
});

test('on a slope the line is cut every step and follows it, with no riser', () => {
  const line = groundLoop([{ x: 0, y: 0 }, { x: 175, y: 0 }], false, slope, STEP);
  assert.equal(line.length, 11);
  line.forEach((point, at) => {
    assert.ok(Math.abs(point.h - point.x * 0.3) < 1e-9);
    if (at > 0) assert.ok(point.x > line[at - 1]!.x);
  });
});

test('the lines of one place and one kind are cut the same: a step of 0 or none leaves the corners alone', () => {
  const line = groundLoop([{ x: 100, y: 100 }, { x: 500, y: 100 }], false, block, 0);
  assert.deepEqual(line.map((p) => p.h), [0, 0]);
});

test('lines own their dashes only where they are open and have more than two points', () => {
  assert.equal(lineGeometry([{ points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], closed: false }]).userData.own, false);
  assert.equal(lineGeometry([{ points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }], closed: false }]).userData.own, true);
  assert.equal(lineGeometry([{ points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }], closed: true }]).userData.own, false);
});

test('a line with heights is laid at them, and its dashes run along its whole length on screen, risers included', () => {
  const points = [{ x: 0, y: 0, h: 0 }, { x: 30, y: 0, h: 0 }, { x: 30, y: 0, h: 40 }, { x: 60, y: 0, h: 40 }];
  const geometry = lineGeometry([{ points, closed: false }]);
  const position = geometry.getAttribute('position');
  assert.equal(position.getY(2), 0);
  assert.equal(position.getY(4), 40);
  // An identity view: a point of the map lands at (x, height) of a picture 2 pixels wide per unit, so pixels are x and height.
  dashAlong(geometry, new THREE.Matrix4(), 2, 2, 0);
  const dashAt = geometry.getAttribute('dashAt');
  assert.deepEqual([0, 2, 4, 6].map((v) => dashAt.getX(v)), [0, 30, 70, 100]);
  assert.deepEqual([0, 1, 7].map((v) => dashAt.getY(v)), [100, 100, 100]);
  assert.equal(dashAt.getX(1), 0, 'both sides of a point share its place along the line');
});
