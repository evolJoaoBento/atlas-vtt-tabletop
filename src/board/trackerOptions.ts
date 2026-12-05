/**
 * The options menu of the board's initiative tracker: Atlas 0.18's `initiativeTrackerOptions` rows for its two layout and
 * banner switches, the Compact view and the Turn banner, with Atlas's texts and icons. Both are Atlas's own settings
 * (`SettingsService`, kept in its data.json), so the board and Atlas's map agree on them; a row is left out where the Atlas
 * in use lacks its setting (0.15 floor), and with no row the tracker has no options button.
 */
import { at } from '../atlasPort/atlasText';
import type { MenuEntry } from './atlasMenu';
import { turnBannerEnabled } from './turnBanner';
import { missingPartyEntries } from '../atlasPort/app/initiative/party';
import { nextTokenlessEnemy } from '../atlasPort/app/initiative/tokenlessEnemies';
import { confirmAction } from '../atlasPort/app/ui/confirmDialog';
import type { PartyMember } from '../atlasPort/app/types/collectionSettingsTypes';
import type { InitiativeEntry } from './initiative';

/** The members of Atlas's settings service the options use; each may be missing from an older Atlas. */
export interface TrackerSettings {
  showsCompactInitiative?(): boolean;
  setCompactInitiative?(on: boolean): void;
  initiativeTurnOptions?(): { banner?: boolean; movesOnTurn?: boolean };
  setInitiativeTurnOptions?(changes: { banner?: boolean }): void;
}

/** Whether Atlas's switch makes the GM's tracker the compact list: off unless Atlas says so. */
export function trackerCompact(settings: TrackerSettings | null): boolean {
  try {
    return settings?.showsCompactInitiative?.() === true;
  } catch {
    return false;
  }
}

/** The rows of the options menu the Atlas in use can carry out; none when it has neither switch. */
export function trackerOptionEntries(settings: TrackerSettings | null): MenuEntry[] {
  if (!settings) return [];
  const entries: MenuEntry[] = [];
  if (typeof settings.showsCompactInitiative === 'function' && typeof settings.setCompactInitiative === 'function') {
    entries.push({
      type: 'item', label: at('initiative.compact'), icon: 'list', checked: trackerCompact(settings), description: at('initiative.compactHint'),
      onClick: () => settings.setCompactInitiative!(!trackerCompact(settings)),
    });
  }
  if (typeof settings.initiativeTurnOptions === 'function' && typeof settings.setInitiativeTurnOptions === 'function') {
    entries.push({
      type: 'item', label: at('initiative.turnBanner'), icon: 'flag', checked: turnBannerEnabled(settings), description: at('initiative.turnBannerHint'),
      onClick: () => settings.setInitiativeTurnOptions!({ banner: !turnBannerEnabled(settings) }),
    });
  }
  return entries;
}

/** What Atlas's options menu needs of the collection's party row (`initiativeTrackerOptions`'s `party`). */
export interface PartyRowInput {
  /** The collection the map belongs to; none outside every collection (the row is left out). */
  readonly collectionId: string | null;
  /** The collection's party as Atlas's `collectionParty` reads it. */
  readonly party: readonly PartyMember[];
  readonly entries: readonly InitiativeEntry[];
  /** Adds one combatant without a token (Atlas's `addToInitiative`). */
  add(entry: Record<string, unknown>): void;
  /** Opens the collection's settings on its Party tab. */
  openParty(collectionId: string): void;
}

/**
 * Atlas's party row: adds the players at the table who are not in the fight yet; with none to add, opens the collection's
 * party to set it up (Atlas's wording: Set up the party / Add the party / Edit the party).
 */
export function partyRow(input: PartyRowInput): { label: string; onClick: () => void } | null {
  const { collectionId, party } = input;
  if (collectionId === null) return null;
  const missing = missingPartyEntries(party, input.entries as InitiativeEntry[]);
  return {
    label: party.length === 0 ? at('initiative.partySetUp') : missing.length > 0 ? at('initiative.partyAdd') : at('initiative.partyEdit'),
    onClick: () => (missing.length > 0 ? missing.forEach((entry) => input.add(entry)) : input.openParty(collectionId)),
  };
}

/** Atlas's Add enemy: an enemy without a token named by number, with the picture the collection gives enemies (when its file exists). */
export function newEnemy(entries: readonly InitiativeEntry[], imagePath: string): Record<string, unknown> {
  return { ...nextTokenlessEnemy(entries, imagePath) };
}

/**
 * Asks before the tracker is emptied, as Atlas does (`clearInitiativeAsking`): initiative is no undo step, so a cleared fight
 * cannot be brought back. An empty tracker is cleared without a question.
 */
export async function clearAsking(empty: boolean, clear: () => void): Promise<void> {
  if (!empty) {
    const confirmed = await confirmAction({
      title: at('initiative.clearTitle'),
      message: [at('initiative.clearBody')],
      confirmLabel: at('initiative.clear'),
      destructive: true,
    });
    if (!confirmed) return;
  }
  clear();
}
