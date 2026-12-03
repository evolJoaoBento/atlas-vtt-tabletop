import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXPLORED_SETTLE_MS, ExploredFollower, type ExploredInput } from '../packages/atlas-host/src/lighting/exploredMemory';
(globalThis as { window?: unknown }).window ??= globalThis;
import type { ExploredImage } from '../packages/atlas-host/src/lighting/darknessRaster';

/** The player window's memory follows the level the view shows: each level has its own mask, and another level is not the same memory. */
const decode = async (mask: string): Promise<ExploredImage> => ({ width: 1, height: 1, coverage: Uint8Array.of(mask === 'ground' ? 255 : 128) });
const input = (over: Partial<ExploredInput>): ExploredInput => ({ keeps: true, isMemory: true, mask: null, edits: 0, mapPath: 'm', ...over });

test('a level change forgets what was decoded and settles before the new level shows its memory', async () => {
  let now = 1_000;
  let told = 0;
  const follower = new ExploredFollower(() => { told++; }, () => now, decode);
  const ground = input({ mask: 'ground', level: 'a' });
  // The first look settles, then the mask is decoded once.
  assert.equal(follower.read(ground), null);
  now += EXPLORED_SETTLE_MS + 10;
  assert.equal(follower.read(ground), null);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(follower.read(ground)?.coverage[0], 255);
  // The view shows another level, whose memory is another mask: the last level's memory does not stand in for it, and nothing shows until it settles.
  const upstairs = input({ mask: 'upper', level: 'b' });
  assert.equal(follower.read(upstairs), null);
  now += EXPLORED_SETTLE_MS + 10;
  assert.equal(follower.read(upstairs), null);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(follower.read(upstairs)?.coverage[0], 128);
  // Back to the first level: its memory comes again, after the same wait.
  assert.equal(follower.read(ground), null);
  follower.dispose();
  assert.ok(told >= 2);
});

test('a scene without levels reads as before: the level never changes', async () => {
  let now = 1_000;
  const follower = new ExploredFollower(() => undefined, () => now, decode);
  const a = input({ mask: 'ground' });
  follower.read(a);
  now += EXPLORED_SETTLE_MS + 10;
  follower.read(a);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(follower.read(a)?.coverage[0], 255);
  follower.dispose();
});
