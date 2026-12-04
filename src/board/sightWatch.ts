/**
 * Follows what Atlas shows players of a board's lit scene (fusion 4D): the shared player visibility reader
 * (`packages/atlas-host/src/lighting`, the one Connect sends players from) read from the Atlas tab that holds the map,
 * again whenever it may have changed, handed to the board as `BoardSight`s.
 *
 * Fails closed: a scene saved lit whose Atlas tab is not there, not on this map, or shows another level than the board
 * is `pending` (players are shown nothing); one saved unlit is `unlit`.
 */
import { atlasMapSize, playerVisibilityApi, type LightingApi, type LightingView, type PlayerVisibility } from '../../packages/atlas-host/src/index';
import type { AtlasView } from '../atlas';
import { boardSightOf, PENDING, UNLIT, type BoardSight } from './atlasSight';
import type { ExploredShapes } from '../atlasPort/app/vision/exploredShapes';
import { LiveSight, lightingOf } from './exploredSight';
import { coneSightOf } from './coneShade';
import { LiftSight, NO_LIFT, type LiftShapes } from './liftSight';
import { resolveLevel } from './levels';
import type { BoardLevel } from './levels';

/** What the watch reads of the board's map. */
export interface SightMap {
  readonly path: string;
  readonly lighting: { readonly enabled?: boolean } | null | undefined;
  /** The level the board shows (null: the scene's only one). */
  readonly level: string | null;
  /** The scene's levels, in Atlas's order. */
  readonly levels: readonly BoardLevel[];
}

type HostView = AtlasView & { readonly renderer?: unknown };

/** Whether `view` holds `map` loaded, on the level the board shows. */
export function hostShows(view: HostView | null, map: SightMap): boolean {
  if (!view) return false;
  const state = view.atlasStore.getState() as unknown as { mapPath?: string | null; mapLoaded?: boolean; isMapLoading?: boolean; viewedLevel?: string | null };
  if (state.mapPath !== map.path || state.mapLoaded === false || state.isMapLoading === true) return false;
  // Atlas reads an unset or unknown level as the scene's first.
  return map.level === null || resolveLevel(map.levels, state.viewedLevel) === resolveLevel(map.levels, map.level);
}

/** The answer where Atlas cannot give one: nothing for a scene saved lit, no sight for one saved unlit. */
export function withoutHost(map: SightMap | null): BoardSight {
  return map?.lighting?.enabled === true ? PENDING : UNLIT;
}

/** `sight` with the cones of the view's sight (those of `only`'s token for a point of view): the same answer where none is in play or it is not ready. */
export function withCones(answer: BoardSight, sight: unknown, only: string | null): BoardSight {
  if (answer.kind !== 'ready' || sight === null || sight === undefined) return answer;
  const cones = coneSightOf(sight, only);
  return cones ? Object.freeze({ ...answer, cones }) : answer;
}

export class SightWatch {
  private view: HostView | null = null;
  private map: SightMap | null = null;
  private pov: string | null = null;
  private stop: (() => void) | null = null;
  /** The last answer handed out, for a board made anew (`replay`). */
  private last: [BoardSight, BoardSight | null] | null = null;
  private readonly disposers = new Set<() => void>();
  private readonly api: LightingApi;
  /**
   * The same reader over the same view told that its scene keeps no explored memory: its answer is what tokens see now, which the board
   * needs apart from the memory to draw the remembered look. Asked only while the first answer shows memory.
   */
  private readonly liveApi: LightingApi;
  private memoryless: { of: HostView; view: LightingView } | null = null;

  private readonly answer: (players: BoardSight, pov: BoardSight | null) => void;
  /** What Atlas's lighting records of what tokens see, when it is new: handed on to the board's explored memory (`sighted`). */
  private readonly live = new LiveSight();
  /** Where senses of the view's tokens perceive dim light as bright (Atlas's `ambientLift`), when that is new: handed on to the board. */
  private readonly lift = new LiftSight();

  constructor(answer: (players: BoardSight, pov: BoardSight | null) => void, private readonly sighted?: (shapes: ExploredShapes) => void, private readonly lifted?: (shapes: LiftShapes) => void) {
    this.answer = (players, pov) => { this.last = [players, pov]; answer(players, pov); };
    const shared = {
      label: 'Tabletop',
      mapSize: (view: LightingView) => atlasMapSize(view),
      // Atlas lights scenes as standard since 0.9.1; Tabletop asks for 0.15.
      dynamicLighting: () => true,
      add: (dispose: () => void) => {
        this.disposers.add(dispose);
        return () => { this.disposers.delete(dispose); dispose(); };
      },
    };
    this.api = playerVisibilityApi({ ...shared, view: (viewId) => (this.view && this.view.viewId === viewId ? this.view as unknown as LightingView : null) });
    this.liveApi = playerVisibilityApi({ ...shared, view: (viewId) => this.withoutMemory(viewId) });
  }

  /** The view as the live reader reads it: its store's state with the scene's memory switched off. */
  private withoutMemory(viewId: string): LightingView | null {
    const view = this.view;
    if (!view || view.viewId !== viewId) return null;
    if (this.memoryless?.of !== view) {
      const store = view.atlasStore as unknown as { getState(): Record<string, unknown> & { lighting: Record<string, unknown> }; subscribe(listener: () => void): () => void };
      const kept = { from: null as unknown, state: null as unknown };
      const stand = {
        viewId: view.viewId,
        renderer: view.renderer,
        atlasStore: {
          // The same state while the real one is the same object: the reader compares what it reads by identity.
          getState: () => {
            const real = store.getState();
            if (kept.from !== real) { kept.from = real; kept.state = { ...real, lighting: { ...real.lighting, exploredMemory: false } }; }
            return kept.state;
          },
          subscribe: (listener: () => void) => store.subscribe(listener),
        },
      } as unknown as LightingView;
      this.memoryless = { of: view, view: stand };
    }
    return this.memoryless!.view;
  }

  /** Follows `view` (the Atlas tab holding the board's map, or null) for `map`, previewing `pov`'s sight; answers at once. */
  follow(view: HostView | null, map: SightMap | null, pov: string | null): void {
    if (view !== this.view) {
      this.stop?.();
      this.stop = null;
      this.view = view;
      this.live.reset();
      this.lift.reset();
      if (view) this.stop = this.api.watch(view.viewId, () => this.update());
    }
    this.map = map;
    this.pov = pov;
    this.update();
  }

  /** Asks again and answers. */
  update(): void {
    const map = this.map;
    if (!map || !hostShows(this.view, map)) {
      const none = withoutHost(map);
      if (this.lifted) { this.lifted(NO_LIFT); this.lift.reset(); }
      this.answer(none, this.pov === null ? null : none);
      return;
    }
    const id = this.view!.viewId;
    // What the view's tokens see is recorded in the memory too, at once (Atlas's own save of it comes two seconds later).
    if (this.sighted) {
      const shapes = this.live.read(this.view);
      if (shapes) this.sighted(shapes);
    }
    if (this.lifted) {
      const lifts = this.lift.read(this.view);
      if (lifts) this.lifted(lifts);
    }
    const shown = this.api.playerVisibility(id, { withBelow: true });
    const players = boardSightOf(shown, shown.status === 'ready' && shown.showsExplored ? this.liveApi.playerVisibility(id) : null);
    const pov = this.pov === null ? null : boardSightOf(this.api.playerVisibility(id, { onlyToken: this.pov }));
    // The sides of vision cones fade (the regions are read only where an answer is ready, and give nothing where no region has a cone).
    const sight = players.kind === 'ready' || pov?.kind === 'ready' ? this.currentSight() : null;
    this.answer(withCones(players, sight, null), pov && withCones(pov, sight, this.pov));
  }

  /** The view's current sight (the one the visibility reader reads), or null where it cannot be had. */
  private currentSight(): unknown {
    try {
      const lighting = lightingOf(this.view);
      return lighting && lighting.isEnabled() && lighting.sightIsCurrent() ? lighting.currentSight() : null;
    } catch (error) {
      console.debug('Tabletop: the sight could not be read for the vision cones', error);
      return null;
    }
  }

  /** Hands the last answer out again (none before the first). */
  replay(): void {
    if (this.last) this.answer(...this.last);
  }

  dispose(): void {
    this.stop?.();
    this.stop = null;
    for (const dispose of [...this.disposers]) dispose();
    this.disposers.clear();
    this.view = null;
  }
}
