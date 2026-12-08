/**
 * Atlas 0.22's `usePartyEntrySync`, without React: the party's entries in the tracker show the name and picture the collection's
 * roster has now, however long ago they were added. Atlas's `partyEntryChanges` says what each entry must change; the board writes
 * it through Atlas's own `updateInitiativeEntry` (the tracker's `edit`).
 */
import { partyEntryChanges } from '../atlasPort/app/initiative/party';
import type { PartyMember } from '../atlasPort/app/types/collectionSettingsTypes';
import type { InitiativeAction, InitiativeEntry } from './initiative';

/** The edits that bring the party's entries in step with `party`: none where nothing differs, or no entry is a party member. */
export function partySyncActions(entries: readonly InitiativeEntry[], party: readonly PartyMember[]): InitiativeAction[] {
  const actions: InitiativeAction[] = [];
  for (const entry of entries) {
    if (entry.partyMemberId === undefined) continue;
    const changes = partyEntryChanges(entry as never, party as PartyMember[]);
    if (changes) actions.push({ type: 'edit', id: entry.id, changes });
  }
  return actions;
}
