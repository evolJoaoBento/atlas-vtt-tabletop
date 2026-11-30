import assert from 'node:assert/strict';
import { test } from 'node:test';
import { project, projectedDrawings, type DrawHit, type ProjectorBoard } from '../src/board/drawProjection';
import { readDrawExtra } from '../src/board/drawSurface';

/**
 * A board seen from the front, one screen pixel a map pixel: above screen row 100 a wall along the map's x axis (its
 * face looking down the map, +y), up it as the screen goes up; below, the ground in front of it, further down the map
 * as the screen goes down. The wall's foot is row 100. Right of column `topFrom` a raised top 50 high, far behind
 * (500 down the map from where the ground would be): the ground and the top are both floor, with a jump between.
 */
function scene(options: { topFrom?: number; hole?: [number, number] } = {}): ProjectorBoard {
  const topFrom = options.topFrom ?? Infinity;
  return {
    drawHit(x: number, y: number): DrawHit | null {
      if (options.hole && x >= options.hole[0] && x < options.hole[1]) return null;
      if (y < 100) return { at: { x, y: 0, h: 100 - y }, floor: false, normal: { x: 0, y: 1 } };
      if (x >= topFrom) return { at: { x, y: y - 100 + 500, h: 50 }, floor: true, normal: null };
      return { at: { x, y: y - 100, h: 0 }, floor: true, normal: null };
    },
    zoomAt: () => 1,
    groundAt: (x: number, y: number) => (x >= topFrom && y >= 400 ? 50 : 0),
  };
}

test('a stroke from the ground up a wall lands as two pieces meeting on its foot', () => {
  const { runs, whole } = project([{ x: 50, y: 150 }, { x: 50, y: 40 }], false, scene());
  assert.equal(whole, false);
  assert.equal(runs.length, 2);
  const [ground, wall] = runs;
  assert.equal(ground!.surface.kind, 'floor');
  assert.equal(wall!.surface.kind, 'wall');
  const end = ground!.points.at(-1)!, start = wall!.points[0]!;
  assert.ok(Math.hypot(end.x - start.x, end.y - start.y, end.h - start.h) < 0.05, JSON.stringify([end, start]));
  assert.ok(wall!.points.at(-1)!.h > 55);
});

test('a stroke from the ground onto a top far behind it ends and begins apart, where one hides the other', () => {
  const { runs } = project([{ x: 100, y: 150 }, { x: 300, y: 150 }], false, scene({ topFrom: 200 }));
  assert.equal(runs.length, 2);
  const end = runs[0]!.points.at(-1)!, start = runs[1]!.points[0]!;
  assert.ok(Math.abs(end.x - 200) < 0.05 && Math.abs(start.x - 200) < 0.05, JSON.stringify([end, start]));
  assert.ok(end.h === 0 && start.h === 50 && start.y - end.y > 400);
});

test('where nothing takes paint the line leaves a gap, its pieces ending at its edges', () => {
  const { runs } = project([{ x: 0, y: 150 }, { x: 300, y: 150 }], false, scene({ hole: [100, 200] }));
  assert.equal(runs.length, 2);
  assert.ok(Math.abs(runs[0]!.points.at(-1)!.x - 100) < 0.05 && Math.abs(runs[1]!.points[0]!.x - 200) < 0.05);
});

test('a line on one surface is one run, whole', () => {
  const { runs, whole } = project([{ x: 0, y: 150 }, { x: 300, y: 200 }], false, scene());
  assert.equal(runs.length, 1);
  assert.equal(whole, true);
});

test("a stroke up a wall keeps its points' heights; its ground piece has none", () => {
  const drawings = projectedDrawings({ type: 'pen', points: [{ x: 50, y: 150 }, { x: 60, y: 120 }, { x: 50, y: 40 }], color: '#fff', width: 4 }, false, scene());
  assert.equal(drawings.length, 2);
  assert.equal(drawings[0]!.tabletop, undefined);
  const extra = readDrawExtra(drawings[1]);
  assert.ok(extra && extra.heights.every((h) => h >= -0.01) && Math.max(...extra.heights) > 55, JSON.stringify(drawings[1]));
  assert.ok(drawings.every((drawing) => drawing.type === 'pen'));
});

test('a filled rectangle across a wall\'s foot fills the wall and the ground, each its own closed outline', () => {
  const box = [{ x: 20, y: 60 }, { x: 120, y: 60 }, { x: 120, y: 160 }, { x: 20, y: 160 }, { x: 20, y: 60 }];
  const drawings = projectedDrawings({ type: 'rectangle', points: box, color: '#fff', width: 4, fill: 'solid' }, true, scene());
  assert.equal(drawings.length, 2, JSON.stringify(drawings.map((d) => d.points)));
  for (const drawing of drawings) {
    const first = drawing.points[0]!, last = drawing.points.at(-1)!;
    assert.ok(first.x === last.x && first.y === last.y && drawing.fill === 'solid' && drawing.type === 'line');
  }
  const wall = drawings.find((d) => d.tabletop)!;
  const ground = drawings.find((d) => !d.tabletop)!;
  const heights = readDrawExtra(wall)!.heights;
  assert.ok(Math.min(...heights) < 0.1 && Math.max(...heights) > 39.9, JSON.stringify(heights));
  const ys = ground.points.map((p) => p.y);
  assert.ok(Math.min(...ys) < 0.1 && Math.max(...ys) > 59.9, JSON.stringify(ys));
});

test('a closed outline on one surface stays one closed drawing', () => {
  const box = [{ x: 20, y: 120 }, { x: 120, y: 120 }, { x: 120, y: 160 }, { x: 20, y: 160 }, { x: 20, y: 120 }];
  const drawings = projectedDrawings({ type: 'rectangle', points: box, color: '#fff', width: 4, fill: 'soft' }, true, scene());
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0]!.points.length, 5);
  assert.equal(drawings[0]!.fill, 'soft');
});

test('an arrow across two surfaces has its heads on the ends of the whole line', () => {
  const line = { type: 'line', points: [{ x: 50, y: 150 }, { x: 50, y: 40 }], color: '#fff', width: 4, ends: 'both' };
  const drawings = projectedDrawings(line, false, scene());
  assert.equal(drawings.length, 2);
  // The first piece turned round, so its head is at its end: where the whole line began.
  assert.equal(drawings[0]!.ends, 'end');
  assert.ok(Math.abs(drawings[0]!.points.at(-1)!.y - 50) < 0.1, JSON.stringify(drawings[0]!.points));
  assert.equal(drawings[1]!.ends, 'end');
  const single = projectedDrawings({ ...line, ends: 'end' }, false, scene());
  assert.equal(single[0]!.ends, undefined);
  assert.equal(single[1]!.ends, 'end');
});

test('a click is a dot where it landed', () => {
  const drawings = projectedDrawings({ type: 'pen', points: [{ x: 30, y: 50 }], color: '#fff', width: 4 }, false, scene());
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0]!.points.length, 1);
  assert.ok(Math.abs(readDrawExtra(drawings[0])!.heights[0]! - 50) < 1e-9);
});

test("a stroke onto a wall's top lies flat there at its height, kept as a top in the record", () => {
  const board: ProjectorBoard = {
    drawHit: (x, y) => (x >= 200 ? { at: { x, y: y - 100, h: 80 }, floor: true, normal: null, top: true } : { at: { x, y: y - 100, h: 0 }, floor: true, normal: null }),
    zoomAt: () => 1,
    groundAt: () => 0,
  };
  const drawings = projectedDrawings({ type: 'pen', points: [{ x: 100, y: 150 }, { x: 300, y: 150 }], color: '#fff', width: 4 }, false, board);
  assert.equal(drawings.length, 2);
  assert.equal(drawings[0]!.tabletop, undefined);
  const extra = readDrawExtra(drawings[1]);
  assert.ok(extra?.top === true && extra.heights.every((h) => h === 80), JSON.stringify(drawings[1]));
});

test("paint on a door's leaf is kept where the leaf stands shut, naming the door", () => {
  // The leaf stands open 10 to the right of where it stands shut.
  const base = scene();
  const board: ProjectorBoard = {
    ...base,
    drawHit: (x, y) => { const hit = base.drawHit(x, y); return hit && !hit.floor ? { ...hit, door: 'door-1' } : hit; },
    doorShut: (_door, at) => ({ x: at.x - 10, y: at.y, h: at.h }),
  };
  const drawings = projectedDrawings({ type: 'pen', points: [{ x: 50, y: 80 }, { x: 70, y: 60 }], color: '#fff', width: 4 }, false, board);
  assert.equal(drawings.length, 1);
  const extra = readDrawExtra(drawings[0]);
  assert.equal(extra?.door, 'door-1');
  assert.ok(Math.abs(drawings[0]!.points[0]!.x - 40) < 0.01 && Math.abs(drawings[0]!.points.at(-1)!.x - 60) < 0.01, JSON.stringify(drawings[0]!.points));
  assert.ok(Math.abs(extra!.heights[0]! - 20) < 0.01 && Math.abs(extra!.heights.at(-1)! - 40) < 0.01);
});
