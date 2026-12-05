import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rangeOutline } from '../src/atlasPort/app/measure/rangeOutline';
import { rangeRings, rangesOffered } from '../src/atlasPort/app/measure/rangeRings';
import { NO_MOVEMENT_RULES } from '../src/atlasPort/app/measure/movementRules';
import { checkDashes, drawnRings, FIRST_LABEL, LABEL_STEP, outlineLoops, ringLabelPoint } from '../src/board/rangeMarks';

const CELL = 70;
const steps = { steps: [{ name: 'Move', multiple: 1, color: '#08b94e' }, { name: 'Dash', multiple: 2, color: '#e0ac00' }], countPerTurn: false };
const metric = { mode: 'metric', unitType: 'feet', unitDistance: 5, rangeBands: [], diagonalRule: 'equidistant' } as never;
const bands = { mode: 'abstract', unitType: 'feet', unitDistance: 5, rangeBands: [{ name: 'Close', maxSquares: 2 }, { name: 'Far', maxSquares: 6 }, { name: 'Distant', maxSquares: 99 }], diagonalRule: 'equidistant' } as never;
const loose = { type: 'square', size: CELL, offsetX: 0, offsetY: 0, snapToGrid: false } as never;
const snapped = { type: 'square', size: CELL, offsetX: 0, offsetY: 0, snapToGrid: true } as never;

test('Ranges is offered where the map has bands that end somewhere, or movement steps where it measures distances', () => {
  assert.equal(rangesOffered(metric, NO_MOVEMENT_RULES), false);
  assert.equal(rangesOffered(metric, steps), true);
  assert.equal(rangesOffered(bands, NO_MOVEMENT_RULES), true);
  assert.equal(rangesOffered({ ...(bands as object), rangeBands: [{ name: 'Only', maxSquares: 5 }] } as never, steps), false);
});

test('a token of 30 feet speed has a ring per step: Move at 6 squares, Dash at 12, each named with how far it reaches', () => {
  const rings = rangeRings(metric, steps, 30);
  assert.deepEqual(rings.map((ring) => [ring.name, ring.label, Math.round(ring.reach), ring.color]), [['Move', 'Move · 30ft', 6, '#08b94e'], ['Dash', 'Dash · 60ft', 12, '#e0ac00']]);
  assert.deepEqual(rangeRings(metric, steps, null), [], 'a place has no steps');
});

test('bands: a ring per band that ends somewhere, half a cell past its threshold, in the accent', () => {
  const rings = rangeRings(bands, NO_MOVEMENT_RULES, null);
  assert.deepEqual(rings.map((ring) => [ring.label, Math.round((ring.reach - 0.5) * 100) / 100, ring.color]), [['Close', 2, null], ['Far', 6, null]]);
});

test('Snap off: a ring around a token is a circle of its space plus the reach in world units; around a place, the reach alone', () => {
  const [move, dash] = drawnRings({ x: 700, y: 700, size: 1 }, rangeRings(metric, steps, 30), loose, 'equidistant');
  assert.equal(move!.outline.kind, 'circle');
  assert.ok(Math.abs((move!.outline as { radius: number }).radius - (CELL / 2 + 6 * CELL)) < 0.01, JSON.stringify(move!.outline));
  assert.ok(Math.abs((dash!.outline as { radius: number }).radius - (CELL / 2 + 12 * CELL)) < 0.01);
  const [place] = drawnRings({ x: 700, y: 700 }, rangeRings(bands, NO_MOVEMENT_RULES, null), loose, 'equidistant');
  assert.ok(Math.abs((place!.outline as { radius: number }).radius - 2.5 * CELL) < 0.01, 'two squares and half a cell: a band reaches half a cell past its threshold');
});

test('the polygon of a round ring lies at its radius from its centre', () => {
  const [ring] = drawnRings({ x: 300, y: 400, size: 1 }, rangeRings(metric, steps, 30).slice(0, 1), loose, 'equidistant');
  const loops = outlineLoops(ring!.outline);
  assert.equal(loops.length, 1);
  for (const point of loops[0]!) assert.ok(Math.abs(Math.hypot(point.x - 300, point.y - 400) - 6.5 * CELL) < 0.01);
});

test('Snap on: a ring around a one-cell token on a square grid is the square of the cells in reach: 6 cells each way, the token\'s own between', () => {
  const [ring] = drawnRings({ x: 175, y: 175, size: 1 }, rangeRings(metric, steps, 30).slice(0, 1), snapped, 'equidistant');
  assert.equal(ring!.outline.kind, 'cells');
  const xs = outlineLoops(ring!.outline).flat().map((point) => point.x);
  const ys = outlineLoops(ring!.outline).flat().map((point) => point.y);
  // The token stands on the cell 2 (175 / 70 = 2.5); its reach is 6 cells every way: 2 - 6 .. 2 + 6 + 1 cells.
  assert.equal(Math.min(...xs), (2 - 6) * CELL);
  assert.equal(Math.max(...xs), (2 + 7) * CELL);
  assert.equal(Math.min(...ys), (2 - 6) * CELL);
  assert.equal(Math.max(...ys), (2 + 7) * CELL);
});

test('a ring without reach has no outline and is not drawn', () => {
  assert.equal(rangeOutline({ x: 0, y: 0 }, 0, loose, 'equidistant'), null);
  assert.deepEqual(drawnRings({ x: 0, y: 0 }, [{ name: 'x', label: 'x', reach: 0, color: null }], loose, 'equidistant'), []);
});

test('each ring names itself a step further round than the one inside it, from up and to the right', () => {
  const [a, b] = drawnRings({ x: 0, y: 0 }, rangeRings(bands, NO_MOVEMENT_RULES, null), loose, 'equidistant');
  const first = ringLabelPoint(a!.outline, 0);
  const second = ringLabelPoint(b!.outline, 1);
  assert.ok(Math.abs(Math.atan2(first.y, first.x) - FIRST_LABEL) < 1e-9);
  assert.ok(Math.abs(Math.atan2(second.y, second.x) - (FIRST_LABEL + LABEL_STEP)) < 1e-9);
});

test('the check\'s line is dashes of one length with half a gap at each end, along the line', () => {
  const dashes = checkDashes({ x: 0, y: 0 }, { x: 700, y: 0 }, CELL);
  assert.equal(dashes.length % 4, 0);
  const count = dashes.length / 4;
  assert.equal(count, Math.round(700 / (CELL * 0.3)));
  const lengths = Array.from({ length: count }, (_, i) => dashes[i * 4 + 2]! - dashes[i * 4]!);
  assert.ok(lengths.every((length) => Math.abs(length - lengths[0]!) < 1e-9));
  assert.ok(dashes[0]! > 0 && dashes[dashes.length - 2]! < 700);
  assert.ok(Math.abs(dashes[0]! - (700 - dashes[dashes.length - 2]!)) < 1e-9, 'symmetrical');
  assert.deepEqual(checkDashes({ x: 5, y: 5 }, { x: 5, y: 5 }, CELL), []);
});
