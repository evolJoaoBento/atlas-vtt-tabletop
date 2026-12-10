/**
 * A pin's right-click menu on the GM's board when no Atlas view holds its map: Atlas's own "Reveal to players" row
 * (`readablePinEntry`, ported: same label, icon and write). For a pin that links a note it is ticked when players may
 * read it online (`readable`, off until the GM turns it on); for a pin that opens another map it is ticked until the GM
 * unticks it (`gmOnly`, the entrance players may take from Atlas Online's world map). Atlas offers none for a pin that
 * links a folder of encounters. Pure.
 */
import { readablePinEntry } from '../atlasPort/app/pixi/pinReadableMenu';
import type { MenuEntry } from './atlasMenu';
import type { BoardPin } from './mapModel';

/** Atlas's encounters (`atlas-vtt/collections/<collection>/encounters/…`), which a pin rolls rather than opens. */
const ENCOUNTER = /^atlas-vtt\/collections\/[^/#]+\/encounters(?:\/[^#]*)?$/;

/** Whether players could read the pin's note: it links one (with or without a heading), not a map nor an encounter. */
export function canBeReadable(notePath: string | null): boolean {
  if (!notePath) return false;
  const hash = notePath.indexOf('#');
  const link = (hash < 0 ? notePath : notePath.slice(0, hash)).trim();
  if (link === '' || link.toLowerCase().endsWith('.atlasmap')) return false;
  return !(ENCOUNTER.test(link) && !link.toLowerCase().endsWith('.json'));
}

/**
 * The pin's menu: Atlas's "Reveal to players" where it offers it; nothing else (Atlas's own pin menu has the rest).
 * `patch` receives the fields Atlas's row writes (`{ readable }` or `{ gmOnly }`, a field set to undefined being dropped).
 */
export function pinMenuEntries(pin: BoardPin, patch: (changes: Record<string, unknown>) => void): MenuEntry[] {
  if (!pin.notePath) return [];
  const store = { getState: () => ({ patchObject: (_kind: string, _id: string, changes: Record<string, unknown>) => patch(changes) }) };
  const entry = readablePinEntry(store as never, { ...pin, notePath: pin.notePath } as never);
  return entry ? [entry as MenuEntry] : [];
}
