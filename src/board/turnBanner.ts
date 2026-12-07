/**
 * Atlas 0.18's turn banner on the 3D board: a capsule over the toolbar that names whose turn it is for a moment as the turn
 * moves on, and a fight's start and end. What it says and when is Atlas's (`atlasPort/app/initiative/banner`, copied); this
 * is the board's wiring of it, as Atlas's `TurnAnnouncer` wires it on the GM's map: the GM's banner always names the turn
 * (the players' banner is Atlas's `PlayerTurnBanner` in the player window, `playerInitiative.ts`), nothing is said on a scene's load or the first look at a
 * fight, and the GM's switch (`initiativeTurnOptions().banner`, Atlas's tracker menu) turns it off.
 */
import { FightWatch, fightBanner } from '../atlasPort/app/initiative/banner/fightWatch';
import { TurnWatch, type TurnBanner } from '../atlasPort/app/initiative/banner/turnBanner';
import type { BoardToken } from './mapModel';
import type { InitiativeState } from './initiative';
import { followedToken, type FollowState } from '../atlasPort/app/initiative/followTurn';
import { READABLE_TOKEN_PX } from '../atlasPort/app/pixi/tokenFocus';


/** What Atlas's watches read of a store: the fight, the scene, and the tokens its entries name. */
export type TurnBannerState = Parameters<TurnWatch['next']>[0];

/** What the board does with its banner: show these in turn, or let a standing turn banner go (a fight's end stays its time). */
export type TurnBannerCommand = { readonly show: TurnBanner[] } | { readonly hideTurn: true } | null;

/** The state of a map the board reads from its file (Atlas does not hold it): its fight and the tokens the entries name. */
export function bannerStateOf(mapPath: string, initiative: InitiativeState | null, tokens: readonly BoardToken[]): TurnBannerState {
  const byId: Record<string, unknown> = {};
  for (const token of tokens) byId[token.id] = { ...token, isHidden: token.hidden, statblockPath: token.statblockPath ?? undefined };
  return { initiative: (initiative ?? undefined) as TurnBannerState['initiative'], mapPath, isMapLoading: false, objects: { tokens: byId as TurnBannerState['objects']['tokens'] } };
}

/** Whether Atlas's switch lets the banner show: on unless Atlas says it is off (an Atlas without the setting, or no Atlas, shows it). */
export function turnBannerEnabled(settings: { initiativeTurnOptions?: () => { banner?: boolean } } | null): boolean {
  try {
    return settings?.initiativeTurnOptions?.().banner !== false;
  } catch {
    return true;
  }
}

/** Follows a map's fight and says what its banner does at each look (Atlas's `TurnAnnouncer`; `turnMoved` tells the board's camera to follow). */
export class TurnAnnouncer {
  private readonly turns = new TurnWatch();
  private readonly fights = new FightWatch();

  /**
   * Whether the last look found the turn moved on in a running fight (a fight's first turn too): where Atlas's GM view follows
   * the turn (`TurnAnnouncer`), whatever the banner's switch says. Nothing on a scene's load or the first look at a fight.
   */
  turnMoved = false;

  look(state: TurnBannerState, enabled: boolean): TurnBannerCommand {
    const banner = this.turns.next(state, { kind: 'gm' });
    const change = this.fights.next(state);
    this.turnMoved = banner !== null && state.initiative?.isActive === true;
    if (!state.initiative?.isActive) {
      // The fight ended: its banner replaces the turn's; a turn's banner leaves with the fight
      if (change === 'ended' && enabled) return { show: [fightBanner('ended')] };
      return { hideTurn: true };
    }
    // A fight that starts says so, then names its first turn
    if (change === 'started' && enabled) return { show: [fightBanner('started'), ...(banner ? [banner] : [])] };
    if (banner && enabled) return { show: [banner] };
    return null;
  }

  /** Forget what was seen: the next look starts afresh. */
  reset(): void {
    this.turns.reset();
    this.fights.reset();
  }
}

/**
 * The token the GM's view follows to for the turn that just began (Atlas's `followedToken`: the first holder the picture shows;
 * `holds` says which tokens it holds). The players' window draws through the GM's camera, so while one is open (`playersWatch`)
 * a combatant the players are not shown (a hidden token, or hidden from the list) is passed over, as Atlas's players' view leaves
 * out what is out of its sight: the camera never points at where a hidden one stands. Null for none.
 */
export function turnFollowed(
  state: TurnBannerState, tokens: readonly Pick<BoardToken, 'id' | 'hidden'>[], playersWatch: boolean, holds: (tokenId: string) => boolean, resources: readonly unknown[],
): string | null {
  const hidden = (id: string): boolean => playersWatch
    && (tokens.find((token) => token.id === id)?.hidden === true
      || (state.initiative?.entries as ReadonlyArray<{ tokenId?: string; hiddenFromPlayers?: boolean }> | undefined)?.some((entry) => entry.tokenId === id && entry.hiddenFromPlayers === true) === true);
  return followedToken(state as unknown as FollowState, (id) => !hidden(id) && holds(id), resources as never)?.id ?? null;
}

/** Where the turn's camera goes: the combatant's token, and the level to show first where it stands on another (null: the one shown). */
export interface TurnFollow {
  readonly id: string;
  readonly level: string | null;
}

/**
 * `turnFollowed`, and the floor to show first: Atlas's GM view follows the turn to a combatant on another floor (its
 * `onAnotherFloor` counts such a token as one the canvas shows, then `showLevelOfToken` shows the floor), so a token the picture
 * does not hold because it stands on another level (`offLevel`, with its `levelId`) is followed too. The players' window rule
 * of `turnFollowed` stands for these as for the rest: a combatant the players are not shown is passed over.
 */
export function turnFollowPlan(
  state: TurnBannerState, tokens: readonly Pick<BoardToken, 'id' | 'hidden' | 'offLevel' | 'levelId'>[], playersWatch: boolean, holds: (tokenId: string) => boolean, resources: readonly unknown[],
): TurnFollow | null {
  const elsewhere = (id: string): string | null => {
    const token = tokens.find((one) => one.id === id);
    return token?.offLevel === true && typeof token.levelId === 'string' ? token.levelId : null;
  };
  const id = turnFollowed(state, tokens, playersWatch, (tokenId) => holds(tokenId) || elsewhere(tokenId) !== null, resources);
  if (id === null) return null;
  return { id, level: holds(id) ? null : elsewhere(id) };
}

/**
 * Carries a plan out: the floor is shown first (`showLevel`, the board's own level switch, once), then the camera follows
 * (`follow`). `stale` says the turn moved on while the floor was being shown: the camera then stays for the newer turn's own plan.
 */
export async function followTurnTo(
  plan: TurnFollow, ops: { showLevel: (level: string) => Promise<void>; follow: (id: string) => boolean; stale: () => boolean },
): Promise<boolean> {
  if (plan.level !== null) {
    await ops.showLevel(plan.level);
    if (ops.stale()) return false;
  }
  return ops.follow(plan.id);
}

/**
 * Atlas's readable size on the board (`panToToken`: zoom in, only so far that the token shows `READABLE_TOKEN_PX` wide where it
 * would be smaller, never out): the camera distance to ease to. A token of `diameter` world pixels shows
 * `diameter * screenHeight / (2 * distance * tan(fov / 2))` pixels across, so it reads at `distance` or nearer. The nearest the
 * camera may come is `minDistance`; a token already that wide (or a view not measured yet) keeps `current`.
 */
export function readableDistance(diameter: number, screenHeight: number, fovDegrees: number, current: number, minDistance: number): number {
  const reach = (diameter * screenHeight) / (2 * Math.tan((fovDegrees * Math.PI) / 360) * READABLE_TOKEN_PX);
  if (!Number.isFinite(reach) || reach <= 0 || !Number.isFinite(current)) return current;
  return Math.min(current, Math.max(minDistance, reach));
}
