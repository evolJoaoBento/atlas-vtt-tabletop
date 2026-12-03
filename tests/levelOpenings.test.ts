import assert from 'node:assert/strict';
import { test } from 'node:test';
import { floorBelow } from '../src/atlasPort/app/levels/levelSurfaces';
import { readLevels } from '../src/board/levels';
import { playerMaskOf, readOpenings } from '../src/board/levelOpenings';
import { readMapState } from '../src/board/mapModel';
import { TokenWriter } from '../src/board/tokenWriter';
import { fakeAtlas } from './fakeAtlasStore';

const square = (level: string, open: boolean, x0: number, y0: number, x1: number, y1: number) => ({
  kind: 'level-surface', level, open, polygon: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
});
const levels = readLevels([{ id: 'cellar' }, { id: 'ground' }, { id: 'upper' }]);
const size = { width: 1000, height: 800 };
const texelAt = (mask: NonNullable<ReturnType<typeof readOpenings>>['mask'], x: number, y: number): number => {
  const column = Math.floor((x - mask.x) / (mask.width / mask.columns));
  const row = Math.floor((y - mask.y) / (mask.height / mask.rows));
  if (column < 0 || row < 0 || column >= mask.columns || row >= mask.rows) return 0;
  return mask.data[row * mask.columns + column]!;
};

test('a level with no opening reads none: nothing is cut, drawn or hidden', () => {
  assert.equal(readOpenings(levels, 'upper', undefined, size), null);
  assert.equal(readOpenings(levels, 'upper', {}, size), null);
  // Floor over floor, and an opening on another level, leave the level shown whole.
  assert.equal(readOpenings(levels, 'upper', { a: square('upper', false, 0, 0, 100, 100), b: square('ground', true, 0, 0, 100, 100) }, size), null);
  assert.equal(readOpenings([], null, { a: square('upper', true, 0, 0, 100, 100) }, size), null);
});

test('an opening cuts the floor where it lies and shows the level below, and only that one', () => {
  const read = readOpenings(levels, 'upper', { a: square('upper', true, 200, 200, 400, 400) }, size)!;
  assert.equal(texelAt(read.mask, 300, 300), 255);
  assert.equal(texelAt(read.mask, 100, 100), 0);
  assert.equal(texelAt(read.mask, 600, 300), 0);
  // The ground has a floor under the hole: it shows, the cellar beneath it does not.
  assert.deepEqual(read.below.map((one) => one.id), ['ground']);
  assert.deepEqual(read.hidden, ['cellar']);
  assert.equal(read.below[0]!.mask, null);
});

test('a floor laid over an opening closes it again, the later surface deciding', () => {
  const record = { a: square('upper', true, 200, 200, 600, 600), b: square('upper', false, 300, 300, 400, 400) };
  const read = readOpenings(levels, 'upper', record, size)!;
  assert.equal(texelAt(read.mask, 250, 250), 255);
  assert.equal(texelAt(read.mask, 350, 350), 0);
});

test("an opening in the level below too shows the level under it, through the nearer level's own cut", () => {
  const record = { a: square('upper', true, 200, 200, 600, 600), g: square('ground', true, 300, 300, 400, 400) };
  const read = readOpenings(levels, 'upper', record, size)!;
  assert.deepEqual(read.below.map((one) => one.id), ['ground', 'cellar']);
  assert.deepEqual(read.hidden, []);
  assert.equal(texelAt(read.below[0]!.mask!, 350, 350), 255);
  assert.equal(texelAt(read.below[0]!.mask!, 250, 250), 0);
});

test("a level sees only the levels it names (Atlas's `sees`)", () => {
  const seeing = readLevels([{ id: 'cellar' }, { id: 'ground' }, { id: 'upper', sees: ['cellar'] }]);
  // The ground is not seen, so the hole shows nothing there (VOID): neither level below is drawn.
  const read = readOpenings(seeing, 'upper', { a: square('upper', true, 200, 200, 400, 400), g: square('ground', true, 200, 200, 400, 400) }, size)!;
  assert.deepEqual(read.below.map((one) => one.id), ['cellar']);
  assert.deepEqual(read.hidden, ['ground']);
});

test('a map reads its level surfaces whole, and the level seeing list', () => {
  const map = readMapState('m.atlasmap', { levels: [{ id: 'a' }, { id: 'b', sees: ['a', 3] }], objects: { levelSurfaces: { x: square('b', true, 0, 0, 10, 10) } } }, 'b');
  assert.deepEqual(Object.keys(map.levelSurfaces ?? {}), ['x']);
  assert.deepEqual(map.levels[1]!.sees, ['a']);
  assert.equal(readMapState('m.atlasmap', { objects: { levelSurfaces: { x: square('b', true, 0, 0, 10, 10) } } }).levelSurfaces, undefined);
});

// ── The drop: Atlas's `dropTokens` through the writer ─────────────────────────────────────────────────────────────

function scene(tokens: Record<string, Record<string, unknown>>) {
  const log: string[] = [];
  const surfaces = { a: { id: 'a', ...square('upper', true, 200, 200, 400, 400) } };
  const sceneLevels = [{ id: 'ground' }, { id: 'upper' }];
  const atlas = fakeAtlas('m.atlasmap', tokens, {
    levels: sceneLevels,
    dropTokens: (places: Array<{ id: string; x: number; y: number }>, art?: (level: string, point: { x: number; y: number }) => boolean | null) => {
      log.push(`dropTokens ${places.length}`);
      const state = atlas.state as unknown as { objects: { tokens: Record<string, Record<string, unknown>>; levelSurfaces: unknown } };
      for (const { id, x, y } of places) {
        const token = state.objects.tokens[id]!;
        token.x = x; token.y = y;
        const below = floorBelow({ objects: state.objects as never, levels: sceneLevels as never }, (token.level as string) ?? 'ground', { x, y }, art as never);
        if (below) token.level = below;
      }
    },
  });
  (atlas.state as unknown as { objects: Record<string, unknown> }).objects.levelSurfaces = surfaces;
  // Atlas's history: a transaction groups what is written inside it into one undo step.
  (atlas.view.atlasStore as unknown as { temporal: unknown }).temporal = { getState: () => ({ transaction: <T>(fn: () => T): T => { log.push('begin'); const result = fn(); log.push('end'); return result; } }) };
  return { atlas, log, writer: new TokenWriter(atlas.deps()) };
}

test('a token let go over an opening falls to the level below, in one undo step, and the writer says so', async () => {
  const { atlas, log, writer } = scene({ t: { id: 't', x: 0, y: 0, level: 'upper' } });
  const moved = await writer.drop('m.atlasmap', [{ id: 't', x: 300, y: 300 }]);
  assert.deepEqual(moved, [{ id: 't', from: 'upper', to: 'ground', stairs: false }]);
  assert.equal(atlas.state.objects.tokens.t!.level, 'ground');
  assert.deepEqual(log, ['begin', 'dropTokens 1', 'end']);
});

test('a token let go on floor, or on a level that has none to open, moves as it always did', async () => {
  const { atlas, log, writer } = scene({ t: { id: 't', x: 0, y: 0, level: 'upper' }, g: { id: 'g', x: 0, y: 0, level: 'ground' } });
  assert.deepEqual(await writer.drop('m.atlasmap', [{ id: 't', x: 600, y: 600 }]), []);
  // The ground has no opening over it: a token there stays on it, wherever it is let go.
  assert.deepEqual(await writer.drop('m.atlasmap', [{ id: 'g', x: 300, y: 300 }]), []);
  assert.deepEqual(log, []);
  assert.deepEqual(atlas.calls.map((call) => call[0]), ['updateToken', 'updateToken']);
  assert.equal(atlas.state.objects.tokens.t!.level, 'upper');
});

test('several tokens let go together: those over the opening fall, the rest stay, one write', async () => {
  const { atlas, log, writer } = scene({ a: { id: 'a', x: 0, y: 0, level: 'upper' }, b: { id: 'b', x: 0, y: 0, level: 'upper' } });
  const moved = await writer.drop('m.atlasmap', [{ id: 'a', x: 300, y: 300 }, { id: 'b', x: 700, y: 700 }]);
  assert.deepEqual(moved.map((one) => one.id), ['a']);
  assert.equal(atlas.state.objects.tokens.b!.level, 'upper');
  assert.deepEqual(log, ['begin', 'dropTokens 2', 'end']);
});

test("the view's picture of a level counts: where a level's map is see-through (`art`) its token falls too", async () => {
  const { writer } = scene({ t: { id: 't', x: 0, y: 0, level: 'upper' } });
  const art = (level: string, point: { x: number; y: number }): boolean | null => (level === 'upper' && point.x === 700 ? false : null);
  assert.equal((await writer.drop('m.atlasmap', [{ id: 't', x: 700, y: 700 }], art)).length, 1);
});

// ── An elevator: Atlas's `linkChoice` through the writer ─────────────────────────────────────────────────────────

function elevator() {
  const log: string[] = [];
  const sceneLevels = [{ id: 'ground' }, { id: 'mid' }, { id: 'top' }];
  const lift = { id: 'lift', kind: 'level-link', levels: 'all', polygon: [{ x: 200, y: 200 }, { x: 400, y: 200 }, { x: 400, y: 400 }, { x: 200, y: 400 }] };
  const atlas = fakeAtlas('m.atlasmap', { t: { id: 't', x: 0, y: 0, level: 'mid' } }, {
    levels: sceneLevels,
    dropTokens: (places: Array<{ id: string; x: number; y: number }>) => { log.push('drop'); for (const { id, x, y } of places) Object.assign((atlas.state as never as { objects: { tokens: Record<string, Record<string, unknown>> } }).objects.tokens[id]!, { x, y }); },
    moveTokensToLevel: (ids: string[], level: string) => { log.push(`pick ${level}`); for (const id of ids) atlas.state.objects.tokens[id]!.level = level; },
  });
  (atlas.state as unknown as { objects: Record<string, unknown> }).objects.levelLinks = { lift };
  (atlas.view.atlasStore as unknown as { temporal: unknown }).temporal = {
    getState: () => ({ transaction: <T>(fn: () => T): T => { log.push('begin'); const result = fn(); log.push('end'); return result; }, beginTransaction: () => log.push('begin'), endTransaction: () => log.push('end') }),
  };
  return { atlas, log, writer: new TokenWriter(atlas.deps()) };
}

test('a token put down in an elevator asks which level: the drop and the pick are one undo step, closed with the menu', async () => {
  const { atlas, log, writer } = elevator();
  let asked: { tokenIds: string[]; targets: string[] } | null = null;
  let pick: ((level: string) => void) | null = null;
  let close: (() => void) | null = null;
  const moved = await writer.drop('m.atlasmap', [{ id: 't', x: 300, y: 300 }], undefined, (choice, take, done) => { asked = choice; pick = take; close = done; return true; });
  assert.deepEqual(asked, { tokenIds: ['t'], targets: ['ground', 'top'] });
  assert.deepEqual(moved, []);
  assert.deepEqual(log, ['begin', 'drop']);
  pick!('top');
  assert.equal(atlas.state.objects.tokens.t!.level, 'top');
  close!();
  assert.deepEqual(log, ['begin', 'drop', 'pick top', 'end']);
});

test('an elevator pick after the menu closed is a step of its own, and a menu that could not open leaves the token and closes the step', async () => {
  const one = elevator();
  let pick: ((level: string) => void) | null = null;
  let close: (() => void) | null = null;
  await one.writer.drop('m.atlasmap', [{ id: 't', x: 300, y: 300 }], undefined, (_choice, take, done) => { pick = take; close = done; return true; });
  close!();
  pick!('ground');
  assert.deepEqual(one.log, ['begin', 'drop', 'end', 'begin', 'pick ground', 'end']);
  const two = elevator();
  await two.writer.drop('m.atlasmap', [{ id: 't', x: 300, y: 300 }], undefined, () => false);
  assert.deepEqual(two.log, ['begin', 'drop', 'end']);
  assert.equal(two.atlas.state.objects.tokens.t!.level, 'mid');
});

test('without an asker (or a landing in no elevator) a drop is as before', async () => {
  const { log, writer } = elevator();
  assert.deepEqual(await writer.drop('m.atlasmap', [{ id: 't', x: 300, y: 300 }]), []);
  assert.deepEqual(await writer.drop('m.atlasmap', [{ id: 't', x: 800, y: 700 }], undefined, () => true), []);
  assert.deepEqual(log, []);
});

test("players' cut of a level below: standing only on the cells Atlas shows, open elsewhere, beyond the map and where its own floor is open", () => {
  const cells = { cellSize: 10, cols: 3, rows: 2, shown: Uint8Array.from([0, 1, 0, 0, 0, 1]) };
  const mask = playerMaskOf(cells, null);
  assert.equal(mask.columns, 9);
  assert.equal(mask.rows, 6);
  assert.equal(mask.x, -30);
  assert.equal(mask.y, -20);
  const at = (x: number, y: number): number => texelAt(mask, x, y);
  assert.equal(at(15, 5), 0, 'a shown cell stands');
  assert.equal(at(25, 15), 0);
  assert.equal(at(5, 5), 255, 'a cell not shown is cut');
  assert.equal(at(-5, 5), 255, 'beyond the map is cut');
  assert.equal(at(55, 5), 255);
  // The level's own openings stay open where its cell shows.
  const own = { x: 0, y: 0, width: 30, height: 20, columns: 3, rows: 2, data: Uint8Array.from([0, 255, 0, 0, 0, 0]) };
  assert.equal(texelAt(playerMaskOf(cells, own), 15, 5), 255);
  assert.equal(texelAt(playerMaskOf(cells, own), 25, 15), 0);
  // Nothing shown: all cut.
  assert.ok(playerMaskOf({ ...cells, shown: new Uint8Array(6) }, null).data.every((value) => value === 255));
});
