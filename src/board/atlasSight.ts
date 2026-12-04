/**
 * What players are shown of a lit scene, as Atlas works it out (sight follows Atlas, fusion 4D): the answer of the
 * shared player visibility reader (`packages/atlas-host/src/lighting`) for the Atlas tab that holds the map, in the
 * board's terms. The board works out no sight of its own.
 */
import type { PlayerVisibility } from '../../packages/atlas-host/src/index';
import type { ConeSight } from './coneShade';

/** Where players see the map, cell by cell (1 = shown), `cellSize` world px square from the map's top-left corner. */
export interface SightCells {
  readonly cellSize: number;
  readonly cols: number;
  readonly rows: number;
  readonly shown: Uint8Array;
}

export type BoardSight =
  /** Lighting hides nothing: the scene is unlit. */
  | { readonly kind: 'unlit' }
  /** Not known yet (the host is loading, another map, the lighting switching): players are shown nothing. */
  | { readonly kind: 'pending' }
  | {
    readonly kind: 'ready';
    /** The tokens Atlas shows players (a token it only senses is outlined there, and left out here). */
    readonly seen: ReadonlySet<string>;
    /** Whether players see the map at (x, y). */
    seenAt(x: number, y: number): boolean;
    readonly cells: SightCells;
    /** What tokens see now, without the explored memory folded in (null: the picture shows no memory, or it could not be told apart). */
    readonly live: SightCells | null;
    /**
     * What players are shown of the levels below through the shown level's openings (Atlas's own below perception, read by the shared
     * reader): the cells of each level's ground that show (a level not listed shows nothing), and the tokens perceived there. Empty
     * where Atlas draws no level below.
     */
    readonly below: BelowSights;
    /**
     * The regions of the view's sight that show the map, where some is cut to a vision cone (`coneShade.ts`): the sides of the cone fade
     * inside it, as Atlas's sight picture does. Absent where no cone is in play, and for a sight that cannot be read.
     */
    readonly cones?: ConeSight | null;
  };

/** What players are shown of the levels below the shown one. */
export interface BelowSights {
  /** By level id: where that level's ground is shown (1), through an opening, in sight and light and not under its fog. */
  readonly levels: ReadonlyMap<string, SightCells>;
  /** The tokens of those levels players perceive (a token the GM hid is never among them). */
  readonly tokens: ReadonlySet<string>;
}

export const NO_BELOW: BelowSights = Object.freeze({ levels: new Map<string, SightCells>(), tokens: new Set<string>() });

export const UNLIT: BoardSight = Object.freeze({ kind: 'unlit' });
export const PENDING: BoardSight = Object.freeze({ kind: 'pending' });

/** Whether the raster shows the map at (x, y); nowhere off it. */
export function cellShown(cells: SightCells, x: number, y: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) return false;
  const col = Math.floor(x / cells.cellSize);
  const row = Math.floor(y / cells.cellSize);
  return col < cells.cols && row < cells.rows && cells.shown[row * cells.cols + col] === 1;
}

/** Atlas's answer in the board's terms. */
export function boardSightOf(visibility: PlayerVisibility, live: PlayerVisibility | null = null): BoardSight {
  if (visibility.status === 'unlit') return UNLIT;
  if (visibility.status !== 'ready') return PENDING;
  const cells = visibility.darkness;
  const seen = new Set(Object.entries(visibility.tokens).filter(([, perception]) => perception === 'seen').map(([id]) => id));
  // The memory the picture shows is told apart only where it shows some and the same picture without it is ready too.
  const seenNow = visibility.showsExplored && live?.status === 'ready' ? live.darkness : null;
  const below = visibility.below;
  const belowSights: BelowSights = !below ? NO_BELOW : Object.freeze({
    levels: new Map(Object.entries(below.levels).map(([id, level]) => [id, level as SightCells])),
    tokens: new Set(Object.entries(below.tokens).filter(([, perception]) => perception === 'seen').map(([id]) => id)),
  });
  return Object.freeze({ kind: 'ready', seen, cells, live: seenNow, below: belowSights, seenAt: (x: number, y: number) => cellShown(cells, x, y) });
}
