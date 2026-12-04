import test from 'node:test';
import assert from 'node:assert/strict';
import { coneFade } from '../src/atlasPort/app/lighting/lightingConstants';
import { coneShade, coneShare, coneSightOf, type ConeRegion } from '../src/board/coneShade';

const eyes = { reveals: 'all', lineOfSight: true, precise: true };
const ANGLE = 1.2;
/** A token at (200, 200) looking right (facing 0) with a cone of `ANGLE`, its polygon the wedge out to 160. */
function wedge(extra: Record<string, unknown> = {}) {
  const polygon = [{ x: 200, y: 200 }];
  for (let i = 0; i <= 24; i++) { const a = -ANGLE / 2 + (ANGLE * i) / 24; polygon.push({ x: 200 + 160 * Math.cos(a), y: 200 + 160 * Math.sin(a) }); }
  return { tokenId: 'a', sense: eyes, origin: { x: 200, y: 200 }, radius: 160, polygon, apex: 12, clippedBy: { facing: 0, angle: ANGLE, apex: 12 }, ...extra };
}
const cells = { cellSize: 10, cols: 40, rows: 40 };
const shownWhere = (fn: (x: number, y: number) => boolean) => {
  const shown = new Uint8Array(cells.cols * cells.rows);
  for (let row = 0; row < cells.rows; row++) for (let col = 0; col < cells.cols; col++) shown[row * cells.cols + col] = fn((col + 0.5) * 10, (row + 0.5) * 10) ? 1 : 0;
  return shown;
};
const inWedge = (x: number, y: number) => Math.hypot(x - 200, y - 200) <= 160 && (Math.hypot(x - 200, y - 200) <= 12 || Math.abs(Math.atan2(y - 200, x - 200)) < ANGLE / 2);
const at = (x: number, y: number) => Math.floor(y / 10) * cells.cols + Math.floor(x / 10);

test('no cone in the sight, nothing is read: null', () => {
  assert.equal(coneSightOf({ all: false, regions: [wedge({ clippedBy: undefined })] }), null);
  assert.equal(coneSightOf({ all: true, regions: [wedge()] }), null);
  assert.equal(coneSightOf(null), null);
  assert.equal(coneSightOf({ all: false, regions: 3 }), null);
});

test('only senses that show the map count, and a point of view keeps its token\'s regions', () => {
  const other = wedge({ tokenId: 'b', sense: { ...eyes, precise: false } });
  assert.equal(coneSightOf({ all: false, regions: [other] }), null);
  const both = coneSightOf({ all: false, regions: [wedge(), wedge({ tokenId: 'b' })] })!;
  assert.equal(both.regions.length, 2);
  assert.equal(coneSightOf({ all: false, regions: [wedge(), wedge({ tokenId: 'b' })] }, 'b')!.regions.map((r) => r.tokenId).join(), 'b');
  assert.equal(coneSightOf({ all: false, regions: [wedge()] }, 'zzz'), null);
});

test('a cone fades inside its side over coneFade: nothing on the side, whole beyond it, the apex whole', () => {
  const region = coneSightOf({ all: false, regions: [wedge()] })!.regions[0]!;
  const fade = coneFade(ANGLE);
  const onSide = (inside: number) => { const a = ANGLE / 2 - inside; return coneShare(region, 200 + 100 * Math.cos(a), 200 + 100 * Math.sin(a)); };
  assert.ok(onSide(0) < 1e-6);
  assert.equal(onSide(fade * 1.01), 1);
  assert.ok(onSide(fade / 2) > 0.05 && onSide(fade / 2) < 0.95);
  assert.equal(coneShare(region, 205, 203), 1);
  assert.equal(coneShare(region, 300, 200), 1);
  // A region with no cone shows all.
  const round: ConeRegion = { origin: { x: 0, y: 0 }, radius: 10, polygon: [] };
  assert.equal(coneShare(round, 5, 5), 1);
});

test('shown cells near the cone\'s sides darken, the middle and the apex do not, hidden cells are never touched', () => {
  const sight = coneSightOf({ all: false, regions: [wedge()] })!;
  const shown = shownWhere(inWedge);
  const shade = coneShade(sight, cells, shown)!;
  assert.ok(shade);
  // On the axis, and near the viewer: clear.
  assert.equal(shade[at(300, 200)], 0);
  assert.equal(shade[at(205, 205)], 0);
  // Near a side (a cell or two inside), at some distance: darkened; the farther inside, the lighter.
  const side = (inside: number) => { const a = ANGLE / 2 - inside; return at(200 + 140 * Math.cos(a), 200 + 140 * Math.sin(a)); };
  assert.ok(shade[side(0.01)]! > 100, `near the side: ${shade[side(0.01)]}`);
  assert.ok(shade[side(0.01)]! >= shade[side(0.04)]!);
  assert.equal(shade[side(0.3)], 0);
  // A hidden cell is never darkened, and the cells outside the wedge stay 0.
  for (let i = 0; i < shade.length; i++) if (shown[i] === 0) assert.equal(shade[i], 0);
});

test('another sight that shows the cell whole lifts the fade (the larger of the pictures); a cell no region holds is left as it is', () => {
  const lone = { all: false, regions: [wedge()] };
  const shown = shownWhere((x, y) => inWedge(x, y) || (x > 60 && x < 80));
  const alone = coneShade(coneSightOf(lone)!, cells, shown)!;
  const a = ANGLE / 2 - 0.02;
  const probe = at(200 + 140 * Math.cos(a), 200 + 140 * Math.sin(a));
  assert.ok(alone[probe]! > 100);
  // The same token's sense that sees all round (a polygon with no cone) covers the probe.
  const round = { ...wedge({ clippedBy: undefined, apex: 0 }), polygon: [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 400 }, { x: 0, y: 400 }], radius: 1000 };
  const lifted = coneShade(coneSightOf({ all: false, regions: [wedge(), round] })!, cells, shown);
  assert.equal(lifted, null);
  // The strip at x 60-80 is shown but held by no region: untouched.
  assert.equal(alone[at(70, 200)], 0);
});

test('no cell faded gives null', () => {
  const sight = coneSightOf({ all: false, regions: [wedge()] })!;
  assert.equal(coneShade(sight, cells, new Uint8Array(cells.cols * cells.rows)), null);
  assert.equal(coneShade(sight, cells, shownWhere((x, y) => Math.abs(y - 200) < 5 && x > 260 && x < 300)), null);
});
