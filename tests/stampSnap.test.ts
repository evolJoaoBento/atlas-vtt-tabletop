import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { stampDragOffset } from '../src/board/stampSnap';

const square = { type: 'square', size: 100, offsetX: 0, offsetY: 0 };

describe('stampDragOffset (a lone stamp dragged with the Move tool)', () => {
  it('lands the stamp on the centre of the cell under it', () => {
    // A stamp of one cell, centred on cell (0,0)'s centre (50,50), dragged by (130, 20) -> (180, 70): cell (1,0), centre (150,50).
    assert.deepEqual(stampDragOffset(square, { x: 50, y: 50 }, 100, { x: 130, y: 20 }, false), { x: 100, y: 0 });
  });
  it('lands an even-cell stamp where cells meet', () => {
    assert.deepEqual(stampDragOffset(square, { x: 100, y: 100 }, 200, { x: 40, y: -30 }, false), { x: 0, y: 0 });
    assert.deepEqual(stampDragOffset(square, { x: 100, y: 100 }, 200, { x: 60, y: 160 }, false), { x: 100, y: 200 });
  });
  it('honours the grid offset', () => {
    const grid = { ...square, offsetX: 25, offsetY: 0 };
    assert.deepEqual(stampDragOffset(grid, { x: 75, y: 50 }, 100, { x: 90, y: 0 }, false), { x: 100, y: 0 });
  });
  it('leaves the drag as it is with Alt or without a grid', () => {
    assert.deepEqual(stampDragOffset(square, { x: 50, y: 50 }, 100, { x: 37, y: 11 }, true), { x: 37, y: 11 });
    assert.deepEqual(stampDragOffset(null, { x: 50, y: 50 }, 100, { x: 37, y: 11 }, false), { x: 37, y: 11 });
  });
  it('snaps a stamp that was off-centre to a centre, even for a tiny drag', () => {
    assert.deepEqual(stampDragOffset(square, { x: 62, y: 41 }, 100, { x: 1, y: 1 }, false), { x: -12, y: 9 });
  });
});
