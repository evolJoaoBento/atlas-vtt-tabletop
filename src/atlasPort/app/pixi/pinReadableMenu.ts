// Atlas source: src/app/pixi/pinReadableMenu.ts @ 0.22.0 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
import type { ContextMenuEntry } from '../react/components/context-menu/AtlasContextMenu';
import type { ViewAtlasStore } from '../../shims/paletteSettings';
import type { NotePin } from '../../shims/atlasTypes';
import { t } from '../../shims/i18n';
import { linksReadableNote } from '../tools/pinNoteLink';
import { linkedMapPath } from '../services/sceneLinks';

/**
 * The pin menu's "Reveal to players". A pin that links a note lets players read it once they find it,
 * off until the GM turns it on. A pin that links a scene is an entrance players may take from the
 * world map, on until the GM hides it (`gmOnly`), so campaigns made before the switch keep theirs.
 * None for a pin that links a folder of encounters.
 */
export function readablePinEntry(store: ViewAtlasStore, pin: NotePin): ContextMenuEntry | null {
  if (linkedMapPath(pin.notePath) !== null) {
    const shown = pin.gmOnly !== true;
    return {
      type: 'item',
      label: t('pinMenu.readable'),
      icon: 'door-open',
      checked: shown,
      onClick: () => store.getState().patchObject('pins', pin.id, { gmOnly: shown ? true : undefined }),
    };
  }
  if (!linksReadableNote(pin)) return null;
  const readable = pin.readable === true;
  return {
    type: 'item',
    label: t('pinMenu.readable'),
    icon: 'book-open',
    checked: readable,
    onClick: () => store.getState().patchObject('pins', pin.id, { readable: readable ? undefined : true }),
  };
}
