import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore } from 'zustand/vanilla';
import { UndoHistory } from '../src/board/undoHistory';
import { watchAtlasHistory } from '../src/board/undoRecorders';
import { withHistory } from '../src/atlasPort/app/stores/history/historyMiddleware';

/** A store with Atlas's own history over `objects`, as an Atlas view's holds one. */
function atlasStore() {
  return createStore(withHistory({ objects: 1 })((set) => ({
    objects: { drawings: {} as Record<string, { x: number }> },
    draw: (id: string, x: number) => set((state: { objects: { drawings: Record<string, { x: number }> } }) => ({ objects: { drawings: { ...state.objects.drawings, [id]: { x } } } })),
  }))) as any;
}

test("a step Atlas's history gains on the board's map (a drawing drawn, moved) is one of the board's undo", async () => {
  const history = new UndoHistory();
  const store = atlasStore();
  watchAtlasHistory(history, 'm', store);
  watchAtlasHistory(history, 'm', store);
  store.getState().draw('a', 1);
  store.getState().draw('a', 2);
  assert.equal(history.canUndo(['m']), true);
  await history.undo(['m']);
  assert.deepEqual(store.getState().objects.drawings, { a: { x: 1 } });
  await history.undo(['m']);
  assert.deepEqual(store.getState().objects.drawings, {});
  // Undoing is no new step; redo brings them back in order.
  assert.equal(history.canUndo(['m']), false);
  await history.redo(['m']);
  await history.redo(['m']);
  assert.deepEqual(store.getState().objects.drawings, { a: { x: 2 } });
});

test("Atlas's own undo and redo, and a transaction's writes, are no new steps; a transaction is one", () => {
  const history = new UndoHistory();
  const store = atlasStore();
  watchAtlasHistory(history, 'm', store);
  store.getState().draw('a', 1);
  store.temporal.getState().undo();
  store.temporal.getState().redo();
  const steps = (history as any).past.length;
  assert.equal(steps, 1);
  store.temporal.getState().transaction(() => { store.getState().draw('b', 1); store.getState().draw('b', 5); });
  assert.equal((history as any).past.length, 2);
});

test("a writer's change watched too is still one step: the writer records its own, the watch passes it over", async () => {
  const { recordAtlasWrites } = await import('../src/board/undoRecorders');
  const { TokenWriter } = await import('../src/board/tokenWriter');
  const history = new UndoHistory();
  const store = createStore(withHistory({ objects: 1 })((set: any) => ({
    mapPath: 'm', mapLoaded: true,
    objects: { tokens: { t: { id: 't', x: 0, y: 0 } } as Record<string, { id: string; x: number; y: number }> },
    updateToken: (id: string, change: object) => set((state: any) => ({ objects: { tokens: { ...state.objects.tokens, [id]: { ...state.objects.tokens[id], ...change } } } })),
  }))) as any;
  const writer = new TokenWriter({ views: () => [{ viewId: 'v', atlasStore: store } as never], held: async () => null });
  recordAtlasWrites(history, writer);
  watchAtlasHistory(history, 'm', store);
  await writer.move('m', 't', 70, 0);
  assert.equal((history as any).past.length, 1);
  await history.undo(['m']);
  assert.equal(store.getState().objects.tokens.t.x, 0);
  assert.equal((history as any).past.length, 0);
});
