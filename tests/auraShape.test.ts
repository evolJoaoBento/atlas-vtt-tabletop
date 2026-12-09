import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AuraShapes, type AuraSetting } from '../src/board/auraShape';
import { marksOfMeasures, readMeasures } from '../src/board/boardMeasures';
import { markShape } from '../src/board/areaVolume';
import { handleSpots } from '../src/board/measureEdit';
import { inRings, templateArea, templateHit, type TemplateMark } from '../src/board/playerTools';
import type { BoardWall } from '../src/board/walls';

const CELL = 70;
const square = { type: 'square', size: CELL, offsetX: 0, offsetY: 0, snapToGrid: true } as const;
const setting = (over: { x?: number; y?: number; size?: number; grid?: Partial<AuraSetting['grid']>; rule?: string } = {}): AuraSetting => ({
  tokens: new Map([['t1', { x: over.x ?? 315, y: over.y ?? 315, size: over.size ?? 1 }]]),
  grid: { ...square, ...over.grid } as AuraSetting['grid'],
  rules: { unitDistance: 5, diagonalRule: (over.rule ?? 'equidistant') as never },
});
/** An aura of `units` game units (5 to the cell), as Atlas keeps one: two points on a circle round its token, written when it was last edited. */
const aura = (units: number, over: Record<string, unknown> = {}) => ({ id: 'a', kind: 'measure', shape: 'circle', points: [{ x: 315, y: 315 }, { x: 315 + CELL * (0.5 + units / 5), y: 315 }], follows: 't1', aura: units, ...over });
const markOf = (record: unknown, set: AuraSetting, shapes = new AuraShapes()) => shapes.mark('a', record, set)!;
const mark = (record: unknown, set: AuraSetting): TemplateMark => ({ id: 'a', owner: 'gm', shape: 'circle', color: '#fff', kind: 'area', ...markOf(record, set) });

function distanceToRings(rings: ReadonlyArray<ReadonlyArray<{ x: number; y: number }>>, p: { x: number; y: number }): number {
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const run = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = run === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / run));
      best = Math.min(best, Math.hypot(p.x - (a.x + t * (b.x - a.x)), p.y - (a.y + t * (b.y - a.y))));
    }
  }
  return best;
}

test('on a square grid an aura is its token\'s cells grown by its reach: a stepped square under equidistant diagonals, not the circle', () => {
  // 10 units = 2 cells around the token's cell (4, 4): cells 2..6, so x and y from 140 to 490.
  const area = templateArea(mark(aura(10), setting()), Math.PI / 2)!;
  const xs = area.rings.flat().map((p) => p.x);
  assert.deepEqual([Math.min(...xs), Math.max(...xs)], [140, 490]);
  // The corner cell (2, 2) is in the stepped square and out of the circle through the aura's two points (radius 175 about the middle).
  const corner = { x: 150, y: 150 };
  assert.equal(area.contains(corner), true);
  assert.ok(Math.hypot(corner.x - 315, corner.y - 315) > 175);
  assert.equal(area.contains({ x: 130, y: 315 }), false, 'a cell past the reach');
  assert.equal(inRings(area.rings as never, { x: 315, y: 315 }), true);
});

test('under euclidean diagonals the corner steps in: the stepped circle', () => {
  const area = templateArea(mark(aura(10), setting({ rule: 'euclidean' })), Math.PI / 2)!;
  assert.equal(area.contains({ x: 150, y: 150 }), false);
  assert.equal(area.contains({ x: 315, y: 150 }), true);
});

test('on a hex grid an aura is the ring of hexes round its token', () => {
  const hex = setting({ grid: { type: 'hex-vertical' }, x: 315, y: 315 });
  const one = markOf(aura(5), hex);
  // The token's hex and the six round it: a seven-hex flower of 18 corners.
  assert.equal(one.outline.rings.length, 1);
  assert.equal(one.outline.rings[0]!.length, 18);
  const wider = markOf(aura(10), hex);
  assert.ok(wider.outline.reach > one.outline.reach);
});

test('where tokens stand anywhere an aura is the circle that far from the token\'s edge', () => {
  const free = setting({ grid: { snapToGrid: false }, x: 300, y: 310, size: 2 });
  const placed = markOf(aura(10), free);
  const area = templateArea({ shape: 'circle', start: placed.start, end: placed.end, outline: placed.outline }, Math.PI / 2)!;
  // A size 2 token covers 3 cells across (Atlas's tokenDiameterInCells): radius 105, plus 2 cells.
  assert.ok(Math.abs(placed.outline.reach - (105 + 140)) < 1);
  assert.deepEqual([placed.start.x, placed.start.y], [300, 310]);
  assert.equal(area.contains({ x: 300 + 240, y: 310 }), true);
  assert.equal(area.contains({ x: 300 + 250, y: 310 }), false);
});

test('a token that grows or moves a cell takes its aura\'s shape with it; one that moves within its cell leaves the shape as it was', () => {
  const shapes = new AuraShapes();
  const first = shapes.mark('a', aura(10), setting())!;
  const nudged = shapes.mark('a', aura(10), setting({ x: 330, y: 300 }))!;
  assert.equal(nudged.outline, first.outline, 'the same shape for the same cells');
  assert.deepEqual([nudged.start.x, nudged.start.y], [330, 300]);
  const moved = shapes.mark('a', aura(10), setting({ x: 385, y: 315 }))!;
  assert.notEqual(moved.outline, first.outline);
  assert.deepEqual([Math.min(...moved.outline.rings.flat().map((p) => p.x)), Math.max(...moved.outline.rings.flat().map((p) => p.x))], [210, 560]);
  // Size 3 covers five cells across: the aura is five cells wider each way than the points it holds say.
  const grown = shapes.mark('a', aura(10), setting({ size: 3 }))!;
  assert.ok(grown.outline.reach > first.outline.reach);
  const widths = grown.outline.rings.flat().map((p) => p.x);
  assert.equal(Math.max(...widths) - Math.min(...widths), (5 + 4) * CELL);
});

test('an aura\'s far handle stands on its outline, the way its points lie', () => {
  for (const set of [setting(), setting({ rule: 'euclidean' }), setting({ grid: { type: 'hex-horizontal' } }), setting({ grid: { snapToGrid: false } })]) {
    const placed = markOf(aura(10), set);
    assert.ok(distanceToRings(placed.outline.rings, placed.end) < 1e-6, 'on the outline');
    assert.ok(placed.end.x > placed.start.x, 'to the token\'s right, as the points lie');
  }
});

test('marksOfMeasures draws an aura as its outline round its token; none where its token is not here, and the circle without an aura look', () => {
  const measures = readMeasures({ a: aura(10) });
  const shapes = new AuraShapes();
  const set = setting();
  const [drawn] = marksOfMeasures(measures, { cell: CELL, accent: '#7c5cff', aura: (id, record) => shapes.mark(id, record, set) });
  assert.equal(drawn!.shape, 'circle');
  assert.deepEqual([drawn!.start.x, drawn!.start.y], [315, 315]);
  assert.ok(drawn!.outline!.rings[0]!.length >= 4);
  const gone = marksOfMeasures(measures, { cell: CELL, accent: '#7c5cff', aura: (id, record) => shapes.mark(id, record, { ...set, tokens: new Map() }) });
  assert.equal(gone.length, 0, 'no token, no aura');
  const plain = marksOfMeasures(measures, { cell: CELL, accent: '#7c5cff', tokenAt: () => ({ x: 315, y: 315 }) });
  assert.equal(plain[0]!.outline, undefined, 'without an aura look it is the circle its points hold');
});

test('an aura\'s far handle is taken from where its outline puts it', () => {
  const measures = readMeasures({ a: aura(10) });
  const spots = handleSpots(measures, [{ id: 't1', x: 315, y: 315, size: 1 }], CELL, new Map([['a', { x: 490, y: 315 }]]));
  assert.deepEqual(spots.get('a')!.end, { x: 490, y: 315 });
  assert.equal(spots.get('a')!.drags, false);
  assert.notDeepEqual(handleSpots(measures, [{ id: 't1', x: 315, y: 315, size: 1 }], CELL, new Map([['a', { x: 400, y: 315 }]])).get('a')!.end, { x: 490, y: 315 });
});

test('walls cut an aura\'s shape, with no slack, and a tap on it lands in the shape', () => {
  const wall: BoardWall = { id: 'w', type: 'solid', p1: { x: 420, y: 0 }, p2: { x: 420, y: 700 }, direction: null, closed: true, locked: false, blocks: null, limited: false, chain: null } as BoardWall;
  const aMark = mark(aura(10), setting());
  const shape = markShape(aMark, Math.PI / 2, [wall], { cell: CELL })!;
  assert.ok(shape.cut, 'cut by the wall');
  const xs = shape.cut!.rings.flat().map((p) => p.x);
  assert.ok(Math.max(...xs) <= 420 + 1e-6, 'nothing past the wall');
  assert.ok(Math.min(...xs) >= 140 - 1e-6);
  assert.equal(templateHit(aMark, { x: 150, y: 150 }, 0, Math.PI / 2), true);
  assert.equal(templateHit(aMark, { x: 100, y: 100 }, 0, Math.PI / 2), false);
});
