import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TokenWriter } from '../src/board/tokenWriter';
import { fakeAtlas } from './fakeAtlasStore';

const levels = [{ id: 'l1' }, { id: 'l2' }];

test("placeOffMap calls Atlas's placeOffMapToken and, where the board shows another level than Atlas, moves the token there too", async () => {
  const atlas = fakeAtlas('a.atlasmap', { t: { id: 't', offMap: true } }, {
    levels, viewedLevel: 'l1',
    placeOffMapToken: (id: string, x: number, y: number) => { atlas.calls.push(['place', id, x, y]); },
    moveTokensToLevel: (ids: string[], level: string) => { atlas.calls.push(['level', ids, level]); },
  });
  const writer = new TokenWriter(atlas.deps());
  await writer.placeOffMap('a.atlasmap', 't', 105, 35, 'l2');
  assert.deepEqual(atlas.calls, [['place', 't', 105, 35], ['level', ['t'], 'l2']]);
});

test('placeOffMap leaves the level alone where the board shows the one Atlas shows', async () => {
  const atlas = fakeAtlas('a.atlasmap', { t: { id: 't', offMap: true } }, {
    levels, viewedLevel: 'l1',
    placeOffMapToken: (id: string, x: number, y: number) => { atlas.calls.push(['place', id, x, y]); },
    moveTokensToLevel: () => { atlas.calls.push(['level']); },
  });
  await new TokenWriter(atlas.deps()).placeOffMap('a.atlasmap', 't', 1, 2, 'l1');
  assert.deepEqual(atlas.calls, [['place', 't', 1, 2]]);
});

test("a condition action goes to Atlas's setCombatantCondition, offered only where Atlas has it", async () => {
  const atlas = fakeAtlas('a.atlasmap', {}, { setCombatantCondition: (...args: unknown[]) => { atlas.calls.push(['condition', ...args]); } });
  const writer = new TokenWriter(atlas.deps());
  await writer.initiativeAction('a.atlasmap', { type: 'condition', id: 'e1', conditionId: 'c1', on: true });
  assert.deepEqual(atlas.calls, [['condition', 'e1', 'c1', true]]);
  assert.equal(writer.offers('a.atlasmap', 'conditions'), true);
  const bare = fakeAtlas('a.atlasmap');
  assert.equal(new TokenWriter(bare.deps()).offers('a.atlasmap', 'conditions'), false);
});
