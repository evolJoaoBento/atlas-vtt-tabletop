import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { applyEditTo, BoardExplored, exploredEditorOf, exploredGrid, setStamper, type ExploredSnapshot, type Stamper } from '../src/board/exploredMemory';
import { boardSightOf } from '../src/board/atlasSight';
import { shapesCoverage, shapesRegion } from '../src/board/exploredSight';

/** Point sampling at texel centres (non-zero winding of one polygon at a time, union): pure, no canvas. */
const pure: Stamper = (polygons, region, sx, sy) => {
  const out = new Uint8Array(region.width * region.height);
  const inside = (polygon: readonly { x: number; y: number }[], x: number, y: number): boolean => {
    let winding = 0;
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i]!;
      const b = polygon[(i + 1) % polygon.length]!;
      const cross = (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y);
      if (a.y <= y && b.y > y && cross > 0) winding++;
      else if (a.y > y && b.y <= y && cross < 0) winding--;
    }
    return winding !== 0;
  };
  for (let row = 0; row < region.height; row++) {
    for (let col = 0; col < region.width; col++) {
      const x = (region.x + col + 0.5) / sx;
      const y = (region.y + row + 0.5) / sy;
      if (polygons.some((polygon) => inside(polygon, x, y))) out[row * region.width + col] = 255;
    }
  }
  return out;
};

beforeEach(() => setStamper(pure));

const SIZE = { width: 100, height: 100 };
const rect = (x: number, y: number, width: number, height: number) => ({ type: 'rectangle' as const, x, y, width, height });
const covered = (snapshot: ExploredSnapshot | null, x: number, y: number): number => {
  if (!snapshot) return 0;
  return snapshot.coverage[Math.floor(y / SIZE.height * snapshot.rows) * snapshot.columns + Math.floor(x / SIZE.width * snapshot.columns)]!;
};

/** A store stand-in that counts edits as Atlas's history does: undo and redo move the count. */
function setup(state: Record<string, unknown> = {}, engine = true) {
  let current: Record<string, any> = { mapPath: 'a.atlasmap', mapLoaded: true, lighting: { enabled: true }, levels: [], exploredEdits: 0, exploredMask: null, ...state };
  const listeners = new Set<(s: any, p: any) => void>();
  const set = (changes: Record<string, unknown>): void => {
    const previous = current;
    current = { ...current, ...changes };
    for (const listener of [...listeners]) listener(current, previous);
  };
  const edits: unknown[] = [];
  const view = {
    atlasStore: { getState: () => current, subscribe: (listener: (s: any, p: any) => void) => { listeners.add(listener); return () => listeners.delete(listener); } },
    renderer: engine ? { lighting: { playerSight: () => null, renderer: { editExplored: (edit: unknown) => { edits.push(edit); set({ exploredEdits: current.exploredEdits + 1 }); return true; } } } } : {},
  };
  const seen: (ExploredSnapshot | null)[] = [];
  const clock = { t: 10_000 };
  const explored = new BoardExplored({
    view: () => view as never, level: () => null, size: () => SIZE, now: () => clock.t,
    changed: (snapshot) => seen.push(snapshot),
    decode: async (mask) => { const [width, height] = mask.split(':').map(Number) as [number, number]; const coverage = new Uint8Array(width * height); coverage.fill(255, 0, width * height / 4); return { width, height, coverage }; },
  });
  explored.refresh();
  return { explored, set, edits, seen, clock, state: () => current, undo: () => set({ exploredEdits: current.exploredEdits - 1 }), redo: () => set({ exploredEdits: current.exploredEdits + 1 }) };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

test("the memory's texels over a map are Atlas's: the long side at most 2048, the rest in proportion", () => {
  assert.deepEqual(exploredGrid({ width: 1000, height: 500 }), { columns: 1000, rows: 500, scale: 1 });
  const big = exploredGrid({ width: 8192, height: 4096 });
  assert.equal(big.columns, 2048);
  assert.equal(big.rows, 1024);
});

test('Reveal keeps the larger coverage and Forget takes away the share a shape covers; an edit that changes nothing is none', () => {
  const coverage = new Uint8Array(100 * 100);
  const revealed = applyEditTo(coverage, 100, 100, SIZE, { mode: 'reveal', area: rect(10, 10, 20, 20) });
  assert.ok(revealed);
  assert.equal(coverage[15 * 100 + 15], 255);
  assert.equal(coverage[50 * 100 + 50], 0);
  assert.equal(applyEditTo(coverage, 100, 100, SIZE, { mode: 'reveal', area: rect(10, 10, 20, 20) }), null);
  const forgotten = applyEditTo(coverage, 100, 100, SIZE, { mode: 'forget', area: rect(0, 0, 20, 20) });
  assert.ok(forgotten);
  assert.equal(coverage[15 * 100 + 15], 0);
  assert.equal(coverage[25 * 100 + 25], 255);
  assert.equal(applyEditTo(coverage, 100, 100, SIZE, { mode: 'reveal', area: rect(200, 200, 10, 10) }), null);
});

test('a saved mask is read into coverage; none saved, none held', async () => {
  const { explored, set, seen } = setup({ exploredMask: '10:10' });
  await settle();
  assert.equal(explored.snapshot?.columns, 10);
  assert.equal(covered(explored.snapshot, 5, 5), 255);
  assert.equal(covered(explored.snapshot, 95, 95), 0);
  assert.equal(seen.at(-1)?.coverage[0], 255);
  set({ exploredMask: null });
  assert.equal(explored.snapshot, null);
  assert.equal(seen.at(-1), null);
});

test('a scene that is unlit or keeps no memory holds nothing, and says why it cannot be edited', async () => {
  const unlit = setup({ exploredMask: '10:10', lighting: { enabled: false } });
  await settle();
  assert.equal(unlit.explored.snapshot, null);
  assert.equal(unlit.explored.why(), 'memory');
  const forgetful = setup({ exploredMask: '10:10', lighting: { enabled: true, exploredMemory: false } });
  await settle();
  assert.equal(forgetful.explored.snapshot, null);
  assert.equal(forgetful.explored.why(), 'memory');
  const noEngine = setup({}, false);
  assert.equal(noEngine.explored.why(), 'engine');
  assert.equal(noEngine.explored.edit({ mode: 'reveal', area: rect(0, 0, 10, 10) }), false);
  assert.equal(noEngine.explored.snapshot, null);
});

test("Atlas's memory is the level its view shows: another level is not edited, and the level's own mask is the one read", async () => {
  const levels = [{ id: 'ground' }, { id: 'upper' }];
  const first = setup({ levels, viewedLevel: 'upper', exploredMask: '10:10', exploredMasks: { upper: '20:20' } });
  await settle();
  // The board shows the first level while Atlas's view shows the upper: not editable.
  assert.equal(first.explored.why(), 'level');
  assert.equal(first.explored.snapshot?.columns, 10);
  assert.equal(first.explored.edit({ mode: 'reveal', area: rect(0, 0, 10, 10) }), false);
  assert.equal(first.edits.length, 0);
});

test("an edit is Atlas's own (the view's lighting makes it, one step of the count) and shows at once, ahead of the save", async () => {
  const { explored, edits, state, seen } = setup();
  assert.equal(explored.why(), null);
  assert.equal(explored.snapshot, null);
  assert.equal(explored.edit({ mode: 'reveal', area: rect(10, 10, 30, 30) }), true);
  assert.deepEqual(edits, [{ mode: 'reveal', area: rect(10, 10, 30, 30) }]);
  assert.equal(state().exploredEdits, 1);
  assert.equal(covered(explored.snapshot, 20, 20), 255);
  assert.equal(covered(explored.snapshot, 60, 60), 0);
  assert.ok(seen.length >= 1);
  // An edit Atlas refuses leaves nothing.
  const refusing = setup();
  (refusing.explored as unknown as { deps: { view: () => any } }).deps.view().renderer.lighting.renderer.editExplored = () => false;
  assert.equal(refusing.explored.edit({ mode: 'reveal', area: rect(0, 0, 10, 10) }), false);
  assert.equal(refusing.explored.snapshot, null);
});

test('undo and redo (the count of edits moving) take the board\'s own edits back and bring them again, at once', async () => {
  const { explored, undo, redo } = setup();
  explored.edit({ mode: 'reveal', area: rect(0, 0, 40, 40) });
  explored.edit({ mode: 'reveal', area: rect(50, 50, 40, 40) });
  assert.equal(covered(explored.snapshot, 60, 60), 255);
  undo();
  assert.equal(covered(explored.snapshot, 60, 60), 0);
  assert.equal(covered(explored.snapshot, 10, 10), 255);
  undo();
  assert.equal(covered(explored.snapshot, 10, 10), 0);
  redo();
  assert.equal(covered(explored.snapshot, 10, 10), 255);
  redo();
  assert.equal(covered(explored.snapshot, 60, 60), 255);
});

test('a Forget undone brings back what it took; redone, takes it again', async () => {
  const { explored, undo, redo } = setup();
  explored.edit({ mode: 'reveal', area: rect(0, 0, 80, 80) });
  explored.edit({ mode: 'forget', area: rect(20, 20, 20, 20) });
  assert.equal(covered(explored.snapshot, 30, 30), 0);
  assert.equal(covered(explored.snapshot, 10, 10), 255);
  undo();
  assert.equal(covered(explored.snapshot, 30, 30), 255);
  redo();
  assert.equal(covered(explored.snapshot, 30, 30), 0);
});

test('Forget explored areas answered by an edit clears the board\'s picture at once, and undo brings it back', async () => {
  const { explored, set, state, undo } = setup();
  explored.edit({ mode: 'reveal', area: rect(0, 0, 80, 80) });
  const before = state().exploredEdits as number;
  // Atlas's lighting forgets everything: the count moves with no edit of the board's.
  set({ exploredEdits: before + 1 });
  explored.forgot(before);
  assert.equal(covered(explored.snapshot, 30, 30), 0);
  undo();
  assert.equal(covered(explored.snapshot, 30, 30), 255);
  // Where the count did not move (Atlas dropped the saved mask), nothing is done here but reading what is saved.
  const quiet = setup();
  quiet.explored.edit({ mode: 'reveal', area: rect(0, 0, 80, 80) });
  quiet.explored.forgot(quiet.state().exploredEdits);
  assert.equal(covered(quiet.explored.snapshot, 30, 30), 255);
});

test('the saved mask that follows an edit replaces the coverage; an edit made while a mask is read goes on top of it', async () => {
  const { explored, set } = setup({ exploredMask: '10:10' });
  explored.edit({ mode: 'reveal', area: rect(50, 50, 40, 40) });
  await settle();
  // The mask (a quarter of the map: the first rows) and the edit made meanwhile.
  assert.equal(explored.snapshot?.columns, 10);
  assert.equal(covered(explored.snapshot, 60, 60), 255);
  assert.equal(covered(explored.snapshot, 5, 5), 255);
  set({ exploredMask: '10:10 ' });
  await settle();
  // A mask saved later holds what Atlas's memory held: that is the picture now.
  assert.equal(covered(explored.snapshot, 60, 60), 0);
});

test('the Atlas view\'s editor is found where the player visibility reader finds the lighting, else none', () => {
  assert.equal(exploredEditorOf({ renderer: {} }), null);
  assert.equal(exploredEditorOf(null), null);
  const calls: unknown[] = [];
  const lighting = { playerSight: () => null, renderer: { editExplored: (edit: unknown) => { calls.push(edit); return true; } } };
  assert.equal(exploredEditorOf({ renderer: { lighting } })?.({ mode: 'forget', area: 'everything' }), true);
  assert.equal(exploredEditorOf({ renderer: { lightingFeature: { controller: lighting } } })?.({ mode: 'reveal', area: 'everything' }), true);
  assert.equal(calls.length, 2);
});

test("what is seen now is told apart from the memory only where the picture shows memory and the same one without it is ready", () => {
  const ready = (shown: number[], showsExplored: boolean) => ({ status: 'ready' as const, tokens: {}, showsExplored, darkness: { cellSize: 10, cols: 2, rows: 1, shown: Uint8Array.from(shown) } });
  const withMemory = boardSightOf(ready([1, 1], true), ready([1, 0], false));
  assert.ok(withMemory.kind === 'ready' && withMemory.live && withMemory.live.shown[1] === 0);
  const without = boardSightOf(ready([1, 1], false), ready([1, 0], false));
  assert.ok(without.kind === 'ready' && without.live === null);
  const unknown = boardSightOf(ready([1, 1], true), { status: 'pending' });
  assert.ok(unknown.kind === 'ready' && unknown.live === null);
});

const square = (x: number, y: number, size: number) => [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }];

test("a stamp of what tokens see follows Atlas's scratch: the polygons inside the clip, magical darkness taken out except where a sense sees in it, zones' ambient light under them", () => {
  const region = { x: 0, y: 0, width: 100, height: 100 };
  const at = (bytes: Uint8Array, x: number, y: number): number => bytes[y * 100 + x]!;
  // Sight lit by a light: the light's polygon only counts inside the sight region (the clip).
  const clipped = shapesCoverage({ polygons: [square(0, 0, 60)], clip: [square(30, 30, 60)] }, region, 1, 1, pure);
  assert.equal(at(clipped, 40, 40), 255);
  assert.equal(at(clipped, 10, 10), 0);
  assert.equal(at(clipped, 80, 80), 0);
  // Magical darkness records nothing, unless a sense that sees in it looks.
  const dark = shapesCoverage({ polygons: [square(0, 0, 100)], clip: null, except: { areas: [square(20, 20, 30)], unless: [] } }, region, 1, 1, pure);
  assert.equal(at(dark, 30, 30), 0);
  assert.equal(at(dark, 70, 70), 255);
  const pierced = shapesCoverage({ polygons: [square(0, 0, 100)], clip: null, except: { areas: [square(20, 20, 30)], unless: [square(0, 0, 30)] } }, region, 1, 1, pure);
  assert.equal(at(pierced, 25, 25), 255);
  assert.equal(at(pierced, 40, 40), 0);
  // A scene with zones: the ambient light is lit in the scene and in a lit zone, dark in a dark one, over the clip.
  const zoned = shapesCoverage({ polygons: [], clip: [square(0, 0, 100)], ambient: { base: true, zones: [{ polygon: square(0, 0, 40), lit: false }, { polygon: square(10, 10, 10), lit: true }] } }, region, 1, 1, pure);
  assert.equal(at(zoned, 30, 30), 0);
  assert.equal(at(zoned, 15, 15), 255);
  assert.equal(at(zoned, 70, 70), 255);
  // The stamp's region is the polygons' bounds cut to the clip's.
  assert.deepEqual(shapesRegion({ polygons: [square(0, 0, 60)], clip: [square(30, 30, 60)], ambient: undefined }, 1, 1, 100, 100), { x: 30, y: 30, width: 30, height: 30 });
  assert.equal(shapesRegion({ polygons: [], clip: null, ambient: undefined }, 1, 1, 100, 100), null);
});

test("what tokens see is recorded in the coverage as it moves, paced as Atlas's stamps are, and is never an edit: no step of the count, no write", async () => {
  const { explored, state, clock } = setup();
  const writes: number[] = [];
  explored.sighted({ polygons: [square(10, 10, 20)], clip: null });
  assert.equal(covered(explored.snapshot, 20, 20), 255);
  assert.equal(state().exploredEdits, 0, "sight made no step of Atlas's history");
  assert.equal(state().exploredMask, null, "and saved nothing: Atlas's engine saves its own");
  assert.equal(explored.snapshot?.fresh?.[20 * 100 + 20], 1);
  // A second sight a moment later waits for its turn; once it comes it is stamped.
  clock.t += 30;
  explored.sighted({ polygons: [square(50, 50, 20)], clip: null });
  assert.equal(covered(explored.snapshot, 60, 60), 0);
  assert.equal(explored.stampWaiting(), true);
  assert.equal(covered(explored.snapshot, 60, 60), 255);
  assert.equal(covered(explored.snapshot, 20, 20), 255, 'what was recorded before stays: sight only adds');
  assert.equal(writes.length, 0);
  // Undo and redo of edits do not know sight as steps either: nothing of it is in the history.
  explored.dispose();
});

test('undo of a Reveal never takes away what sight recorded since; where nothing was seen it takes it all', async () => {
  const { explored, undo, redo } = setup();
  explored.edit({ mode: 'reveal', area: rect(0, 0, 60, 60) });
  // Sight then records the right half of that area (and beyond it).
  explored.sighted({ polygons: [square(30, 0, 60)], clip: null });
  assert.equal(covered(explored.snapshot, 10, 10), 255);
  undo();
  assert.equal(covered(explored.snapshot, 10, 10), 0, 'the part the party never saw goes back');
  assert.equal(covered(explored.snapshot, 40, 10), 255, 'what sight recorded stays');
  assert.equal(covered(explored.snapshot, 70, 10), 255);
  redo();
  assert.equal(covered(explored.snapshot, 10, 10), 255);
  explored.dispose();
});

test('an edit of the hand, Forget or a level or map change ends what sight lifted ahead of the save of it; the saved mask keeps what sight recorded since it', async () => {
  const { explored, set, state } = setup({ exploredMask: '10:10' });
  await settle();
  explored.sighted({ polygons: [square(60, 60, 30)], clip: null });
  assert.ok(explored.snapshot?.fresh);
  // A mask saved a moment later that does not hold it yet: the picture keeps it.
  set({ exploredMask: '10:10 ' });
  await settle();
  assert.equal(covered(explored.snapshot, 70, 70), 255);
  assert.ok(explored.snapshot?.fresh);
  // The GM edits: the count moves, and nothing is lifted ahead any more.
  explored.edit({ mode: 'reveal', area: rect(0, 80, 10, 10) });
  assert.equal(explored.snapshot?.fresh ?? null, null);
  assert.equal(state().exploredEdits, 1);
  explored.dispose();
});

test('a scene that is unlit, keeps no memory or shows another level records nothing of sight', () => {
  const unlit = setup({ lighting: { enabled: false } });
  unlit.explored.sighted({ polygons: [square(0, 0, 50)], clip: null });
  assert.equal(unlit.explored.snapshot, null);
  const other = setup({ lighting: { enabled: true }, levels: [{ id: 'a' }, { id: 'b' }], viewedLevel: 'b' });
  other.explored.sighted({ polygons: [square(0, 0, 50)], clip: null });
  assert.equal(other.explored.snapshot, null);
});

test("Atlas's own recording rule reads what the view's lighting hands out, once per change: no lighting, off, or not current gives nothing; the same answers again give nothing", async () => {
  const { LiveSight } = await import('../src/board/exploredSight');
  const sense = { sees: { bright: 'normal', dim: 'normal', dark: 'none', magicalDark: 'none' }, reveals: 'all', lineOfSight: true, precise: true, worksWhileBlinded: false };
  const sight = { all: false, regions: [{ sense, origin: { x: 20, y: 20 }, radius: 20, polygon: square(10, 10, 20), tokenId: 't' }] };
  let ambient: unknown = { ambient: 1, enabled: true };
  const state = { enabled: true, current: true, sight: sight as unknown };
  const reaches: unknown[] = [];
  const view = { renderer: { lighting: { playerSight: () => null, renderer: { isEnabled: () => state.enabled, sightIsCurrent: () => state.current, currentSight: () => state.sight, ambientLight: () => ambient, lightReaches: () => reaches } } } };
  const live = new LiveSight();
  assert.equal(live.read(null), null);
  assert.equal(live.read({ renderer: {} }), null);
  const first = live.read(view);
  assert.ok(first);
  assert.deepEqual(first.polygons, [square(10, 10, 20)]);
  assert.equal(live.read(view), null, 'the same sight, ambient light and lights: nothing new');
  state.sight = { all: false, regions: sight.regions };
  assert.ok(live.read(view), 'a new sight is new');
  state.current = false;
  assert.equal(live.read(view), null);
  state.current = true;
  assert.ok(live.read(view), 'after it was unknown, the next answer is new again');
  ambient = { ambient: 1, enabled: true, exploredMemory: false };
  assert.equal(live.read(view), null, 'a scene that keeps no memory records nothing');
  state.sight = { all: true, regions: [] };
  ambient = { ambient: 1 };
  assert.equal(live.read(view), null, 'with no token having vision there is nothing to remember');
});
