// Stand-in for what Atlas's settings pages (0.21) (command-palette/*Panel.tsx, copied) take from files that build Atlas's own
// map: `storeFactory.ts` (the map view's store, which the pages reach through the running Atlas's map view instead) and
// `dice3d/diceLookRuntime.ts` (Atlas's dice renderer, which draws the colour strip's d20s; the board's dice are its own, so the
// strip shows Atlas's empty wells).
import type { App } from 'obsidian';
import type { DiceColour, DiceFont } from '../app/dice3d/diceLook';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Atlas's `ViewAtlasState` / `ViewAtlasStore`: only named as types by the copies (the copies are not type-checked). */
export type ViewAtlasState = any;
export type ViewAtlasStore = any;

/** Atlas's `DEFAULT_TOKEN_SETTINGS` (storeFactory.ts @ 0.19.0): what the token settings page shows for a map that sets none. */
export const DEFAULT_TOKEN_SETTINGS: Readonly<Record<string, unknown>> = {
  showNameplates: false,
  hiddenResources: [],
  showInstanceBadges: true,
  tokenRingSize: 1,
};

export async function renderDicePreviews(_font: DiceFont): Promise<Partial<Record<DiceColour, string>>> {
  return {};
}

// Atlas 0.21: what the palette pages reach of Atlas's own (scripts/atlasPortList.mjs). The Dice page's previews are drawn by
// Atlas's 3D dice renderer, which is Atlas's: the page shows its colours without pictures of dice.
export function useDicePreviews(_app: App | undefined, _font: DiceFont): null {
  return null;
}
export function useDicePreviewWarmUp(_app: App | undefined, _active: boolean, _request?: unknown): void {}

/** The Appearance page's pictures of each look are images in Atlas's bundle: none on the board, its cards stand without. */
export const LOOK_PICTURES: Record<string, string> = { own: '', mediaeval: '', scifi: '' };

/** Atlas 0.21's dungeon generator defaults (`dungeons/generatorSettings.ts`), for Atlas's settings' defaults; the generator is Atlas's. */
export const DEFAULT_DUNGEON_GENERATOR_SETTINGS = {
  style: 'crayon',
  view: { grid: 'dotted', smallTiles: false, water: true, props: true, shadow: true, secrets: true, monochrome: false },
  theme: 'any',
  tags: [],
  floors: 1,
  bossRoom: true,
  fiveRoom: false,
};

/** Atlas's Sidekick key layouts (`gmScreenKeysSettings.ts`) are Atlas's: kept as stored, never read here. */
export function readGmScreenKeys(stored: unknown): Record<string, unknown> | undefined {
  return typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? (stored as Record<string, unknown>) : undefined;
}
