import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GM_HIDDEN_GLSL, GM_HIDDEN_LOOK, GM_UNSEEN_STRENGTH } from '../src/atlasPort/app/fog/gmHiddenLook';
import { DEFAULT_GM_FOG_OPACITY } from '../src/atlasPort/app/fog/gmFogOpacity';
import type { SightCells } from '../src/board/atlasSight';
import { anyUnseen, greyPlan, seenBytes, type GreyWanted } from '../src/board/gmGrey';
import { ENGLISH } from '../src/i18n';

const wanted = (changes: Partial<GreyWanted> = {}): GreyWanted => ({ enabled: true, gmPicture: true, fog: true, fogPictured: false, unseen: true, opacity: 0.5, ...changes });
const cells = (shown: number[], cols = shown.length, rows = 1): SightCells => ({ cellSize: 50, cols, rows, shown: Uint8Array.from(shown) });

/** Atlas's `gmHidden`, worked from its own constants (the shaders use its GLSL as it is). */
function gmHidden(color: [number, number, number], strength: number): [number, number, number] {
  const grey = color[0] * 0.2126 + color[1] * 0.7152 + color[2] * 0.0722;
  return color.map((c, i) => (c + (grey - c) * GM_HIDDEN_LOOK.grey) * (1 - strength * GM_HIDDEN_LOOK.darken) + GM_HIDDEN_LOOK.tint[i]! * strength) as [number, number, number];
}

test('gm grey: the look is Atlas\'s own constants and GLSL, with the unseen strength the default fog opacity', () => {
  assert.equal(GM_UNSEEN_STRENGTH, DEFAULT_GM_FOG_OPACITY);
  assert.match(GM_HIDDEN_GLSL, /vec3 gmHidden\(vec3 color, float strength\)/);
  assert.match(GM_HIDDEN_GLSL, new RegExp(`${GM_HIDDEN_LOOK.grey.toFixed(4)}`));
});

test('gm grey: hidden ground is greyer, darker and cooler than clear ground, more so the stronger the fog', () => {
  const clear: [number, number, number] = [0.6, 0.45, 0.2];
  const spread = (c: number[]): number => Math.max(...c) - Math.min(...c);
  const half = gmHidden(clear, 0.5);
  const full = gmHidden(clear, 1);
  assert.ok(spread(half) < spread(clear) * 0.3, 'most of the colour goes');
  assert.ok(half[0] + half[1] + half[2] < clear[0] + clear[1] + clear[2], 'some light goes');
  assert.ok(half[2] - half[0] > clear[2] - clear[0], 'the cast is cool (blue over red)');
  assert.ok(full[0] + full[1] + full[2] < half[0] + half[1] + half[2], 'a stronger fog darkens more');
  assert.ok(full[2] - full[0] > half[2] - half[0], 'and cools more');
});

test('gm grey: manual fog is marked at the GM\'s fog opacity, unseen ground at the unseen strength', () => {
  assert.deepEqual(greyPlan(wanted({ opacity: 0.8 })), { fog: 0.8, seen: GM_UNSEEN_STRENGTH, replacesCloud: true });
  assert.equal(greyPlan(wanted({ opacity: 0.1 })).fog, 0.1);
  assert.equal(greyPlan(wanted({ opacity: null })).fog, DEFAULT_GM_FOG_OPACITY, 'no Atlas opacity: the default');
  assert.equal(greyPlan(wanted({ opacity: 7 })).fog, 1, 'the range of Atlas\'s setting');
});

test('gm grey: only the GM\'s own picture, with the switch on, is marked', () => {
  const none = { fog: 0, seen: 0, replacesCloud: false };
  assert.deepEqual(greyPlan(wanted({ enabled: false })), none);
  assert.deepEqual(greyPlan(wanted({ gmPicture: false })), none, 'the players\' look, a point of view preview, a player\'s board');
});

test('gm grey: fog with a picture is shown as it is, without the look or the cloud being replaced; unseen ground is still marked', () => {
  assert.deepEqual(greyPlan(wanted({ fogPictured: true })), { fog: 0, seen: GM_UNSEEN_STRENGTH, replacesCloud: false });
  assert.deepEqual(greyPlan(wanted({ fog: false })), { fog: 0, seen: GM_UNSEEN_STRENGTH, replacesCloud: false });
  assert.deepEqual(greyPlan(wanted({ unseen: false })), { fog: 0.5, seen: 0, replacesCloud: true });
});

test('gm grey: sight with nothing hidden makes nothing, and the cells become bytes a texture reads', () => {
  assert.equal(anyUnseen(null), false);
  assert.equal(anyUnseen(cells([])), false);
  assert.equal(anyUnseen(cells([1, 1, 1])), false);
  assert.equal(anyUnseen(cells([1, 0, 1])), true);
  assert.deepEqual([...seenBytes(cells([1, 0, 2, 1]))], [255, 0, 0, 255]);
});

test('gm grey: the switch has its words', () => {
  assert.ok(ENGLISH['fog.gmGrey'].length > 0 && ENGLISH['fog.gmGreyHint'].length > 0);
});
