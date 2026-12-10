import assert from 'node:assert/strict';
import { test } from 'node:test';
import { darkBand, darkReach, darkSources, WHOLE_BAND, gmVeilLook, maskScale, paintMask, softEdge, solidShare, type DarkSource } from '../src/board/gmDarkness';
import type { BoardLight, BoardWall } from '../src/board/walls';

const light = (extra: Partial<BoardLight>): BoardLight => ({ id: 'l', x: 500, y: 500, bright: 0, dim: 15, color: '#8f7cf0', intensity: 1, animation: 'none', angle: null, rotation: 0, hidden: false, darkness: true, activeBelowAmbient: null, tokenId: null, ...extra });
const wall = (x1: number, y1: number, x2: number, y2: number, extra: Partial<BoardWall> = {}): BoardWall => ({ id: `w${x1}${y1}`, type: 'solid', p1: { x: x1, y: y1 }, p2: { x: x2, y: y2 }, direction: null, closed: true, locked: false, blocks: null, limited: false, chain: null, ...extra });

test("Atlas's GM veil over the board's ground: the floor left under it is a fifth of the map, the veil its cool violet in sRGB", () => {
  const { color, opacity } = gmVeilLook();
  assert.ok(Math.abs(opacity - 0.8) < 1e-9, String(opacity));
  // Blue leads, green is the least, and all of it is a dim colour, never white.
  assert.ok(color[2] > color[0] && color[2] > color[1] && color[1] < color[0], JSON.stringify(color));
  assert.ok(color.every((c) => c > 0.05 && c < 0.6), JSON.stringify(color));
});

test("the soft edge of a darkness is Atlas's: the rim, and no more than its share of a small radius", () => {
  assert.equal(softEdge(1000), 6);
  assert.equal(softEdge(50), 4);
});

test('darknesses are the lights with darkness on that are on as lamps are: not switched off, not kept for a darker scene, with a radius', () => {
  const lights = [
    light({ id: 'a' }),
    light({ id: 'torch', darkness: false }),
    light({ id: 'off', hidden: true }),
    light({ id: 'night', activeBelowAmbient: 0.3 }),
    light({ id: 'none', dim: 0 }),
    // A cast spell's darkness says its reach as the bright one.
    light({ id: 'spell', bright: 20, dim: 0 }),
  ];
  // 5 game units a 70 px cell.
  const day = darkSources(lights, 0.8, 5, 70).map((s) => s.id);
  assert.deepEqual(day, ['a', 'spell']);
  const night = darkSources(lights, 0.1, 5, 70);
  assert.deepEqual(night.map((s) => s.id), ['a', 'night', 'spell']);
  assert.equal(night[0]!.radius, 15 / 5 * 70);
  assert.equal(night[2]!.radius, 20 / 5 * 70);
  assert.deepEqual(darkSources([light({ darkness: false })], 0.1, 5, 70), []);
});

test("a darkness's reach is its circle, cut by the walls that block light as a light's is", () => {
  const source: DarkSource = { id: 'a', x: 500, y: 500, radius: 210 };
  const open = darkReach(source, []);
  assert.ok(open.length >= 8);
  assert.ok(open.every((p) => Math.abs(Math.hypot(p.x - 500, p.y - 500) - 210) < 1.5));
  // A wall 100 px to the east: nothing of the darkness lies beyond it.
  const cut = darkReach(source, [wall(600, 100, 600, 900)]);
  assert.ok(cut.every((p) => p.x <= 600.5), JSON.stringify(cut.filter((p) => p.x > 600.5)));
  assert.ok(cut.some((p) => p.x < 400), 'its west side is still whole');
  // A wall that stops only movement, and an open door, do not stop light.
  assert.ok(darkReach(source, [wall(600, 100, 600, 900, { blocks: 'movement' })]).some((p) => p.x > 650));
  assert.ok(darkReach(source, [wall(600, 100, 600, 900, { type: 'door', closed: false })]).some((p) => p.x > 650));
});

test('the mask is painted at most MASK_MAX across: a small map whole, a large one smaller', () => {
  assert.equal(maskScale(1200, 800), 1);
  assert.equal(maskScale(2048, 100), 1);
  assert.equal(maskScale(8192, 4096), 0.25);
  assert.equal(maskScale(100, 4096), 0.5);
});

test("a darkness's gradient is whole to its soft edge, as Atlas's rim: the rim, and no more than its share of a small radius", () => {
  assert.ok(Math.abs(solidShare(1000) - 0.994) < 1e-9);
  assert.ok(Math.abs(solidShare(50) - 46 / 50) < 1e-9);
  assert.equal(solidShare(0), 0);
});

test('the mask paints each reach with its gradient by lighten (the greater share where darknesses meet, never the sum), and skips a reach with no area', () => {
  const calls: string[] = [];
  const stops: Array<[number, string]> = [];
  const ctx = {
    fillStyle: null as unknown,
    globalCompositeOperation: 'source-over',
    save: () => calls.push('save'), restore: () => calls.push('restore'),
    setTransform: (...a: number[]) => calls.push(`transform ${a.join(',')}`),
    beginPath: () => calls.push('begin'), moveTo: () => calls.push('move'), lineTo: () => calls.push('line'), closePath: () => calls.push('close'), clip: () => calls.push('clip'),
    fillRect: (...a: number[]) => calls.push(`fill ${a.join(',')}`),
    createRadialGradient: (...a: number[]) => { calls.push(`gradient ${a.join(',')}`); return { addColorStop: (o: number, c: string) => stops.push([o, c]) }; },
  };
  const source: DarkSource = { id: 'a', x: 500, y: 500, radius: 100 };
  const reach = darkReach(source, []);
  paintMask(ctx, 1000, 800, 0.5, [{ source, reach }, { source: { id: 'b', x: 0, y: 0, radius: 50 }, reach: [] }]);
  assert.equal(ctx.globalCompositeOperation, 'lighten');
  assert.equal(calls.filter((c) => c.startsWith('gradient')).length, 1, 'the reach with no area is skipped');
  assert.ok(calls.includes('transform 0.5,0,0,0.5,0,0') && calls.includes('clip'));
  assert.ok(calls.includes('fill 400,400,200,200'));
  assert.deepEqual(stops.map(([o]) => o), [0, solidShare(100), 1]);
  assert.deepEqual(stops.map(([, c]) => c), ['#fff', '#fff', '#000']);
  assert.ok(calls.indexOf('fill 0,0,1000,800') === 0 || calls[1] === 'fill 0,0,1000,800', 'the black ground is first');
});

test("a darkness veils its own level's surfaces: the veil acts from half way down to the nearest level below to the floor of the nearest above", () => {
  // Nothing stacked: every height.
  assert.deepEqual(darkBand([], 70), [...WHOLE_BAND]);
  // A level below at -2 squares (-140): the veil starts half way (-70), so the shown floor (0) is under it and the lower floor (-140) is not.
  assert.deepEqual(darkBand([-2], 70), [-70, WHOLE_BAND[1]]);
  // The nearest below decides, whichever order the layers come in; a level above ends the band at its floor.
  assert.deepEqual(darkBand([-4, -2, 2, 6], 70), [-70, 140]);
  // Layers at the shown level's own height (a stacked scene on the floor) and non-numbers set no bound.
  assert.deepEqual(darkBand([0, Number.NaN], 70), [...WHOLE_BAND]);
});
