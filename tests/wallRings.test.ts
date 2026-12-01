import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoardRings, arcPoints, dashAlong, markScale, pickRingHandle, ringGeometry, ringHandles, ringLines } from '../src/board/wallRings';
import { readLight } from '../src/atlasPort/app/lighting/lightingObjects';

const EMISSION = { bright: 10, dim: 20, color: '#ffcc88', intensity: 1, animation: 'none', kind: 'torch' };
const SCALE = { unitDistance: 5, cellSize: 70 };
const light = (extra: Record<string, unknown> = {}, emission: Record<string, unknown> = {}) => readLight({ id: 'a', kind: 'light', x: 500, y: 500, emission: { ...EMISSION, ...emission }, ...extra })!;

test('rings: a light shining all around has a bright ring above it and a dim ring below it, as Atlas puts them', () => {
  const g = ringGeometry(light(), SCALE);
  assert.deepEqual(g.radius, { bright: 140, dim: 280 });
  const handles = ringHandles(g, 2);
  assert.deepEqual(handles.map((h) => h.handle), ['bright', 'dim']);
  assert.deepEqual(handles[0]!.at, { x: 500, y: 360 });
  assert.deepEqual(handles[1]!.at, { x: 500, y: 780 });
});

test('rings: bright is one solid circle, dim is dashes', () => {
  const l = light();
  const { solid, dashed } = ringLines(l, ringGeometry(l, SCALE), 2);
  assert.equal(solid.length, 1);
  assert.ok(solid[0]!.length > 90);
  assert.ok(dashed.length >= 8 && dashed.every((d) => d.length >= 2));
  // A dash of 7 of Atlas's pixels at 2 map pixels each, so about 14 long.
  const first = dashed[0]!;
  const span = Math.hypot(first.at(-1)!.x - first[0]!.x, first.at(-1)!.y - first[0]!.y);
  assert.ok(span > 8 && span < 20, String(span));
});

test('rings: a source of darkness has solid rings only', () => {
  const l = light({}, { darkness: true });
  const { solid, dashed } = ringLines(l, ringGeometry(l, SCALE), 2);
  assert.equal(solid.length, 2);
  assert.equal(dashed.length, 0);
});

test('rings: a beam has arcs, its two edges, a stem, and the handle that turns it beyond the dim arc', () => {
  const l = light({ rotation: 90 }, { angle: 90 });
  const g = ringGeometry(l, SCALE);
  assert.ok(g.cone);
  const handles = ringHandles(g, 2);
  assert.deepEqual(handles.map((h) => h.handle), ['bright', 'dim', 'rotation']);
  const turn = handles[2]!.at;
  // Facing east (90 degrees clockwise from up): beyond the dim arc, 22 of Atlas's pixels.
  assert.ok(Math.abs(turn.y - 500) < 1 && Math.abs(turn.x - (500 + 280 + 44)) < 1, JSON.stringify(turn));
  const { solid } = ringLines(l, g, 2);
  // The bright arc, the two edges and the stem.
  assert.equal(solid.length, 4);
});

test('rings: a range with no reach has no ring and no handle', () => {
  const g = ringGeometry(light({}, { bright: 0 }), SCALE);
  assert.deepEqual(ringHandles(g, 2).map((h) => h.handle), ['dim']);
});

test('rings: a press takes the nearest handle within reach on the screen', () => {
  const handles = [{ handle: 'bright' as const, spot: { x: 100, y: 100 } }, { handle: 'dim' as const, spot: { x: 108, y: 100 } }, { handle: 'rotation' as const, spot: null }];
  assert.equal(pickRingHandle(handles, { x: 106, y: 101 }, 11), 'dim');
  assert.equal(pickRingHandle(handles, { x: 300, y: 300 }, 11), null);
});

test('rings: arcs and dashes follow their paths', () => {
  const arc = arcPoints({ x: 0, y: 0 }, 100, 0, Math.PI);
  assert.ok(Math.abs(arc[0]!.x - 100) < 1e-9 && Math.abs(arc.at(-1)!.x + 100) < 1e-9);
  const dashes = dashAlong([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], 10, 20);
  assert.ok(dashes.length >= 19 && dashes.length <= 21, String(dashes.length));
  assert.ok(Math.abs(markScale(70) - 2.1) < 1e-9);
});

/** A store stand-in with one light. */
function setup(extra: Record<string, unknown> = {}, emission: Record<string, unknown> = {}) {
  const state: any = {
    grid: { size: 70 },
    objects: { lights: { a: { id: 'a', kind: 'light', x: 500, y: 500, emission: { ...EMISSION, ...emission }, ...extra } } },
    patchObject(_kind: string, id: string, changes: Record<string, any>) {
      const next = { ...state.objects.lights[id] };
      for (const [k, v] of Object.entries(changes)) { if (v === undefined) delete next[k]; else next[k] = v; }
      state.objects = { ...state.objects, lights: { ...state.objects.lights, [id]: next } };
    },
  };
  const store: any = { getState: () => state, setState: () => undefined, subscribe: () => () => undefined };
  const rings = new BoardRings({ store, unitDistance: () => 5, changed: () => undefined });
  return { state, rings };
}

test('rings: dragging the bright handle resizes the range in whole units, and the dim ring goes along when it is passed', () => {
  const { state, rings } = setup();
  assert.equal(rings.press('a', 'bright', { x: 500, y: 360 }), true);
  rings.move({ x: 500, y: 290 }, false);
  assert.equal(state.objects.lights.a.emission.bright, 15);
  rings.move({ x: 500, y: 100 }, false);
  assert.ok(state.objects.lights.a.emission.bright > 20);
  assert.ok(state.objects.lights.a.emission.dim >= state.objects.lights.a.emission.bright);
  rings.up();
  assert.equal(rings.held, false);
});

test('rings: the handle keeps its distance to the pointer, so a grab off-centre does not jump', () => {
  const { state, rings } = setup();
  rings.press('a', 'bright', { x: 500, y: 350 });
  rings.move({ x: 500, y: 350 }, false);
  assert.equal(state.objects.lights.a.emission.bright, 10);
  rings.up();
});

test('rings: Escape puts the range back', () => {
  const { state, rings } = setup();
  const before = state.objects.lights.a.emission;
  rings.press('a', 'dim', { x: 500, y: 780 });
  rings.move({ x: 500, y: 900 }, false);
  assert.notEqual(state.objects.lights.a.emission.dim, 20);
  rings.cancel();
  assert.deepEqual(state.objects.lights.a.emission, before);
  assert.equal(rings.held, false);
});

test('rings: the beam handle turns the light in steps of five degrees, whole degrees with Alt; a cancelled turn leaves it unturned', () => {
  const { state, rings } = setup({}, { angle: 90 });
  // Facing up (never turned), the handle is beyond the dim arc above the light.
  rings.press('a', 'rotation', { x: 500, y: 176 });
  rings.move({ x: 900, y: 500 }, false);
  assert.equal(state.objects.lights.a.rotation, 90);
  rings.move({ x: 900, y: 520 }, false);
  assert.equal(state.objects.lights.a.rotation % 5, 0);
  rings.move({ x: 900, y: 523 }, true);
  rings.cancel();
  assert.equal('rotation' in state.objects.lights.a, false);
});

test('rings: the marks are the same while the light is the same, and follow it when it changes', () => {
  const { state, rings } = setup();
  const first = rings.marks('a');
  assert.equal(rings.marks('a'), first);
  state.patchObject('lights', 'a', { emission: { ...EMISSION, bright: 5 } });
  const second = rings.marks('a');
  assert.notEqual(second, first);
  assert.equal(rings.marks('missing'), null);
});
