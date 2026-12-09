// Stand-in for Atlas's services/SettingsService.ts @ 0.15.0 (AGPL-3.0) in the copies: `forApp` hands over Atlas's own running
// settings (its hotkeys and stored settings, followed as they change). Atlas's guided tours are not shown on the board.
import type { App } from 'obsidian';
import { AtlasBridge } from '../../atlasBridge';
import { DEFAULT_MAP_HOTKEYS } from '../app/keyboard/mapHotkeys';
import { DEFAULT_SETTINGS } from '../app/services/atlasSettings';

export type TutorialId = string;

/** What Atlas 0.22's `get(name)` reads where there is no Atlas to ask: its defaults (no tours, the dice look as one record, the tracker's turn options). */
function preferenceDefault(name: string): unknown {
  const settings = DEFAULT_SETTINGS as unknown as Record<string, unknown>;
  switch (name) {
    case 'onboarding': return { enabled: false, completed: {}, tokenImported: false };
    case 'diceLook': return { colour: settings.diceColour, font: settings.diceFont };
    case 'initiativeTurnOptions': return { banner: true, movesOnTurn: false };
    case 'initiativeLayout': return { fromTurn: true, dock: 'right', edges: ['right'], facesPlayers: false };
    case 'initiativeCompact': case 'toolbarAutoHide': case 'playerView4k': return false;
    default: return settings[name];
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Atlas's `AtlasSettings` (services/SettingsService.ts): only named as a type by the copies (not type-checked). */
export type AtlasSettings = any;

export interface SettingsService {
  getHotkeys(): Record<string, string>;
  getSetting(key: string): any;
  onChange(listener: () => void): () => void;
  isExperimentalOn(feature: string): boolean;
  shouldShowTutorial(id: TutorialId): boolean;
  completeTutorial(id: TutorialId): void;
  /** Whatever else Atlas's running service has: the settings pages (grid, player view, dice, graphics...) call it as it is. */
  [member: string]: any;
}

export const SettingsService = {
  /** Atlas's own running settings service (its pages read and write it, so the map and the board agree). */
  forApp(app: App | undefined): SettingsService | undefined {
    if (!app) return undefined;
    const atlas = new AtlasBridge(app).settings() as Record<string, any> | null;
    const call = (name: string, ...args: unknown[]): any => (typeof atlas?.[name] === 'function' ? atlas[name](...args) : undefined);
    // What the board answers itself: Atlas's keys as the GM set them (Atlas's defaults without Atlas); an empty record for a
    // setting without Atlas, so the copies read every field as unset; no guided tours.
    const own: Record<string, any> = {
      getHotkeys: () => call('getHotkeys') ?? { ...DEFAULT_MAP_HOTKEYS },
      getSetting: (key: string) => call('getSetting', key) ?? {},
      get: (name: string) => call('get', name) ?? preferenceDefault(name),
      onChange: (listener: () => void) => call('onChange', listener) ?? (() => {}),
      isExperimentalOn: (feature: string) => call('isExperimentalOn', feature) === true,
      shouldShowTutorial: () => false,
      completeTutorial: () => {},
    };
    return new Proxy(own, {
      get(target, key) {
        if (typeof key !== 'string' || key in target) return Reflect.get(target, key);
        const member = atlas?.[key];
        // A member Atlas lacks (no Atlas, an older one) does nothing and answers nothing.
        return typeof member === 'function' ? member.bind(atlas) : atlas ? member : () => undefined;
      },
    }) as SettingsService;
  },
};

/** The layout the board's player window draws the players' list by: edges at the window's top and bottom, never down a side. */
export interface WindowListLayout {
  fromTurn: boolean;
  dock: 'top' | 'bottom';
  edges: readonly ('top' | 'bottom')[];
  facesPlayers: boolean;
}

/**
 * How the board's player window lays out Atlas's players' initiative list, from the GM's What players see (Horizontal and
 * Mirrored initiative, `initiativeLayout`), followed as it changes. A window has no room for a column down a side (the
 * widgets stand there), so the list is always a row: the right column reads as the Baldur's Gate row across the top (the
 * board's own look from the first); Horizontal initiative as Atlas's row across the bottom; Mirrored initiative adds the
 * row for the far side of the table, across the top turned around (180 degrees: each copy faces the players at its edge,
 * as Atlas's player window does). The widgets read it too: with a row they stand as a column down the right edge.
 */
export function windowListLayout(layout: Partial<{ fromTurn: boolean; edges: readonly string[]; facesPlayers: boolean }> | undefined): WindowListLayout {
  const fromTurn = layout?.fromTurn !== false;
  const edges = Array.isArray(layout?.edges) ? layout.edges : ['right'];
  const row = edges.some((edge) => edge === 'top' || edge === 'bottom');
  const mirrored = edges.length > 1;
  if (!row) return mirrored ? { fromTurn, dock: 'top', edges: ['top', 'bottom'], facesPlayers: true } : { fromTurn, dock: 'top', edges: ['top'], facesPlayers: false };
  // Atlas's own row layouts: bottom alone, or top and bottom, each turned to face its players
  const listed = (['top', 'bottom'] as const).filter((edge) => edges.includes(edge));
  return { fromTurn, dock: listed[0], edges: listed, facesPlayers: layout?.facesPlayers !== false };
}

export function playerWindowSettings(app: App | undefined): SettingsService | undefined {
  const settings = SettingsService.forApp(app);
  if (!settings) return settings;
  const layout = (): WindowListLayout => windowListLayout((settings as any).get('initiativeLayout'));
  return new Proxy(settings, {
    get(target, key) {
      if (key === 'initiativeLayout') return layout;
      // Atlas 0.22 reads a preference by name: the same layout.
      if (key === 'get') return (name: string) => (name === 'initiativeLayout' ? layout() : (Reflect.get(target, 'get') as (name: string) => unknown)(name));
      return Reflect.get(target, key);
    },
  });
}
