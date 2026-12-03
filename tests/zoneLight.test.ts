import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ambientLiftOf, buildZoneMap, LIFT_MAX, segmentGap, softOf, wallCapsuleRadius, zonesInEffect, type ZoneShape } from '../src/board/zoneMap';
import { liftShapesOf } from '../src/board/liftSight';
import { NORMAL_SIGHT } from '../src/atlasPort/app/gameSystems/senses/generic';
import { DND_5E_SENSES } from '../src/atlasPort/app/gameSystems/senses/dnd5e';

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

// ── Atlas's ambientLift: ambient light raised where a sense perceives dim light as bright ───────────────────────────────

/** A texel's added ambient light over the scene's: the byte's sRGB decode, times the picture's top. */
const liftAt = (data: NonNullable<ReturnType<typeof buildZoneMap>>, x: number, y: number, channel = 1): number => {
  const byte = at(data, data.lift!, x, y, channel) / 255;
  const linear = byte <= 0.04045 ? byte / 12.92 : ((byte + 0.055) / 1.055) ** 2.4;
  return linear * LIFT_MAX;
};

test('ambient lift: dim light is raised to the bright threshold, dark and bright light are not', () => {
  assert.ok(Math.abs(ambientLiftOf(0.4, {}) - 0.75 / 0.4) < 1e-9);
  assert.equal(ambientLiftOf(0.1, {}), 1);
  assert.equal(ambientLiftOf(0.9, {}), 1);
  assert.equal(ambientLiftOf(0, {}), 1);
  // The scene's own thresholds: dim from 0.1, bright from 0.5.
  assert.ok(Math.abs(ambientLiftOf(0.2, { litThreshold: 0.1, brightThreshold: 0.5 }) - 2.5) < 1e-9);
  assert.equal(ambientLiftOf(0.2, { litThreshold: 0.3 }), 1);
});

test('ambient lift: a bright scene with no dim zone lifts nothing; a dim zone in it lifts by its own level, the scene by none', () => {
  assert.equal(buildZoneMap({ ...base, zones: [square(100, 100, 200, 0.05)] })!.lift, null);
  const data = buildZoneMap({ ...base, zones: [square(100, 100, 200, 0.4)] })!;
  assert.ok(data.lift);
  assert.ok(Math.abs(liftAt(data, 200, 200) - (0.75 - 0.4) / 0.9) < 0.05, `inside ${liftAt(data, 200, 200)}`);
  // Out of the zone the scene's light is bright: nothing is added.
  assert.ok(Math.abs(liftAt(data, 100 - softOf(70) - 4, 200)) < 0.03);
});

test('ambient lift: a dim scene is lifted outside its zones, a dark zone in it is not, a soft edge between', () => {
  const data = buildZoneMap({ ...base, scene: { ambient: 0.4 }, zones: [square(100, 100, 200, 0.1)] })!;
  assert.ok(data.lift);
  assert.ok(Math.abs(liftAt(data, 200, 200)) < 0.03, `dark zone ${liftAt(data, 200, 200)}`);
  assert.ok(Math.abs(liftAt(data, 100 - softOf(70) - 6, 200) - (0.75 / 0.4 - 1)) < 0.1, `scene ${liftAt(data, 100 - softOf(70) - 6, 200)}`);
  const edge = liftAt(data, 300 + softOf(70) / 2, 200);
  assert.ok(edge > 0.05 && edge < 0.75 / 0.4 - 1, `edge ${edge}`);
});

test('ambient lift: a brighter zone in a dim scene keeps its own light while the scene around it is raised', () => {
  const data = buildZoneMap({ ...base, scene: { ambient: 0.4 }, zones: [square(100, 100, 200, 0.9)] })!;
  assert.ok(data.lift);
  // Inside: the zone's 0.9 is bright, so given 0.9 and lifted 0.9. Outside: 0.4 lifted to 0.75.
  assert.ok(Math.abs(liftAt(data, 200, 200)) < 0.03);
  assert.ok(Math.abs(liftAt(data, 100 - softOf(70) - 6, 200) - (0.75 / 0.4 - 1)) < 0.1);
});

test('ambient lift: the lift\'s reach is read from the sight regions of senses that see dim light as bright, one per polygon', () => {
  const polygon = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  const other = [{ x: 200, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 100 }];
  const dark = DND_5E_SENSES.find((sense) => sense.role === 'darkvision')!;
  const blind = DND_5E_SENSES.find((sense) => sense.name === 'Blindsight')!;
  const sight = { all: false, regions: [
    { tokenId: 'a', sense: NORMAL_SIGHT, origin: { x: 50, y: 50 }, radius: 500, polygon, apex: 0, seesInvisible: false },
    { tokenId: 'a', sense: dark, origin: { x: 50, y: 50 }, radius: 80, polygon, apex: 0, seesInvisible: false },
    { tokenId: 'b', sense: dark, origin: { x: 250, y: 50 }, radius: 120, polygon: other, apex: 0, seesInvisible: false, clippedBy: { facing: 0, angle: 1, apex: 20 } },
    { tokenId: 'c', sense: blind, origin: { x: 0, y: 0 }, radius: 60, polygon: null, apex: 0, seesInvisible: true },
  ] };
  const shapes = liftShapesOf(sight);
  assert.equal(shapes.length, 2);
  assert.equal(shapes[0]!.radius, 80);
  assert.equal(shapes[1]!.cone?.angle, 1);
  assert.deepEqual(liftShapesOf({ all: true, regions: sight.regions }), []);
  assert.deepEqual(liftShapesOf(null), []);
  assert.deepEqual(liftShapesOf({ regions: [{ sense: NORMAL_SIGHT, origin: { x: 0, y: 0 }, radius: 10, polygon, apex: 0 }] }), []);
});
