/**
 * What the dice tray's saved rolls need of the board and of Atlas, and what the tray asks of their panel. Kept apart from the
 * panel itself (`savedRollsPanel.tsx`: Atlas's React panel, its editor and tour, copied), so the tray of the players' board
 * (`playerBoard.ts`, also bundled for Connect's web page), which has no saved rolls, does not carry it.
 */
import type { App } from 'obsidian';
import type { DiceShelf, ShelfChange } from '../atlasPort/app/react/components/dice/diceShelf';
import type { DiceRules } from './rollRules';
import type { SavedRoll } from './savedRolls';
import type { MenuEntry, IconPainter } from '../board/atlasMenu';

/** What the panel needs of the board and of Atlas. */
export interface SavedRollsHost {
  /** Obsidian's app: Atlas's dice sets (the flask) and its tour are read through it. */
  app: App;
  /** The shelf of the board's collection, read now; null where saved rolls are not offered (an older Atlas, a map in no collection). */
  shelf(): DiceShelf | null;
  /** The collection's dice rules: a formula is checked against what these dice can throw. */
  rules(): DiceRules;
  /** Writes a change to the collection's settings, through Atlas. */
  write(change: ShelfChange): Promise<void>;
  /** Hears the collection's settings change (here or in Atlas); returns how to stop. */
  onChange(listener: () => void): () => void;
  /** Throws a saved roll (the tray steps aside for it); the reason in words where it cannot be thrown. */
  roll(preset: SavedRoll): string | null;
  /** Whether the panel stands open: remembered by this device, as Atlas remembers it. */
  isOpen(): boolean;
  setOpen(open: boolean): void;
  /** Atlas's menu at a point (the tray's dice row uses it). */
  menu(entries: MenuEntry[], at: { x: number; y: number }): void;
  icon: IconPainter;
  /** A picture of a die of the pack chosen, by its faces; null where there is none. */
  picture(sides: number): string | null;
  /** Tells the GM what could not be done. */
  warn(message: string): void;
}

/** What the tray asks of the saved rolls' panel. */
export interface SavedRollsPanelView {
  /** Whether saved rolls are offered now (they stay out where the shelf is none). */
  readonly available: boolean;
  readonly isOpen: boolean;
  /** Opens or shuts the panel (P in the tray, the bookmark at its foot); remembered. */
  toggle(): void;
  /** The panel as the shelf and its own state say. */
  sync(): void;
  /** The tray's roll as it is now: what a new saved roll starts from, until the formula is typed in. */
  setTrayFormula(text: string): void;
  dispose(): void;
}

/** The saved rolls a tray offers: the host, and how their panel is put in the tray. */
export interface SavedRollsOffer extends SavedRollsHost {
  mount(tray: HTMLElement, host: SavedRollsHost): SavedRollsPanelView;
}

const svg = (body: string): string => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
/** Lucide's `bookmark` (ISC): the tray's button for the saved rolls. */
export const BOOKMARK_SVG = svg('<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>');
