import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nextInRun, typedNumber } from '../src/board/numberEditing';

describe('numberEditing', () => {
  const run = ['a', 'b', 'c', 'd'];
  const all = new Set(run);
  it('Tab goes on to the next card and Shift+Tab to the one before', () => {
    assert.equal(nextInRun(run, all, 'b', 1), 'c');
    assert.equal(nextInRun(run, all, 'b', -1), 'a');
  });
  it('the run ends past either end, and at Enter (step 0)', () => {
    assert.equal(nextInRun(run, all, 'd', 1), undefined);
    assert.equal(nextInRun(run, all, 'a', -1), undefined);
    assert.equal(nextInRun(run, all, 'b', 0), undefined);
  });
  it('a combatant removed since the run began is passed over', () => {
    assert.equal(nextInRun(run, new Set(['a', 'b', 'd']), 'b', 1), 'd');
    assert.equal(nextInRun(run, new Set(['b']), 'b', 1), undefined);
  });
  it('a typed number is a whole number or nothing', () => {
    assert.deepEqual(typedNumber('17'), { initiative: 17 });
    assert.deepEqual(typedNumber(' -3 '), { initiative: -3 });
    assert.equal(typedNumber(''), null);
    assert.equal(typedNumber('abc'), null);
  });
});
