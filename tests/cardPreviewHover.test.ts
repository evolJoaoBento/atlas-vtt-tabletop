import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CardPreviewHover } from '../src/board/cardPreviewHover';

function setup(without: string[] = []) {
  const log: string[] = [];
  const hover = new CardPreviewHover({
    canPreview: (entry) => !without.includes(entry),
    show: (entry) => { log.push(`show ${entry}`); },
    end: () => { log.push('end'); },
  });
  return { hover, log };
}

test('Mod held as the pointer comes onto a card opens its statblock, once', () => {
  const { hover, log } = setup();
  hover.pointer({ entry: 'a', mod: true });
  hover.pointer({ entry: 'a', mod: true });
  assert.deepEqual(log, ['show a']);
  assert.equal(hover.previewed, 'a');
});

test('no Mod, no statblock; Mod pressed while the pointer rests on the card opens it', () => {
  const { hover, log } = setup();
  hover.pointer({ entry: 'a', mod: false });
  assert.deepEqual(log, []);
  hover.key(true);
  assert.deepEqual(log, ['show a']);
});

test('Mod pressed with the pointer on no card opens nothing', () => {
  const { hover, log } = setup();
  hover.key(true);
  hover.pointer({ entry: null, mod: true });
  assert.deepEqual(log, []);
});

test('a card left without Mod ends the preview; with Mod it stays, so the pointer can go into it', () => {
  const { hover, log } = setup();
  hover.pointer({ entry: 'a', mod: true });
  hover.leave(true);
  assert.deepEqual(log, ['show a']);
  hover.pointer({ entry: 'a', mod: true });
  hover.leave(false);
  assert.deepEqual(log, ['show a', 'end']);
  assert.equal(hover.previewed, null);
});

test('with Mod held, another card takes the preview; onto the gap between cards it stays', () => {
  const { hover, log } = setup();
  hover.pointer({ entry: 'a', mod: true });
  hover.pointer({ entry: null, mod: true });
  hover.pointer({ entry: 'b', mod: true });
  assert.deepEqual(log, ['show a', 'show b']);
});

test('moving off a card onto the gap without Mod ends it', () => {
  const { hover, log } = setup();
  hover.pointer({ entry: 'a', mod: true });
  hover.pointer({ entry: null, mod: false });
  assert.deepEqual(log, ['show a', 'end']);
});

test('letting Mod go ends the preview', () => {
  const { hover, log } = setup();
  hover.pointer({ entry: 'a', mod: true });
  hover.key(false);
  assert.deepEqual(log, ['show a', 'end']);
  hover.key(false);
  assert.deepEqual(log, ['show a', 'end']);
});

test('a pointer event is believed over the keys: a release never heard opens nothing', () => {
  const { hover, log } = setup();
  hover.key(true);
  hover.pointer({ entry: 'a', mod: false });
  assert.deepEqual(log, []);
});

test('a combatant without a statblock has none to open', () => {
  const { hover, log } = setup(['a']);
  hover.pointer({ entry: 'a', mod: true });
  assert.deepEqual(log, []);
  assert.equal(hover.previewed, null);
});

test('a statblock something else closed opens again on the same card', () => {
  const { hover, log } = setup();
  hover.pointer({ entry: 'a', mod: true });
  hover.ended();
  hover.pointer({ entry: 'a', mod: true });
  assert.deepEqual(log, ['show a', 'show a']);
});

test('after the window lost the keys, a held Mod is not assumed', () => {
  const { hover, log } = setup();
  hover.pointer({ entry: 'a', mod: false });
  hover.key(true);
  hover.blur();
  hover.pointer({ entry: 'b', mod: false });
  assert.deepEqual(log, ['show a', 'end']);
});
