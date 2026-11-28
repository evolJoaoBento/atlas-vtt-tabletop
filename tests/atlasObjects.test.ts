import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addObject, canAdd, canPatch, canRemove, patchObject, removeObjects } from '../src/board/atlasObjects';
import { readUserPreset, userPresetsOf } from '../src/board/userPresets';

test('Atlas 0.21: objects are added, changed and removed through its one action for every kind', () => {
  const calls: unknown[][] = [];
  const state = {
    addObject: (kind: string, data: object) => { calls.push(['add', kind, data]); return 'new'; },
    patchObject: (kind: string, id: string, changes: object) => { calls.push(['patch', kind, id, changes]); },
    removeObjects: (ids: string[]) => { calls.push(['remove', ids]); },
    // An older action a newer Atlas might still have is not asked for.
    updateWall: () => { calls.push(['legacy']); },
  };
  assert.ok(canAdd(state, 'lights') && canPatch(state, 'pins') && canRemove(state, 'liquids'));
  assert.equal(addObject(state, 'lights', { x: 1 }), 'new');
  patchObject(state, 'walls', 'w', { blocks: undefined });
  removeObjects(state, 'measures', ['m1', 'm2']);
  removeObjects(state, 'tokens', []);
  assert.deepEqual(calls, [['add', 'lights', { x: 1 }], ['patch', 'walls', 'w', { blocks: undefined }], ['remove', ['m1', 'm2']]]);
});

test('Atlas 0.20 and before: each kind\'s own action, every id at once where it takes them all', () => {
  const calls: unknown[][] = [];
  const state = {
    addWall: (data: object) => { calls.push(['addWall', data]); return 'w2'; },
    updateMeasure: (id: string, changes: object) => { calls.push(['updateMeasure', id, changes]); },
    deleteMeasure: (id: string) => { calls.push(['deleteMeasure', id]); },
    deleteTokens: (ids: string[]) => { calls.push(['deleteTokens', ids]); },
  };
  assert.equal(addObject(state, 'walls', {}), 'w2');
  patchObject(state, 'measures', 'm', { colour: 'red' });
  removeObjects(state, 'measures', ['a', 'b']);
  removeObjects(state, 'tokens', ['t1', 't2']);
  assert.deepEqual(calls, [['addWall', {}], ['updateMeasure', 'm', { colour: 'red' }], ['deleteMeasure', 'a'], ['deleteMeasure', 'b'], ['deleteTokens', ['t1', 't2']]]);
  // What it lacks it says, and refuses.
  assert.equal(canAdd(state, 'lights'), false);
  assert.equal(canPatch(state, 'walls'), false);
  assert.equal(canRemove(state, 'liquids'), false);
  assert.throws(() => patchObject(state, 'walls', 'w', {}));
  assert.throws(() => removeObjects(state, 'liquids', ['l']));
});

test('a user preset file gives its id and initiative rules; the first file of an id holds it', () => {
  const file = (id: unknown, name: unknown, initiative?: unknown): string => JSON.stringify({ format: 1, id, name, rules: initiative === undefined ? {} : { initiative } });
  assert.deepEqual(readUserPreset(file('p1', 'Mine', { mode: 'sides' })), { id: 'p1', initiative: { mode: 'sides' } });
  assert.deepEqual(readUserPreset(file('p1', 'Mine')), { id: 'p1' });
  assert.equal(readUserPreset(file('builtin:dnd5e', 'Copy')), null);
  assert.equal(readUserPreset(file('', 'No id')), null);
  assert.equal(readUserPreset(file('p2', ' ')), null);
  assert.equal(readUserPreset('not json'), null);
  const presets = userPresetsOf([
    { path: 'atlas-vtt/system-presets/b.json', text: file('same', 'B', { mode: 'cards' }) },
    { path: 'atlas-vtt/system-presets/a.json', text: file('same', 'A', { mode: 'sides' }) },
    { path: 'atlas-vtt/system-presets/c.json', text: 'broken' },
  ]);
  assert.deepEqual(presets, [{ id: 'same', initiative: { mode: 'sides' } }]);
});
