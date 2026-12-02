import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { applyEditTo, BoardExplored, exploredEditorOf, exploredGrid, setStamper, type ExploredSnapshot, type Stamper } from '../src/board/exploredMemory';
import { boardSightOf } from '../src/board/atlasSight';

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
  const explored = new BoardExplored({
    view: () => view as never, level: () => null, size: () => SIZE,
    changed: (snapshot) => seen.push(snapshot),
    decode: async (mask) => { const [width, height] = mask.split(':').map(Number) as [number, number]; const coverage = new Uint8Array(width * height); coverage.fill(255, 0, width * height / 4); return { width, height, coverage }; },
  });
  explored.refresh();
  return { explored, set, edits, seen, state: () => current, undo: () => set({ exploredEdits: current.exploredEdits - 1 }), redo: () => set({ exploredEdits: current.exploredEdits + 1 }) };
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
