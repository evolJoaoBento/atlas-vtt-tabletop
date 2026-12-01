import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FLOOR_COLOR, OPENING_COLOR, OPENING_SPEC, surfaceRecord } from '../src/board/wallOpenings';

const square = (x: number, y: number, s = 100) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];

test('openings: a new area is an opening on the level the tool stamps', () => {
  const added: unknown[] = [];
  const store: any = { getState: () => ({ addObject: (kind: string, data: unknown) => { added.push([kind, data]); return 'surface-1'; } }) };
  const id = OPENING_SPEC.create(store, square(0, 0));
  assert.equal(id, 'surface-1');
  assert.deepEqual(added, [['levelSurfaces', { polygon: square(0, 0), open: true }]]);
});

test('openings: the list keeps areas with corners and an area, an opening is blue and a floor tan', () => {
  const record = {
    a: { id: 'a', kind: 'level-surface', polygon: square(0, 0), open: true },
    b: { id: 'b', kind: 'level-surface', polygon: square(200, 0), open: false },
    flat: { id: 'flat', kind: 'level-surface', polygon: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 9, y: 0 }], open: true },
  };
  const list = OPENING_SPEC.list(record);
  assert.deepEqual(list.map((s) => s.id), ['a', 'b']);
  assert.equal(OPENING_SPEC.color(list[0]), OPENING_COLOR);
  assert.equal(OPENING_SPEC.color(list[1]), FLOOR_COLOR);
  assert.equal(OPENING_SPEC.collection, 'levelSurfaces');
});

test('openings: the record is the one of the level the state shows', () => {
  const surfaces = { a: { id: 'a', kind: 'level-surface', polygon: square(0, 0), open: true } };
  assert.equal(surfaceRecord({ objects: { levelSurfaces: surfaces }, levels: [] }), surfaces);
});
