import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ellipsePoints } from '../src/atlasPort/app/annotations/shapeOutlines';
import { drawingOnWall, readDrawExtra, toFrame, wallFrame } from '../src/board/drawSurface';
import { fromPlane, gripAt, hoverCorners, hoverOf, liftWithin, lowestOf, placedOn, planarOf, reshapedRecords, reshapeBy, reshapingOf, surfaceOf, toPlane, type Entry } from '../src/board/drawHandles';

const close = (a: number, b: number, slack = 1e-6): boolean => Math.abs(a - b) <= slack;
const flat = (): number => 0;

/** A wall along x at y = 100 looking down the map: a rectangle painted on it, 60 wide, from 20 to 80 high. */
function wallRect(): { entry: Entry; frame: NonNullable<ReturnType<typeof wallFrame>> } {
  const frame = wallFrame({ x: 100, y: 100 }, { x: 0, y: 1 })!;
  const made = { type: 'rectangle', color: '#ff0000', width: 4, opacity: 1, points: [{ x: 0, y: -20 }, { x: 60, y: -20 }, { x: 60, y: -80 }, { x: 0, y: -80 }, { x: 0, y: -20 }] };
  return { entry: { id: 'r', record: drawingOnWall(made, frame) as Record<string, unknown> }, frame };
}

const penOnWall = (): Entry => {
  const frame = wallFrame({ x: 100, y: 100 }, { x: 0, y: 1 })!;
  const made = { type: 'pen', color: '#ffffff', width: 4, opacity: 1, points: [{ x: 0, y: -30 }, { x: 40, y: -30 }, { x: 40, y: -70 }] };
  return { id: 'p', record: drawingOnWall(made, frame) as Record<string, unknown> };
};

test('the selection stands on one surface: the ground, a top, a face; several, or a door, have none', () => {
  const ground: Entry = { id: 'g', record: { type: 'pen', color: '#ffffff', width: 4, opacity: 1, points: [{ x: 1, y: 1 }, { x: 5, y: 5 }] } };
  const { entry: wall } = wallRect();
  assert.equal(surfaceOf([ground], flat)?.kind, 'ground');
  assert.equal(surfaceOf([wall], flat)?.kind, 'face');
  assert.equal(surfaceOf([wall, penOnWall()], flat)?.kind, 'face', 'two drawings on one face share it');
  assert.equal(surfaceOf([ground, wall], flat), null, 'ground and a face are two surfaces');
  const top: Entry = { id: 't', record: { ...ground.record, tabletop: { top: true, heights: [40, 40] } } };
  assert.equal(surfaceOf([top], flat)?.kind, 'top');
  assert.equal(surfaceOf([ground, top], flat), null);
  const door: Entry = { id: 'd', record: { ...wall.record, tabletop: { ...(wall.record.tabletop as object), door: 'door-1' } } };
  assert.equal(surfaceOf([door], flat), null, "paint on a door's leaf turns with the leaf: no handles");
  assert.equal(surfaceOf([door], flat, () => false), null, "a swung door's paint has no plane that holds still");
  assert.equal(surfaceOf([door], flat, (id) => id === 'door-1')?.kind, 'face', "paint on a shut door's leaf lies in the plane its record names");
  assert.deepEqual(reshapingOf([door], surfaceOf([door], flat, () => true))?.doors, ['door-1']);
  const other = wallFrame({ x: 100, y: 300 }, { x: 0, y: 1 })!;
  const further = { id: 'f', record: drawingOnWall({ type: 'pen', color: '#ffffff', width: 4, opacity: 1, points: [{ x: 0, y: -10 }, { x: 9, y: -10 }] }, other) as Record<string, unknown> };
  assert.equal(surfaceOf([wall, further], flat), null, 'a wall further along the map is another face');
});

test("a plane's places go to the board and back: a face's (along, up) and a level's (x, y)", () => {
  const { frame } = wallRect();
  const face = { kind: 'face', frame } as const;
  const at = fromPlane(face, { x: 25, y: -40 });
  assert.ok(close(at.x, 100 + frame.along.x * 25) && close(at.y, 100 + frame.along.y * 25) && close(at.h, 40));
  const back = toPlane(face, at);
  assert.ok(close(back.x, 25) && close(back.y, -40));
  assert.deepEqual(fromPlane({ kind: 'top', h: 33 }, { x: 4, y: 5 }), { x: 4, y: 5, h: 33 });
});

test('a rectangle on a wall has Atlas\'s handles in the wall\'s plane; a side stretches it and it stays a rectangle on the wall', () => {
  const { entry, frame } = wallRect();
  const reshaping = reshapingOf([entry], surfaceOf([entry], flat))!;
  assert.ok(reshaping.handles.corners && reshaping.handles.sides && reshaping.handles.turn);
  const { frame: box } = reshaping.handles;
  assert.ok(close(box.centre.x, 30) && close(box.centre.y, -50) && close(box.halfWidth, 30) && close(box.halfHeight, 30));
  // The right side's handle, found where the pointer is: at the middle of the right side in the plane.
  const grip = gripAt(reshaping, { x: 60 + 6 / 4, y: -50 }, 4)!;
  assert.deepEqual([grip.kind, (grip as { x: number }).x, (grip as { y: number }).y], ['side', 1, 0]);
  // Dragged 30 to the right: the rectangle is 90 wide, its left side where it was.
  const shape = reshapeBy(reshaping, grip, { x: 60, y: -50 }, { x: 90, y: -50 }, false)!;
  const records = reshapedRecords(reshaping, shape)!;
  const placed = records.r!;
  const extra = readDrawExtra(placed.record)!;
  assert.equal(placed.record.type, 'rectangle');
  // Still on the wall: every point on the wall's line (y = 100), heights from 20 to 80, the same normal.
  assert.ok(placed.record.points.every((point: { x: number; y: number }) => close(point.y, 100)));
  assert.deepEqual(extra.normal, { x: 0, y: 1 });
  assert.equal(extra.heights.length, placed.record.points.length);
  assert.ok(close(Math.min(...extra.heights), 20, 1e-4) && close(Math.max(...extra.heights), 80, 1e-4));
  const along = placed.record.points.map((point: { x: number; y: number }) => toFrame(frame, { ...point, h: 0 }).x);
  assert.ok(close(Math.min(...along), 0, 1e-4) && close(Math.max(...along), 90, 1e-4));
  // What is written is Atlas's own fields and the board's extra beside them.
  assert.deepEqual(Object.keys(placed.place).sort(), ['points']);
  assert.equal(placed.tabletop?.heights.length, placed.place.points.length);
});

test('turning a drawing on a wall turns it in the wall: heights follow, the points stay on the wall\'s line', () => {
  const entry = penOnWall();
  const reshaping = reshapingOf([entry], surfaceOf([entry], flat))!;
  const { centre } = reshaping.handles.frame;
  const turn = { kind: 'turn' } as const;
  // The disc is pulled a quarter turn round the centre (clockwise on screen: from straight up to straight right).
  const shape = reshapeBy(reshaping, turn, { x: centre.x, y: centre.y - 50 }, { x: centre.x + 50, y: centre.y }, false)!;
  const records = reshapedRecords(reshaping, shape)!;
  const placed = records.p!;
  const extra = readDrawExtra(placed.record)!;
  assert.ok(placed.record.points.every((point: { x: number; y: number }) => close(point.y, 100, 1e-6)), 'still in the wall\'s plane');
  assert.ok(extra.heights.every((h) => h >= 0));
  // The L (40 along, 40 up) turned 90 degrees clockwise: what was 40 up is now 40 along.
  const before = (entry.record.tabletop as { heights: number[] }).heights;
  assert.notDeepEqual(extra.heights.map(Math.round), before.map(Math.round));
  assert.ok(close(Math.max(...extra.heights) - Math.min(...extra.heights), 40, 1e-4));
});

test('a turn that would take paint on a wall below the floor is not followed there', () => {
  const frame = wallFrame({ x: 100, y: 100 }, { x: 0, y: 1 })!;
  const low: Entry = { id: 'l', record: drawingOnWall({ type: 'pen', color: '#ffffff', width: 4, opacity: 1, points: [{ x: 0, y: -5 }, { x: 80, y: -5 }] }, frame) as Record<string, unknown> };
  const reshaping = reshapingOf([low], surfaceOf([low], flat))!;
  const shape = reshapeBy(reshaping, { kind: 'turn' }, { x: 40, y: -70 }, { x: 110, y: -5 }, false)!;
  assert.equal(reshapedRecords(reshaping, shape), null);
});

test('a stamp on a wall grows in the wall; its width scales, its place stays on the wall', () => {
  const frame = wallFrame({ x: 100, y: 100 }, { x: 0, y: 1 })!;
  const stamp = drawingOnWall({ type: 'icon', icon: 'skull', color: '#ffffff', width: 40, opacity: 1, rotation: 0, points: [{ x: 20, y: -50 }] }, frame) as Record<string, unknown>;
  const entry: Entry = { id: 's', record: stamp };
  const reshaping = reshapingOf([entry], surfaceOf([entry], flat))!;
  assert.ok(reshaping.handles.proportional && !reshaping.handles.sides);
  // The face's plane is taken from the stamp's own place: it stands at (0, -50) there.
  const corner = gripAt(reshaping, { x: 20, y: -30 }, 4)!;
  assert.equal(corner.kind, 'corner');
  const shape = reshapeBy(reshaping, corner, { x: 20, y: -30 }, { x: 40, y: -10 }, false)!;
  const placed = reshapedRecords(reshaping, shape)!.s!;
  assert.ok(placed.record.width > 40);
  assert.ok(close(placed.record.points[0].y, 100, 1e-6));
  assert.equal(placed.tabletop?.heights.length, 1);
});

test("a drawing on a raised top keeps one height per point after a handle remakes its points", () => {
  const ring = ellipsePoints({ x: 30, y: 40 }, { x: 70, y: 60 });
  const top: Entry = { id: 'e', record: { type: 'circle', color: '#ffffff', width: 4, opacity: 1, points: ring, tabletop: { top: true, heights: ring.map(() => 64) } } };
  const reshaping = reshapingOf([top], surfaceOf([top], flat))!;
  assert.equal(reshaping.surface.kind, 'top');
  const grip = gripAt(reshaping, { x: 70 + 1, y: 50 }, 4)!;
  assert.equal(grip.kind, 'side');
  const shape = reshapeBy(reshaping, grip, { x: 70, y: 50 }, { x: 110, y: 50 }, false)!;
  const placed = reshapedRecords(reshaping, shape)!.e!;
  assert.equal(placed.record.type, 'circle');
  assert.equal(placed.tabletop?.heights.length, placed.record.points.length);
  assert.ok(placed.tabletop?.heights.every((h: number) => h === 64));
  assert.equal((placed.tabletop as { top?: boolean }).top, true);
  assert.ok(Math.max(...placed.record.points.map((point: { x: number }) => point.x)) > 105);
  void placedOn;
});

test('a line made with the Line mode has its points as handles, and moving one is a place for that line', () => {
  const line: Entry = { id: 'n', record: { type: 'line', color: '#ffffff', width: 4, opacity: 1, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], anchors: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] } };
  const reshaping = reshapingOf([line], surfaceOf([line], flat))!;
  assert.equal(reshaping.handles.points.length, 3);
  const grip = gripAt(reshaping, { x: 100, y: 1 }, 4)!;
  assert.deepEqual(grip, { kind: 'point', index: 1 });
  const shape = reshapeBy(reshaping, grip, { x: 100, y: 0 }, { x: 140, y: 30 }, false)!;
  const moved = reshapedRecords(reshaping, shape)!.n!;
  assert.deepEqual(moved.record.anchors[1], { x: 140, y: 30 });
});

test('a locked drawing has no handles, and the rest of the selection still does', () => {
  const a: Entry = { id: 'a', record: { type: 'pen', color: '#ffffff', width: 4, opacity: 1, points: [{ x: 0, y: 0 }, { x: 20, y: 20 }, { x: 40, y: 0 }], locked: true } };
  assert.equal(reshapingOf([a], surfaceOf([a], flat)), null);
  const b: Entry = { id: 'b', record: { type: 'pen', color: '#ffffff', width: 4, opacity: 1, points: [{ x: 0, y: 0 }, { x: 20, y: 20 }, { x: 40, y: 0 }] } };
  assert.deepEqual(reshapingOf([a, b], surfaceOf([b], flat))?.entries.map(({ id }) => id), ['b']);
});

test("a lift of paint on a face stops at the floor, the whole drawing by the same", () => {
  const { entry } = wallRect();
  const low = lowestOf(readDrawExtra(entry.record)!);
  assert.ok(close(low, 20, 1e-6));
  assert.ok(close(liftWithin(low, -50), -20));
  assert.equal(liftWithin(low, -10), -10);
  assert.equal(liftWithin(low, 30), 30);
  assert.equal(liftWithin(Infinity, -5), -5);
});

test('the planar form of a ground drawing is the drawing itself', () => {
  const record = { points: [{ x: 1, y: 2 }] };
  assert.equal(planarOf(record, { kind: 'ground', h: 0 }), record);
});

/** The points of an ellipse (as Atlas's own lays them out is not needed here): a ring of 16 points about (cx, cy). */
function ellipseOfCentre(cx: number, cy: number, rx: number, ry: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < 16; i++) out.push({ x: cx + rx * Math.cos((i / 16) * Math.PI * 2), y: cy + ry * Math.sin((i / 16) * Math.PI * 2) });
  return out;
}

test("Atlas's quiet outline of a drawing: its own frame on its surface, the ink's half width and a gap standing off it", () => {
  const ground: Entry = { id: 'g', record: { type: 'pen', color: '#ffffff', width: 6, opacity: 1, points: [{ x: 10, y: 10 }, { x: 50, y: 10 }, { x: 50, y: 30 }] } };
  const hover = hoverOf(ground, { kind: 'ground', h: 0 })!;
  assert.equal(hover.ink, 3);
  const corners = hoverCorners(hover, 2);
  const xs = corners.map((c) => c.x), ys = corners.map((c) => c.y);
  // 3 (half the width) + 5 (the gap) / 2 (zoom) = 5.5 off a frame 10..50 by 10..30.
  assert.ok(close(Math.min(...xs), 10 - 5.5) && close(Math.max(...xs), 50 + 5.5) && close(Math.min(...ys), 10 - 5.5) && close(Math.max(...ys), 30 + 5.5));
  const { entry, frame } = wallRect();
  const wall = hoverOf(entry, { kind: 'face', frame })!;
  const along = hoverCorners(wall, 1).map((c) => c.x);
  assert.ok(Math.min(...along) < 0 && Math.max(...along) > 60, "a wall's drawing is outlined in the wall's plane");
});
