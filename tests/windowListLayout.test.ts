import assert from 'node:assert/strict';
import { test } from 'node:test';
import { windowListLayout } from '../src/atlasPort/shims/settingsService';

test('the player window reads the right column as the row across the top, upright', () => {
  assert.deepEqual(windowListLayout({ fromTurn: true, edges: ['right'], facesPlayers: false }), { fromTurn: true, dock: 'top', edges: ['top'], facesPlayers: false });
  assert.deepEqual(windowListLayout(undefined), { fromTurn: true, dock: 'top', edges: ['top'], facesPlayers: false });
});

test('Horizontal initiative is the row across the bottom, Mirrored adds the top row turned around', () => {
  assert.deepEqual(windowListLayout({ fromTurn: true, edges: ['bottom'], facesPlayers: true }), { fromTurn: true, dock: 'bottom', edges: ['bottom'], facesPlayers: true });
  assert.deepEqual(windowListLayout({ fromTurn: true, edges: ['bottom', 'top'], facesPlayers: true }), { fromTurn: true, dock: 'top', edges: ['top', 'bottom'], facesPlayers: true });
});

test('a mirrored column becomes the two turned rows, and the start at the turn is followed', () => {
  assert.deepEqual(windowListLayout({ fromTurn: false, edges: ['right', 'left'], facesPlayers: false }), { fromTurn: false, dock: 'top', edges: ['top', 'bottom'], facesPlayers: true });
});
