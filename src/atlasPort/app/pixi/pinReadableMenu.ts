// Atlas source: src/app/pixi/pinReadableMenu.ts @ 0.21.3 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
import type { ContextMenuEntry } from '../react/components/context-menu/AtlasContextMenu';
import type { ViewAtlasStore } from '../../shims/paletteSettings';
import type { NotePin } from '../../shims/atlasTypes';
import { t } from '../../shims/i18n';
import { linksReadableNote } from '../tools/pinNoteLink';

/** The pin menu's switch that lets players read the pin's note once they find it; none for a pin that links a scene. */
export function readablePinEntry(store: ViewAtlasStore, pin: NotePin): ContextMenuEntry | null {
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
