import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withSettingsCompat } from '../src/atlasPort/settingsCompat';
import { AtlasBridge } from '../src/atlasBridge';

/** Atlas 0.22's settings service: one `get` and `set` over named preferences. */
function service022() {
  const stored: Record<string, unknown> = { dragDistance: 'combat', diceVolume: 0.5, toolbarAutoHide: true, localPlayerView: { showGrid: true }, experimental: { statblocks: true }, initiativeCompact: true };
  return {
    stored,
    get: (name: string) => stored[name],
    set(name: string, change: unknown) { stored[name] = name === 'experimental' ? { ...(stored[name] as object), ...(change as object) } : change; },
  };
}

test('a 0.22 settings service answers the old getters and setters Tabletop asks', () => {
  const atlas = service022();
  const s = withSettingsCompat(atlas) as unknown as Record<string, (...args: unknown[]) => unknown>;
  assert.equal(s.getDragDistance!(), 'combat');
  assert.equal(s.getDiceVolume!(), 0.5);
  assert.equal(s.isToolbarAutoHide!(), true);
  assert.equal(s.showsCompactInitiative!(), true);
  assert.deepEqual(s.getLocalPlayerViewSettings!(), { showGrid: true });
  assert.equal(s.isExperimentalOn!('statblocks'), true);
  assert.equal(s.isExperimentalOn!('dynamicLighting'), false);
  s.setDragDistance!('never');
  s.setCompactInitiative!(false);
  assert.equal(atlas.stored.dragDistance, 'never');
  assert.equal(atlas.stored.initiativeCompact, false);
});

test('a 0.21 settings service answers get and set of the copies from its own members', () => {
  const calls: string[] = [];
  const old = {
    getDiceVolume: () => 0.25,
    setDiceVolume: (v: number) => calls.push(`volume:${v}`),
    isToolbarAutoHide: () => true,
    getAllSettings: () => ({ experimental: { statblocks: true, off: false } }),
  };
  const s = withSettingsCompat(old) as unknown as { get(name: string): unknown; set(name: string, change: unknown): void };
  assert.equal(s.get('diceVolume'), 0.25);
  assert.equal(s.get('toolbarAutoHide'), true);
  assert.deepEqual(s.get('experimental'), { statblocks: true });
  assert.equal(s.get('unknown'), undefined);
  s.set('diceVolume', 1);
  assert.deepEqual(calls, ['volume:1']);
});

test("the bridge hands Atlas's settings in both dialects", () => {
  const atlas = service022();
  const app = { plugins: { plugins: { 'atlas-vtt': { settingsService: atlas } }, manifests: {} }, workspace: { getLeavesOfType: () => [] } };
  const settings = new AtlasBridge(app as never).settings() as unknown as { getDragDistance(): unknown; get(name: string): unknown };
  assert.equal(settings.getDragDistance(), 'combat');
  assert.equal(settings.get('dragDistance'), 'combat');
});
