/**
 * Atlas's map shortcuts on the 3D board: which of the GM's Atlas key bindings does what on the board. Pure.
 *
 * The board's camera keeps W/A/S/D/Q/E (the user's call, 2026-11-20), so an Atlas binding that is one of those letters
 * works with Shift added on the board (`boardBinding`): Shift+A opens the asset manager. Every other binding is Atlas's
 * as the GM set it (the Wall tool's W is Shift+W). Atlas's Text tool lives only on its 2D map: its key opens that map with
 * the tool chosen (`text`); its Soundboard is the Sound page, which the board hosts (`soundPage`). The ambient Sound tool
 * (`audio`) is withheld from Atlas 0.22's release, so it has no key.
 */
import { matchesHotkey, type MapHotkeyId } from '../atlasPort/app/keyboard/mapHotkeys';
import type { MeasureMode } from '../atlasPort/app/measure/measureTypes';
import { MEASURE_MODES } from './measureOptions';

/** The keys that move and turn the board's camera (`board.ts`), lower case as `KeyboardEvent.key` gives them. */
export const CAMERA_KEYS: readonly string[] = ['w', 'a', 's', 'd', 'q', 'e'];

/** An Atlas binding as the board takes it: a camera letter gets Shift, anything else is left as it is. */
export function boardBinding(binding: string | null): string | null {
  if (!binding) return null;
  return CAMERA_KEYS.includes(binding) ? `Shift+${binding}` : binding;
}

/**
 * The key an Atlas shortcut `id` has on the board. Atlas's Sound page is S, which takes Shift here (the camera has S), and
 * that is Silence's key (Shift+S): the Sound page takes Alt as well (Alt+Shift+S) wherever the two would be the same key.
 * `silence` is the GM's Silence binding.
 */
export function boardKeyFor(id: string, binding: string | null, silence: string | null): string | null {
  const key = boardBinding(binding);
  if (id !== 'soundPage' || !key || key !== boardBinding(silence)) return key;
  return key.replace(/^(Mod\+)?/, '$1Alt+');
}

/** What an Atlas shortcut does on the board. */
export type BoardHotkeyAction =
  | 'help' | 'measure' | 'diceTray' | 'diceLog' | 'sceneSwitcher' | 'dashboard' | 'nextMood' | 'silence'
  | 'fitMap' | 'fitToken' | 'levelUp' | 'levelDown' | 'selectAll' | 'delete' | 'copy' | 'cut' | 'paste' | 'duplicate' | 'fog' | 'pin' | 'draw' | 'erase' | 'wall' | 'text' | 'soundPage' | 'brushSmaller' | 'brushLarger' | 'gmView' | 'peek';

/**
 * Atlas's shortcuts that do something on the board: these here, Atlas's tools the board opens (`atlasTools.ts`), undo and
 * redo, and the keys the board handles itself (Move, Keep, Escape, the initiative tracker and its turns). The shortcut
 * help lists these alone.
 */
const ON_BOARD: ReadonlySet<MapHotkeyId> = new Set<MapHotkeyId>([
  'help', 'palette', 'assets', 'lootRoller', 'undo', 'redo', 'redoAlt', 'cancel', 'move', 'measure', 'measureKeep',
  'initiative', 'previousTurn', 'nextTurn', 'diceTray', 'diceLog', 'sceneSwitcher', 'dashboard', 'nextMood', 'silence',
  'fitMap', 'fitToken', 'levelUp', 'levelDown', 'selectAll', 'delete', 'deleteAlt', 'copy', 'cut', 'paste', 'duplicate',
  // The fog tool (Edit mode): its key, and the keys that size its brush while it is on.
  'fog', 'drawSmaller', 'drawLarger',
  // Atlas's Note Pin tool.
  'pin',
  // Atlas's Draw tool and its eraser (Shift+E on the board: E turns the camera).
  'draw', 'erase',
  // Atlas's Wall tool (Shift+W on the board: W moves the camera), Walls mode.
  'wall',
  // Atlas's Text tool: the key opens Atlas's 2D map with it chosen (the board has no text of its own). The Sound page (S, Alt+Shift+S
  // here since Shift+S is Silence) is hosted on the board.
  'text', 'soundPage',
  // The GM view switch (Atlas's D, Shift+D here): the board's players' look.
  'gmView',
  // The lighting peek (Atlas's H): held, the board shows the players' look; a button of the bar's end for a finger.
  'lightingPeek',
  // Atlas's widget keys: hold 1-5 for the widget at that place, and while it is held + / = / - step it, Space and R run a timer
  // (the widget bar takes them before the board's keys, widgetKeys.ts). None is a camera letter, so Atlas's bindings stand.
  'widget1', 'widget2', 'widget3', 'widget4', 'widget5', 'increase', 'increaseAlt', 'decrease', 'timerPlayPause', 'timerReset',
]);

/** Whether Atlas's shortcut `id` does something on the board. */
export function worksOnBoard(id: string): boolean {
  return ON_BOARD.has(id as MapHotkeyId);
}

/** The board's own keys, for the shortcut help: a heading, then what each key does. */
export const BOARD_OWN_KEYS: ReadonlyArray<{ heading: string; keys: ReadonlyArray<{ does: string; keys: string; when?: string }> }> = [
  {
    heading: 'Tabletop: camera',
    keys: [
      { does: 'Move the camera', keys: 'W A S D / Arrow keys' },
      { does: 'Turn the camera', keys: 'Q / E' },
      { does: 'Frame the whole map', keys: 'Home' },
    ],
  },
  {
    heading: 'Tabletop: board',
    keys: [
      { does: 'Send a carried token up or down a level', keys: '↑ / ↓ or Page Up / Page Down', when: 'while dragging' },
      { does: 'Show wall height handles', keys: 'Ctrl/Cmd', when: 'held over a wall' },
      { does: 'Show wall width handles', keys: 'Alt/Option', when: 'held over a wall' },
      { does: 'Erase with the water brush', keys: 'Alt', when: 'held' },
      { does: 'Fog tool: erase instead (add, with the eraser)', keys: 'Alt', when: 'held' },
      { does: 'Fog tool: a square, polygon edges in eighths of a turn (Constrain)', keys: 'Shift', when: 'held' },
      { does: 'Fog tool: place a point freely (Snap)', keys: 'Ctrl/Cmd', when: 'held' },
      { does: 'Fog tool: close the polygon', keys: 'Enter', when: 'polygon shape' },
      { does: "Fog tool: take back the polygon's last corner", keys: 'Backspace / Undo key', when: 'polygon shape' },
      { does: 'Fog tool: drop the polygon', keys: 'Escape', when: 'polygon shape' },
      { does: 'Draw tool: a line in 15° steps, a square, a circle, the pen straight (Constrain)', keys: 'Shift', when: 'held' },
      { does: 'Draw tool: place a point freely (Snap)', keys: 'Alt', when: 'held' },
      { does: 'Draw tool: end a line placed click by click', keys: 'Enter', when: 'Line mode' },
      { does: "Draw tool: a line's next corner, or take its last back", keys: 'Space / Backspace', when: 'Line mode' },
      { does: 'Draw tool: drop the shape under way', keys: 'Escape' },
      { does: 'Wall tool: place a wall end on a wall end close by (Snap)', keys: 'Alt', when: 'held, turns Snap around' },
      { does: 'Wall tool: keep the chain going / continue from a wall end / split a wall', keys: 'Shift + click' },
      { does: 'Wall tool: add a wall to the selection', keys: 'Ctrl/Cmd + click' },
      { does: 'Wall tool: end the chain', keys: 'Enter / double click' },
      { does: "Wall tool: take the chain's last corner back", keys: 'Backspace' },
      { does: 'Wall tool: remove the selected walls', keys: 'Delete / Backspace' },
      { does: 'Wall tool: drop the chain, then the selection', keys: 'Escape' },
      { does: 'Finish a shape', keys: 'Enter', when: 'Shapes tool' },
      { does: "Remove a shape's corner", keys: 'Delete / Backspace', when: 'Shapes tool' },
    ],
  },
  {
    heading: "Tabletop: through a token's eyes",
    keys: [
      { does: 'Cast a spell', keys: 'F' },
      { does: 'Step back, or leave the eyes', keys: 'Escape' },
    ],
  },
];

/** Atlas's shortcut ids behind each action, in the order they are tried (Delete has two keys, as in Atlas). */
const ACTION_KEYS: ReadonlyArray<readonly [BoardHotkeyAction, MapHotkeyId]> = [
  ['help', 'help'],
  ['measure', 'measure'],
  ['diceTray', 'diceTray'],
  ['diceLog', 'diceLog'],
  ['sceneSwitcher', 'sceneSwitcher'],
  ['dashboard', 'dashboard'],
  ['nextMood', 'nextMood'],
  ['silence', 'silence'],
  ['fitMap', 'fitMap'],
  ['fitToken', 'fitToken'],
  ['levelUp', 'levelUp'],
  ['levelDown', 'levelDown'],
  ['selectAll', 'selectAll'],
  ['delete', 'delete'],
  ['delete', 'deleteAlt'],
  ['copy', 'copy'],
  ['cut', 'cut'],
  ['paste', 'paste'],
  ['duplicate', 'duplicate'],
  ['fog', 'fog'],
  ['pin', 'pin'],
  ['draw', 'draw'],
  ['erase', 'erase'],
  ['wall', 'wall'],
  ['text', 'text'],
  ['soundPage', 'soundPage'],
  ['brushSmaller', 'drawSmaller'],
  ['brushLarger', 'drawLarger'],
  ['gmView', 'gmView'],
  ['peek', 'lightingPeek'],
];

/** The action a key stands for on the board, read with the GM's Atlas bindings (`binding(id)`), or null. */
export function boardHotkeyAction(event: KeyboardEvent, binding: (id: MapHotkeyId) => string | null): BoardHotkeyAction | null {
  for (const [action, id] of ACTION_KEYS) {
    const key = boardKeyFor(id, binding(id), binding('silence'));
    // A held brush key goes on sizing the brush (Atlas's `repeats`); every other key acts once.
    if (key && matchesHotkey(event, key, action === 'brushSmaller' || action === 'brushLarger')) return action;
  }
  return null;
}

/**
 * The measure mode Atlas's Measure key steps to while the tool is already chosen: the next in the bar's order, the
 * first after the last, passing over Ranges while it cannot be chosen (`nextMeasureMode` in Atlas).
 */
export function nextBoardMeasureMode(mode: MeasureMode, ranges: boolean): MeasureMode {
  const modes = ranges ? MEASURE_MODES : MEASURE_MODES.filter((one) => one !== 'ranges');
  const index = modes.indexOf(mode);
  return modes[(index + 1) % modes.length] ?? 'ruler';
}
