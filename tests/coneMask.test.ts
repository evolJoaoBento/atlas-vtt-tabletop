import test from 'node:test';
import assert from 'node:assert/strict';
import { coneFade } from '../src/atlasPort/app/lighting/lightingConstants';
import { coneMask, coneRegions, MAX_CONE_REGIONS, ringAround, type ConeMask } from '../src/board/coneMask';
import { coneTexels } from '../src/board/coneFadeLayer';
import { coneSightOf, type ConeRegion } from '../src/board/coneShade';

const ANGLE = 1.2;
const cells = { cellSize: 8, cols: 50, rows: 50 };
const wedge = (ox: number, oy: number, facing: number, extra: Partial<ConeRegion> = {}): ConeRegion => {
  const polygon = [{ x: ox, y: oy }];
  for (let i = 0; i <= 24; i++) { const a = facing - ANGLE / 2 + (ANGLE * i) / 24; polygon.push({ x: ox + 160 * Math.cos(a), y: oy + 160 * Math.sin(a) }); }
  return { origin: { x: ox, y: oy }, radius: 160, polygon, cone: { facing, angle: ANGLE, apex: 12 }, ...extra };
};
const round = (ox: number, oy: number): ConeRegion => ({ origin: { x: ox, y: oy }, radius: 99999, polygon: [{ x: -1e4, y: -1e4 }, { x: 1e4, y: -1e4 }, { x: 1e4, y: 1e4 }, { x: -1e4, y: 1e4 }] });
const shownIn = (regions: ConeRegion[]) => {
  const shown = new Uint8Array(cells.cols * cells.rows);
  for (let row = 0; row < cells.rows; row++) for (let col = 0; col < cells.cols; col++) {
    const x = (col + 0.5) * 8, y = (row + 0.5) * 8;
    const d = (r: ConeRegion) => Math.hypot(x - r.origin.x, y - r.origin.y);
    shown[row * cells.cols + col] = regions.some((r) => d(r) <= r.radius && (!r.cone || d(r) <= r.cone.apex || Math.abs(Math.atan2(y - r.origin.y, x - r.origin.x) - r.cone.facing) < r.cone.angle / 2)) ? 1 : 0;
  }
  return shown;
};
const bitsAt = (mask: ConeMask, x: number, y: number) => { const i = Math.floor(y / 8) * mask.cols + Math.floor(x / 8); return mask.bits[i * 2]! | (mask.bits[i * 2 + 1]! << 8); };
const maskOf = (regions: ConeRegion[]) => coneMask({ regions }, cells, shownIn(regions)) as ConeMask;

test('no cone region: no picture', () => {
  assert.equal(coneMask({ regions: [round(100, 100)] }, cells, shownIn([round(100, 100)])), null);
  assert.deepEqual(coneRegions({ regions: [round(100, 100), wedge(100, 100, 0)] }).length, 1);
});

test('a cell marks only along the cone\'s sides: the clear middle, the apex and the cells outside stay unmarked', () => {
  const region = wedge(100, 200, 0);
  const mask = maskOf([region]);
  assert.ok(mask && mask !== null);
  const sideCell = (offset: number) => { const a = ANGLE / 2 - offset; return bitsAt(mask, 100 + 100 * Math.cos(-a), 200 + 100 * Math.sin(-a)); };
  assert.equal(sideCell(0.01), 1, 'a cell on the side is marked');
  assert.equal(sideCell(coneFade(ANGLE) * 0.5), 1, 'one inside the fade is marked');
  assert.equal(bitsAt(mask, 200, 200), 0, 'the middle is whole: unmarked');
  const roomy = maskOf([wedge(100, 204, 0, { cone: { facing: 0, angle: ANGLE, apex: 24 } })]);
  assert.equal(bitsAt(roomy, 108, 204), 0, 'the viewer own space is whole: unmarked');
  assert.equal(bitsAt(mask, 100, 380), 0, 'a cell outside the cone is not marked (it is hidden)');
});

test('only shown cells are ever marked: a hidden cell inside the polygon, a cell shown by the memory (no region)', () => {
  const region = wedge(100, 200, 0);
  const shown = shownIn([region]);
  const all = coneMask({ regions: [region] }, cells, shown) as ConeMask;
  const target = all.bits.findIndex((b) => b !== 0) >> 1;
  shown[target] = 0;
  const less = coneMask({ regions: [region] }, cells, shown) as ConeMask;
  assert.equal(less.bits[target * 2], 0);
  // A cell shown with no region holding it (memory, a level below) is never marked.
  const far = new Uint8Array(cells.cols * cells.rows).fill(1);
  const m = coneMask({ regions: [region] }, cells, far) as ConeMask;
  assert.equal(bitsAt(m, 380, 380), 0);
  assert.equal(bitsAt(m, 100, 380), 0);
});

test('a sense seeing all round that holds a cell leaves it whole; one that does not leaves the fade', () => {
  const region = wedge(100, 200, 0);
  const a = ANGLE / 2 - 0.01;
  const side: [number, number] = [100 + 100 * Math.cos(-a), 200 + 100 * Math.sin(-a)];
  assert.equal(bitsAt(maskOf([region]), ...side), 1);
  const near = round(100, 200);
  near.radius = 60;
  assert.equal(bitsAt(maskOf([region, near]), ...side), 1, 'out of its reach: still faded');
  near.radius = 160;
  assert.equal(coneMask({ regions: [region, near] }, cells, shownIn([region, near])), null, 'a sense seeing all round over the whole cone lifts every fade');
});

test('two cones: a cell holds each one\'s bit, and the regions are in order', () => {
  const a = wedge(100, 200, 0);
  const b = wedge(100, 200, 0.5);
  const mask = maskOf([a, b]);
  assert.equal(mask.regions.length, 2);
  const x = 100 + 100 * Math.cos(ANGLE / 2 - 0.01 + 0.0), y = 200 + 100 * Math.sin(ANGLE / 2 - 0.01);
  // Near cone a's lower side (inside b's middle, whole): b holds the cell whole, so it is lifted.
  assert.equal(bitsAt(mask, x, y), 0);
  const top = bitsAt(mask, 100 + 100 * Math.cos(-ANGLE / 2 + 0.01), 200 + 100 * Math.sin(-ANGLE / 2 + 0.01));
  assert.equal(top, 1, 'a\'s upper side lies outside b: only a holds it');
});

test('more cone regions than the shader takes: the cells fall back', () => {
  const many = Array.from({ length: MAX_CONE_REGIONS + 1 }, (_, i) => wedge(100 + i, 200, 0));
  assert.equal(coneMask({ regions: many }, cells, shownIn(many)), 'many');
  const ok = many.slice(0, MAX_CONE_REGIONS);
  assert.ok(typeof coneMask({ regions: ok }, cells, shownIn(ok)) === 'object');
});

test('a sight whose cone regions came from Atlas reads into a picture', () => {
  const sight = coneSightOf({ all: false, regions: [{ tokenId: 'a', sense: { reveals: 'all', lineOfSight: true, precise: true }, origin: { x: 100, y: 200 }, radius: 160, polygon: wedge(100, 200, 0).polygon, clippedBy: { facing: 0, angle: ANGLE, apex: 12 } }] })!;
  assert.ok(coneMask(sight, cells, shownIn(sight.regions)) !== null);
});

test('the ring of cells just outside a marked cell that memory shows (no region holds them) takes its marks; farther ones do not', () => {
  const region = wedge(100, 200, 0);
  const everywhere = new Uint8Array(cells.cols * cells.rows).fill(1);
  const mask = coneMask({ regions: [region] }, cells, everywhere) as ConeMask;
  // How far outside the cone's side (a side line, in px) the centre of a cell lies; negative inside.
  const outside = (index: number) => {
    const x = ((index % cells.cols) + 0.5) * 8 - 100, y = (Math.floor(index / cells.cols) + 0.5) * 8 - 200;
    return Math.hypot(x, y) * Math.sin(Math.abs(Math.atan2(y, x)) - ANGLE / 2);
  };
  const cellsMarked = Array.from({ length: cells.cols * cells.rows }, (_, i) => i).filter((i) => (mask.bits[i * 2]! | mask.bits[i * 2 + 1]!) !== 0);
  const out = cellsMarked.filter((i) => Math.abs(Math.atan2(((Math.floor(i / cells.cols) + 0.5) * 8) - 200, ((i % cells.cols) + 0.5) * 8 - 100)) > ANGLE / 2);
  assert.ok(out.length > 5, 'cells outside the cone are marked (the ring)');
  assert.ok(out.every((i) => outside(i) < 8 * 1.5), 'and none farther than a cell and a half out');
  // A hidden cell is never marked, ring or not.
  const only = shownIn([region]);
  const hiddenRing = coneMask({ regions: [region] }, cells, only) as ConeMask;
  for (let i = 0; i < only.length; i++) if (only[i] === 0) assert.equal(hiddenRing.bits[i * 2]! | hiddenRing.bits[i * 2 + 1]!, 0);
});

test('ringAround: hidden cells within the reach (a square) of a marked one, never a shown cell, whatever the reach', () => {
  const cols = 12, rows = 9;
  const marked = new Uint8Array(cols * rows);
  const shown = new Uint8Array(cols * rows);
  marked[4 * cols + 5] = 1;
  shown[4 * cols + 5] = 1;
  shown[4 * cols + 6] = 1;
  for (const reach of [0, 1, 2, 3]) {
    const ring = ringAround(marked, shown, cols, rows, reach);
    for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
      const near = reach > 0 && Math.abs(col - 5) <= reach && Math.abs(row - 4) <= reach;
      assert.equal(ring[row * cols + col], near && shown[row * cols + col] !== 1 ? 1 : 0, `reach ${reach} at ${col},${row}`);
    }
  }
});

test('ringAround: a reach past the grid and a marked cell at the corner stay inside the grid', () => {
  const marked = new Uint8Array(6 * 5);
  marked[0] = 1;
  const ring = ringAround(marked, new Uint8Array(30), 6, 5, 50);
  assert.equal(ring.filter((v) => v === 1).length, 30);
  assert.equal(ringAround(new Uint8Array(30), new Uint8Array(30), 6, 5, 3).some((v) => v === 1), false);
});

test('the mask rings the hidden cells beside the sides, with the shown picture, and no ring where none is asked', () => {
  const region = wedge(100, 200, 0);
  const shown = shownIn([region]);
  const none = coneMask({ regions: [region] }, cells, shown) as ConeMask;
  assert.equal(none.ring.some((v) => v === 1), false);
  const mask = coneMask({ regions: [region] }, cells, shown, 3) as ConeMask;
  assert.equal(mask.shown, shown);
  let rung = 0;
  for (let i = 0; i < mask.ring.length; i++) if (mask.ring[i]) { rung++; assert.equal(shown[i], 0, 'a ring cell is hidden'); assert.equal(mask.bits[i * 2]! | mask.bits[i * 2 + 1]!, 0, 'and not marked'); }
  assert.ok(rung > 20);
  // Just outside the side, a cell is in the ring; far from the cone it is not.
  const a = ANGLE / 2 + 0.04;
  const outside = Math.floor((200 + 100 * Math.sin(-a)) / 8) * mask.cols + Math.floor((100 + 100 * Math.cos(-a)) / 8);
  assert.equal(mask.ring[outside], 1);
  assert.equal(mask.ring[48 * mask.cols + 49], 0);
});

test('the texture bytes: bits low and high, 255 on a ring cell, 255 on a shown one', () => {
  const mask = { cols: 2, rows: 1, size: 8, bits: new Uint8Array([5, 1, 0, 0]), regions: [], shown: new Uint8Array([1, 0]), ring: new Uint8Array([0, 1]) } as ConeMask;
  assert.deepEqual([...coneTexels(mask)], [5, 1, 0, 255, 0, 0, 255, 0]);
});
