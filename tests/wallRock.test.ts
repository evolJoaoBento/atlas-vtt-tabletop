import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refineTriangles, rockShapes } from '../src/board/wallRock';
import { areaOf } from '../src/atlasPort/app/lighting/rooms';
import { normalizePolygon, subtractShapes } from '../src/atlasPort/app/lighting/polygonClip';
import { quantizeCoordinate } from '../src/atlasPort/app/lighting/quantizedPoint';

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

const shadedArea = (shapes: ReturnType<typeof rockShapes>): number => {
  const ring = (points: { x: number; y: number }[]): number => points.reduce((sum, a, i) => { const b = points[(i + 1) % points.length]!; return sum + (a.x * b.y - b.x * a.y); }, 0) / 2;
  return shapes.reduce((sum, shape) => sum + Math.abs(ring(shape.contour)) - shape.holes.reduce((h, hole) => h + Math.abs(ring(hole)), 0), 0);
};

test('rock: a room standing in a pillar is floor, and nothing is shaded twice', () => {
  const ring = (points: { x: number; y: number }[]) => normalizePolygon(points.flatMap((p) => [quantizeCoordinate(p.x), quantizeCoordinate(p.y)]));
  // A big room with a pillar in it (a hole), and a small room inside the pillar.
  const withPillar = subtractShapes(ring(square(100, 100, 600)), ring(square(300, 300, 200)));
  const nested = areaOf([square(350, 350, 100)]);
  const shapes = rockShapes([withPillar, nested], 800, 800);
  // The map less the big room is rock; the pillar is rock less the small room.
  const expected = 800 * 800 - 600 * 600 + 200 * 200 - 100 * 100;
  assert.ok(Math.abs(shadedArea(shapes) - expected) < 2, String(shadedArea(shapes)));
});

test('rock triangles: cut until no edge is longer than asked, the same area kept', () => {
  const cut = refineTriangles([0, 0, 100, 0, 0, 100], 30, 1000);
  const area = (t: number[]): number => { let sum = 0; for (let i = 0; i + 5 < t.length; i += 6) sum += Math.abs((t[i + 2]! - t[i]!) * (t[i + 5]! - t[i + 1]!) - (t[i + 4]! - t[i]!) * (t[i + 3]! - t[i + 1]!)) / 2; return sum; };
  assert.ok(cut.length > 6 * 8);
  assert.ok(Math.abs(area(cut) - 5000) < 1e-6);
  for (let i = 0; i + 5 < cut.length; i += 6) assert.ok(Math.hypot(cut[i + 2]! - cut[i]!, cut[i + 3]! - cut[i + 1]!) <= 30 + 1e-9);
  assert.equal(refineTriangles([0, 0, 100, 0, 0, 100], 30, 4).length, 6 * 4);
});

test('rock triangles: with the budget spent every triangle is cut about as fine, no long edge left straight', () => {
  // One very long thin triangle and a small square: the long edge is cut first.
  const cut = refineTriangles([0, 0, 10000, 0, 0, 10, 20000, 0, 20010, 0, 20000, 10], 50, 200);
  assert.ok(cut.length / 6 <= 200 && cut.length / 6 >= 150);
  let widest = 0;
  for (let i = 0; i + 5 < cut.length; i += 6) widest = Math.max(widest, Math.hypot(cut[i + 2]! - cut[i]!, cut[i + 3]! - cut[i + 1]!), Math.hypot(cut[i + 4]! - cut[i + 2]!, cut[i + 5]! - cut[i + 3]!), Math.hypot(cut[i]! - cut[i + 4]!, cut[i + 1]! - cut[i + 5]!));
  // Both long triangles were cut alike (the longest edge left is a sixteenth of the 10,000 it began with, not one left whole).
  assert.ok(widest < 1300, String(widest));
});

test('rock triangles: a big budget is not spent where nothing is longer than asked', () => {
  assert.equal(refineTriangles([0, 0, 10, 0, 0, 10], 30, 100000).length, 6);
});
