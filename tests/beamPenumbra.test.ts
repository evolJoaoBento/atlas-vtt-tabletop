import test from 'node:test';
import assert from 'node:assert/strict';
import { beamPenumbra, edgePenumbra } from '../src/board/beamPenumbra';

test('a beam without an inner angle keeps Atlas\'s soft edge: a quarter of its half-width, a little less wide', () => {
  assert.ok(Math.abs(edgePenumbra(30) - 0.25) < 0.01);
  assert.ok(edgePenumbra(90) < edgePenumbra(30));
  assert.equal(beamPenumbra(60), edgePenumbra(60));
  assert.equal(beamPenumbra(60, null), edgePenumbra(60));
});

test('an inner angle sets the fade from it to the beam\'s side', () => {
  assert.ok(Math.abs(beamPenumbra(80, 20) - 0.75) < 1e-9);
  assert.ok(Math.abs(beamPenumbra(80, 0) - 1) < 1e-9);
});

test('an inner angle as wide as the beam, or wider, or one that fades less than the edge, leaves the edge', () => {
  assert.equal(beamPenumbra(60, 60), edgePenumbra(60));
  assert.equal(beamPenumbra(60, 90), edgePenumbra(60));
  assert.equal(beamPenumbra(60, 59), edgePenumbra(60));
});

test('nonsense inner angles are ignored', () => {
  assert.equal(beamPenumbra(60, Number.NaN), edgePenumbra(60));
  assert.equal(beamPenumbra(60, -10), 1);
});
