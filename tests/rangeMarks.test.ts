import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rangeOutline } from '../src/atlasPort/app/measure/rangeOutline';
import { rangeRings, rangesOffered } from '../src/atlasPort/app/measure/rangeRings';
import { NO_MOVEMENT_RULES } from '../src/atlasPort/app/measure/movementRules';
import { drawnRings, FIRST_LABEL, LABEL_STEP, outlineLoops, ringLabelPoint } from '../src/board/rangeMarks';
import { labelHeightPx, layoutRingLabels, MAX_LABEL_STEPS, RING_LABEL_SCALE } from '../src/board/rangeLabels';
import { dashLayout, lineGeometry, MAX_DASHES } from '../src/board/screenLine';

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

test("the check's dashes are 5 pixels with 7 between them on screen, their count from the line's length on screen, half a gap at each end (Atlas)", () => {
  const layout = dashLayout(240);
  assert.equal(layout.count, 20);
  assert.ok(Math.abs(layout.step - 12) < 1e-9 && Math.abs(layout.on - 5) < 1e-9 && Math.abs(layout.lead - 3.5) < 1e-9);
  const longer = dashLayout(250);
  assert.equal(longer.count, 21);
  assert.ok(Math.abs(longer.on / (longer.step - longer.on) - 5 / 7) < 1e-9, 'the proportion holds');
  assert.equal(dashLayout(3).count, 1, 'a short line has one dash');
  assert.equal(dashLayout(100000).count, MAX_DASHES, 'a very long line takes longer dashes, not more');
});

test("a ring's line is one strip per loop: two vertices a point, closed loops return to their first point, an open line caps its two ends", () => {
  const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  const closed = lineGeometry([{ points: square, closed: true }]);
  assert.equal(closed.getAttribute('position').count, 10);
  assert.equal(closed.getIndex()!.count, 4 * 6);
  const info = closed.getAttribute('info');
  assert.ok(Array.from({ length: 10 }, (_, i) => info.getY(i)).every((cap) => cap === 0), 'a closed loop has no ends');
  const [x, z] = [closed.getAttribute('position').getX(8), closed.getAttribute('position').getZ(8)];
  assert.deepEqual([x, z], [0, 0], 'it comes back to where it began');
  const open = lineGeometry([{ points: [{ x: 0, y: 0 }, { x: 5, y: 0 }], closed: false }]);
  const caps = Array.from({ length: 4 }, (_, i) => open.getAttribute('info').getY(i));
  assert.deepEqual(caps, [-1, -1, 1, 1]);
  assert.equal(open.getIndex()!.count, 6);
  assert.equal(lineGeometry([{ points: [{ x: 1, y: 1 }], closed: false }]).getAttribute('position').count, 0, 'a point is no line');
});

test("Atlas's label is a selected nameplate's size on screen (14 UI units at 2.25 pixels each), larger only past the size a token's UI rests at", () => {
  // 70 px grid: a token's UI rests at 1 world unit per UI unit, so it grows once zoom passes 2.25.
  assert.ok(Math.abs(labelHeightPx(70, 0.3, 1) - 31.5) < 1e-9);
  assert.ok(Math.abs(labelHeightPx(70, 1, 1) - 31.5) < 1e-9);
  assert.ok(Math.abs(labelHeightPx(70, 1, RING_LABEL_SCALE) - 25.2) < 1e-9, 'a ring label is 0.8 of it');
  assert.ok(Math.abs(labelHeightPx(70, 4, 1) - 56) < 1e-9, 'zoomed in far, the label grows with the map');
  assert.ok(labelHeightPx(140, 1, 1) >= 31.5, 'a larger grid never gives a smaller label');
});

test("a ring's label stays at its own angle where the labels of the rings inside it are clear, and goes a step further round where one is covered", () => {
  const [a, b] = drawnRings({ x: 0, y: 0 }, rangeRings(bands, NO_MOVEMENT_RULES, null), loose, 'equidistant');
  // The rings far apart on screen: each at its own angle.
  const apart = layoutRingLabels([{ outline: a!.outline, width: 60, height: 25 }, { outline: b!.outline, width: 60, height: 25 }], (p) => ({ x: p.x, y: p.y }));
  assert.deepEqual(apart[0], ringLabelPoint(a!.outline, 0));
  assert.deepEqual(apart[1], ringLabelPoint(b!.outline, 1));
  // Zoomed out so far that the rings are a few pixels apart: the outer label cannot stand at its own angle clear of the inner one.
  const squeezed = layoutRingLabels([{ outline: a!.outline, width: 60, height: 25 }, { outline: b!.outline, width: 60, height: 25 }], (p) => ({ x: p.x / 40, y: p.y / 40 }));
  assert.deepEqual(squeezed[0], ringLabelPoint(a!.outline, 0), 'the first label never moves');
  assert.notDeepEqual(squeezed[1], ringLabelPoint(b!.outline, 1), 'the second is moved clear');
  const angle = Math.atan2(squeezed[1]!.y, squeezed[1]!.x);
  const turned = (((angle - (FIRST_LABEL + LABEL_STEP)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const steps = turned / LABEL_STEP;
  assert.ok(steps > 0.99 && Math.abs(steps - Math.round(steps)) < 1e-9, 'by whole steps of the angle: ' + steps);
  // However crowded, it goes at most MAX_LABEL_STEPS further and stops there.
  const crowded = layoutRingLabels([{ outline: a!.outline, width: 6000, height: 2500 }, { outline: b!.outline, width: 6000, height: 2500 }], (p) => ({ x: p.x, y: p.y }));
  const last = Math.atan2(crowded[1]!.y, crowded[1]!.x);
  const wanted = FIRST_LABEL + LABEL_STEP + MAX_LABEL_STEPS * LABEL_STEP;
  assert.ok(Math.abs(Math.atan2(Math.sin(last - wanted), Math.cos(last - wanted))) < 1e-9, 'it gives up after twelve steps');
  assert.deepEqual(layoutRingLabels([{ outline: a!.outline, width: 60, height: 25 }, { outline: b!.outline, width: 60, height: 25 }], () => null)[1], ringLabelPoint(b!.outline, 1), 'a label that cannot be seen covers nothing');
});
