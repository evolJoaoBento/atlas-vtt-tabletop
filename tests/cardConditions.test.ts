import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardConditionsOf } from '../src/board/cardConditions';
import type { ConditionDefinition } from '../src/board/conditions';
import type { InitiativeEntry } from '../src/board/initiative';
import type { BoardToken } from '../src/board/mapModel';

const definitions = new Map<string, ConditionDefinition>([
  ['poisoned', { name: 'Poisoned', color: '#22aa44', valued: false }],
  ['exhaustion', { name: 'Exhaustion', color: '#facc15', valued: true }],
  ['terror', { name: 'Frightened', color: '#7c3aed', valued: false, icon: 'terror' }],
]);
const entry = (fields: Partial<InitiativeEntry> = {}): InitiativeEntry => ({ id: 'e', name: 'E', initiative: 1, initiativeModifier: 0, imagePath: '', isActive: false, isNPC: true, order: 0, ...fields });
const token = (fields: Record<string, unknown>): BoardToken => ({ id: 't', kind: 'character', offMap: false, conditions: [], conditionValues: {}, ...fields }) as unknown as BoardToken;

test('a combatant without a token keeps its conditions on its entry, a valued one with its number (1 when none was kept)', () => {
  const { shown, all } = cardConditionsOf(entry({ conditions: ['exhaustion', 'poisoned'], conditionValues: { exhaustion: 3 } } as never), undefined, definitions, false);
  assert.deepEqual(shown.map((c) => [c.id, c.name, c.value]), [['exhaustion', 'Exhaustion 3', 3], ['poisoned', 'Poisoned', undefined]]);
  assert.deepEqual(all, shown);
  assert.equal(cardConditionsOf(entry({ conditions: ['exhaustion'] } as never), undefined, definitions, false).shown[0]?.value, 1);
});

test('a token on the map shows its conditions on the map: the card shows none, but the tooltip names them all', () => {
  const on = token({ conditions: ['poisoned', 'exhaustion'], conditionValues: { exhaustion: 2 } });
  const { shown, all } = cardConditionsOf(entry({ tokenId: 't' }), on, definitions, false);
  assert.equal(shown.length, 0);
  assert.deepEqual(all.map((c) => c.name), ['Poisoned', 'Exhaustion 2']);
});

test('at true scale every card shows its conditions, a token on the map too (miniatures cover the badges)', () => {
  const on = token({ conditions: ['poisoned'] });
  assert.deepEqual(cardConditionsOf(entry({ tokenId: 't' }), on, definitions, true).shown.map((c) => c.id), ['poisoned']);
  assert.equal(cardConditionsOf(entry({ tokenId: 't' }), on, definitions, false).shown.length, 0);
});

test('a token kept beside the map shows its conditions on its card; one that is no creature, or a condition the map no longer defines, shows none', () => {
  assert.deepEqual(cardConditionsOf(entry({ tokenId: 't' }), token({ offMap: true, conditions: ['poisoned', 'gone'] }), definitions, false).shown.map((c) => c.id), ['poisoned']);
  assert.equal(cardConditionsOf(entry({ tokenId: 't' }), token({ kind: 'token', offMap: true, conditions: ['poisoned'] }), definitions, false).all.length, 0);
});

test('a map without conditions shows none', () => {
  assert.deepEqual(cardConditionsOf(entry({ conditions: ['poisoned'] } as never), undefined, new Map(), false), { shown: [], all: [] });
  assert.deepEqual(cardConditionsOf(entry({ conditions: ['poisoned'] } as never), undefined, undefined, false), { shown: [], all: [] });
});
