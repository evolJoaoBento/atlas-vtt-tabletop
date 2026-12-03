import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildZoneMap, segmentGap, softOf, wallCapsuleRadius, zonesInEffect, type ZoneShape } from '../src/board/zoneMap';

const square = (x: number, y: number, s: number, ambient = 0.5, extra: Partial<ZoneShape> = {}): ZoneShape => ({ ambient, ...extra, polygon: [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }] });
const base = { scene: { ambient: 0.9 }, cell: 70, walls: [], wallReach: 8 };
/** The byte of a texture at a map point. */
const at = (data: NonNullable<ReturnType<typeof buildZoneMap>>, bytes: Uint8Array, x: number, y: number, channel = 0): number => {
  const i = Math.min(data.cols - 1, Math.max(0, Math.floor(((x - data.x0) / data.width) * data.cols)));
  const j = Math.min(data.rows - 1, Math.max(0, Math.floor(((y - data.y0) / data.height) * data.rows)));
  return bytes[(j * data.cols + i) * 4 + channel]!;
};

test('zone map: a zone with the scene\'s own light changes nothing', () => {
  assert.equal(zonesInEffect([square(0, 0, 100, 0.9)], { ambient: 0.9 }).length, 0);
  assert.equal(buildZoneMap({ ...base, zones: [square(0, 0, 100, 0.9)] }), null);
  assert.equal(buildZoneMap({ ...base, zones: [] }), null);
});

test('zone map: a zone without a tint takes the scene\'s tint (Atlas), one with a tint its own', () => {
  const tinted = { ambient: 0.9, ambientColor: '#ff8800' };
  assert.equal(zonesInEffect([square(0, 0, 100, 0.9)], tinted).length, 0);
  assert.equal(zonesInEffect([square(0, 0, 100, 0.9, { ambientColor: '#ffffff' })], tinted).length, 1);
});

test('zone map: darker multiplies inside, nothing far outside, a soft edge between', () => {
  const data = buildZoneMap({ ...base, zones: [square(100, 100, 200, 0.2)] })!;
  assert.ok(data);
  const inside = at(data, data.mul, 200, 200), edge = at(data, data.mul, 300 + softOf(70) / 2, 200), far = at(data, data.mul, 300 + softOf(70) + 6, 200);
  assert.ok(inside < 140, `inside ${inside}`);
  assert.ok(edge > inside && edge < 255, `edge ${edge}`);
  assert.equal(far, 255);
  // A darker zone adds nothing.
  assert.equal(at(data, data.add, 200, 200), 0);
});

test('zone map: the soft edge is a smoothstep half a cell wide, outside the outline only', () => {
  const data = buildZoneMap({ ...base, zones: [square(100, 100, 200, 0.2)] })!;
  const step = softOf(70) / 8;
  const profile = [0, 2, 4, 6].map((k) => at(data, data.mul, 300 + k * step + 1, 200));
  for (let i = 1; i < profile.length; i++) assert.ok(profile[i]! >= profile[i - 1]!, JSON.stringify(profile));
  // Just inside the outline is the zone's full light.
  assert.equal(at(data, data.mul, 296, 200), at(data, data.mul, 150, 200));
});

test('zone map: a wall that blocks light stops the soft edge', () => {
  const open = buildZoneMap({ ...base, zones: [square(100, 100, 200, 0.2)] })!;
  const walled = buildZoneMap({ ...base, zones: [square(100, 100, 200, 0.2)], walls: [{ p1: { x: 310, y: 0 }, p2: { x: 310, y: 400 } }] })!;
  assert.ok(at(open, open.mul, 320, 200) < 255, 'the edge reaches past where the wall will be');
  assert.equal(at(walled, walled.mul, 320, 200), 255);
  assert.ok(at(walled, walled.mul, 303, 200) < 255, 'in front of the wall it is still soft');
});

test('zone map: brighter than the scene adds, and multiplies nothing', () => {
  const data = buildZoneMap({ ...base, scene: { ambient: 0.3 }, zones: [square(0, 0, 200, 1)] })!;
  assert.ok(at(data, data.add, 100, 100) > 20);
  assert.equal(at(data, data.mul, 100, 100), 255);
});

test('zone map: a later zone replaces an earlier one where they overlap, they do not stack', () => {
  const a = square(0, 0, 200, 0.2), b = square(100, 0, 100, 0.9);
  const data = buildZoneMap({ ...base, zones: [a, b] })!;
  // Where the later zone has the scene's own light the scene shows.
  assert.equal(at(data, data.mul, 150, 50), 255);
  assert.ok(at(data, data.mul, 50, 50) < 140);
  const stacked = buildZoneMap({ ...base, zones: [a, square(100, 0, 100, 0.2)] })!;
  assert.equal(at(stacked, stacked.mul, 150, 50), at(stacked, stacked.mul, 50, 50));
});

test('zone map: walls take a dark zone with no soft edge, a little past its outline, the darkest on top', () => {
  const data = buildZoneMap({ ...base, zones: [square(100, 100, 200, 0.4), square(150, 150, 50, 0.1)] })!;
  // A wall on the outline is dark on both faces (4 px outside), and not 20 px outside.
  assert.ok(at(data, data.wall, 304, 200) < 255);
  assert.equal(at(data, data.wall, 322, 200), 255);
  // The darker zone inside the other lies on top of it on the walls.
  assert.ok(at(data, data.wall, 170, 170) < at(data, data.wall, 120, 120));
  // A brighter zone puts nothing on the walls.
  const bright = buildZoneMap({ ...base, scene: { ambient: 0.3 }, zones: [square(0, 0, 200, 1)] })!;
  assert.equal(at(bright, bright.wall, 100, 100), 255);
});

test('zone map: a big map keeps the picture to a size cap', () => {
  const data = buildZoneMap({ ...base, zones: [square(0, 0, 20000, 0.2)] })!;
  assert.ok(data.cols <= 1025 && data.rows <= 1025);
});

test('zone map: a wall stops the soft edge within its capsule, ends included, as Atlas wall field does (not only on its centre line)', () => {
  const radius = wallCapsuleRadius({ width: 1200, height: 900 }, 70);
  assert.ok(radius > 3 && radius < 10, `radius ${radius}`);
  // A wall standing 3 px past the zone's edge ends where the path from (306, 200) back to the outline's nearest point (300, 200) runs
  // 3 px from its end: it misses the centre line, and lies inside the capsule.
  const near = [{ p1: { x: 303, y: 203 }, p2: { x: 303, y: 400 } }];
  const line = buildZoneMap({ ...base, zones: [square(100, 100, 200, 0.2)], walls: near })!;
  const capsule = buildZoneMap({ ...base, zones: [square(100, 100, 200, 0.2)], walls: near, wallRadius: radius })!;
  assert.ok(at(line, line.mul, 306, 200) < 255, 'the centre line alone is missed');
  assert.equal(at(capsule, capsule.mul, 306, 200), 255, 'the capsule stops it');
  assert.ok(at(capsule, capsule.mul, 306, 150) < 255, 'beyond the end of the wall it is untouched');
  // The gap between segments: 0 where they cross, else the nearest ends.
  assert.equal(segmentGap({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 }), 0);
  assert.equal(segmentGap({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 4 }, { x: 5, y: 9 }), 4);
});
