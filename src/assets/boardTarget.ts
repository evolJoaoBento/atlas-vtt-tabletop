/**
 * The 3D board as Atlas's asset manager sees it. Atlas's spawn code (copied, src/atlasPort/app) asks for "the map view"
 * (`loadAtlasView`, whose stand-in answers with `boardAtlasView`) and places tokens around its viewport's centre with its
 * grid, then adds them to its store in one write. Here the viewport's centre is the board camera's, the grid is the
 * map's, and the store's `addTokens` writes through the board's `TokenWriter` (Atlas's own store when Atlas holds the map).
 * So Atlas's own layout, hit point rolls, vision defaults and encounter formations run unchanged against the board.
 */
import type { WorkspaceLeaf } from 'obsidian';
import { snapPoint } from '../board/geometry';
import type { BoardGrid } from '../board/mapModel';
import type { TokenWriter } from '../board/tokenWriter';
import { placeCombatantOnMap } from '../atlasPort/app/initiative/placeCombatant';
import type { AtlasView } from '../atlasPort/shims/atlasTypes';

export interface BoardSpawnHost {
  leaf: WorkspaceLeaf;
  writer: TokenWriter;
  /** The map the board shows; null while none. */
  mapPath(): string | null;
  /** The point of the map the camera looks at, in map pixels. */
  centre(): { x: number; y: number };
  grid(): BoardGrid | null;
  /** The map's tokens as its file holds them (for laying out tokens beside the map). */
  tokens(): Record<string, Record<string, unknown>>;
  /** Selects tokens on the board (once they stand on it). */
  select(ids: readonly string[]): void;
  /** Puts tokens into the initiative tracker and opens it. */
  joinInitiative(ids: readonly string[]): Promise<void>;
  /** Puts a token kept beside the map on it at (x, y), through Atlas's `placeOffMapToken` (the card menu's Place on Map). */
  placeOffMapToken?(id: string, x: number, y: number): void;
  /**
   * Lets the GM place a token by hand (Atlas's `TokenPlacer`, the card menu's Place on Map): it follows the pointer until a click puts it
   * down, which calls `commit`; resolves with the ids written, none when put away. Absent where the board cannot.
   */
  placeByHand?(request: { tokens: ReadonlyArray<Record<string, unknown>>; commit(tokens: Array<Record<string, unknown>>): string[] }): Promise<string[]>;
  /** Shows another scene on the board. */
  openMap(path: string): Promise<void>;
  /** Tokens the asset manager asked for could not be added (Atlas does not hold the map): the board says so. */
  refused?(error: unknown): void;
}

let current: BoardSpawnHost | null = null;

/** The board the asset manager acts on (the one it was opened over); null closes the way. */
export function setSpawnBoard(host: BoardSpawnHost | null): void {
  current = host;
}

export function spawnBoard(): BoardSpawnHost | null {
  return current;
}

/** Atlas's grid system, as its spawn code uses it: the options and where a token of a size snaps. */
function gridSystemOf(grid: BoardGrid): { getOptions(): { type: string; size: number; offsetX: number; offsetY: number; enabled: boolean }; snapTokenCenter(x: number, y: number, size: number): { x: number; y: number } } {
  return {
    getOptions: () => ({ type: grid.type, size: grid.size, offsetX: grid.offsetX, offsetY: grid.offsetY, enabled: grid.enabled }),
    snapTokenCenter: (x, y, size) => snapPoint({ ...grid, snap: true }, x, y, size),
  };
}

/** The board dressed as the members of an Atlas map view that Atlas's spawn code reads; null without a board and map. */
export function boardAtlasView(host: BoardSpawnHost | null = current, byHand = false): unknown {
  const path = host?.mapPath();
  if (!host || !path) return null;
  const grid = host.grid();
  const viewport = {
    screenWidth: 2, screenHeight: 2, scale: { x: 1 },
    toWorld: () => host.centre(),
  };
  const state = () => ({
    mapPath: path,
    isMapLoading: false,
    grid: grid ? { size: grid.size, snapToGrid: grid.snap } : null,
    objects: { tokens: host.tokens() },
    addTokens: (inputs: ReadonlyArray<Record<string, unknown>>): string[] => {
      const { ids, done } = host.writer.addTokensNow(path, inputs);
      void Promise.resolve(done).catch((error: unknown) => {
        if (host.refused) host.refused(error);
        else console.error('Tabletop: could not add the tokens', error);
      });
      return ids;
    },
    setSelection: (ids: readonly string[]) => host.select(ids),
    placeOffMapToken: (id: string, x: number, y: number) => host.placeOffMapToken?.(id, x, y),
  });
  return {
    leaf: host.leaf,
    getStore: () => ({ getState: state, subscribe: () => () => {} }),
    serviceManager: {
      getRendererService: () => ({
        getViewport: () => viewport,
        getGridSystem: () => (grid?.enabled ? gridSystemOf(grid) : null),
        // Only the card menu's Place on Map has the GM place by hand: the asset manager's tokens land where it laid them out.
        getRenderer: () => (byHand && host.placeByHand ? { getTokenPlacer: () => ({ place: (request: Parameters<NonNullable<BoardSpawnHost['placeByHand']>>[0]) => host.placeByHand!(request) }) } : null),
      }),
    },
  };
}

/**
 * Atlas's card menu row Place on Map (`placeCombatantOnMap`, copied) on the board: the token follows the pointer and a click
 * puts it down, on the grid where tokens snap (`TokenPlacer`'s way); where the board cannot hold it, it lands in the middle
 * of what the GM sees, as the asset manager's tokens do.
 */
export function placeOnBoard(host: BoardSpawnHost, tokenId: string): void {
  const view = boardAtlasView(host, true);
  if (view) placeCombatantOnMap(view as AtlasView, tokenId);
}
