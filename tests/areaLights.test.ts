import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areaLightsOf, NO_AREA_LIGHTS, sameAreaLights, toldAreaLights } from '../src/board/areaLights';
import type { BoardMeasure } from '../src/board/boardMeasures';

const tokens = new Map([['t1', { x: 350, y: 350, size: 1, rotation: 0 }]]);
const setting = { tokens, measurement: { unitDistance: 5, coneAngle: 60 }, cell: 70 };
const light = { bright: 10, dim: 20, color: '#ff8800', intensity: 1, animation: 'torch' };
const measure = (id: string, record: Record<string, unknown>): BoardMeasure => ({ id, record: { points: [{ x: 70, y: 70 }, { x: 210, y: 70 }], ...record } as never });

test('no area that gives light makes no lamp, and the same frozen list', () => {
  assert.equal(areaLightsOf([], setting), NO_AREA_LIGHTS);
  assert.equal(areaLightsOf([measure('a', { shape: 'circle' })], setting), NO_AREA_LIGHTS);
  assert.equal(areaLightsOf([measure('a', { shape: 'ruler', light })], setting), NO_AREA_LIGHTS);
});

test('a circle shines from its middle with the light it was given, as a lamp with no bulb', () => {
  const [lamp, ...rest] = areaLightsOf([measure('a', { shape: 'circle', light })], setting);
  assert.equal(rest.length, 0);
  assert.equal(lamp!.id, 'measure:a');
  assert.deepEqual([lamp!.x, lamp!.y, lamp!.bright, lamp!.dim, lamp!.animation, lamp!.color], [70, 70, 10, 20, 'torch', '#ff8800']);
  assert.equal(lamp!.bulbless, true);
  assert.equal(lamp!.tokenId, null);
  assert.equal(lamp!.darkness, false);
});

test('an area shines in its own colour where it names one', () => {
  const [lamp] = areaLightsOf([measure('a', { shape: 'circle', color: '#00ff00', light })], setting);
  assert.equal(lamp!.color, '#00ff00');
});

test('a cone is a beam of the tool\'s opening, from its apex, facing where it points', () => {
  const [lamp] = areaLightsOf([measure('c', { shape: 'cone', light })], setting);
  assert.equal(lamp!.angle, 60);
  assert.equal(lamp!.rotation, 90);
  assert.deepEqual([lamp!.x, lamp!.y], [70, 70]);
});

test('a square and a line glow from their whole area', () => {
  const [square] = areaLightsOf([measure('s', { shape: 'square', light })], setting);
  assert.ok(square!.area && square!.area.length >= 3);
  assert.equal(square!.angle, null);
  const [line] = areaLightsOf([measure('l', { shape: 'line', width: 70, light })], setting);
  assert.ok(line!.area && line!.area.length >= 3);
});

test('a magical darkness is a circle as wide as itself, and nothing on another shape', () => {
  const dark = { bright: 0, dim: 5, color: '#000000', intensity: 1, animation: 'none', darkness: true };
  const [lamp] = areaLightsOf([measure('d', { shape: 'circle', light: dark })], setting);
  assert.equal(lamp!.darkness, true);
  assert.equal(lamp!.bright, 0);
  assert.equal(lamp!.dim, 10, 'as wide as its circle: 140 px is two cells of five units');
  assert.equal(areaLightsOf([measure('d', { shape: 'square', light: dark })], setting), NO_AREA_LIGHTS);
});

test('an aura shines from its token, and none where its token is not on the map', () => {
  const aura = measure('u', { shape: 'circle', follows: 't1', aura: 10, points: [{ x: 0, y: 0 }, { x: 140, y: 0 }], light });
  const [lamp] = areaLightsOf([aura], setting);
  assert.deepEqual([lamp!.x, lamp!.y], [350, 350]);
  assert.equal(areaLightsOf([aura], { ...setting, tokens: new Map() }), NO_AREA_LIGHTS);
});

test('an area carries the light of a spell with rules as none of its own', () => {
  assert.equal(areaLightsOf([measure('a', { shape: 'circle', light })], { ...setting, skip: new Set(['a']) }), NO_AREA_LIGHTS);
});

test('hidden areas still shine: the GM hid the mark, not the fire', () => {
  assert.equal(areaLightsOf([measure('a', { shape: 'circle', hidden: true, light })], setting).length, 1);
});

test('the same areas make the same lamps', () => {
  const a = areaLightsOf([measure('a', { shape: 'circle', light })], setting);
  const b = areaLightsOf([measure('a', { shape: 'circle', light })], setting);
  assert.ok(sameAreaLights(a, b));
  assert.ok(!sameAreaLights(a, areaLightsOf([measure('a', { shape: 'circle', light: { ...light, dim: 30 } })], setting)));
});

test('what players are told is an Atlas placed light record: the emission, where it shines from, its outline and its turn', () => {
  assert.equal(toldAreaLights(NO_AREA_LIGHTS), null);
  const told = toldAreaLights(areaLightsOf([
    measure('a', { shape: 'circle', color: '#00ff00', light }),
    measure('c', { shape: 'cone', light }),
    measure('s', { shape: 'square', light }),
    measure('d', { shape: 'circle', light: { bright: 0, dim: 5, color: '#000000', intensity: 1, animation: 'none', darkness: true } }),
  ], setting))!;
  const by = Object.fromEntries(told.map((one) => [one.id, one]));
  assert.deepEqual(by['measure:a'], { id: 'measure:a', x: 70, y: 70, rotation: 0, emission: { bright: 10, dim: 20, color: '#00ff00', intensity: 1, animation: 'torch' } });
  assert.equal(by['measure:c']!.emission.angle, 60);
  assert.equal(by['measure:c']!.rotation, 90);
  assert.ok(by['measure:s']!.area && by['measure:s']!.area.length >= 3);
  assert.equal(by['measure:s']!.emission.angle, undefined);
  assert.equal(by['measure:d']!.emission.darkness, true);
});
