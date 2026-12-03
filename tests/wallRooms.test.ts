import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoardRooms, DOOR_DRAG, type RoomsState } from '../src/board/wallRooms';
import { resampled, thinnedTo } from '../src/board/wallPick';

const GRID = { type: 'square', size: 70, offsetX: 0, offsetY: 0 };

/** A store stand-in: the walls it holds, the rooms mode's choices, and what was written (`editWalls`). */
function setup(tool: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const writes: { remove: string[]; add: Record<string, any>[] }[] = [];
  const state: RoomsState = {
    objects: { walls: {} as Record<string, any> },
    grid: GRID,
    roomTool: { action: 'carve', shape: 'rectangle', bucketSensitivity: 5, stabilize: false, ...tool },
    toolSwitches: {},
    editWalls(remove: string[], add: Record<string, any>[]) {
      writes.push({ remove, add });
      // A new record each time, as Atlas's store makes one: the walls' derived lists are keyed on the record.
      const walls = { ...state.objects.walls };
      for (const id of remove) delete walls[id];
      add.forEach((wall, i) => { const id = `w${writes.length}_${i}`; walls[id] = { id, kind: 'wall', type: 'solid', closed: true, ...wall }; });
      state.objects = { ...state.objects, walls };
    },
    ...extra,
  };
  let zoom = 1;
  const rooms = new BoardRooms({ state: () => state, zoom: () => zoom, changed: () => undefined });
  return { rooms, state, writes, setZoom: (value: number) => { zoom = value; } };
}
const keys = { alt: false, shift: false };
const rect = (r: BoardRooms, a: { x: number; y: number }, b: { x: number; y: number }, k = keys) => { r.pointerDown(a, k); r.pointerMove(b, k); r.pointerUp(); };

test('a carved rectangle writes its four walls in one edit, a closed room', () => {
  const { rooms, writes } = setup();
  rect(rooms, { x: 100, y: 100 }, { x: 300, y: 250 });
  assert.equal(writes.length, 1);
  assert.equal(writes[0]!.remove.length, 0);
  assert.equal(writes[0]!.add.length, 4);
  assert.ok(writes[0]!.add.every((wall) => wall.chainId === writes[0]!.add[0]!.chainId));
  assert.equal(rooms.busy, false);
});

test('a rectangle carved over the first one opens into it: its walls are cut, not stacked', () => {
  const { rooms, state, writes } = setup();
  rect(rooms, { x: 100, y: 100 }, { x: 300, y: 250 });
  rect(rooms, { x: 250, y: 150 }, { x: 450, y: 300 });
  assert.equal(writes.length, 2);
  assert.ok(writes[1]!.remove.length > 0, 'the shared wall is taken out');
  assert.ok(Object.keys(state.objects.walls).length >= 6);
});

test('filling a carved room back takes its walls away; Alt does the opposite of the chosen action', () => {
  const { rooms, state, writes } = setup();
  rect(rooms, { x: 100, y: 100 }, { x: 300, y: 250 });
  // Fills what covers the room (its edge is wall wherever floor lies beyond the shape: none does).
  rect(rooms, { x: 80, y: 80 }, { x: 320, y: 270 }, { alt: true, shift: false });
  assert.equal(writes.length, 2);
  assert.deepEqual(Object.keys(state.objects.walls), []);
  const fill = setup({ action: 'fill' });
  rect(fill.rooms, { x: 100, y: 100 }, { x: 300, y: 250 }, { alt: true, shift: false });
  assert.equal(fill.writes.length, 1);
  assert.equal(Object.keys(fill.state.objects.walls).length, 4, 'Alt on fill carves');
});

test('a polygon is corners placed by clicks, closed by Enter, a double click or a click on its first corner; Escape drops it', () => {
  const corners = [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 200, y: 250 }];
  const clicks = (r: BoardRooms) => { for (const c of corners) { r.pointerDown(c, keys); r.pointerUp(); } };
  const a = setup({ shape: 'polygon' });
  clicks(a.rooms);
  assert.equal(a.rooms.busy, true);
  assert.equal(a.writes.length, 0);
  assert.equal(a.rooms.handleEnter(), true);
  assert.equal(a.writes.length, 1);
  assert.equal(a.writes[0]!.add.length, 3);
  const b = setup({ shape: 'polygon' });
  clicks(b.rooms);
  b.rooms.doubleClick();
  assert.equal(b.writes.length, 1);
  const c = setup({ shape: 'polygon' });
  clicks(c.rooms);
  c.rooms.pointerDown({ x: 102, y: 101 }, keys);
  assert.equal(c.writes.length, 1, 'a click on the first corner closes it');
  const d = setup({ shape: 'polygon' });
  clicks(d.rooms);
  assert.equal(d.rooms.handleEscape(), true);
  assert.equal(d.rooms.busy, false);
  assert.equal(d.writes.length, 0);
  assert.equal(d.rooms.handleEscape(), false);
  const e = setup({ shape: 'polygon' });
  e.rooms.pointerDown(corners[0]!, keys);
  e.rooms.pointerDown(corners[1]!, keys);
  e.rooms.doubleClick();
  assert.equal(e.writes.length, 0, 'two corners are no room');
});

test('a lasso and a brush stroke each carve one area in one edit', () => {
  const lasso = setup({ shape: 'lasso' });
  lasso.rooms.pointerDown({ x: 100, y: 100 }, keys);
  for (const p of [{ x: 300, y: 100 }, { x: 300, y: 250 }, { x: 100, y: 250 }]) lasso.rooms.pointerMove(p, keys);
  lasso.rooms.pointerUp();
  assert.equal(lasso.writes.length, 1);
  assert.ok(lasso.writes[0]!.add.length >= 3);
  const brush = setup({ shape: 'brush' });
  brush.rooms.pointerDown({ x: 100, y: 100 }, keys);
  for (let x = 110; x <= 400; x += 10) brush.rooms.pointerMove({ x, y: 100 }, keys);
  brush.rooms.pointerUp();
  assert.equal(brush.writes.length, 1);
  assert.ok(brush.writes[0]!.add.length >= 4);
});

test("Shift keeps a brush stroke straight (Atlas's axis lock) and never snaps it to the grid", () => {
  const { rooms } = setup({ shape: 'brush' });
  const shift = { alt: false, shift: true };
  rooms.pointerDown({ x: 100, y: 100 }, keys);
  rooms.pointerMove({ x: 140, y: 103 }, shift);
  rooms.pointerMove({ x: 200, y: 140 }, shift);
  const shown = rooms.preview();
  const last = shown!.trail!.points[shown!.trail!.points.length - 1]!;
  assert.equal(last.y, 100, 'level while the line is level');
  assert.notEqual(last.x % 70, 0);
});

test("Shift snaps a corner to the grid's squares only where Atlas's roomSnap switch applies", () => {
  const off = setup();
  assert.deepEqual(off.rooms.snapped({ x: 101, y: 139 }, false), { x: 101, y: 139 });
  assert.deepEqual(off.rooms.snapped({ x: 101, y: 139 }, true), { x: 70, y: 140 });
  const hex = setup({}, { grid: { type: 'hex', size: 70, offsetX: 0, offsetY: 0 } });
  assert.deepEqual(hex.rooms.snapped({ x: 101, y: 139 }, true), { x: 101, y: 139 });
  const rectangleShift = setup();
  rect(rectangleShift.rooms, { x: 5, y: 5 }, { x: 205, y: 143 }, { alt: false, shift: true });
  const walls = rectangleShift.writes[0]!.add;
  assert.ok(walls.every((w) => [w.p1.x, w.p1.y, w.p2.x, w.p2.y].every((v) => v % 70 === 0)), JSON.stringify(walls));
});

test('a door dragged across an opening writes one door wall; Alt makes it secret; a short drag is no door', () => {
  const { rooms, writes, state } = setup({ action: 'door' });
  rooms.pointerDown({ x: 100, y: 100 }, keys);
  rooms.pointerMove({ x: 170, y: 100 }, keys);
  assert.deepEqual(rooms.doorPreview(), { p1: { x: 100, y: 100 }, p2: { x: 170, y: 100 }, type: 'door' });
  rooms.pointerUp();
  assert.equal(writes.length, 1);
  assert.equal(writes[0]!.add.length, 1);
  assert.equal(writes[0]!.add[0]!.type, 'door');
  rooms.pointerDown({ x: 100, y: 200 }, { alt: true, shift: false });
  rooms.pointerMove({ x: 170, y: 200 }, { alt: true, shift: false });
  rooms.pointerUp();
  assert.equal(writes[1]!.add[0]!.type, 'secret-door');
  rooms.pointerDown({ x: 100, y: 300 }, keys);
  rooms.pointerMove({ x: 100 + DOOR_DRAG / 2, y: 300 }, keys);
  rooms.pointerUp();
  assert.equal(writes.length, 2);
  assert.equal(Object.keys(state.objects.walls).length, 2);
});

test('a bucket stroke without a bucket to pour (the view hands the shape over only where there is one) is its brush alone', () => {
  const { rooms, writes } = setup({ shape: 'bucket' });
  rect(rooms, { x: 100, y: 100 }, { x: 300, y: 250 });
  assert.equal(writes.length, 1);
  assert.ok(writes[0]!.add.length > 4);
});

test('a lost press drops a stroke and changed choices drop a shape; nothing is written', () => {
  const a = setup({ shape: 'lasso' });
  a.rooms.pointerDown({ x: 0, y: 0 }, keys);
  a.rooms.pointerMove({ x: 100, y: 0 }, keys);
  assert.equal(a.rooms.busy, true);
  a.rooms.abort();
  assert.equal(a.rooms.busy, false);
  a.rooms.pointerUp();
  assert.equal(a.writes.length, 0);
  const b = setup({ shape: 'polygon' });
  b.rooms.pointerDown({ x: 0, y: 0 }, keys);
  b.rooms.choicesChanged();
  assert.equal(b.rooms.busy, false);
});

test('the preview shows the shape under way: a rectangle area, corners and outline, the brush ring, red when filling', () => {
  const r = setup();
  r.rooms.pointerDown({ x: 10, y: 10 }, keys);
  r.rooms.pointerMove({ x: 110, y: 60 }, keys);
  assert.equal(r.rooms.preview()!.polygon!.length, 4);
  assert.equal(r.rooms.preview()!.filling, false);
  const fill = setup({ action: 'fill' });
  fill.rooms.pointerMove({ x: 5, y: 5 }, keys);
  assert.equal(fill.rooms.preview(), null, 'nothing to show at rest with a rectangle');
  const brush = setup({ shape: 'brush', action: 'fill' });
  brush.rooms.pointerMove({ x: 5, y: 5 }, keys);
  assert.deepEqual(brush.rooms.preview()!.ring, { at: { x: 5, y: 5 }, radius: 32 });
  assert.equal(brush.rooms.preview()!.filling, true);
  brush.rooms.pointerLeft();
  assert.equal(brush.rooms.preview(), null);
  const poly = setup({ shape: 'polygon' });
  poly.rooms.pointerDown({ x: 0, y: 0 }, keys);
  poly.rooms.pointerUp();
  poly.rooms.pointerDown({ x: 100, y: 0 }, keys);
  poly.rooms.pointerUp();
  poly.rooms.pointerMove({ x: 50, y: 80 }, keys);
  const p = poly.rooms.preview()!;
  assert.equal(p.dots.length, 2);
  assert.equal(p.line.length, 3);
  assert.equal(p.polygon!.length, 3);
});

test('resampled cuts long stretches so a line follows uneven ground, and thinnedTo keeps a long path cheap', () => {
  const cut = resampled([{ x: 0, y: 0 }, { x: 100, y: 0 }], 30, false);
  assert.equal(cut.length, 5);
  assert.deepEqual(cut[cut.length - 1], { x: 100, y: 0 });
  assert.equal(resampled([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], 1000, true).length, 3);
  assert.equal(resampled([{ x: 0, y: 0 }, { x: 1e9, y: 0 }], 1, false, 10).length, 11);
  const path = Array.from({ length: 1000 }, (_, i) => ({ x: i, y: 0 }));
  const thin = thinnedTo(path, 100);
  assert.equal(thin.length, 100);
  assert.deepEqual(thin[0], { x: 0, y: 0 });
  assert.deepEqual(thin[99], { x: 999, y: 0 });
  assert.equal(thinnedTo(path.slice(0, 5), 100).length, 5);
});
