import assert from 'node:assert/strict';
import { test } from 'node:test';
import { windowListLayout } from '../src/atlasPort/shims/settingsService';

test('the player window reads the right column (the default) as the column down the right edge, upright', () => {
  assert.deepEqual(windowListLayout({ fromTurn: true, edges: ['right'], facesPlayers: false }), { fromTurn: true, dock: 'right', edges: ['right'], facesPlayers: false });
  assert.deepEqual(windowListLayout(undefined), { fromTurn: true, dock: 'right', edges: ['right'], facesPlayers: false });
});

test('Mirrored initiative adds the left column for the far side of the table, which Atlas keeps only beside the right', () => {
  assert.deepEqual(windowListLayout({ fromTurn: false, edges: ['left', 'right'], facesPlayers: false }), { fromTurn: false, dock: 'right', edges: ['right', 'left'], facesPlayers: false });
  assert.deepEqual(windowListLayout({ fromTurn: true, edges: ['left'], facesPlayers: false }), { fromTurn: true, dock: 'right', edges: ['right'], facesPlayers: false });
});

test('Horizontal initiative is the row across the bottom, Mirrored adds the top row, each facing its players', () => {
  assert.deepEqual(windowListLayout({ fromTurn: true, edges: ['bottom'], facesPlayers: true }), { fromTurn: true, dock: 'bottom', edges: ['bottom'], facesPlayers: true });
  assert.deepEqual(windowListLayout({ fromTurn: true, edges: ['bottom', 'top'], facesPlayers: true }), { fromTurn: true, dock: 'top', edges: ['top', 'bottom'], facesPlayers: true });
  assert.deepEqual(windowListLayout({ fromTurn: true, edges: ['top'] }), { fromTurn: true, dock: 'top', edges: ['top'], facesPlayers: true });
});

test('the edge falls back to the dock, and the start at the turn is followed', () => {
  assert.deepEqual(windowListLayout({ fromTurn: false, dock: 'bottom', facesPlayers: true }), { fromTurn: false, dock: 'bottom', edges: ['bottom'], facesPlayers: true });
});
