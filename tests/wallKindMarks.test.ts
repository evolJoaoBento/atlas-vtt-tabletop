import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrowOf, kindPieces } from '../src/board/wallKindMarks';
import { markOf } from '../src/board/wallPick';

const a = { x: 0, y: 0 };
const b = { x: 400, y: 0 };

test('wall look: a plain wall has no pieces, a wall that blocks sight is long dashes with gaps', () => {
  assert.equal(kindPieces(a, b, { limited: false }, 1), null);
  const pieces = kindPieces(a, b, { blocks: 'sight', limited: false }, 1)!;
  assert.ok(pieces.strokes.length > 5 && pieces.dots.length === 0);
  // Atlas's sight pattern is 12 on, 7 off, laid out from the first end.
  assert.deepEqual([pieces.strokes[0]![0].x, pieces.strokes[0]![1].x], [0, 12]);
  assert.equal(pieces.strokes[1]![0].x, 19);
});

test('wall look: the pattern is scaled with the board, not with the camera', () => {
  const near = kindPieces(a, b, { blocks: 'sight', limited: false }, 1)!;
  const far = kindPieces(a, b, { blocks: 'sight', limited: false }, 2)!;
  assert.equal(far.strokes[0]![1].x, near.strokes[0]![1].x * 2);
});

test('wall look: a limited wall is a row of dots along the wall, dots in the dashes of what it blocks', () => {
  const limited = kindPieces(a, b, { limited: true }, 1)!;
  assert.ok(limited.dots.length > 50 && limited.strokes.length === 0);
  assert.ok(limited.dots.every((d) => d.y === 0 && d.x > 0 && d.x < 400));
  const sightDots = kindPieces(a, b, { blocks: 'sight', limited: true }, 1)!;
  assert.ok(sightDots.dots.length < limited.dots.length);
});

test('wall look: a one-way wall has an arrow at its middle on the side light passes through; a short wall none', () => {
  const left = arrowOf(a, b, 'left', 1)!;
  const right = arrowOf(a, b, 'right', 1)!;
  assert.equal(left.tip.x, 200);
  assert.equal(left.tip.y, 12);
  assert.equal(right.tip.y, -12);
  assert.deepEqual([left.left.x, left.right.x], [193, 207]);
  assert.equal(arrowOf(a, { x: 6, y: 0 }, 'left', 1), null);
});

test('wall look: a mark carries the wall\'s kind and direction', () => {
  const mark = markOf({ id: 'w', type: 'solid', p1: a, p2: b, blocks: 'light', limited: true, direction: 'right' }, new Set());
  assert.deepEqual(mark.look, { blocks: 'light', limited: true });
  assert.equal(mark.direction, 'right');
  assert.equal(mark.dashed, true);
  assert.equal(markOf({ id: 'w', p1: a, p2: b }, new Set()).direction, null);
});
