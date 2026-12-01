import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoardLights, dragBegun, LIGHT_DRAG_PX } from '../src/board/wallLights';
import { zoneColor } from '../src/board/wallZones';
import { popoverPlace } from '../src/atlasPort/shims/lightPopoverPosition';
import { readMapLights } from '../src/board/mapModel';
import { chosenLightPreset, emissionOf } from '../src/atlasPort/app/lighting/lightPresetChoice';
import { GENERIC_LIGHT_PRESETS } from '../src/atlasPort/app/gameSystems/lightPresets/generic';

const EMISSION = { bright: 10, dim: 20, color: '#ffcc88', intensity: 1, animation: 'none', kind: 'torch' };

/** A store stand-in: one light, the writes made to it, and the history steps its transactions made. */
function setup(light: Record<string, unknown> = {}) {
  const writes: { id: string; changes: Record<string, any> }[] = [];
  const steps = { begun: 0, ended: 0, abandoned: 0 };
  const state: any = {
    objects: { lights: { a: { id: 'a', kind: 'light', x: 100, y: 100, emission: EMISSION, ...light } } },
    patchObject(_kind: string, id: string, changes: Record<string, any>) {
      writes.push({ id, changes });
      state.objects = { ...state.objects, lights: { ...state.objects.lights, [id]: { ...state.objects.lights[id], ...changes } } };
    },
  };
  const history = { getState: () => ({ beginTransaction: () => { steps.begun++; }, endTransaction: () => { steps.ended++; }, abandonTransaction: () => { steps.abandoned++; } }) };
  const store: any = { getState: () => state, temporal: history };
  const selected: [string, boolean][] = [];
  const opened: string[] = [];
  const lights = new BoardLights({ store, select: (id, add) => selected.push([id, add]), open: (id) => opened.push(id), changed: () => undefined });
  return { lights, state, writes, steps, selected, opened };
}

test('a press has begun a drag once it has moved more than five screen pixels', () => {
  assert.equal(LIGHT_DRAG_PX, 5);
  assert.equal(dragBegun({ x: 0, y: 0 }, { x: 3, y: 4 }), false);
  assert.equal(dragBegun({ x: 0, y: 0 }, { x: 4, y: 4 }), true);
});

test('a click on a light selects it and opens its popover on release, writing nothing', () => {
  const { lights, writes, steps, selected, opened } = setup();
  assert.equal(lights.press('a', { x: 10, y: 10 }, { x: 100, y: 100 }, false), true);
  lights.move({ x: 12, y: 11 }, { x: 101, y: 100 });
  lights.up();
  assert.deepEqual(selected, [['a', false]]);
  assert.deepEqual(opened, ['a']);
  assert.equal(writes.length, 0);
  assert.equal(steps.begun, 0);
});

test('a drag moves the light by what the pointer moved on the floor, as one history step opened only once it starts', () => {
  const { lights, state, writes, steps, opened } = setup();
  lights.press('a', { x: 10, y: 10 }, { x: 100, y: 100 }, false);
  lights.move({ x: 12, y: 10 }, { x: 101, y: 100 });
  assert.equal(steps.begun, 0);
  lights.move({ x: 40, y: 10 }, { x: 130, y: 110 });
  lights.move({ x: 60, y: 30 }, { x: 150, y: 140 });
  assert.equal(steps.begun, 1);
  assert.deepEqual([state.objects.lights.a.x, state.objects.lights.a.y], [150, 140]);
  lights.up();
  assert.equal(steps.ended, 1);
  assert.equal(steps.abandoned, 0);
  assert.deepEqual(opened, []);
  assert.equal(writes.length, 2);
});

test('a drag cancelled puts the light back and leaves no history step', () => {
  const { lights, state, steps } = setup();
  lights.press('a', { x: 10, y: 10 }, { x: 100, y: 100 }, false);
  lights.move({ x: 60, y: 10 }, { x: 160, y: 120 });
  assert.equal(lights.dragging, true);
  lights.cancel();
  assert.deepEqual([state.objects.lights.a.x, state.objects.lights.a.y], [100, 100]);
  assert.equal(steps.abandoned, 1);
  assert.equal(steps.ended, 0);
  assert.equal(lights.held, false);
});

test('a light that glows from an area stays where its surface is: a drag moves nothing and a release opens nothing', () => {
  const area = [{ x: 90, y: 90 }, { x: 110, y: 90 }, { x: 110, y: 110 }];
  const { lights, writes, steps, opened } = setup({ area });
  lights.press('a', { x: 10, y: 10 }, { x: 100, y: 100 }, false);
  lights.move({ x: 60, y: 10 }, { x: 160, y: 120 });
  lights.up();
  assert.equal(writes.length, 0);
  assert.equal(steps.begun, 0);
  assert.deepEqual(opened, []);
});

test('a press on a light that is gone takes nothing', () => {
  const { lights } = setup();
  assert.equal(lights.press('missing', { x: 0, y: 0 }, { x: 0, y: 0 }, false), false);
  assert.equal(lights.held, false);
});

test("the light a click places is the chosen preset's, else the collection's torch", () => {
  const chosen = GENERIC_LIGHT_PRESETS.find((preset) => preset.kind === 'candle')!;
  assert.equal(emissionOf(chosenLightPreset(GENERIC_LIGHT_PRESETS, chosen.id)).preset, chosen.id);
  assert.equal(chosenLightPreset(GENERIC_LIGHT_PRESETS, null).kind, 'torch');
  assert.equal(chosenLightPreset(GENERIC_LIGHT_PRESETS, 'nope').kind, 'torch');
});

test("the lights the board lights are those of the level shown, read again from Atlas's records", () => {
  const objects = { lights: { a: { id: 'a', kind: 'light', x: 10, y: 20, emission: EMISSION } }, tokens: {} };
  const read = readMapLights(objects, null, []);
  assert.equal(read.length, 1);
  assert.deepEqual([read[0]!.x, read[0]!.y], [10, 20]);
  const moved = readMapLights({ ...objects, lights: { a: { ...objects.lights.a, x: 50 } } }, null, []);
  assert.equal(moved[0]!.x, 50);
});

test('a popover stands to the right of its anchor where it fits, else to the left, and stays in the window', () => {
  const size = { width: 272, height: 300 };
  const area = { width: 1000, height: 700 };
  assert.deepEqual(popoverPlace({ x: 200, y: 300, radius: 10 }, size, area), { x: 224, y: 150 });
  assert.equal(popoverPlace({ x: 900, y: 300, radius: 10 }, size, area).x, 900 - 10 - 14 - 272);
  assert.equal(popoverPlace({ x: 200, y: 5, radius: 10 }, size, area).y, 8);
  assert.equal(popoverPlace({ x: 200, y: 690, radius: 10 }, size, area).y, 700 - 300 - 8);
});

test("a zone's colour is its tint at its level, as Atlas shows it on its handle", () => {
  assert.equal(zoneColor({ ambient: 1 }), '#ffffff');
  assert.equal(zoneColor({ ambient: 0 }), '#000000');
  assert.equal(zoneColor({ ambient: 1, ambientColor: '#ff0000' }), '#ff0000');
});
