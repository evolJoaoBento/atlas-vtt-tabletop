import assert from 'node:assert/strict';
import { test } from 'node:test';
import { originOnTokens } from '../src/atlasPort/app/vision/measureOrigin';
import { readToldRanges, toldLevel, toldRanges } from '../src/board/rangeTold';

const ring = (reach: number, label: string, color: string | null = null) => ({ name: label, label, reach, color });
const token = (x: number) => ({ x, y: 10, size: 1, elevation: 0 }) as never;
const all = () => true;
const base = { hidden: false, loose: false, seen: all, rings: null, check: null };

test('rings are told with the place, the reach, the label and a colour only where the ring has one', () => {
  const origin = originOnTokens(['a'], all);
  const told = toldRanges({ ...base, rings: { at: { x: 5, y: 6, size: 2 }, rings: [ring(6, 'Move', '#22c55e'), ring(2, 'Close')], origin }, color: '#112233' });
  assert.deepEqual(told?.state, { rings: { at: { x: 5, y: 6, size: 2 }, rings: [{ reach: 6, label: 'Move', color: '#22c55e' }, { reach: 2, label: 'Close' }] } });
  assert.deepEqual(told?.rings, ['a']);
  assert.equal(told?.color, '#112233');
});

test('nothing is told while the GM measures for themselves, or for a mark first shown on a token the players did not see', () => {
  const origin = originOnTokens(['a'], all);
  const rings = { at: { x: 1, y: 1, size: 1 }, rings: [ring(2, 'x')], origin };
  assert.equal(toldRanges({ ...base, hidden: true, rings }), null);
  assert.equal(toldRanges({ ...base, rings, seen: () => false }), null);
  assert.equal(toldRanges({ ...base, rings: { ...rings, origin: originOnTokens(['a'], () => false) } }), null);
});

test('at most 8 rings, reach in (0, 100000], text cut to 80, loose where tokens stand anywhere, a place has no size', () => {
  // Atlas takes the first 8, then drops the out-of-range ones (two of them here).
  const rings = Array.from({ length: 10 }, (_, i) => ring(i + 1, 'y'.repeat(100)));
  const told = toldRanges({ ...base, loose: true, rings: { at: { x: 1, y: 2 }, rings: [ring(0, 'zero'), ring(200000, 'far'), ...rings], origin: originOnTokens([], all) } });
  assert.equal(told?.state.rings?.rings.length, 6);
  assert.ok(told?.state.rings?.rings.every((one) => one.reach > 0 && one.label.length <= 80));
  assert.equal(told?.state.loose, true);
  assert.equal('size' in (told?.state.rings?.at ?? {}), false);
});

test('the check is told with both places and its text, and a check reaching an unseen token is not', () => {
  const check = { from: token(1), to: token(2), text: '10 ft', origin: originOnTokens(['a', 'b'], all) };
  assert.deepEqual(toldRanges({ ...base, check })?.state.check, { from: { x: 1, y: 10, size: 1 }, to: { x: 2, y: 10, size: 1 }, text: '10 ft' });
  assert.equal(toldRanges({ ...base, check, seen: (id) => id !== 'b' }), null);
});

test('readToldRanges leaves out what is malformed and keeps what is beside it', () => {
  const check = { from: { x: 1, y: 1, size: 1 }, to: { x: 2, y: 2 }, text: 'ok' };
  assert.deepEqual(readToldRanges({ rings: { at: { x: 'a', y: 1 }, rings: [{ reach: 1, label: 'x' }] }, check })?.check, check);
  assert.equal(readToldRanges({ rings: { at: { x: 1, y: 1 }, rings: [{ reach: -1, label: 'x' }] } }), null);
  assert.equal(readToldRanges('x'), null);
  assert.equal(readToldRanges({ check: { ...check, text: 'x'.repeat(81) } }), null);
});

test('a told view names the level only for a scene with levels', () => {
  assert.equal(toldLevel(0, null), null);
  assert.equal(toldLevel(1, 'only'), null);
  assert.equal(toldLevel(3, 'upper'), 'upper');
});
