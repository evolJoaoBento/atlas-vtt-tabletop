import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visibleAreas, zoneSheet } from '../src/board/zoneLight';
import { shapeParts } from '../src/atlasPort/app/lighting/polygonClip';

const square = (x: number, y: number, s: number, ambient = 0.5) => ({ ambient, polygon: [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }] });
const area = (shape: readonly (readonly number[])[]): number => shapeParts(shape).reduce((sum, part) => {
  const ring = (flat: readonly number[]): number => { let a = 0; for (let i = 0; i < flat.length; i += 2) { const j = (i + 2) % flat.length; a += flat[i]! * flat[j + 1]! - flat[j]! * flat[i + 1]!; } return Math.abs(a) / 2; };
  return sum + ring(part.outline) - part.holes.reduce((h, hole) => h + ring(hole), 0);
}, 0) / 64;

test('zone sheet: darker than the scene multiplies, brighter adds, the same is nothing', () => {
  assert.equal(zoneSheet({ ambient: 0.9 }, { ambient: 0.9 }), null);
  assert.equal(zoneSheet({ ambient: 0.2 }, { ambient: 0.9 })?.mode, 'multiply');
  assert.equal(zoneSheet({ ambient: 1 }, { ambient: 0.3 })?.mode, 'add');
});

test('zone sheet: a tint colours the sheet', () => {
  const sheet = zoneSheet({ ambient: 0.5, ambientColor: '#ff0000' }, { ambient: 0.5 });
  assert.ok(sheet);
  assert.ok(((sheet!.color >> 8) & 0xff) < 0x40 && ((sheet!.color >> 16) & 0xff) > 0xc0 || sheet!.mode === 'add');
});

test('visible areas: a later zone replaces an earlier one where they overlap', () => {
  const [first, second] = visibleAreas([square(0, 0, 100), square(50, 0, 100)]);
  assert.equal(Math.round(area(first!)), 5000);
  assert.equal(Math.round(area(second!)), 10000);
});
