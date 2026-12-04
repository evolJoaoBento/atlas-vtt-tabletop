import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fogPictureRect } from '../src/board/fogPicture';
import { readBoardFogLook } from '../src/board/mapModel';

const map = { width: 1400, height: 1000 };

test('a stretched picture lies over the whole map, a tiled one is one tile of its size times the scale from the corner (Atlas fogArtRect)', () => {
  assert.deepEqual(fogPictureRect({ mode: 'stretch' }, map, { width: 256, height: 128 }), [0, 0, 1400, 1000]);
  assert.deepEqual(fogPictureRect({ mode: 'tile', scale: 0.5 }, map, { width: 256, height: 128 }), [0, 0, 128, 64]);
});

test('the fog look is read from Atlas\'s store (already read) and from a scene file (as written) alike', () => {
  assert.deepEqual(readBoardFogLook(undefined), { kind: 'plain' });
  assert.deepEqual(readBoardFogLook({ kind: 'plain' }), { kind: 'plain' });
  assert.deepEqual(readBoardFogLook({ kind: 'picture', path: 'a.png', fit: { mode: 'tile', scale: 9 } }), { kind: 'picture', path: 'a.png', fit: { mode: 'tile', scale: 4 } });
  assert.deepEqual(readBoardFogLook({ picture: 'a.png', fit: 'stretch' }), { kind: 'picture', path: 'a.png', fit: { mode: 'stretch' } });
  assert.deepEqual(readBoardFogLook({ picture: '  ' }), { kind: 'plain' });
});
