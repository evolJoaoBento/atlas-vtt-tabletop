/**
 * Atlas's players' initiative list in the local player window (a screen the players look at), as Atlas's own player window
 * shows it: Atlas's `PlayerInitiativePanel` (copied, src/atlasPort/app), with the cards of the combatants players see, their
 * turn, hit points and conditions as Atlas lets players see them. It stands where the GM's What players see puts it, as in
 * Atlas's own player window (a column down the right edge by default, mirrored columns, rows across the bottom and the top:
 * `playerWindowSettings`, followed live), and follows the store of the Atlas view holding the board's map. Atlas's
 * players' turn banner (`PlayerTurnBanner`, copied) stands over it, announcing the turn as the list shows it: a hidden turn
 * holder is not announced, names follow the Player view's setting, and it follows the list's own switches.
 */
import '../atlasPort/installHost';
import type { App } from 'obsidian';
import { PlayerInitiativePanel } from '../atlasPort/app/services/PlayerInitiativePanel';
import { PlayerTurnBanner } from '../atlasPort/app/services/PlayerTurnBanner';
import { initiativeScaleOf } from '../atlasPort/app/services/playerInitiativeView';
import { playerWindowSettings } from '../atlasPort/shims/settingsService';
import type { WidgetBarView } from './widgetBar';
import { watchVideoPortraits } from './videoPortrait';

/* eslint-disable @typescript-eslint/no-explicit-any */
export class PlayerWindowInitiative {
  private readonly panel: PlayerInitiativePanel;
  private readonly banner: PlayerTurnBanner;
  private view: WidgetBarView | null = null;
  private readonly listeners = new Set<(state: any, previous: any) => void>();
  private readonly stopScale: () => void;
  private readonly stopVideos: () => void;

  /** `trackerOpen` says whether the board's tracker is open: players see the list while it is, as they do while Atlas's own tracker is. */
  constructor(readonly parent: HTMLElement, app: App, private readonly trackerOpen: () => boolean) {
    const settings = playerWindowSettings(app) as any;
    this.panel = new PlayerInitiativePanel(app, settings);
    this.panel.mount(parent);
    // The banner is drawn by Atlas's stage in the window, under Atlas's own CSS variables, which the stage's root lacks.
    this.banner = new PlayerTurnBanner(app, settings);
    this.banner.mount(parent);
    parent.querySelector<HTMLElement>(':scope > .atlas-player-turn-banner')?.classList.add('atlas-vtt-plugin');
    const container = parent.querySelector<HTMLElement>(':scope > .atlas-player-initiative-container');
    // Atlas's own CSS reads its variables under this class, which the player window's stage lacks.
    container?.classList.add('atlas-vtt-plugin');
    // The list's size is Atlas's Player view setting (the player window puts it on its overlays)
    const scale = (): void => container?.style.setProperty('--atlas-player-initiative-scale', String(initiativeScaleOf(settings?.getLocalPlayerViewSettings?.()?.initiativeScale)));
    scale();
    this.stopScale = settings?.onChange?.(scale) ?? (() => {});
    // A token of video art is drawn by Atlas's list in an `<img>`, which a video does not fill: it plays in a `<video>` instead
    this.stopVideos = container ? watchVideoPortraits(container) : () => {};
  }

  /** The Atlas view now holding the map; with none, the list last shown stays (Atlas's player window holds it so too). */
  setView(view: WidgetBarView | null): void {
    if (view === this.view) return;
    this.view = view;
    if (view) {
      this.panel.present(this.store(view.atlasStore));
      this.banner.present(this.store(view.atlasStore));
    } else {
      this.panel.hold();
      this.banner.hold();
    }
  }

  /** The board's tracker opened or closed: the list is picked again. */
  trackerChanged(): void {
    for (const listener of this.listeners) listener(this.stateOf(this.view?.atlasStore), undefined);
  }

  /** Atlas's store as the list reads it, its tracker open where the board's is too. */
  private store(store: any): any {
    return {
      ...store,
      getState: () => this.stateOf(store),
      subscribe: (listener: (state: any, previous: any) => void) => {
        const stop = store.subscribe((state: any, previous: any) => listener(this.stateOf(store, state), previous));
        this.listeners.add(listener);
        return () => { stop(); this.listeners.delete(listener); };
      },
    };
  }

  private stateOf(store: any, state: any = store?.getState()): any {
    return !state || state.initiativeTrackerOpen === true || !this.trackerOpen() ? state : { ...state, initiativeTrackerOpen: true };
  }

  dispose(): void {
    this.stopScale();
    this.stopVideos();
    this.panel.destroy();
    this.banner.destroy();
    this.listeners.clear();
    this.parent.querySelector(':scope > .atlas-player-initiative-container')?.remove();
  }
}
