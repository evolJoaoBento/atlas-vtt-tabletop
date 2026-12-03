// Atlas source: src/app/pixi/utils/pinActions.ts @ 0.22.0 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
import type { NotePin } from '../../../shims/atlasTypes';
import type { PinActionEventDetail } from '../../../shims/atlasTypes';

/** Asks the note pin tool of the view whose store holds `pin` to open or edit it, or to preview its note at `at`. */
export function dispatchPinAction(action: PinActionEventDetail['action'], pin: NotePin, store: object, at?: { x: number; y: number }): void {
  window.dispatchEvent(new CustomEvent('atlas-pin-action', { detail: { action, pin, store, ...(at && { at }) } }));
}
