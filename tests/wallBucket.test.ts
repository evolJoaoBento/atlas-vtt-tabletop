import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoardRooms, type RoomsState } from '../src/board/wallRooms';
import { bucketGraduated, farthestFrom, windowCut } from '../src/board/wallBucket';
import { areaOf } from '../src/atlasPort/app/lighting/rooms';

const GRID = { type: 'square', size: 70, offsetX: 0, offsetY: 0 };
const keys = { alt: false, shift: false };

/** The rooms mode over a store stand-in with a bucket host whose picture cannot be windowed (no OffscreenCanvas in node): a pour finds only the brush's own trail. */
function setup(alt = false) {
  const writes: { remove: string[]; add: Record<string, any>[] }[] = [];
  const state: RoomsState = {
    objects: { walls: {} as Record<string, any> },
    grid: GRID,
    roomTool: { action: 'carve', shape: 'bucket', bucketSensitivity: 5, stabilize: false },
    roomSizes: { brushSize: 50, bucketRadius: 300 },
    toolSwitches: {},
    editWalls(remove: string[], add: Record<string, any>[]) {
      writes.push({ remove, add });
      const walls = { ...state.objects.walls };
      add.forEach((wall, i) => { const id = `w${writes.length}_${i}`; walls[id] = { id, kind: 'wall', type: 'solid', closed: true, ...wall }; });
      state.objects = { ...state.objects, walls };
    },
  };
  const picture = { found: { picture: { width: 100, height: 100 }, size: { width: 1000, height: 1000 }, stretch: null }, key: '1' };
  const rooms = new BoardRooms({
    state: () => state, zoom: () => 1, changed: () => undefined,
    bucket: { picture: () => picture as never, shown: () => true, nothingFound: () => undefined, reduced: () => true },
  });
  void alt;
  return { rooms, state, writes };
}
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

test('a bucket stroke pours on release: nothing is written at the press, one edit once the pour answers', async () => {
  const { rooms, writes } = setup();
  rooms.pointerDown({ x: 200, y: 200 }, keys);
  rooms.pointerMove({ x: 260, y: 200 }, keys);
  assert.equal(writes.length, 0);
  rooms.pointerUp();
  assert.equal(writes.length, 0, 'the pour is async: nothing is carved at the release');
  await tick();
  assert.equal(writes.length, 1);
  assert.ok(writes[0]!.add.length >= 3, 'the brush trail is carved at least');
});

test('Alt turns the bucket into its brush alone: it fills at once, with no pour', () => {
  const { rooms, writes, state } = setup();
  // Something to fill back: carve with the brush alone first (Alt on the carve action fills, so use the fill action).
  state.roomTool = { ...state.roomTool, action: 'carve' };
  rooms.pointerDown({ x: 200, y: 200 }, { alt: true, shift: false });
  rooms.pointerMove({ x: 260, y: 200 }, { alt: true, shift: false });
  rooms.pointerUp();
  // Filling where nothing is carved writes nothing, but it was settled at the release (no pending pour).
  assert.equal(writes.length, 0);
  assert.equal(rooms.busy, false);
});

test('the bucket without a picture to read pours nothing', async () => {
  const writes: unknown[] = [];
  const state: RoomsState = {
    objects: { walls: {} }, grid: GRID, roomTool: { action: 'carve', shape: 'bucket', bucketSensitivity: 5, stabilize: false },
    roomSizes: { brushSize: 50, bucketRadius: 300 }, toolSwitches: {}, editWalls: (...args: unknown[]) => writes.push(args),
  };
  const rooms = new BoardRooms({ state: () => state, zoom: () => 1, changed: () => undefined });
  rooms.pointerDown({ x: 200, y: 200 }, keys);
  rooms.pointerUp();
  await tick();
  // No bucket side: the stroke is the brush's, carved as it is.
  assert.equal(writes.length, 1);
});

test('a window is cut from the level of the pyramid that shows it within the side, its corner rounded down', () => {
  const cut = windowCut({ width: 4000, height: 3000 }, { x: 1001, y: 501, width: 800, height: 600 }, 200);
  assert.equal(cut.factor, 4);
  assert.deepEqual([cut.x, cut.y, cut.width, cut.height], [250, 125, 201, 151]);
  const whole = windowCut({ width: 100, height: 100 }, { x: 0, y: 0, width: 100, height: 100 }, 1000);
  assert.deepEqual(whole, { factor: 1, x: 0, y: 0, width: 100, height: 100 });
});

test('the water has arrived once it covers the corner farthest from every drop', () => {
  const area = areaOf([[{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]]);
  assert.ok(Math.abs(farthestFrom(area, [{ x: 0, y: 0 }]) - Math.hypot(100, 100)) < 1);
  assert.ok(Math.abs(farthestFrom(area, [{ x: 0, y: 0 }, { x: 100, y: 100 }]) - 100) < 1);
});

test('the bucket leaves the experimental switches from Atlas 0.23 on', () => {
  const atlas = (version?: string): unknown => ({ plugins: { plugins: { 'atlas-vtt': { manifest: { version } } } } });
  assert.equal(bucketGraduated(atlas('0.23.0')), true);
  assert.equal(bucketGraduated(atlas('0.24.1-beta.0')), true);
  assert.equal(bucketGraduated(atlas('1.0.0')), true);
  assert.equal(bucketGraduated(atlas('0.22.1')), false);
  assert.equal(bucketGraduated(atlas(undefined)), false);
  assert.equal(bucketGraduated(undefined), false);
});
