import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { partySyncActions } from '../src/board/partySync';
import type { InitiativeEntry } from '../src/board/initiative';

const entry = (id: string, extra: Partial<InitiativeEntry> = {}): InitiativeEntry => ({ id, name: id, initiative: 0, initiativeModifier: 0, imagePath: '', isActive: false, isNPC: false, order: 0, ...extra });

describe('partySync', () => {
  it('a renamed player and a new picture are written to their entry', () => {
    const entries = [entry('e1', { partyMemberId: 'p1', name: 'Ayla', imagePath: '' }), entry('e2', { partyMemberId: 'p2', name: 'Brom', imagePath: 'b.png' })];
    const actions = partySyncActions(entries, [{ id: 'p1', name: 'Ayla the Bold', imagePath: 'a.png' }, { id: 'p2', name: 'Brom', imagePath: 'b.png' }]);
    assert.deepEqual(actions, [{ type: 'edit', id: 'e1', changes: { name: 'Ayla the Bold', imagePath: 'a.png' } }]);
  });
  it('an entry already in step, a token, and a member who left change nothing', () => {
    const entries = [entry('e1', { partyMemberId: 'p1', name: 'Ayla' }), entry('e2', { tokenId: 't', name: 'Orc' }), entry('e3', { partyMemberId: 'gone', name: 'Old' })];
    assert.deepEqual(partySyncActions(entries, [{ id: 'p1', name: 'Ayla' }]), []);
  });
  it('a picture taken from a member leaves the entry without one', () => {
    const entries = [entry('e1', { partyMemberId: 'p1', name: 'Ayla', imagePath: 'a.png' })];
    assert.deepEqual(partySyncActions(entries, [{ id: 'p1', name: 'Ayla' }]), [{ type: 'edit', id: 'e1', changes: { name: 'Ayla', imagePath: '' } }]);
  });
});
