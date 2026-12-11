// Atlas source: src/app/pixi/pinOpenLook.ts @ 0.23.0 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
import type { NotePin } from '../../shims/atlasTypes';
import { isEncounterFolderLink } from '../links/atlasLinkTargets';
import { t } from '../../shims/i18n';

/** What opening `pin` does, as its menus name it: open its note or scene, or roll one of its folder's encounters. */
export function pinOpenLook(pin: Pick<NotePin, 'notePath'>): { label: string; icon: string } {
  return isEncounterFolderLink(pin.notePath)
    ? { label: t('pinMenu.rollEncounter'), icon: 'dices' }
    : { label: t('pinMenu.open'), icon: 'file-text' };
}
