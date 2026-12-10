import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AtlasSceneState, AtlasView } from '../src/atlas';
import { readMap, type BoardPin } from '../src/board/mapModel';
import { canBeReadable, pinMenuEntries } from '../src/board/pinMenu';
import { NotHeldError, TokenWriter } from '../src/board/tokenWriter';

const mapText = (pins: Record<string, unknown>): string => JSON.stringify({ version: 1, state: { objects: { tokens: {}, pins } } });
const pin = (over: Partial<BoardPin> = {}): BoardPin => ({ id: 'p', x: 0, y: 0, notePath: 'Notes/Crypt.md', icon: 'pin', label: null, hex: false, ...over });

test('a pin is read readable by players where Atlas marked it so, and not otherwise', () => {
  const map = readMap('m.atlasmap', mapText({ a: { id: 'a', kind: 'pin', x: 1, y: 2, notePath: 'Notes/A.md', readable: true }, b: { id: 'b', kind: 'pin', x: 3, y: 4, notePath: 'Notes/B.md' } }));
  assert.deepEqual(map.pins.map((each) => [each.id, each.readable === true]), [['a', true], ['b', false]]);
});

test('Readable by players is offered, as Atlas offers it, only for a pin linking a note', () => {
  assert.equal(canBeReadable('Notes/Crypt.md'), true);
  assert.equal(canBeReadable('Notes/Crypt.md#The altar'), true);
  assert.equal(canBeReadable(null), false);
  assert.equal(canBeReadable('#heading only'), false);
  assert.equal(canBeReadable('maps/Cellar.atlasmap'), false);
  assert.equal(canBeReadable('maps/Cellar.atlasmap#scene'), false);
  assert.equal(canBeReadable('atlas-vtt/collections/c1/encounters/Goblins.md'), false);
  assert.equal(canBeReadable('atlas-vtt/collections/c1/encounters/Goblins.json'), true);
  assert.deepEqual(pinMenuEntries(pin({ notePath: 'atlas-vtt/collections/c1/encounters/Goblins.md' }), () => undefined), []);
  assert.deepEqual(pinMenuEntries(pin({ notePath: null }), () => undefined), []);
});

test('the pin menu ticks Atlas\'s Reveal to players for a note pin and toggles readable', () => {
  const set: unknown[] = [];
  const [off] = pinMenuEntries(pin(), (changes) => set.push(changes));
  assert.equal(off?.type === 'item' && off.label, 'Reveal to players');
  assert.equal(off?.type === 'item' && off.checked, false);
  if (off?.type === 'item') off.onClick();
  const [on] = pinMenuEntries(pin({ readable: true }), (changes) => set.push(changes));
  assert.equal(on?.type === 'item' && on.checked, true);
  if (on?.type === 'item') on.onClick();
  assert.deepEqual(set, [{ readable: true }, { readable: undefined }]);
});

test('a pin that opens a map has Reveal to players ticked until the GM unticks it, written as gmOnly', () => {
  const set: unknown[] = [];
  const map = pin({ notePath: 'maps/Cellar.atlasmap' });
  const [shown] = pinMenuEntries(map, (changes) => set.push(changes));
  assert.equal(shown?.type === 'item' && shown.label, 'Reveal to players');
  assert.equal(shown?.type === 'item' && shown.checked, true);
  if (shown?.type === 'item') shown.onClick();
  const [hidden] = pinMenuEntries({ ...map, gmOnly: true }, (changes) => set.push(changes));
  assert.equal(hidden?.type === 'item' && hidden.checked, false);
  if (hidden?.type === 'item') hidden.onClick();
  assert.deepEqual(set, [{ gmOnly: true }, { gmOnly: undefined }]);
  assert.equal(readMap('m.atlasmap', mapText({ a: { id: 'a', kind: 'pin', x: 1, y: 2, notePath: 'maps/B.atlasmap', gmOnly: true }, b: { id: 'b', kind: 'pin', x: 1, y: 2, notePath: 'maps/B.atlasmap' } })).pins.map((each) => each.gmOnly === true).join(), 'true,false');
});

test('readable goes through Atlas (updateNotePin) when it holds the map, and is refused on one it does not', async () => {
  const calls: unknown[] = [];
  const view: AtlasView = {
    viewId: 'v',
    atlasStore: { getState: () => ({ mapPath: 'm.atlasmap', mapLoaded: true, isMapLoading: false, updateNotePin: (id: string, changes: Record<string, unknown>) => { calls.push([id, changes]); } }) as AtlasSceneState, subscribe: () => () => {} },
  };
  const writer = new TokenWriter({ views: () => [view], held: async () => null });
  await writer.patchPin('m.atlasmap', 'p', { readable: true });
  await writer.patchPin('m.atlasmap', 'p', { readable: undefined });
  assert.deepEqual(calls, [['p', { readable: true }], ['p', { readable: undefined }]]);
  await assert.rejects(writer.patchPin('other.atlasmap', 'p', { readable: true }), NotHeldError);
  assert.equal(calls.length, 2);
});
