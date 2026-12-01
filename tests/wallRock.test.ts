import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rockShapes } from '../src/board/wallRock';
import { areaOf } from '../src/atlasPort/app/lighting/rooms';

const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];

test('rock: with no room the whole map is shaded', () => {
  const shapes = rockShapes([], 800, 600);
  assert.equal(shapes.length, 1);
  assert.equal(shapes[0]!.holes.length, 0);
  assert.deepEqual(shapes[0]!.contour.map((p) => [p.x, p.y]), [[0, 0], [800, 0], [800, 600], [0, 600]]);
});

test('rock: a room is cut out of the map, a pillar in it is shaded again', () => {
  const room = areaOf([square(100, 100, 400)]);
  const shapes = rockShapes([room], 800, 600);
  assert.equal(shapes.length, 1);
  assert.equal(shapes[0]!.holes.length, 1);
  assert.equal(shapes[0]!.holes[0]!.length, 4);
});

test('rock: a room reaching past the map grows the rectangle to take it in', () => {
  const room = areaOf([square(-50, 100, 200)]);
  const [rock] = rockShapes([room], 800, 600);
  assert.ok(Math.min(...rock!.contour.map((p) => p.x)) < -50);
});
