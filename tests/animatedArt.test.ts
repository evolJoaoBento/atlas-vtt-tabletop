import assert from 'node:assert/strict';
import { test } from 'node:test';
import type * as THREE from 'three';
import { artGuess, frameDelay, imageMimeOf, isVideoBytes, kindOfBlob, MovingArts, Shared, type MovingArt } from '../src/board/animatedArt';
import { boardFromScene, type PlayerSceneLike } from '../src/board/sceneAdapter';

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);
const text = (value: string): number[] => [...value].map((char) => char.charCodeAt(0));

test('a token art file is told by its name where Atlas knows it: videos by extension, a picture that may move by its bytes', () => {
  assert.equal(artGuess('Tokens/dragon.webm'), 'video');
  assert.equal(artGuess('Tokens/dragon.MP4'), 'video');
  assert.equal(artGuess('Tokens/dragon.m4v?123'), 'video');
  assert.equal(artGuess('Tokens/dragon.gif'), 'sniff');
  assert.equal(artGuess('Tokens/dragon.png'), 'sniff');
  assert.equal(artGuess('Tokens/dragon.webp'), 'sniff');
  assert.equal(artGuess('Tokens/dragon.jpg'), 'still');
  assert.equal(artGuess('Tokens/dragon.svg'), 'still');
  // An asset id on a Connect player's board says nothing, nor does an extension Atlas does not know.
  assert.equal(artGuess('kXt3_8hQ-0aBc9ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ'), 'sniff');
  assert.equal(artGuess('Tokens/dragon.xyz'), 'sniff');
  // A dot in a folder name is no extension.
  assert.equal(artGuess('Maps.v2/dragon'), 'sniff');
});

test('a video is told by its first bytes: WebM and MP4', () => {
  assert.equal(isVideoBytes(bytes(0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42)), true);
  assert.equal(isVideoBytes(bytes(0, 0, 0, 0x20, ...text('ftypisom'))), true);
  assert.equal(isVideoBytes(bytes(...text('GIF89a'), 1, 0)), false);
  assert.equal(isVideoBytes(bytes(0x89, ...text('PNG'))), false);
  assert.equal(isVideoBytes(bytes(0x1a, 0x45)), false);
});

test('a picture type is told by its first bytes', () => {
  assert.equal(imageMimeOf(bytes(...text('GIF89a'))), 'image/gif');
  assert.equal(imageMimeOf(bytes(0x89, ...text('PNG'), 0x0d, 0x0a)), 'image/png');
  assert.equal(imageMimeOf(bytes(...text('RIFF'), 0, 0, 0, 0, ...text('WEBP'))), 'image/webp');
  assert.equal(imageMimeOf(bytes(0xff, 0xd8, 0xff, 0xe0)), null);
});

/** A PNG's signature and header chunk, then `chunks` (type names, empty data). */
function png(...chunks: string[]): Uint8Array {
  const parts: number[] = [0x89, ...text('PNG'), 0x0d, 0x0a, 0x1a, 0x0a];
  for (const type of ['IHDR', ...chunks]) parts.push(0, 0, 0, type === 'IHDR' ? 13 : 0, ...text(type), ...new Array(type === 'IHDR' ? 13 : 0).fill(0), 0, 0, 0, 0);
  return Uint8Array.from(parts);
}

test('a file is a video, an animated picture (Atlas\'s own header reading) or a still', async () => {
  assert.equal(await kindOfBlob(new Blob([bytes(0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)])), 'video');
  assert.equal(await kindOfBlob(new Blob([bytes(0, 0, 0, 0x18, ...text('ftypmp42'), 0, 0, 0, 0)])), 'video');
  assert.equal(await kindOfBlob(new Blob([png('acTL', 'IDAT', 'IEND')])), 'animated-image');
  assert.equal(await kindOfBlob(new Blob([png('IDAT', 'IEND')])), 'still');
  assert.equal(await kindOfBlob(new Blob([bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)])), 'still');
});

test('a frame under 20 ms plays at 100 ms, as browsers show GIFs', () => {
  assert.equal(frameDelay(100000), 100);
  assert.equal(frameDelay(20000), 20);
  assert.equal(frameDelay(10000), 100);
  assert.equal(frameDelay(0), 100);
  assert.equal(frameDelay(null), 100);
});

/** Something shared that notes what was opened and closed. */
function sharedOf(): { shared: Shared<{ key: string }>; opened: string[]; closed: string[]; finish: (key: string) => void } {
  const opened: string[] = [], closed: string[] = [];
  const waiting = new Map<string, () => void>();
  const shared = new Shared<{ key: string }>(
    (key) => new Promise((resolve) => { opened.push(key); waiting.set(key, () => resolve({ key })); }),
    (value) => { closed.push(value.key); },
  );
  return { shared, opened, closed, finish: (key) => waiting.get(key)?.() };
}

test('a shared file is opened once for every holder and freed when the last lets go', async () => {
  const { shared, opened, closed, finish } = sharedOf();
  const first = shared.acquire('a.webm');
  const second = shared.acquire('a.webm');
  finish('a.webm');
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one, two);
  assert.deepEqual(opened, ['a.webm']);
  assert.equal(shared.count('a.webm'), 2);
  shared.release('a.webm');
  assert.deepEqual(closed, []);
  shared.release('a.webm');
  assert.deepEqual(closed, ['a.webm']);
  assert.equal(shared.size, 0);
  // Asked for again, it is opened again.
  void shared.acquire('a.webm');
  assert.deepEqual(opened, ['a.webm', 'a.webm']);
});

test('a file let go of before it was ready is freed when it arrives', async () => {
  const { shared, closed, finish } = sharedOf();
  const pending = shared.acquire('b.gif');
  shared.release('b.gif');
  assert.equal(shared.size, 0);
  finish('b.gif');
  assert.equal(await pending, null);
  assert.deepEqual(closed, ['b.gif']);
});

test('a file that cannot be opened is no holder', async () => {
  const shared = new Shared<{ key: string }>(() => Promise.reject(new Error('no')), () => undefined);
  assert.equal(await shared.acquire('c.webm'), null);
  shared.release('c.webm');
  assert.equal(shared.size, 0);
});

/** Moving art that notes whether it plays and whether it was freed. */
function fakeArt(): MovingArt & { playing: boolean; freed: boolean; plays: boolean[] } {
  const art = { texture: {} as THREE.Texture, playing: false, freed: false, plays: [] as boolean[], play(on: boolean) { art.playing = on; art.plays.push(on); }, dispose() { art.freed = true; } };
  return art;
}

function arts(max: number): { moving: MovingArts; made: Map<string, ReturnType<typeof fakeArt>> } {
  const made = new Map<string, ReturnType<typeof fakeArt>>();
  const moving = new MovingArts({ open: async (key) => { const art = fakeArt(); made.set(key, art); return key.startsWith('still') ? null : art; }, max: () => max });
  return { moving, made };
}

test('moving art plays while the board is seen, and holds its frame while it is not', async () => {
  const { moving, made } = arts(16);
  assert.equal(moving.any, false);
  const hold = await moving.acquire('a.webm');
  assert.ok(hold);
  assert.equal(moving.any, true);
  assert.equal(made.get('a.webm')?.playing, true);
  moving.setSeen(false);
  assert.equal(made.get('a.webm')?.playing, false);
  moving.setSeen(true);
  assert.equal(made.get('a.webm')?.playing, true);
  // Told once per change, not on every look.
  moving.setSeen(true);
  assert.deepEqual(made.get('a.webm')?.plays, [true, false, true]);
});

test('only the first files loaded play, up to the limit; a place freed goes to the next', async () => {
  const { moving, made } = arts(2);
  const first = await moving.acquire('a.webm');
  await moving.acquire('b.webm');
  await moving.acquire('c.webm');
  assert.deepEqual(['a.webm', 'b.webm', 'c.webm'].map((key) => made.get(key)?.playing), [true, true, false]);
  assert.deepEqual(moving.counts, { held: 3, playing: 2, offScreen: 0 });
  first?.release();
  assert.equal(made.get('a.webm')?.freed, true);
  assert.deepEqual(['b.webm', 'c.webm'].map((key) => made.get(key)?.playing), [true, true]);
});

test('tokens that show one file share it, and the last to let go frees it; letting go twice counts once', async () => {
  const { moving, made } = arts(16);
  const one = await moving.acquire('a.webm');
  const two = await moving.acquire('a.webm');
  assert.equal(one?.texture, two?.texture);
  assert.equal(made.size, 1);
  one?.release();
  one?.release();
  assert.equal(made.get('a.webm')?.freed, false);
  two?.release();
  assert.equal(made.get('a.webm')?.freed, true);
  assert.equal(moving.any, false);
});

test('a video whose holders are all out of view is held still, and plays again when one comes back; a holder with no place counts as in view', async () => {
  const { moving, made } = arts(16);
  const at = { x: 0 };
  const place = () => at as unknown as THREE.Vector3;
  const inView = (v: THREE.Vector3): boolean => (v as unknown as { x: number }).x < 10;
  const hold = await moving.acquire('a.webm', place);
  const other = await moving.acquire('a.webm', () => ({ x: 50 }) as unknown as THREE.Vector3);
  assert.equal(moving.look(inView), false);
  assert.equal(made.get('a.webm')?.playing, true);
  at.x = 99;
  assert.equal(moving.look(inView), true);
  assert.equal(made.get('a.webm')?.playing, false);
  assert.deepEqual(moving.counts, { held: 1, playing: 0, offScreen: 1 });
  // Nothing changed: nothing is told.
  assert.equal(moving.look(inView), false);
  at.x = 1;
  assert.equal(moving.look(inView), true);
  assert.equal(made.get('a.webm')?.playing, true);
  assert.deepEqual(made.get('a.webm')?.plays, [true, false, true]);
  hold?.release();
  other?.release();
  const free = await moving.acquire('b.webm');
  assert.equal(moving.look(() => false), false);
  assert.equal(made.get('b.webm')?.playing, true);
  free?.release();
});

test('a file out of view gives its place to one in view', async () => {
  const { moving, made } = arts(1);
  const far = { x: 99 };
  await moving.acquire('a.webm', () => far as unknown as THREE.Vector3);
  await moving.acquire('b.webm', () => ({ x: 0 }) as unknown as THREE.Vector3);
  assert.equal(made.get('a.webm')?.playing, true);
  moving.look((v) => (v as unknown as { x: number }).x < 10);
  assert.deepEqual(['a.webm', 'b.webm'].map((key) => made.get(key)?.playing), [false, true]);
});

test('a still is no moving art', async () => {
  const { moving } = arts(16);
  assert.equal(await moving.acquire('still.png'), null);
  assert.equal(moving.any, false);
});

test('a board with no moving art asks nothing: setting it seen or not does nothing', () => {
  const { moving } = arts(16);
  moving.setSeen(false);
  moving.setSeen(true);
  assert.deepEqual(moving.counts, { held: 0, playing: 0, offScreen: 0 });
});

test('a player\'s board gets a video token\'s video beside its still', () => {
  const base = { x: 0, y: 0, size: 1, rotation: 0, layer: 0, ring: null, conditions: [], name: null, hp: null, stress: null };
  const given: PlayerSceneLike = {
    sceneId: 's', map: { asset: null, width: 700, height: 700, cellSize: 70 }, grid: null, fog: {}, texts: {}, drawings: {}, initiative: null, measurement: { snapToGrid: false },
    tokens: { video: { ...base, image: 'STILL', video: 'CLIP' }, plain: { ...base, image: 'PICTURE' } },
  };
  const tokens = boardFromScene(given, null).map.tokens;
  const video = tokens.find((token) => token.id === 'video');
  const plain = tokens.find((token) => token.id === 'plain');
  assert.equal(video?.imagePath, 'STILL');
  assert.equal(video?.videoPath, 'CLIP');
  assert.equal(plain?.videoPath, undefined);
});
