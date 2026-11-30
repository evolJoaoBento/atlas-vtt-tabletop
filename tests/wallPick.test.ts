import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distanceToSegment, markColor, markOf, pickWallEnd, pickWallLine, VERTEX_HIT_PX, WALL_HIT_PX, type Project } from '../src/board/wallPick';
import { readMapWalls } from '../src/board/mapModel';
import { readLevels } from '../src/board/levels';
import { endsAt, wallEndNear, wallEndReach } from '../src/atlasPort/app/pixi/lighting/wallEnds';
import { splitWall } from '../src/atlasPort/app/pixi/lighting/wallEdits';

/** The map seen straight down, twice as large on the screen, with an offset (a flat camera). */
const flat: Project = (at) => ({ x: at.x * 2 + 100, y: at.y * 2 + 50 });
const screen = (x: number, y: number) => ({ x: x * 2 + 100, y: y * 2 + 50 });

const walls = [
  { id: 'a', p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 } },
  { id: 'b', p1: { x: 100, y: 0 }, p2: { x: 100, y: 100 } },
];

test('the distance to a segment is to its nearest point, an end beyond its length', () => {
  assert.equal(distanceToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 3);
  assert.equal(distanceToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5);
  assert.equal(distanceToSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 }), 5);
});

test("a wall's end is found within Atlas's 12 screen pixels of it, on the screen, and which end it is", () => {
  const near = screen(100, 0);
  assert.deepEqual(pickWallEnd(walls, flat, { x: near.x + 8, y: near.y - 8 }), { wallId: 'a', vertex: 'p2' });
  // Out of reach by a pixel: nothing, though in map pixels it is only a few away.
  assert.equal(pickWallEnd(walls, flat, { x: near.x + VERTEX_HIT_PX + 1, y: near.y }), null);
  // The first wall offered takes a joint two walls share (a mouse takes the first within reach).
  assert.deepEqual(pickWallEnd(walls, flat, near), { wallId: 'a', vertex: 'p2' });
  assert.deepEqual(pickWallEnd([...walls].reverse(), flat, near), { wallId: 'b', vertex: 'p1' });
});

test("a wall's line is found within Atlas's 6 screen pixels of it", () => {
  const on = screen(40, 0);
  assert.equal(pickWallLine(walls, flat, { x: on.x, y: on.y + WALL_HIT_PX - 1 }), 'a');
  assert.equal(pickWallLine(walls, flat, { x: on.x, y: on.y + WALL_HIT_PX + 1 }), null);
  assert.equal(pickWallLine(walls, flat, screen(100, 60)), 'b');
});

test('a wall with an end behind the camera is never picked by its line, and its other end still is', () => {
  const behind: Project = (at) => (at.x > 50 ? null : flat(at));
  assert.equal(pickWallLine(walls, behind, screen(25, 0)), null);
  assert.deepEqual(pickWallEnd(walls, behind, screen(0, 0)), { wallId: 'a', vertex: 'p1' });
});

test('wall ends snap on the ends of other walls within Atlas\'s reach at the zoom, joined ends are one joint', () => {
  const zoom = 2;
  const reach = wallEndReach(zoom);
  const byId = { a: { id: 'a', kind: 'wall', type: 'solid', p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 } }, b: { id: 'b', kind: 'wall', type: 'solid', p1: { x: 100, y: 0 }, p2: { x: 100, y: 100 } } } as never;
  assert.deepEqual(wallEndNear({ x: 100 + reach - 0.5, y: 0 }, byId, zoom), { x: 100, y: 0 });
  assert.equal(wallEndNear({ x: 100 + reach + 1, y: 0 }, byId, zoom), null);
  assert.equal(endsAt({ x: 100, y: 0 }, byId).length, 2);
});

test("splitting a wall gives two walls that meet at the point, kept inside the wall's ends", () => {
  const wall = { id: 'w', kind: 'wall', type: 'solid', p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 }, chainId: 'c' } as never;
  const [first, second] = splitWall(wall, { x: 40, y: 30 })!;
  assert.deepEqual(first!.p2, { x: 40, y: 0 });
  assert.deepEqual(second!.p1, { x: 40, y: 0 });
  assert.equal(first!.chainId, 'c');
  const [near] = splitWall(wall, { x: -50, y: 0 })!;
  assert.deepEqual(near!.p2, { x: 5, y: 0 });
});

test('a wall is marked by its kind, and a selected wall wears the accent', () => {
  const selected = new Set(['s']);
  const door = markOf({ id: 'd', type: 'door', p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 }, closed: false }, selected);
  assert.equal(door.open, true);
  assert.equal(markColor(door, '#7f6df2'), '#44dd44');
  assert.equal(markColor(markOf({ id: 'd2', type: 'door', p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 } }, selected), '#7f6df2'), '#44aaff');
  assert.equal(markColor(markOf({ id: 'x', type: 'secret-door', p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 } }, selected), '#7f6df2'), '#ff8844');
  const chosen = markOf({ id: 's', type: 'solid', p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 } }, selected);
  assert.equal(chosen.selected, true);
  assert.equal(markColor(chosen, '#7f6df2'), '#7f6df2');
  assert.equal(markOf({ id: 'l', type: 'solid', p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 }, limited: true }, selected).dashed, true);
  assert.equal(markOf({ id: 'p', type: 'solid', p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 }, blocks: 'sight' }, selected).dashed, true);
  assert.equal(markOf({ id: 'q', type: 'solid', p1: { x: 0, y: 0 }, p2: { x: 1, y: 0 } }, selected).dashed, false);
});

test("the board's walls are read from Atlas's records by level, as the map reads them, so a wall just drawn stands at once", () => {
  const levels = readLevels([{ id: 'ground' }, { id: 'upper' }]);
  const record = {
    one: { id: 'one', kind: 'wall', type: 'solid', p1: { x: 0, y: 0 }, p2: { x: 70, y: 0 }, levels: ['ground'] },
    two: { id: 'two', kind: 'wall', type: 'door', closed: false, p1: { x: 70, y: 0 }, p2: { x: 140, y: 0 }, levels: ['upper'] },
    spell: { id: 'spell', kind: 'wall', type: 'solid', p1: { x: 0, y: 0 }, p2: { x: 5, y: 0 }, chainId: 'spell:fireball', levels: ['ground'] },
    flat: { id: 'flat', kind: 'wall', type: 'solid', p1: { x: 3, y: 3 }, p2: { x: 3, y: 3 }, levels: ['ground'] },
  };
  assert.deepEqual(readMapWalls({ walls: record }, 'ground', levels).map((wall) => wall.id).filter((id) => !id.startsWith('room')), ['one']);
  const upper = readMapWalls({ walls: record }, 'upper', levels);
  assert.deepEqual(upper.map((wall) => [wall.id, wall.type, wall.closed]), [['two', 'door', false]]);
  assert.deepEqual(readMapWalls(undefined, null, []), []);
});
