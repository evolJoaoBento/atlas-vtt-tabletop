import test from 'node:test';
import assert from 'node:assert/strict';
import { BOARD_CONE_LIMITS, type BoardExtras } from '../src/connectContract';
import { conesFromWire } from '../src/board/sceneAdapter';
import { coneMask, type ConeMask } from '../src/board/coneMask';
import { fogAreas, type FogOperation } from '../src/board/fog';
import { seenOutside } from '../src/board/weatherModel';

/** A wedge as Connect sends it: an apex at (ox, oy), 1.2 rad wide, reaching 160 along `facing`. */
const wire = (ox: number, oy: number, facing: number) => {
  const polygon = [{ x: ox, y: oy }];
  for (let i = 0; i <= 12; i++) { const a = facing - 0.6 + (1.2 * i) / 12; polygon.push({ x: ox + 160 * Math.cos(a), y: oy + 160 * Math.sin(a) }); }
  return { origin: { x: ox, y: oy }, radius: 160, polygon, cone: { facing, angle: 1.2, apex: 12 } };
};
const round = (ox: number, oy: number) => ({ origin: { x: ox, y: oy }, radius: 99999, polygon: [{ x: -1e4, y: -1e4 }, { x: 1e4, y: -1e4 }, { x: 1e4, y: 1e4 }, { x: -1e4, y: 1e4 }] });
const extras = (cones: unknown): BoardExtras => ({ sceneId: 's', walls: [], lights: [], props: [], materials: [], fogHeight: null, wallThickness: null, lighting: { enabled: true, ambient: 0.2, ambientColor: null }, cones } as unknown as BoardExtras);

test('Connect\'s cones are read as the sight\'s regions, a hard edge where there are none', () => {
  assert.equal(conesFromWire(null), null);
  assert.equal(conesFromWire(extras(undefined)), null);
  const sight = conesFromWire(extras({ regions: [wire(100, 100, 0.3), round(300, 300)] }))!;
  assert.equal(sight.regions.length, 2);
  assert.deepEqual(sight.regions[0]!.cone, { facing: 0.3, angle: 1.2, apex: 12 });
  assert.equal(sight.regions[1]!.cone, undefined);
});

test('what does not hold together or passes a limit is no cones at all', () => {
  const ok = wire(100, 100, 0);
  assert.equal(conesFromWire(extras({ regions: [] })), null);
  assert.equal(conesFromWire(extras({ regions: [round(1, 1)] })), null, 'no cone');
  assert.equal(conesFromWire(extras({ regions: [ok, { ...ok, radius: -2 }] })), null);
  assert.equal(conesFromWire(extras({ regions: [{ ...ok, polygon: ok.polygon.slice(0, 2) }] })), null);
  assert.equal(conesFromWire(extras({ regions: [{ ...ok, cone: { facing: 0, angle: 9, apex: 0 } }] })), null);
  assert.equal(conesFromWire(extras({ regions: [{ ...ok, origin: { x: NaN, y: 1 } }] })), null);
  assert.equal(conesFromWire(extras({ regions: Array.from({ length: BOARD_CONE_LIMITS.regions + 1 }, () => ok) })), null);
  assert.equal(conesFromWire(extras({ regions: Array.from({ length: BOARD_CONE_LIMITS.cones + 1 }, () => ok) })), null);
  assert.ok(conesFromWire(extras({ regions: Array.from({ length: BOARD_CONE_LIMITS.cones }, () => ok) })));
  assert.equal(conesFromWire(extras('x')), null);
});

// What a Connect player's board makes of them: the cells outside its darkness (`fogSeen`), and the cone picture over them.
const darkRect = (x: number, y: number, width: number, height: number): FogOperation => ({ id: 'd', timestamp: 1, isErasing: false, offsetX: 0, offsetY: 0, type: 'rectangle', x, y, width, height });

test('the fade marks shown ground only: a cone\'s side never reaches into the darkness', () => {
  const width = 400, height = 400, grid = 70;
  // The right half is dark (as Connect's darkness lasso would cover it); the wedge reaches across the line.
  const areas = fogAreas([darkRect(200, 0, 200, 400)]);
  const cells = seenOutside([[], areas], width, height, grid)!;
  const sight = conesFromWire(extras({ regions: [wire(120, 200, 0)] }))!;
  const mask = coneMask(sight, { cellSize: cells.size, cols: cells.cols, rows: cells.rows }, cells.shown) as ConeMask;
  assert.ok(mask);
  let marked = 0;
  for (let i = 0; i < cells.cols * cells.rows; i++) {
    if (!(mask.bits[i * 2]! | mask.bits[i * 2 + 1]!)) continue;
    marked++;
    assert.equal(cells.shown[i], 1, 'a marked cell is a shown one');
    assert.ok(((i % cells.cols) + 0.5) * cells.size < 200, 'and lies outside the darkness');
  }
  assert.ok(marked > 0, 'the wedge\'s sides are marked in the lit half');
});

test('a cell another sense shows whole is left whole', () => {
  const cells = seenOutside([[], fogAreas([darkRect(300, 0, 100, 400)])], 400, 400, 70)!;
  const sight = conesFromWire(extras({ regions: [wire(120, 200, 0), round(120, 200)] }))!;
  assert.equal(coneMask(sight, { cellSize: cells.size, cols: cells.cols, rows: cells.rows }, cells.shown), null);
});

test('nothing is covered: no picture', () => {
  assert.equal(seenOutside([[], []], 400, 400, 70), null);
});
