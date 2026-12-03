import assert from 'node:assert/strict';
import { test } from 'node:test';
import { annotationIndex } from '../src/atlasPort/app/annotations/annotationHit';
import { annotationList } from '../src/atlasPort/app/annotations/annotationList';
import { sweepChange } from '../src/atlasPort/app/annotations/eraseSweep';
import { alongOf, drawingInFrame, drawingOnWall, fromFrame, onSameFace, readDrawExtra, toFrame, wallFrame, withoutExtra } from '../src/board/drawSurface';
import { cutFiner, inkTriangles3d } from '../src/board/ink3d';
import { readMap } from '../src/board/mapModel';

const close = (a: number, b: number, slack = 1e-9): boolean => Math.abs(a - b) <= slack;

test("a face's plane: along it to the right as one faces it, up it as Atlas's y turned over, and back", () => {
  // A wall whose face looks down the map (+y): standing before it one looks up the map (−y), and the right is −x.
  const frame = wallFrame({ x: 100, y: 50 }, { x: 0, y: 2 })!;
  assert.deepEqual(frame.normal, { x: 0, y: 1 });
  assert.deepEqual(frame.along, { x: 1, y: -0 });
  const point = { x: 130, y: 50, h: 40 };
  const there = toFrame(frame, point);
  assert.ok(close(there.x, 30) && close(there.y, -40));
  const back = fromFrame(frame, there);
  assert.ok(close(back.x, 130) && close(back.y, 50) && close(back.h, 40));
  assert.equal(wallFrame({ x: 0, y: 0 }, { x: 0, y: 0 }), null);
});

test('a drawing made in a face is taken to the map with its heights, and read back in the face as it was made', () => {
  const frame = wallFrame({ x: 10, y: 20 }, { x: -1, y: 0 })!;
  const made = { type: 'rectangle', color: '#ff0000', width: 4, opacity: 1, tabletop: { kept: true }, points: [{ x: 0, y: -10 }, { x: 30, y: -10 }, { x: 30, y: -50 }, { x: 0, y: -50 }, { x: 0, y: -10 }] };
  const placed = drawingOnWall(made, frame);
  // On the map the rectangle is a line along the foot of the face (x stays 10), its heights 10 and 50.
  assert.ok(placed.points.every((point) => close(point.x, 10)));
  const extra = readDrawExtra(placed)!;
  assert.deepEqual(extra.heights.map((h) => Math.round(h)), [10, 10, 50, 50, 10]);
  assert.deepEqual(extra.normal, { x: -1, y: 0 });
  assert.equal((placed.tabletop as { kept?: boolean }).kept, true, 'the rest of the extra is kept');
  const inFrame = drawingInFrame(placed, extra, wallFrame(placed.points[0]!, extra.normal)!);
  inFrame.points.forEach((point, index) => assert.ok(close(point.x, made.points[index]!.x, 1e-6) && close(point.y, made.points[index]!.y, 1e-6)));
});

test("an extra that no longer fits its points and cannot be made to is no extra: the drawing is read on the ground", () => {
  // Its points are off the face the extra names (the drawing was turned or moved in Atlas's 2D map).
  const record = { points: [{ x: 0, y: 0 }, { x: 1, y: 5 }, { x: 2, y: 9 }], tabletop: { heights: [1, 2], normal: { x: 0, y: 1 } } };
  assert.equal(readDrawExtra(record), null);
  assert.equal(readDrawExtra({ points: [{ x: 0, y: 0 }], tabletop: { heights: [1], normal: { x: 0, y: 0 } } }), null);
  assert.equal(readDrawExtra({ points: [{ x: 0, y: 0 }], tabletop: { heights: ['1'], normal: { x: 0, y: 1 } } }), null);
  assert.deepEqual(withoutExtra({ points: [], tabletop: { heights: [], normal: { x: 0, y: 1 }, other: 1 } }), { points: [], tabletop: { other: 1 } });
  assert.deepEqual(withoutExtra({ points: [], tabletop: { heights: [], normal: { x: 0, y: 1 } } }), { points: [] });
});

test('a drawing lies in a face where it faces the same way, in the same plane', () => {
  const frame = wallFrame({ x: 0, y: 0 }, { x: 0, y: 1 })!;
  const extra = { heights: [5, 6], normal: { x: 0, y: 1 } };
  assert.equal(onSameFace([{ x: 3, y: 0.5 }, { x: 9, y: -0.5 }], extra, frame, 2), true);
  assert.equal(onSameFace([{ x: 3, y: 8 }, { x: 9, y: 8 }], extra, frame, 2), false, 'a face further along the normal');
  assert.equal(onSameFace([{ x: 3, y: 0 }, { x: 9, y: 0 }], { ...extra, normal: { x: 0, y: -1 } }, frame, 2), false, "the wall's other side");
});

test('a board drawing painted on a wall is read with its extra; a stamp on a wall too', () => {
  const wrap = (drawings: Record<string, unknown>): string => JSON.stringify({ state: { objects: { tokens: {}, pins: {}, drawings } } });
  const map = readMap('m', wrap({
    spray: { id: 'spray', kind: 'drawing', type: 'pen', timestamp: 1, points: [{ x: 0, y: 0 }, { x: 0, y: 0 }], color: '#ff0000', width: 4, opacity: 1, dash: 'dashed', tabletop: { heights: [10, 60], normal: { x: 0, y: 1 } } },
    sign: { id: 'sign', kind: 'drawing', type: 'icon', icon: 'skull', timestamp: 2, points: [{ x: 5, y: 0 }], color: '#ffffff', width: 70, opacity: 1, tabletop: { heights: [35], normal: { x: 0, y: 1 } } },
  }));
  assert.deepEqual(map.inks[0]!.wall, { heights: [10, 60], normal: { x: 0, y: 1 } });
  assert.equal(map.inks[0]!.dash, 'dashed');
  assert.deepEqual(map.icons[0]!.wall, { heights: [35], normal: { x: 0, y: 1 } });
});

test('ink on the ground is cut finer than its step and lifted onto the ground under it; ink on a face stands in it', () => {
  const flat = new Float32Array([0, 0, 100, 0, 0, 100]);
  const cut = cutFiner(flat, 10);
  for (let i = 0; i < cut.length; i += 6) {
    for (let k = 0; k < 3; k++) {
      const a = i + k * 2, b = i + ((k + 1) % 3) * 2;
      assert.ok(Math.hypot(cut[b]! - cut[a]!, cut[b + 1]! - cut[a + 1]!) <= 10 + 1e-6);
    }
  }
  const ink = { points: [{ x: 0, y: 0 }, { x: 40, y: 0 }], width: 4, closed: false, fill: null, holes: [], dash: null, ends: null, wall: null } as const;
  const onGround = inkTriangles3d(ink, { height: (x) => (x > 20 ? 30 : 0), step: 5, lift: 0.5 });
  const heights = new Set<number>();
  for (let i = 1; i < onGround.line.length; i += 3) heights.add(onGround.line[i]!);
  assert.ok(heights.has(0.5) && heights.has(30.5), 'it climbs the raised part');
  const onWall = inkTriangles3d({ ...ink, points: [{ x: 0, y: 0 }, { x: 0, y: 0 }], wall: { heights: [10, 50], normal: { x: 0, y: 1 } } }, { height: null, step: 0, lift: 0.5 });
  let top = -Infinity, bottom = Infinity;
  for (let i = 0; i < onWall.line.length; i += 3) {
    assert.ok(close(onWall.line[i + 2]!, 0.5, 1e-6), 'just off the face');
    top = Math.max(top, onWall.line[i + 1]!);
    bottom = Math.min(bottom, onWall.line[i + 1]!);
  }
  assert.ok(close(top, 52, 1e-3) && close(bottom, 8, 1e-3), 'from 10 to 50 up the wall, round ends 2 beyond');
});

test("a line's dashes and arrowheads are Atlas's: a dashed line has gaps, an arrowed one a head", () => {
  const base = { points: [{ x: 0, y: 0 }, { x: 200, y: 0 }], width: 4, closed: false, fill: null, holes: [], wall: null } as const;
  const whole = inkTriangles3d({ ...base, dash: null, ends: null }, { height: null, step: 0, lift: 0.5 }).line;
  const dashed = inkTriangles3d({ ...base, dash: 'dashed', ends: null }, { height: null, step: 0, lift: 0.5 }).line;
  const arrowed = inkTriangles3d({ ...base, dash: null, ends: 'end' }, { height: null, step: 0, lift: 0.5 }).line;
  assert.ok(dashed.length > whole.length, 'many dashes, each with its round ends');
  let widest = 0;
  for (let i = 2; i < arrowed.length; i += 3) widest = Math.max(widest, Math.abs(arrowed[i]!));
  assert.ok(widest > 4, 'the head is wider than the line');
});

test("a stroke along the foot of a raised edge lies on its own ground: its width does not climb what is beside it", () => {
  // Raised (100) for y < 0, the ground (0) beyond; the stroke runs along y = 1, its band reaching back over y = 0.
  const ink = { points: [{ x: 0, y: 1 }, { x: 60, y: 1 }], width: 8, closed: false, fill: null, holes: [], dash: null, ends: null, wall: null } as const;
  const laid = inkTriangles3d(ink, { height: (_x, y) => (y < 0 ? 100 : 0), step: 2, lift: 0.5 });
  let top = -Infinity;
  for (let i = 1; i < laid.line.length; i += 3) top = Math.max(top, laid.line[i]!);
  assert.equal(top, 0.5);
  // Across the edge it climbs it, as a spray goes on up what it meets.
  const across = inkTriangles3d({ ...ink, points: [{ x: 0, y: 20 }, { x: 0, y: -20 }] }, { height: (_x, y) => (y < 0 ? 100 : 0), step: 2, lift: 0.5 });
  let high = -Infinity;
  for (let i = 1; i < across.line.length; i += 3) high = Math.max(high, across.line[i]!);
  assert.equal(high, 100.5);
});

/** What Atlas's own eraser (its 2D map's) leaves of the wall drawings `drawings`, swept at `at` (a place on the map) with `radius`. */
function erased(drawings: Record<string, Record<string, unknown>>, at: { x: number; y: number }, radius: number): Record<string, unknown>[] {
  const list = annotationList({ drawings, texts: {} } as never);
  const change = sweepChange(annotationIndex(list), { points: [at], radius }, false);
  assert.ok(change && change.removed.length > 0, 'the sweep reached the drawing');
  return change.added as unknown as Record<string, unknown>[];
}

/** A pen stroke on a wall at y = 100 looking down the map: along the wall (x) and up it, as (u, h). */
function wallStroke(path: readonly (readonly [number, number])[]): Record<string, unknown> {
  const frame = wallFrame({ x: 0, y: 100 }, { x: 0, y: 1 })!;
  return drawingOnWall({ type: 'pen', color: '#ffffff', width: 4, opacity: 1, points: path.map(([u, h]) => ({ x: u, y: -h })) }, frame) as unknown as Record<string, unknown>;
}

const heightsOf = (piece: Record<string, unknown>): number[] | undefined => readDrawExtra(piece)?.heights.map((h) => Math.round(h * 1000) / 1000);

test("Atlas's 2D eraser cuts a wall drawing into pieces; each keeps its heights on the wall, the cut ends between the original's", () => {
  // Along the wall 0, 40, 80, 120, at heights 10, 50, 20, 60.
  const original = wallStroke([[0, 10], [40, 50], [80, 20], [120, 60]]);
  assert.equal(readDrawExtra(original)?.heights.length, 4);
  // Swept at 60 along, reach 5 (+ half the line's width 2): the middle segment loses 53 to 67.
  const pieces = erased({ s: original }, { x: 60, y: 100 }, 5);
  assert.equal(pieces.length, 2);
  for (const piece of pieces) assert.notEqual((piece.points as unknown[]).length, ((piece.tabletop as { heights: number[] }).heights).length, 'the heights Atlas left are the original\'s, and no longer fit');
  const [first, second] = pieces.map(heightsOf);
  assert.ok(first && second, 'both pieces are still on the wall');
  // First: the points 0 and 40, then the cut at u = 53 on the segment 40 to 80 (a third of the way: 50 down to 20).
  assert.equal(first!.length, 3);
  assert.deepEqual(first!.slice(0, 2), [10, 50]);
  assert.ok(Math.abs(first![2]! - (50 - 30 * ((53 - 40) / 40))) < 0.05, `cut end at ${first![2]}`);
  // Second: the cut at u = 67, the points 80 and 120.
  assert.equal(second!.length, 3);
  assert.ok(Math.abs(second![0]! - (50 - 30 * ((67 - 40) / 40))) < 0.05, `cut end at ${second![0]}`);
  assert.deepEqual(second!.slice(1), [20, 60]);
  // The board writes such a piece whole the next time it moves (its heights now fit its points).
  for (const piece of pieces) assert.equal(readDrawExtra(piece)!.normal.y, 1);
});

test('a stroke that goes back over the same stretch of the wall at other heights gets each piece the heights it had', () => {
  // Right along the wall at 20, up, then back left at 60: in 2D the two runs lie on each other.
  const original = wallStroke([[0, 20], [100, 20], [100, 60], [0, 60]]);
  const pieces = erased({ s: original }, { x: 50, y: 100 }, 3);
  // The sweep reaches both runs at u = 50: the stroke falls into three pieces (the right of 50 stays in one, between its two runs).
  const all = pieces.map(heightsOf);
  assert.ok(all.every((heights) => heights !== undefined), 'every piece stays on the wall');
  const bottomRun = all.find((heights) => heights!.length >= 2 && heights![0] === 20);
  const topRun = all.find((heights) => heights![heights!.length - 1] === 60);
  assert.ok(bottomRun && topRun);
  // A piece that begins at the start of the stroke is at height 20 all along its first run; one that ends at its end is at 60.
  assert.ok(bottomRun!.slice(0, 2).every((h) => h === 20));
  assert.ok(topRun!.slice(-2).every((h) => h === 60));
});

test('a piece of a drawing written before `along` was kept has the mean of its heights, still on the wall', () => {
  const original = wallStroke([[0, 10], [40, 50], [80, 20], [120, 60]]);
  const { along: _along, ...rest } = original.tabletop as Record<string, unknown>;
  const pieces = erased({ s: { ...original, tabletop: rest } }, { x: 60, y: 100 }, 5);
  for (const piece of pieces) assert.ok(heightsOf(piece)?.every((h) => Math.abs(h - 35) < 1e-9), JSON.stringify(heightsOf(piece)));
});

test('points that left the wall (a drawing turned in the 2D map) are on the ground, not repaired onto the wall', () => {
  const original = wallStroke([[0, 10], [40, 50]]);
  const turned = { ...original, points: [{ x: 0, y: 100 }, { x: 40, y: 140 }, { x: 80, y: 180 }] };
  assert.equal(readDrawExtra(turned), null);
  // A drawing whose heights simply no longer fit, with nothing to say where its points were: kept on the wall at their mean.
  const flat = readDrawExtra({ points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }], tabletop: { heights: [1, 2], normal: { x: 0, y: 1 } } });
  assert.deepEqual(flat?.heights, [1.5, 1.5, 1.5]);
});

test('a drawing made on a wall keeps where its points lie along the wall, written beside the heights', () => {
  const original = wallStroke([[10, 10], [40, 50]]);
  const { along } = original.tabletop as { along: number[] };
  assert.equal(along.length, 2);
  // The wall faces down the map, so along it runs to the right: the points' x.
  assert.ok(Math.abs(along[0]! - 10) < 1e-9 && Math.abs(along[1]! - 40) < 1e-9);
  assert.equal(alongOf({ x: 10, y: 100 }, { x: 0, y: 1 }), 10);
});
