import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSceneWeather, WEATHER_KINDS, WEATHER_START } from '../src/atlasPort/app/lighting/sceneWeather';
import { BOX_STEP, LOWER_MAX, PARTICLES, densityShare, focusOf, isParticleKind, lowerLevels, particleCount, particleSeeds, particleVelocity, qualityShare, sheetPace, seenOutside, splashCapacity, splashExtra, splashFloor, tileableNoise, weatherBox, weatherLight, windOnFloor } from '../src/board/weatherModel';

const close = (a: number, b: number, eps = 1e-9): void => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

test("Atlas's own reader gives the weather the board draws: none for what is no weather, numbers brought into range, the start's for a missing one", () => {
  assert.equal(readSceneWeather(null), null);
  assert.equal(readSceneWeather({ kind: 'fire' }), null);
  assert.deepEqual(readSceneWeather({ kind: 'snow' }), { kind: 'snow', ...WEATHER_START });
  assert.deepEqual(readSceneWeather({ kind: 'rain', direction: 400, speed: 2, density: -1 }), { kind: 'rain', direction: 40, speed: 1, density: 0 });
  assert.equal(WEATHER_KINDS.length, 6);
});

test('wind blows the way Atlas says: degrees clockwise from up the map, up the map being towards the top of the picture (-z)', () => {
  const up = windOnFloor(0);
  close(up.x, 0); close(up.z, -1);
  const right = windOnFloor(90);
  close(right.x, 1); close(right.z, 0, 1e-12);
  const down = windOnFloor(180);
  close(down.z, 1, 1e-12);
  const lowerRight = windOnFloor(135);
  assert.ok(lowerRight.x > 0 && lowerRight.z > 0);
  for (const direction of [0, 33, 135, 271]) close(Math.hypot(windOnFloor(direction).x, windOnFloor(direction).z), 1);
});

test('snow falls, embers rise, rain falls fast, sand is carried sideways: every kind is moved by its own look and the wind pushes along the floor', () => {
  const calm = { direction: 90, speed: 0 };
  const gale = { direction: 90, speed: 1 };
  assert.ok(particleVelocity('snow', calm).y < 0 && particleVelocity('snow', calm).y > -2);
  assert.ok(particleVelocity('rain', calm).y < -10);
  assert.ok(particleVelocity('embers', calm).y > 0);
  assert.ok(Math.abs(particleVelocity('sand', gale).x) > Math.abs(particleVelocity('sand', gale).y) * 10);
  for (const kind of ['snow', 'rain', 'embers', 'sand'] as const) {
    assert.ok(particleVelocity(kind, gale).x > particleVelocity(kind, calm).x, `${kind} goes faster in a gale`);
    close(particleVelocity(kind, gale).z, 0, 1e-9);
  }
  // Rain slants towards where the wind blows, and the more the harder.
  const slant = (speed: number): number => Math.atan2(particleVelocity('rain', { direction: 90, speed }).x, -particleVelocity('rain', { direction: 90, speed }).y);
  assert.ok(slant(1) > slant(0.3) && slant(0.3) > slant(0));
  assert.ok(slant(1) < Math.PI / 4);
});

test('which kinds are particles, and the streaks: snow is round, the rest are drawn out along their way', () => {
  assert.deepEqual(['snow', 'rain', 'embers', 'sand', 'clouds', 'mist'].map((kind) => isParticleKind(kind as never)), [true, true, true, true, false, false]);
  assert.equal(PARTICLES.snow.streak, 0);
  assert.ok(PARTICLES.rain.streak > 0 && PARTICLES.embers.streak > 0 && PARTICLES.sand.streak > 0);
});

test('a sheet drifts faster in harder wind, clouds slowest and a sandstorm fastest', () => {
  for (const kind of ['clouds', 'mist', 'sand'] as const) assert.ok(sheetPace(kind, 1) > sheetPace(kind, 0));
  assert.ok(sheetPace('sand', 0.5) > sheetPace('mist', 0.5) && sheetPace('mist', 0.5) > 0);
});

test('density is a share of the particles: none at 0 (as Atlas draws none), a sprinkle at the least, all at 1', () => {
  assert.equal(densityShare(0), 0);
  assert.ok(densityShare(0.01) > 0 && densityShare(0.01) < 0.1);
  assert.equal(densityShare(1), 1);
  assert.ok(densityShare(0.5) > densityShare(0.25));
  assert.equal(densityShare(Number.NaN), 0);
});

test('a phone draws fewer particles than a computer, the leanest fewest, and none past the kind\'s own most', () => {
  const high = { maxPixelRatio: 2 };
  const medium = { maxPixelRatio: 1.5 };
  const low = { maxPixelRatio: 1 };
  const lean = { maxPixelRatio: 1, textureSide: 4096 };
  const leanest = { maxPixelRatio: 0.75, textureSide: 2048, bare: true };
  const share = [high, medium, low, lean, leanest].map(qualityShare);
  assert.deepEqual(share.slice(0, 3), [1, 0.7, 0.4]);
  assert.ok(share[3]! <= 0.5 && share[4]! <= 0.3);
  assert.equal(particleCount('snow', 1, high), PARTICLES.snow.count);
  assert.ok(particleCount('snow', 1, leanest) < particleCount('snow', 1, lean));
  assert.ok(particleCount('rain', 0.5, medium) < particleCount('rain', 1, medium));
  assert.equal(particleCount('rain', 0, high), 0);
});

test('the box follows the zoom in steps and holds its proportions: wide as the view, never tiny or past the map', () => {
  const cell = 70;
  const near = weatherBox(1, cell);
  assert.equal(near.width, cell * 8);
  assert.equal(near.height, near.width * 0.75);
  const far = weatherBox(1e6, cell);
  assert.ok(far.width <= cell * 110 + 1e-6);
  let last = 0;
  let sizes = new Set<number>();
  for (let d = cell * 4; d < cell * 60; d *= 1.02) {
    const { width } = weatherBox(d, cell);
    assert.ok(width >= last - 1e-9, 'never narrows as the camera goes away');
    last = width;
    sizes.add(Math.round(width));
  }
  // A few steps, not one size a wheel click.
  assert.ok(sizes.size > 2 && sizes.size < 14, String(sizes.size));
  const ratios = [...sizes].sort((a, b) => a - b).slice(1, -1).map((width, i, all) => (i === 0 ? 0 : width / all[i - 1]!)).slice(1);
  for (const ratio of ratios) assert.ok(Math.abs(ratio - BOX_STEP) < 0.05, String(ratio));
});

test('where the camera looks on the floor: a camera aimed down finds the floor, one aimed at the horizon takes a point out in front', () => {
  const down = focusOf({ x: 100, y: 100, z: 200 }, { x: 0, y: -1, z: 0 }, 500);
  close(down.x, 100); close(down.z, 200); close(down.distance, 100);
  const slanted = focusOf({ x: 0, y: 100, z: 0 }, { x: 0.6, y: -0.8, z: 0 }, 500);
  close(slanted.x, 75); close(slanted.distance, 125);
  const level = focusOf({ x: 10, y: 5, z: 10 }, { x: 0, y: 0, z: -1 }, 300);
  close(level.x, 10); close(level.z, -290); close(level.distance, 300);
  const up = focusOf({ x: 0, y: 5, z: 0 }, { x: 1, y: 0.5, z: 0 }, 300);
  assert.ok(up.x > 200 && up.distance === 300);
  // Far off, never farther than the reach.
  assert.equal(focusOf({ x: 0, y: 1, z: 0 }, { x: 0.999, y: -0.04, z: 0 }, 400).distance, 400);
});

test('particles are the same every time and lie in the unit box, four numbers each', () => {
  const a = particleSeeds(500, 3);
  const b = particleSeeds(500, 3);
  assert.deepEqual([...a], [...b]);
  assert.equal(a.length, 2000);
  assert.ok(a.every((value) => value >= 0 && value < 1));
  assert.notDeepEqual([...a], [...particleSeeds(500, 4)]);
  const mean = a.reduce((sum, value) => sum + value, 0) / a.length;
  assert.ok(mean > 0.45 && mean < 0.55);
});

test('the noise of clouds and mist repeats without a seam, fills its range and is smooth', () => {
  const size = 64;
  const noise = tileableNoise(size, 5);
  assert.equal(noise.length, size * size * 4);
  const at = (x: number, y: number, channel: number): number => noise[(((y + size) % size) * size + ((x + size) % size)) * 4 + channel]!;
  for (let channel = 0; channel < 4; channel++) {
    let min = 255, max = 0, edge = 0, inside = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const value = at(x, y, channel);
        min = Math.min(min, value); max = Math.max(max, value);
      }
      // The step across the wrap is no bigger than a step anywhere.
      edge = Math.max(edge, Math.abs(at(size - 1, y, channel) - at(0, y, channel)));
      inside = Math.max(inside, Math.abs(at(20, y, channel) - at(21, y, channel)));
    }
    assert.ok(max - min > 80, `channel ${channel} spans ${max - min}`);
    assert.ok(edge < 40, `channel ${channel} seam ${edge}`);
    assert.ok(inside < 60);
  }
  assert.deepEqual([...tileableNoise(16, 5)], [...tileableNoise(16, 5)]);
});

test('the weather is as bright as the scene: full in an unlit scene, dimmer in the dark but never gone', () => {
  assert.equal(weatherLight(false, 0), 1);
  assert.equal(weatherLight(true, 1), 1);
  assert.ok(weatherLight(true, 0) > 0.2 && weatherLight(true, 0) < weatherLight(true, 0.5));
  assert.equal(weatherLight(true, Number.NaN), 1);
});

test('the ground a Connect player is shown is what no fog or darkness covers: cells of half a square, holes lift it, lists that overlap never cancel', () => {
  const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  assert.equal(seenOutside([[], []], 700, 700, 70), null);
  assert.equal(seenOutside([], 700, 700, 70), null);
  const seen = seenOutside([[{ outer: rect(350, 0, 700, 700), holes: [rect(420, 140, 560, 280)] }]], 700, 700, 70)!;
  assert.equal(seen.size, 35);
  assert.equal(seen.cols, 20);
  assert.equal(seen.rows, 20);
  const at = (x: number, y: number): number => seen.shown[Math.floor(y / seen.size) * seen.cols + Math.floor(x / seen.size)]!;
  assert.equal(at(100, 300), 1);
  assert.equal(at(349, 10), 1);
  assert.equal(at(360, 10), 0);
  assert.equal(at(650, 650), 0);
  assert.equal(at(490, 200), 1);
  assert.equal(at(430, 150), 1);
  assert.equal(at(580, 200), 0);
  // The fog and the darkness both over one place: still covered, where an even-odd of both together would show it.
  const both = seenOutside([[{ outer: rect(0, 0, 350, 700), holes: [] }], [{ outer: rect(0, 0, 350, 700), holes: [] }]], 700, 700, 70)!;
  assert.equal(both.shown[10 * both.cols + 2], 0);
  assert.equal(both.shown[10 * both.cols + 15], 1);
  // A large map keeps the mask small.
  const big = seenOutside([[{ outer: rect(0, 0, 100, 100), holes: [] }]], 70000, 35000, 70)!;
  assert.ok(big.cols <= 321 && big.rows <= 321 && big.shown.length <= 321 * 321, `${big.cols} x ${big.rows}`);
});

test('lowerLevels keeps the nearest few depths below the floor, nearest first, padded to four slots', () => {
  assert.deepEqual(lowerLevels([]), { levels: [0, 0, 0, 0], count: 0 });
  assert.deepEqual(lowerLevels([280, 70, -5, Number.NaN, 0]), { levels: [70, 280, 0, 0], count: 2 });
  const many = lowerLevels([500, 400, 300, 200, 100]);
  assert.equal(many.count, LOWER_MAX);
  assert.deepEqual(many.levels, [100, 200, 300, 0]);
});

test('splash rings: the shown floor keeps all of its own, the levels below add theirs on top and take them in turn', () => {
  const levels = [70, 140, 0, 0];
  assert.equal(splashExtra(100, 0), 0);
  assert.equal(splashExtra(100, 1), 50);
  assert.equal(splashExtra(100, 2), 100);
  assert.equal(splashExtra(100, 9), splashCapacity(100) - 100);
  assert.equal(splashFloor(5, 100, levels, 0), 0);
  for (let i = 0; i < 100; i++) assert.equal(splashFloor(i, 100, levels, 2), 0);
  const hits = [0, 0, 0];
  for (let i = 100; i < 100 + splashExtra(100, 2); i++) hits[[0, 70, 140].indexOf(splashFloor(i, 100, levels, 2))]!++;
  assert.deepEqual(hits, [0, 50, 50]);
});
