// Atlas source: src/app/online/gmScreen/openSidekick.ts @ 0.23.0 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
import { askForGmScreenPanel, gmScreenHost } from './gmScreenSlot.ts';

/** What opening Sidekick needs of a map view's store. */
interface DMScreenStore {
  getState(): { setDMScreenOpen(open: boolean): void };
}

/** Whether Sidekick can be opened: online play is loaded, as the DM screen's control needs. */
export const sidekickAvailable = (): boolean => gmScreenHost() !== null;

/** Opens the DM screen of the map whose store this is, with Sidekick's panel shown. */
export function openSidekick(store: DMScreenStore): void {
  askForGmScreenPanel(store);
  store.getState().setDMScreenOpen(true);
}
