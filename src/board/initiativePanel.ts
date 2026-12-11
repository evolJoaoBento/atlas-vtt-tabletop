/**
 * Atlas's initiative tracker on the 3D board: Atlas 0.20's GM tracker (`InitiativeTracker`, `InitiativeCard`, its header and
 * turn controls) drawn as a row across the top of the board, Baldur's Gate fashion, instead of Atlas's column at the right
 * edge. The markup and class names are Atlas's own (`atlas-initiative-panel--row`, `atlas-initiative-card--tile`, `__art`,
 * `__marks`, the wound red rising in the art, the side headings and the round over the row's end), so Atlas's live styles give
 * the look; Tabletop's `styles.css` only places the row on the board. A card shows its token's art with the copy number and
 * the eye of a combatant hidden from players on its top left, its number on its top right and the skull when defeated; in a fight by
 * sides the cards stand under their side's name and have no number. A card's click shows its token, a drag reorders it as a phone's
 * home screen is arranged (`rowDrag.ts`, Atlas's `useRowDrag`) and, before a fight, a side's heading dragged orders the sides, a
 * right-click opens its menu, and its number or Edit Initiative opens the popup with the total and the GM's modifier. Roll,
 * Start or End combat and the options (at the row's start) and the turn's arrows (at its end) float below it while the pointer
 * is near; the round stands over the row's end.
 *
 * The panel only draws and reports: `host` gives the tracker, the tokens and the rules, and carries out each change.
 */
import type { MenuEntry } from './atlasMenu';
import {
  fightSides, holdsTurn, initiativeEdit, listedBySides, modifierText, sideLabel, sideOf, sortedEntries, turnAnnouncement,
  type InitiativeAction, type InitiativeEntry, type InitiativeRules, type InitiativeState, type SideId,
} from './initiative';
import type { TrackerOffer } from './tokenWriter';
import type { ConditionDefinition } from './conditions';
import { conditionBadge } from './tokenMenu';
import { cardConditionsOf, type ActiveCondition } from './cardConditions';
import { CardConditionsTip } from './cardConditionsTip';
import { CardPreviewHover } from './cardPreviewHover';
import { isModHeld, isModKey } from '../atlasPort/app/keyboard/modKey';
import { createConditionBadge } from '../atlasPort/app/packages/components/shared/conditionBadgeElement';
import type { BoardToken, TokenSettings } from './mapModel';
import { at } from '../atlasPort/atlasText';
import { t } from '../atlasPort/shims/i18n';
import { isDefeated, visibleResources, type ResourceDefinition } from './resources';
import { woundShare } from '../atlasPort/app/initiative/woundShare';
import { turnColor } from '../atlasPort/app/initiative/turnColor';
import { TURN_KEY_ATTRIBUTE, adoptGhosts, ghostsOf, playTurnMotion, snapshotTurn } from '../atlasPort/app/initiative/motion/turnMotion';
import { scrollWithin } from '../atlasPort/app/utils/scrollWithin';
import { TURN_FLASH_MS } from '../atlasPort/app/services/playerInitiativeView';
import { DRAG_GROUP_ATTRIBUTE, RowDrag, SidePile } from './rowDrag';
import { videoPortrait } from './videoPortrait';
import { isVideoPath } from './textures';
import { SHOWN_CARD_CONDITIONS } from '../atlasPort/app/initiative/combatantConditions';
import type { PartyMember } from '../atlasPort/app/types/collectionSettingsTypes';
import { nextInRun, typedNumber, type NumberStep } from './numberEditing';
import { partySyncActions } from './partySync';

/** Diameter of a condition badge on a card, in CSS pixels (Atlas's `CARD_CONDITION_SIZE`). */
const CARD_CONDITION_SIZE = 18;

export interface InitiativePanelHost {
  /** The tracker as Atlas (or the map file) holds it now. */
  state(): InitiativeState;
  rules(): InitiativeRules;
  tokens(): readonly BoardToken[];
  /**
   * Whether the token is still on the map, as Atlas holds it (or the file): a combatant whose token was deleted while
   * Atlas's own tracker was closed keeps its entry, which Atlas drops once its tracker shows again; it gets no card.
   * Asked only of entries that name a token (Atlas 0.18's party members and enemies have none and always get a card).
   */
  hasToken(tokenId: string): boolean;
  tokenSettings(): TokenSettings;
  definitions(): readonly ResourceDefinition[];
  /** A vault image's URL. */
  imageUrl(path: string): string;
  /** Hands `apply` the `object-view-box` that shows an image's art without its transparent margins (Atlas's `withArtViewBox`); absent: the whole image. */
  artViewBox?(imagePath: string, apply: (viewBox: string) => void): void;
  /** Draws an Obsidian (Lucide) icon into an element. */
  icon(element: HTMLElement, name: string): void;
  /** Rolls everyone, or one combatant, with their statblocks' modifiers. */
  roll(entryId?: string): void;
  act(action: InitiativeAction): void;
  /** Whether Atlas (when it holds the map) offers the change; always in the file. */
  offers(action: TrackerOffer): boolean;
  setHidden(tokenId: string, hidden: boolean): void;
  /** Puts the token on a side of a fight by sides: one of the two built-in ones, or one the collection named. */
  setSide(tokenId: string, side: SideId): void;
  /** Shows the token: the camera goes to it. */
  showToken(tokenId: string): void;
  /**
   * Atlas's compact view (0.18's `showsCompactInitiative`): the tracker as one line per combatant. Absent where the Atlas in
   * use has no such setting.
   */
  compact?(): boolean;
  /** The rows of Atlas's tracker options menu the Atlas in use can carry out (Compact view, Turn banner); none, no options button. */
  options?(): MenuEntry[];
  /** Atlas's party row of the options menu (adds the players at the table, or opens the collection's party); none outside every collection. */
  party?(): { label: string; onClick: () => void } | null;
  /** Atlas's Add enemy: a combatant without a token, named by number. Absent where Atlas cannot add one. */
  addEnemy?(): void;
  /** Clears the tracker after Atlas's confirmation (a cleared fight cannot be brought back); absent: cleared at once. */
  clear?(): void;
  /** The map's conditions by id (the collection's), as Atlas's `useMapConditions` gives them; none or absent: no Conditions row, no badges. */
  conditions?(): ReadonlyMap<string, ConditionDefinition>;
  /**
   * Whether players see the TV at true scale (Atlas's `useTrueScale`: its player window open, its table TV set to true scale and its
   * screen fitted), when miniatures stand on the glass and cover the tokens' badges, so every card shows its conditions
   * (`cardShowsConditions`). The board's player view is no such TV: absent, as false.
   */
  trueScale?(): boolean;
  /** Puts a combatant kept beside the map on it (Atlas's `placeCombatantOnMap`); absent where the board cannot. */
  placeOnMap?(tokenId: string): void;
  /** Shows the statblock of the combatant beside its card until a press outside it (Atlas's `previewEntry`); absent where the board cannot. */
  preview?(entry: InitiativeEntry, card: HTMLElement): void;
  /**
   * Shows the statblock of the combatant beside its card while Mod is held over it (Atlas's tracker's Mod-hover preview,
   * `useCardPreviewHover`); absent where the board cannot.
   */
  hoverPreview?(entry: InitiativeEntry, card: HTMLElement): void;
  /** Closes the statblock `hoverPreview` opened. */
  hoverPreviewEnd?(): void;
  /**
   * The collection's party as its roster has it now (Atlas's `useMapParty`), for the party's entries to follow (`usePartyEntrySync`);
   * null where the roster cannot be written to the tracker (Atlas does not hold the map) or the map is in no collection. Asked only
   * while an entry is a party member.
   */
  roster?(): readonly PartyMember[] | null;
  /**
   * The tracker's conditions tooltip opened on `entryId`'s card (`shown`), or closed (Atlas's `showCombatantConditions` /
   * `hideCombatantConditions`, on the view holding the map): the players' list shows the same tip beside it.
   */
  conditionsShown?(entryId: string, shown: boolean): void;
  /** Opens Atlas's context menu at the pointer. */
  menu(entries: () => MenuEntry[], at: { x: number; y: number }): void;
}

/** Truce by Delapouite from game-icons.net (CC BY 3.0): Atlas's End combat flag. */
const TRUCE_PATH =
  'M145.3 23.89L89.27 257.7c5.62-4.9 12.93-5.8 19.63-4.4l54-225.21zm37 6.1l-57 231.41c1 .8 1.9 1.8 2.7 2.7 39.2-14 117.2-32 127.1 32.2 15.2 99.1 96.8 135.8 148.9 114.8-27.8-99.6 87.6-116.8 70.7-205.1 0 0-111 26.4-131.6-90.6-23.5-58.14-101.6-103.33-160.8-85.41zM101.4 270.9c-6.91 22.3-10.68 51.2.6 67.9 5.4 30.1 34 51.5 49.4 57.5-12.2 4.6-24.8 2.8-35.4-3.3-5.6 11.4-18.71 17.5-29.76 21 7.21 8.8 15.46 16.7 23.96 22.4 4.3 18.2 7.3 41.8 12.7 56.9h114.7c-31.7-18.6-56.8-42-61.3-69.9 8.6-18.2 10.5-46.2-.5-70.9-14.8-22.7-54.9-22.9-61.1-48.3-2.5-11.2 5.2-40.6-13.3-33.3zm-41.38 13c-7.17 1.5-11.98 8.3-10.24 14.7 8.66 1 17.82 2.2 26.53 3.8.38-4.1 1-8.2 1.73-12-6.18-2.5-12.48-4.8-18.02-6.5zm-16.91 32.2c-7.45 1.7-10.55 12.4-3.69 15.7 13.81.8 28.8 2.6 40.96 4.9-2-5-3.24-10.1-3.9-15.3-10.35-2.2-22.62-4.3-33.37-5.3zm-3.18 33.5c-8.95 5.5.2 16.2 4.7 18 15.57 2 29.64 2.7 41.1-1.8 4.51-2.5 4.29-4.4 2.89-8.3-16.82-3.7-33.26-6.4-48.69-7.9zm57.96 29.7c-12.54 8.9-32.12 8.5-44.89 7.4 1.64 6 7.89 9 10.92 10.2 9.37 3.7 22.37-1.1 33.47-8.4 3.21-2.7 4.51-8.7.5-9.2zm-45.46 32.2l-13.18 54.9 17.5 4.2 13-54.3c-6.59-.5-11.94-2.1-17.32-4.8z';

/** How long a turn key's press shows on its arrow, as Atlas shows it. */
const PRESS_MS = 150;
/** Atlas's mark on the card whose statblock Mod holds open. */
const PREVIEW_HOVER_CLASS = 'atlas-initiative-card--preview-hover';

export class InitiativePanel {
  private readonly doc: Document;
  private readonly root: HTMLElement;
  private readonly panel: HTMLElement;
  private open = false;
  /** The cards, and before a fight the sides, are dragged as Atlas 0.19 has them dragged. */
  private readonly cardDrag: RowDrag;
  private readonly sideDrag: RowDrag;
  private readonly pile = new SidePile();
  /** Hovering a card names every condition it is under (Atlas's `CardConditionsTooltip`). */
  private readonly conditionsTip: CardConditionsTip;
  /** Mod held over a card opens its combatant's statblock (`cardPreviewHover.ts`). */
  private readonly previewHover: CardPreviewHover;
  /** What each drawn card's tooltip reads: every condition of the combatant, as its card was last drawn. */
  private readonly tipSources = new Map<string, { conditions: readonly ActiveCondition[]; suppressed: () => boolean }>();
  /** Whether the side being put down was recorded piled: it spreads out again where nothing changed. */
  private piled = false;
  /** The list as it is drawn now, and the combatants' ids in the order Atlas holds them (a drag reorders by that place). */
  private list: HTMLElement | null = null;
  private order: string[] = [];
  /** The sides drawn, in their order (a drag of a heading reorders by that place). */
  private drawnSides: string[] = [];
  /** A drawing asked while a card was held, made once it is let go. */
  private renderLater = false;
  private pressed: 'prev' | 'next' | null = null;
  private pressTimer: number | null = null;
  /** The edit popup's layer on the page, as Atlas puts it on its document's body. */
  private popup: HTMLElement | null = null;
  /** The turn the list last scrolled to, so it scrolls only when the turn moves. */
  private shownTurn = '';
  /** The list was drawn once: a turn first seen then is no turn beginning. */
  private drawn = false;
  /** When the turn the list shows began, while its holder flashes. */
  private flashedAt: number | null = null;
  /** Called when the tracker opens or closes: the players' list in the player window follows it. */
  onOpenChange: (() => void) | null = null;
  /**
   * The card whose number is being typed in place (Atlas's `useNumberEditing`), and the order of the cards when the run of typing began
   * (Tab goes on down it). `fresh`: the field just opened, so it is selected; else a redraw puts it back as it was typed.
   */
  private numberEdit: { id: string; run: readonly string[]; fresh: boolean } | null = null;
  /** The field being typed in as drawn now: `drop` makes its going away (a redraw) answer nothing. */
  private typing: { input: HTMLInputElement; drop: () => void } | null = null;
  /** What was typed in the field when the list was drawn anew, to be put back. */
  private typed: { value: string; start: number | null; end: number | null } | null = null;
  /** The party's entries are being brought in step: the changes drawn meanwhile do not start it again. */
  private syncing = false;

  constructor(container: HTMLElement, private readonly host: InitiativePanelHost) {
    this.doc = container.ownerDocument;
    this.root = this.el('div', 'atlas-tabletop-atlas atlas-vtt-plugin atlas-tabletop-initiative', container);
    this.panel = this.el('div', 'tabletop-initiative-tracker', this.root);
    this.conditionsTip = new CardConditionsTip(container, (entryId, shown) => host.conditionsShown?.(entryId, shown));
    // The board under the panel must not take its clicks, drags or wheel.
    for (const type of ['pointerdown', 'pointerup', 'wheel', 'contextmenu', 'dblclick']) {
      this.panel.addEventListener(type, (event) => event.stopPropagation());
    }
    this.root.hidden = true;
    const cards = (): HTMLElement[] => [...(this.list?.querySelectorAll<HTMLElement>(`.atlas-initiative-card[${TURN_KEY_ATTRIBUTE}]`) ?? [])];
    // A card is dragged within its group (its side), the dragged card taking the place of the one it lands on; in a row, left and right
    this.cardDrag = new RowDrag({
      axis: 'horizontal',
      places: cards,
      scroller: () => this.list,
      onLift: () => this.list?.classList.add('atlas-initiative-tracker__list--dragging'),
      onPut: () => { this.list?.classList.remove('atlas-initiative-tracker__list--dragging'); this.drawnLater(); },
      onMove: (from, to) => {
        const places = cards();
        const moved = this.order.indexOf(places[from]?.dataset.entry ?? '');
        const target = this.order.indexOf(places[to]?.dataset.entry ?? '');
        if (moved >= 0 && target >= 0) this.host.act({ type: 'reorder', from: moved, to: target });
      },
    });
    // Before a fight a side is dragged by its heading to choose who acts first. The dragged side takes the place of the one it
    // lands on among all the sides; held, its cards pile up behind its first.
    const sections = (): HTMLElement[] => [...(this.list?.querySelectorAll<HTMLElement>('[data-side-place]') ?? [])];
    this.sideDrag = new RowDrag({
      axis: 'horizontal',
      places: sections,
      scroller: () => this.list,
      glideHome: false,
      onPress: (_, side) => this.pile.record(side),
      onLift: () => { this.list?.classList.add('atlas-initiative-tracker__list--dragging-sides'); this.pile.moved(true); },
      onRest: (_, side, changed) => { this.piled = !changed; if (!changed) this.pile.record(side); },
      onPut: () => {
        this.list?.classList.remove('atlas-initiative-tracker__list--dragging-sides');
        if (this.piled) this.pile.moved(false);
        this.piled = false;
        this.drawnLater();
      },
      onMove: (from, to) => {
        const moved = this.drawnSides[from];
        const target = this.drawnSides[to];
        if (moved === undefined || target === undefined) return;
        const order = this.drawnSides.filter((id) => id !== moved);
        order.splice(order.indexOf(target) + (from < to ? 1 : 0), 0, moved);
        this.host.act({ type: 'sideOrder', order });
      },
    });
    // The cards' art is images, which the browser would drag as files and cancel the pointer for
    this.panel.addEventListener('dragstart', (event) => event.preventDefault());
    // Mod held over a card opens its statblock (Atlas's `useCardPreviewHover`), heard on the whole panel: the cards are drawn anew on every change.
    this.previewHover = new CardPreviewHover({
      canPreview: (id) => this.open && this.host.hoverPreview !== undefined && this.cardDrag.held === null && this.numberEdit === null
        && !!this.entryOf(id)?.statblockPath && this.cardOf(id) !== null,
      show: (id) => {
        const entry = this.entryOf(id);
        const card = this.cardOf(id);
        if (!entry || !card) return;
        card.classList.add(PREVIEW_HOVER_CLASS);
        // The statblock takes the place of the conditions' tooltip (Atlas keeps it shut meanwhile)
        this.conditionsTip.hide();
        this.host.hoverPreview?.(entry, card);
      },
      end: () => {
        for (const card of this.panel.querySelectorAll(`.${PREVIEW_HOVER_CLASS}`)) card.classList.remove(PREVIEW_HOVER_CLASS);
        this.host.hoverPreviewEnd?.();
      },
    });
    const under = (event: MouseEvent): string | null => (event.target as Element | null)?.closest?.<HTMLElement>('.atlas-initiative-card[data-entry]')?.dataset.entry ?? null;
    const follow = (event: MouseEvent): void => this.previewHover.pointer({ entry: under(event), mod: isModHeld(event) });
    this.panel.addEventListener('mouseover', follow);
    this.panel.addEventListener('mousemove', follow);
    this.panel.addEventListener('mouseleave', (event) => this.previewHover.leave(isModHeld(event)));
    // Keys are heard in the capture phase, as Atlas's are: a pinned note preview keeps the keys pressed in it to itself.
    const win = this.doc.defaultView ?? window;
    win.addEventListener('keydown', this.modDown, true);
    win.addEventListener('keyup', this.modUp, true);
    win.addEventListener('blur', this.keysLost);
  }

  private readonly modDown = (event: KeyboardEvent): void => { if (isModKey(event)) this.previewHover.key(true); };
  private readonly modUp = (event: KeyboardEvent): void => { if (isModKey(event)) this.previewHover.key(false); };
  private readonly keysLost = (): void => this.previewHover.blur();

  /** The tracker's entry by its id, as it is now. */
  private entryOf(id: string): InitiativeEntry | undefined {
    return this.host.state().entries.find((entry) => entry.id === id);
  }

  /** The card drawn for an entry; null while none is. */
  private cardOf(id: string): HTMLElement | null {
    for (const card of this.panel.querySelectorAll<HTMLElement>('.atlas-initiative-card[data-entry]')) if (card.dataset.entry === id) return card;
    return null;
  }

  get isOpen(): boolean {
    return this.open;
  }

  setOpen(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
    this.root.hidden = !open;
    if (!open) {
      this.cardDrag.cancel();
      this.sideDrag.cancel();
      this.closePopup();
      this.endNumberEdit();
      this.previewHover.leave(false);
      // A closed tracker plays nothing
      for (const video of this.root.querySelectorAll('video')) video.pause();
    }
    this.render();
    this.onOpenChange?.();
  }

  /** A turn key's press, shown on its arrow for a moment. */
  press(which: 'prev' | 'next'): void {
    this.pressed = which;
    if (this.pressTimer !== null) window.clearTimeout(this.pressTimer);
    this.pressTimer = window.setTimeout(() => { this.pressed = null; this.pressTimer = null; this.render(); }, PRESS_MS);
    this.render();
  }

  dispose(): void {
    const win = this.doc.defaultView ?? window;
    win.removeEventListener('keydown', this.modDown, true);
    win.removeEventListener('keyup', this.modUp, true);
    win.removeEventListener('blur', this.keysLost);
    this.previewHover.leave(false);
    this.conditionsTip.dispose();
    this.endNumberEdit();
    this.cardDrag.cancel();
    this.sideDrag.cancel();
    if (this.pressTimer !== null) window.clearTimeout(this.pressTimer);
    this.closePopup();
    this.root.remove();
  }

  /** Draws the tracker again as the host has it now. */
  render(): void {
    // The party's entries follow the roster, shown or not (Atlas's `usePartyEntrySync` runs in its tracker whether drawn or not)
    this.syncParty();
    if (!this.open) return;
    // A card held is not taken from under the pointer: the drawing waits for the drop
    if (this.cardDrag.holding || this.sideDrag.holding) { this.renderLater = true; return; }
    this.renderLater = false;
    this.cardDrag.release();
    this.sideDrag.release();
    const settling = this.cardDrag.settling || this.sideDrag.settling;
    const state = this.host.state();
    const rules = this.host.rules();
    const bySides = listedBySides(state, rules);
    const entries = sortedEntries(state);
    const tokens = new Map(this.host.tokens().map((token) => [token.id, token]));
    const shown = entries.filter((entry) => this.listed(entry));
    // What the list was before: where it was scrolled, and where each card stood (the cards glide from there)
    const before = this.panel.querySelector<HTMLElement>('.atlas-initiative-panel__list');
    const scrollLeft = before?.scrollLeft ?? 0;
    const stood = snapshotTurn(before);
    const ghosts = ghostsOf(before);
    // A number being typed stays as typed across the drawing; the field that goes away answers nothing
    this.typed = null;
    if (this.typing) {
      const { input } = this.typing;
      if (this.numberEdit && !this.numberEdit.fresh) this.typed = { value: input.value, start: input.selectionStart, end: input.selectionEnd };
      this.typing.drop();
      this.typing = null;
    }
    this.panel.replaceChildren();
    const compact = this.host.compact?.() === true;
    this.panel.className = [
      'atlas-initiative-panel atlas-initiative-panel--row atlas-initiative-tracker tabletop-initiative-tracker',
      compact && 'atlas-initiative-tracker--named atlas-initiative-tracker--compact',
    ].filter(Boolean).join(' ');

    // Its surface is a layer of its own, so a theme's ivy can lie behind it; near it, its bars show
    this.el('div', 'atlas-initiative-panel__surface', this.panel).setAttribute('aria-hidden', 'true');
    this.el('div', 'atlas-initiative-tracker__reach', this.panel).setAttribute('aria-hidden', 'true');
    this.header(state, rules, bySides, entries.length === 0);

    // The turn the list shows: it flashes where it begins, and stays in view
    const turn = turnAnnouncement(state)?.key ?? '';
    const turnMoved = turn !== this.shownTurn;
    // The turn passing on (or back) wraps the cards round the row; a fight starting or ending only rearranges them
    const turnPassed = turnMoved && turn !== '' && this.shownTurn !== '';
    if (turnMoved && turn && this.drawn) this.flashedAt = performance.now();
    this.shownTurn = turn;
    this.drawn = true;

    // Before a fight by sides the GM drags a side by its heading to choose who acts first (when Atlas can keep it)
    const arrangesSides = bySides && !state.isActive && shown.length > 0 && fightSides(state, rules).length > 1 && this.host.offers('sideOrder');
    const content = this.el('div', ['atlas-initiative-panel__list', settling && 'atlas-initiative-tracker__list--settling', arrangesSides && 'atlas-initiative-tracker__list--arranges-sides'].filter(Boolean).join(' '), this.panel);
    content.setAttribute('role', 'list');
    this.list = content;
    this.tipSources.clear();
    this.order = entries.map((entry) => entry.id);
    if (shown.length === 0) this.el('p', 'tabletop-initiative-tracker__empty', content, 'Right-click a token to add it');
    // `index` is the card's place among all combatants, which is what a drag reorders.
    const sides = fightSides(state, rules);
    const card = (entry: InitiativeEntry, index: number, parent: HTMLElement): void => {
      if (this.listed(entry)) this.card(entry, index, parent, tokens, bySides, compact, sides, state);
    };
    if (shown.length > 0 && bySides) {
      // Atlas 0.9 may name sides of its own and order them: the sections follow the fight's order.
      const named = state.sides?.order ?? rules.sides ?? [];
      this.drawnSides = [...sides];
      for (const [place, side] of sides.entries()) {
        const active = state.sides?.active === side;
        const section = this.el('section', `atlas-initiative-side${active ? ' atlas-initiative-side--active' : ''}`, content);
        if (active) section.setAttribute('aria-current', 'true');
        const label = this.el('h4', 'atlas-initiative-side__label', section, sideLabel(side, named));
        // The side's name glides with it as the order changes
        label.setAttribute(TURN_KEY_ATTRIBUTE, `side:${side}`);
        if (arrangesSides) {
          section.setAttribute('data-side-place', String(place));
          this.sideDrag.attach(label, section);
        }
        entries.forEach((entry, index) => { if (this.sideOfEntry(entry, tokens, sides) === side) card(entry, index, section); });
      }
    } else if (shown.length > 0) {
      entries.forEach((entry, index) => card(entry, index, content));
    }
    // A tooltip that shows stays on its combatant's new card
    this.conditionsTip.refresh(
      (id) => content.querySelector<HTMLElement>(`.atlas-initiative-card[data-entry="${CSS.escape(id)}"]`),
      (id) => { const held = this.tipSources.get(id); return held ? { conditions: () => held.conditions, suppressed: held.suppressed } : null; },
    );
    // The turn's holder lights up once, taken up where it was when the list is drawn again meanwhile
    const flashing = this.flashedAt === null ? null : performance.now() - this.flashedAt;
    if (state.isActive && flashing !== null && flashing < TURN_FLASH_MS) {
      for (const holder of content.querySelectorAll<HTMLElement>('.atlas-initiative-card--active, .atlas-initiative-side--active .atlas-initiative-card:not(.atlas-initiative-card--sitting-out)')) {
        holder.classList.add('atlas-initiative-card--turn-flash');
        holder.style.setProperty('--atlas-turn-flash-delay', `${-Math.round(flashing)}ms`);
      }
    }

    // The shade over the row's start, once it is scrolled; at its end the round, else a shade while more lies beyond
    this.el('div', 'atlas-initiative-panel__top-shade', this.panel).setAttribute('aria-hidden', 'true');
    if (state.isActive) this.el('div', 'atlas-initiative-panel__round', this.panel, t('playerInit.round', { round: state.round }));
    else this.el('div', 'atlas-initiative-panel__bottom-shade', this.panel).setAttribute('aria-hidden', 'true');
    if (state.isActive) this.turnControls();

    // The list is drawn anew: it is put back where it was at once (not glided there from the start), once the panel
    // around it is whole and the list has its width.
    content.setCssStyles({ scrollBehavior: 'auto' });
    content.scrollLeft = scrollLeft;
    content.setCssStyles({ scrollBehavior: '' });
    adoptGhosts(content, ghosts);
    // The cards glide from where they stood to their places as the turn passes, a reorder going straight there
    playTurnMotion(content, stood, { wrap: turnPassed });
    // What a drop left shifted went with the old drawing; the list takes its new order without sliding, as the cards glide
    this.cardDrag.drawn();
    this.sideDrag.drawn();
    if (settling) (this.doc.defaultView ?? window).requestAnimationFrame(() => content.classList.remove('atlas-initiative-tracker__list--settling'));

    this.focusNumber(content);
    // The turn stays in view in a row wider than the panel: its card, or the start of its side.
    if (turnMoved && turn) {
      const target = content.querySelector<HTMLElement>('.atlas-initiative-side--active') ?? content.querySelector<HTMLElement>('.atlas-initiative-card--active');
      if (target) scrollWithin(content, target, target.classList.contains('atlas-initiative-side') ? 'start' : 'nearest', 0, 'x');
    }
  }

  /** The bar at the row's start (Atlas's `InitiativeTrackerHeader`, floating above its column): Roll, Start or End combat and the options. */
  private header(state: InitiativeState, rules: InitiativeRules, bySides: boolean, empty: boolean): void {
    const bar = this.el('div', 'atlas-initiative-tracker__float atlas-initiative-tracker__float--top', this.panel);
    // Nothing is rolled where the sides take turns.
    if (!bySides) this.button(bar, 'dices', 'Roll initiative', empty, () => this.host.roll());
    if (!state.isActive) this.button(bar, 'swords', 'Start combat', empty, () => this.host.act({ type: 'start', rules }));
    else this.button(bar, '', 'End combat', false, () => this.host.act({ type: 'end' }), 'atlas-initiative-tracker__btn--end').appendChild(this.truce());
    // Atlas 0.18's options button (the ellipsis, last): its menu holds the Compact view and Turn banner switches and, as Atlas 0.18
    // moved them there, Reset initiative (numbers emptied, everyone kept) and Clear initiative. An Atlas without the switches keeps
    // the two as buttons, as before; each is offered only where Atlas has it.
    const switches = this.host.options?.() ?? [];
    const offersReset = this.host.offers('resetNumbers');
    const offersClear = this.host.offers('reset');
    if (switches.length === 0) {
      if (offersReset) this.button(bar, 'rotate-ccw', at('initiative.resetNumbers'), empty, () => this.host.act({ type: 'resetNumbers' }));
      if (offersClear) this.button(bar, 'trash-2', at('initiative.clear'), empty, () => this.host.act({ type: 'reset' }));
    } else {
      const button = this.button(bar, 'ellipsis', at('initiative.options'), false, () => {
        const rect = button.getBoundingClientRect();
        this.host.menu(() => this.optionsMenu(), { x: rect.left, y: rect.bottom });
      }, 'tabletop-initiative-tracker__btn--options');
      button.setAttribute('aria-haspopup', 'menu');
    }
  }

  /** The bar at the row's end during a fight (Atlas's `InitiativeTurnControls`, floating below its column): the previous and next turn. */
  private turnControls(): void {
    const bar = this.el('div', 'atlas-initiative-tracker__float atlas-initiative-tracker__float--bottom', this.panel);
    this.button(bar, 'chevron-left', 'Previous turn', false, () => this.host.act({ type: 'previous' }), this.pressed === 'prev' ? 'atlas-initiative-tracker__btn--pressed' : '');
    this.button(bar, 'chevron-right', 'Next turn', false, () => this.host.act({ type: 'next' }), this.pressed === 'next' ? 'atlas-initiative-tracker__btn--pressed' : '');
  }

  /** Whether the entry gets a card: one without a token (a party member, an enemy) always does. */
  private listed(entry: InitiativeEntry): boolean {
    return entry.tokenId === undefined || this.host.hasToken(entry.tokenId);
  }

  /** Atlas's side for an entry: a party member is the players'; a token's own; an enemy without a token the opponents'. */
  private sideOfEntry(entry: InitiativeEntry, tokens: ReadonlyMap<string, BoardToken>, known: readonly string[]): string {
    if (entry.partyMemberId !== undefined) return 'players';
    return sideOf(entry.tokenId === undefined ? undefined : tokens.get(entry.tokenId), known);
  }

  /** A combatant's card (Atlas's `InitiativeCard`): a tile filled with its token's art, or the compact list's line. */
  private card(entry: InitiativeEntry, index: number, parent: HTMLElement, tokens: Map<string, BoardToken>, bySides: boolean, compact: boolean, sides: readonly string[], state: InitiativeState): void {
    const token = entry.tokenId === undefined ? undefined : tokens.get(entry.tokenId);
    const definitions = this.host.definitions();
    const defeated = token !== undefined && token.kind === 'character' && isDefeated(token, definitions);
    // A hidden token's entry, or one the GM hid, is left out of the players' list
    const hidden = token?.hidden === true || entry.hiddenFromPlayers === true;
    const name = token?.name || entry.name;
    // Where no token on the map shows them (and, at true scale, on every card): the badges; all of them are the tooltip's rows
    const conditions = cardConditionsOf(entry, token, this.host.conditions?.(), this.host.trueScale?.() === true);
    const classes = [
      'atlas-initiative-card',
      !compact && 'atlas-initiative-card--tile',
      this.sideOfEntry(entry, tokens, sides) === 'players' && 'atlas-initiative-card--ally',
      holdsTurn(entry) && !bySides && 'atlas-initiative-card--active',
      defeated && 'atlas-initiative-card--defeated',
      hidden && 'atlas-initiative-card--hidden',
      token?.offMap === true && 'atlas-initiative-card--off-map',
      entry.sitsOut && 'atlas-initiative-card--sitting-out',
      entry.delayed && 'atlas-initiative-card--delayed',
      conditions.shown.length > 0 && 'atlas-initiative-card--conditions',
    ].filter(Boolean).join(' ');
    const card = this.el('div', classes, parent);
    // Drawn anew while its statblock is open under Mod: it keeps Atlas's mark
    if (this.previewHover.previewed === entry.id) card.classList.add(PREVIEW_HOVER_CLASS);
    card.setAttribute('role', 'listitem');
    card.setAttribute('aria-roledescription', 'initiative card');
    card.setAttribute('aria-label', name);
    card.setAttribute(TURN_KEY_ATTRIBUTE, entry.id);
    card.dataset.entry = entry.id;
    // A card is dragged among its side's (the order, without sides)
    card.setAttribute(DRAG_GROUP_ATTRIBUTE, bySides ? this.sideOfEntry(entry, tokens, sides) : 'order');
    this.cardDrag.attach(card);
    // Its turn flashes in its token's ring colour
    const flash = turnColor(token);
    if (flash) card.style.setProperty('--atlas-turn-color', flash);

    // The life it lost rises in red over its art (`woundShare`, of the resources that defeat it)
    const lost = token ? woundShare(visibleResources(token, definitions, [], 'gm').filter(({ definition }) => definition.defeatedWhenSpent)) : null;
    const art = (frame: HTMLElement, imagePath: string): void => {
      if (isVideoPath(imagePath)) {
        // A token of video art plays in its card, muted and looped, as it does on the map
        frame.appendChild(videoPortrait(this.doc, this.host.imageUrl(imagePath)));
      } else {
        const img = this.el('img', '', frame);
        img.src = this.host.imageUrl(imagePath);
        img.alt = '';
        img.draggable = false;
        img.decoding = 'async';
        // Its art alone, where the image has transparent margins, so it fills the card
        this.host.artViewBox?.(imagePath, (viewBox) => img.style.setProperty('--atlas-art-view-box', viewBox));
      }
      if (lost !== null) this.el('div', 'atlas-initiative-wound', frame).style.setProperty('--atlas-wound', String(lost));
      frame.setAttribute('aria-hidden', 'true');
    };
    const imagePath = token?.imagePath ?? entry.imagePath;
    // Its badge number and what the players do not see of it, at the art's corner or beside the name
    const marks = (parent: HTMLElement): void => {
      const badge = this.instanceBadge(token);
      if (badge !== null) this.el('span', 'atlas-initiative-card__instance-badge', parent, String(badge));
      if (hidden) {
        const eye = this.el('span', 'atlas-initiative-card__hidden-badge', parent);
        eye.setAttribute('aria-label', 'Hidden from players');
        this.icon(eye, 'eye-off');
      }
    };
    if (compact) {
      // The compact line: the token's art faded in from the right end, the name beside the number, the marks last.
      if (imagePath) art(this.el('div', `atlas-initiative-card__backdrop${token?.showRing === false ? ' atlas-initiative-card__backdrop--framed' : ''}`, card), imagePath);
      const line = this.el('span', 'atlas-initiative-card__marks', card);
      if (defeated) this.icon(this.el('span', 'atlas-initiative-card__defeated-mark', line), 'skull');
      marks(line);
    } else {
      if (imagePath) art(this.el('div', `atlas-initiative-card__art${token?.showRing === false ? ' atlas-initiative-card__art--framed' : ''}`, card), imagePath);
      else this.icon(this.el('div', 'atlas-initiative-card__avatar', card), entry.isNPC ? 'bot' : 'user');
      if (defeated) this.icon(this.el('div', 'atlas-initiative-card__defeated-overlay', card), 'skull');
      marks(this.el('span', 'atlas-initiative-card__marks', card));
    }
    if (compact) this.el('span', 'atlas-initiative-card__name', card, name).setAttribute('aria-hidden', 'true');

    // A combatant added and not yet rolled (Atlas 0.9's `awaitingInitiative`) shows an empty slot; by cards, the card dealt, which nothing edits.
    const dealt = typeof entry.card === 'number' ? entry.card : null;
    if (!bySides) {
      if (state.cards !== undefined) this.dealtCard(card, dealt);
      else this.number(entry, card);
    }

    this.cardConditions(conditions.shown, card);
    // Its hover names every condition it is under, kept shut while the card is dragged or its number typed
    const source = { conditions: conditions.all, suppressed: () => this.cardDrag.held !== null || this.numberEdit?.id === entry.id || this.previewHover.previewed === entry.id };
    this.tipSources.set(entry.id, source);
    this.conditionsTip.attach(card, entry.id, { conditions: () => source.conditions, suppressed: source.suppressed });

    // A combatant without a token has none to show.
    if (entry.tokenId !== undefined) {
      const tokenId = entry.tokenId;
      card.addEventListener('click', () => this.host.showToken(tokenId));
    } else if (!bySides && state.cards === undefined) {
      // A player at the table has no token: a click on their card types in the number they rolled (Atlas's `handleClick`)
      card.addEventListener('click', () => this.startNumberEdit(entry));
    }
    card.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      this.host.menu(() => this.cardMenu(entry.id, card), { x: event.clientX, y: event.clientY });
    });
  }

  /** The number on a card (Atlas's `InitiativeNumber`): a button that types it in place on a click, or the field while it is typed. */
  private number(entry: InitiativeEntry, card: HTMLElement): void {
    const empty = typeof entry.card !== 'number' && entry.awaitingInitiative === true;
    if (this.numberEdit?.id !== entry.id) {
      const number = this.el('button', `atlas-initiative-card__initiative${empty ? ' atlas-initiative-card__initiative--empty' : ''}`, card, empty ? '–' : String(entry.initiative));
      number.type = 'button';
      number.setAttribute('aria-label', empty ? at('initiative.typeNumber') : at('initiative.editNumber', { value: entry.initiative }));
      number.addEventListener('click', (event) => { event.stopPropagation(); this.startNumberEdit(entry); });
      return;
    }
    // A field being typed in keeps its pointer to itself: the card is not dragged from it
    const input = this.el('input', `atlas-initiative-card__initiative-input${empty ? ' atlas-initiative-card__initiative-input--empty' : ''}`, card);
    input.type = 'text';
    input.inputMode = 'numeric';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', at('initiative.total'));
    input.value = this.typed?.value ?? (empty ? '' : String(entry.initiative));
    // Set once the field has given its answer, so the blur of a field going away answers nothing more
    let answered = false;
    const answer = (respond: () => void): void => {
      if (answered) return;
      answered = true;
      respond();
    };
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); answer(() => this.commitNumber(entry, input.value, 0)); }
      else if (event.key === 'Escape') { event.preventDefault(); answer(() => this.cancelNumberEdit()); }
      else if (event.key === 'Tab') { event.preventDefault(); const text = input.value; answer(() => this.commitNumber(entry, text, event.shiftKey ? -1 : 1)); }
    });
    input.addEventListener('keyup', (event) => event.stopPropagation());
    input.addEventListener('click', (event) => event.stopPropagation());
    for (const type of ['pointerdown', 'pointermove', 'pointerup']) input.addEventListener(type, (event) => event.stopPropagation());
    input.addEventListener('blur', () => { const text = input.value; answer(() => this.commitNumber(entry, text, 0)); });
    this.typing = { input, drop: () => { answered = true; } };
  }

  /** The card dealt in a fight by cards, where a combatant's number stands otherwise; a dash before it has one (Atlas's `DealtCard`). */
  private dealtCard(card: HTMLElement, dealt: number | null): void {
    const span = this.el('span', `atlas-initiative-card__dealt${dealt === null ? ' atlas-initiative-card__dealt--none' : ''}`, card);
    this.el('span', '', span, dealt === null ? '–' : String(dealt)).setAttribute('aria-hidden', 'true');
    this.el('span', 'atlas-initiative-card__dealt-label', span, dealt === null ? at('initRules.noCard') : at('initRules.cardLabel', { card: dealt }));
  }

  /** The number of the card is typed in place; Tab goes on down the cards as the list shows them now. */
  private startNumberEdit(entry: InitiativeEntry): void {
    const run = sortedEntries(this.host.state()).filter((candidate) => this.listed(candidate)).map((candidate) => candidate.id);
    this.numberEdit = { id: entry.id, run, fresh: true };
    this.render();
  }

  /** A typed number is kept (as the popup keeps it, one write of Atlas's own `updateInitiativeEntry`), and the typing goes on to `step`'s card. */
  private commitNumber(entry: InitiativeEntry, text: string, step: NumberStep): void {
    const edit = this.numberEdit;
    if (!edit) return;
    const listed = new Set(this.host.state().entries.filter((candidate) => this.listed(candidate)).map((candidate) => candidate.id));
    const next = nextInRun(edit.run, listed, entry.id, step);
    this.numberEdit = next === undefined ? null : { id: next, run: edit.run, fresh: true };
    const changes = typedNumber(text);
    if (changes) this.host.act({ type: 'edit', id: entry.id, changes });
    this.render();
  }

  private cancelNumberEdit(): void {
    this.numberEdit = null;
    this.render();
  }

  /** Ends the typing without an answer: the tracker closes, or is gone. */
  private endNumberEdit(): void {
    this.typing?.drop();
    this.typing = null;
    this.numberEdit = null;
    this.typed = null;
  }

  /** The field just drawn takes the keys: selected where it opened, as it was where a redraw only brought it back; its card in view. */
  private focusNumber(list: HTMLElement): void {
    const typing = this.typing;
    const edit = this.numberEdit;
    if (!typing || !edit) return;
    typing.input.focus({ preventScroll: true });
    if (edit.fresh) {
      typing.input.select();
      edit.fresh = false;
      const card = typing.input.closest('.atlas-initiative-card');
      if (card) scrollWithin(list, card, 'nearest', 0, 'x');
    } else if (this.typed && this.typed.start !== null && this.typed.end !== null) {
      typing.input.setSelectionRange(this.typed.start, this.typed.end);
    }
  }

  /** The party's entries show the name and picture the collection's roster has now (Atlas's `usePartyEntrySync`), through Atlas's own edit. */
  private syncParty(): void {
    if (this.syncing || !this.host.roster) return;
    const entries = this.host.state().entries;
    if (!entries.some((entry) => entry.partyMemberId !== undefined)) return;
    const roster = this.host.roster();
    if (roster === null) return;
    this.syncing = true;
    try {
      for (const action of partySyncActions(entries, roster)) this.host.act(action);
    } finally {
      this.syncing = false;
    }
  }

  /** A drawing asked while a card was held is made once it is put down. */
  private drawnLater(): void {
    if (this.renderLater) this.render();
  }

  /** The ids of the conditions a combatant has: its token's, else its entry's (Atlas's `conditionHolder`). */
  private heldConditions(entry: InitiativeEntry): string[] {
    const token = entry.tokenId === undefined ? undefined : this.host.tokens().find((candidate) => candidate.id === entry.tokenId);
    const held = token ? token.conditions : entry.conditions;
    return Array.isArray(held) ? held.filter((id): id is string => typeof id === 'string') : [];
  }

  /**
   * The conditions a card shows (Atlas's `CardConditions`; which ones, by `cardConditions`'s rule): where no token on the map shows
   * them, a player at the table, an enemy added by name, a token kept beside the map. Three badges, a valued condition's number in
   * a pip on its badge, then the rest as a count.
   */
  private cardConditions(conditions: readonly ActiveCondition[], parent: HTMLElement): void {
    if (conditions.length === 0) return;
    const list = this.el('div', 'atlas-initiative-card__conditions', parent);
    list.setAttribute('role', 'list');
    list.setAttribute('aria-label', at('initiative.conditions'));
    for (const condition of conditions.slice(0, SHOWN_CARD_CONDITIONS)) {
      const slot = this.el('span', 'atlas-initiative-card__condition', list);
      slot.setAttribute('role', 'listitem');
      slot.setAttribute('aria-label', condition.name);
      createConditionBadge(slot, condition, CARD_CONDITION_SIZE);
    }
    if (conditions.length > SHOWN_CARD_CONDITIONS) {
      const rest = conditions.slice(SHOWN_CARD_CONDITIONS);
      const more = this.el('span', 'atlas-initiative-card__condition-more', list, `+${rest.length}`);
      more.setAttribute('role', 'listitem');
      more.setAttribute('aria-label', rest.map(({ name }) => name).join(', '));
    }
  }

  /** The options menu (Atlas 0.18's `initiativeTrackerOptions`), read again whenever it redraws: the host's switches, then Reset and Clear. */
  private optionsMenu(): MenuEntry[] {
    const empty = this.host.state().entries.length === 0;
    const rows: MenuEntry[] = [];
    // Atlas's order: the party row, Add enemy, Reset initiative, Clear initiative.
    const party = this.host.party?.();
    if (party) rows.push({ type: 'item', label: party.label, icon: 'users', onClick: party.onClick });
    if (this.host.addEnemy && this.host.offers('add')) {
      rows.push({ type: 'item', label: at('initiative.addEnemy'), icon: 'swords', description: at('initiative.addEnemyHint'), onClick: () => this.host.addEnemy!() });
    }
    if (this.host.offers('resetNumbers')) {
      rows.push({ type: 'item', label: at('initiative.resetNumbers'), icon: 'rotate-ccw', description: at('initiative.resetNumbersHint'), disabled: empty, onClick: () => this.host.act({ type: 'resetNumbers' }) });
    }
    if (this.host.offers('reset')) {
      rows.push({ type: 'item', label: at('initiative.clear'), icon: 'trash-2', destructive: true, disabled: empty, onClick: () => (this.host.clear ? this.host.clear() : this.host.act({ type: 'reset' })) });
    }
    return [...(this.host.options?.() ?? []), ...(rows.length > 0 ? [{ type: 'separator' } as MenuEntry] : []), ...rows];
  }

  /**
   * The card's menu (Atlas 0.21's `initiativeCardMenu`), read again whenever the menu redraws. In turn order it rolls and
   * edits the combatant's number; by sides there is none, and the card moves to another side; in a fight by cards it swaps
   * its card. While a fight runs a combatant sits a round out, and in turn order or by cards delays its turn and acts again
   * when the GM says. Hide from players leaves the map alone (the entry's `hiddenFromPlayers`); Show also shows a hidden
   * token, or the players' list would still leave it out. Atlas's rows after Delay: the statblock preview, Place on Map and, after Hide, the Conditions submenu.
   */
  private cardMenu(entryId: string, card: HTMLElement): MenuEntry[] {
    const state = this.host.state();
    const entry = state.entries.find((candidate) => candidate.id === entryId);
    if (!entry) return [];
    const rules = this.host.rules();
    const bySides = listedBySides(state, rules);
    const cards = state.cards !== undefined;
    const numbered = !bySides && !cards;
    const fightRuns = state.isActive;
    // A player at the table rolls their own number (Atlas 0.18's party member).
    const isParty = entry.partyMemberId !== undefined;
    const token = entry.tokenId === undefined ? undefined : this.host.tokens().find((candidate) => candidate.id === entry.tokenId);
    const tokenId = entry.tokenId;
    const hidden = token?.hidden === true || entry.hiddenFromPlayers === true;
    const item = (label: string, icon: string | undefined, onClick: () => void): MenuEntry => ({ type: 'item', label, ...(icon !== undefined && { icon }), onClick });
    const act = (action: InitiativeAction) => (): void => this.host.act(action);

    // By sides: to the other side at once, or of more sides to the one the GM picks (the fight's names, else the rules').
    const known = fightSides(state, rules);
    const named = state.sides?.order ?? rules.sides ?? [];
    const others = known.filter((side) => side !== sideOf(token, known));
    const moveToLabel = (side: SideId): string => {
      if (side === 'players') return at('initiative.moveToPlayers');
      if (side === 'opponents') return at('initiative.moveToOpponents');
      return at('initRules.moveTo', { side: sideLabel(side, named) });
    };
    const moveToSide: MenuEntry[] = !bySides || tokenId === undefined || others.length === 0 ? []
      : others.length === 1
        ? [item(moveToLabel(others[0]!), 'arrow-left-right', () => this.host.setSide(tokenId, others[0]!))]
        : [{ type: 'submenu', label: at('initRules.moveToSide'), icon: 'arrow-left-right', children: () => others.map((side) => item(sideLabel(side, named), undefined, () => this.host.setSide(tokenId, side))) }];

    // By cards: each other card once, in the order they act.
    const seen = new Set<unknown>();
    const swapTargets = !cards || entry.card === undefined || !this.host.offers('swapCard') ? [] : sortedEntries(state).filter((other) => {
      if (other.card === undefined || other.card === entry.card || seen.has(other.card)) return false;
      seen.add(other.card);
      return true;
    });
    const swapCard: MenuEntry[] = swapTargets.length === 0 ? []
      : [{ type: 'submenu', label: at('initRules.swapCard'), icon: 'repeat', children: () => swapTargets.map((other) => item(`${other.name} (${String(other.card)})`, undefined, act({ type: 'swapCard', id: entry.id, withId: other.id }))) }];

    const sitOut: MenuEntry[] = !fightRuns || !this.host.offers('sitsOut') ? []
      : [entry.sitsOut
        ? item(at('initiative.actThisRound'), 'play', act({ type: 'sitsOut', id: entry.id, sitsOut: false }))
        : item(at('initiative.sitOut'), 'pause', act({ type: 'sitsOut', id: entry.id, sitsOut: true }))];
    const delay: MenuEntry[] = !fightRuns || bySides || !this.host.offers(cards ? 'delayByCards' : 'delay') ? []
      : [entry.delayed
        ? item(at('initiative.actNow'), 'step-forward', act({ type: 'actNow', id: entry.id }))
        : item(at('initiative.delay'), 'hourglass', act({ type: 'delay', id: entry.id }))];

    const toggleHidden = (): void => {
      if (!hidden) return this.host.act({ type: 'hiddenFromPlayers', id: entry.id, hidden: true });
      if (entry.hiddenFromPlayers) this.host.act({ type: 'hiddenFromPlayers', id: entry.id, hidden: false });
      if (token?.hidden && tokenId !== undefined) this.host.setHidden(tokenId, false);
    };

    // Atlas's order after Sit Out and Delay: the statblock preview (a combatant with a statblock), Place on Map (a token beside the map).
    const preview: MenuEntry[] = this.host.preview && entry.statblockPath ? [item(at('preview.show'), 'eye', () => this.host.preview!(entry, card))] : [];
    const placeOnMap: MenuEntry[] = token?.offMap === true && tokenId !== undefined && this.host.placeOnMap ? [item(at('initiative.placeOnMap'), 'map-pin', () => this.host.placeOnMap!(tokenId))] : [];
    // The conditions of the map, ticked while the combatant has them; the menu stays open and follows the change.
    const definitions = this.host.conditions?.() ?? new Map<string, ConditionDefinition>();
    const conditions: MenuEntry[] = definitions.size === 0 || !this.host.offers('conditions') ? []
      : [{
        type: 'submenu', label: at('menu.conditions'), icon: 'palette',
        children: () => {
          const now = this.host.state().entries.find((candidate) => candidate.id === entryId);
          if (!now) return [];
          const held = new Set(this.heldConditions(now));
          return [...definitions].map(([id, condition]): MenuEntry => {
            const has = held.has(id);
            return {
              type: 'item', label: condition.name.trim() || at('menu.unnamedCondition'), checked: has, keepOpen: true,
              leading: (doc) => conditionBadge(doc, condition, 16),
              onClick: () => this.host.act({ type: 'condition', id: entryId, conditionId: id, on: !has }),
            };
          });
        },
      }];

    return [
      ...(numbered && !isParty ? [item(at('initiative.roll'), 'dice', () => this.host.roll(entry.id))] : []),
      item(at('initiative.toFront'), 'arrow-up-to-line', act({ type: 'front', id: entry.id })),
      item(at('initiative.toBack'), 'arrow-down-to-line', act({ type: 'back', id: entry.id })),
      ...moveToSide,
      ...(numbered ? [item(at('initiative.edit'), 'pencil', () => this.openPopup(entry, card))] : []),
      ...swapCard,
      ...sitOut,
      ...delay,
      ...preview,
      ...placeOnMap,
      item(hidden ? at('initiative.showToPlayers') : at('initiative.hideFromPlayers'), hidden ? 'eye' : 'eye-off', toggleHidden),
      ...conditions,
      { type: 'item', label: at('initiative.remove'), icon: 'trash-2', destructive: true, onClick: act({ type: 'remove', id: entry.id }) },
    ];
  }

  /** Atlas's edit popup: the total and the GM's own modifier, left of the card; Enter saves, Escape or a click away cancels. */
  private openPopup(entry: InitiativeEntry, card: HTMLElement): void {
    this.closePopup();
    const view = this.doc.defaultView ?? window;
    const anchor = card.getBoundingClientRect();
    const padding = 16;
    // On the page's body, as Atlas portals it, under Tabletop's root for its styles.
    const layer = this.el('div', 'atlas-tabletop-atlas', this.doc.body);
    const backdrop = this.el('div', 'tabletop-initiative-edit-backdrop', layer);
    const popup = this.el('div', 'tabletop-initiative-edit-popup', layer);
    popup.setCssStyles({ position: 'fixed' });
    // Below the card, centred on it and kept on the page: the row stands at the board's top.
    popup.style.top = `${anchor.bottom + padding}px`;
    const fields = this.el('div', 'tabletop-initiative-edit-popup__fields', popup);
    const field = (caption: string, value: string, extra: string, placeholder: string): HTMLInputElement => {
      const label = this.el('label', 'tabletop-initiative-edit-popup__field', fields);
      this.el('span', 'tabletop-initiative-edit-popup__caption', label, caption);
      const input = this.el('input', `tabletop-initiative-edit-popup__input${extra}`, label);
      input.type = 'number';
      input.value = value;
      input.placeholder = placeholder;
      return input;
    };
    const total = field('Initiative', String(entry.initiative), '', '0');
    const modifier = field('Modifier', modifierText(entry), ' tabletop-initiative-edit-popup__input--modifier', 'auto');
    this.el('span', 'tabletop-initiative-edit-popup__hint', popup, 'Enter to save · Esc to cancel');
    const confirm = (): void => {
      this.host.act({ type: 'edit', id: entry.id, changes: initiativeEdit(total.value, modifier.value) });
      this.closePopup();
    };
    popup.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); confirm(); }
      else if (event.key === 'Escape') { event.preventDefault(); this.closePopup(); }
    });
    for (const type of ['pointerdown', 'pointerup', 'wheel', 'contextmenu']) popup.addEventListener(type, (event) => event.stopPropagation());
    popup.addEventListener('click', (event) => event.stopPropagation());
    backdrop.addEventListener('pointerdown', (event) => event.stopPropagation());
    backdrop.addEventListener('click', () => this.closePopup());
    this.popup = layer;
    popup.style.left = `${Math.max(padding, Math.min(view.innerWidth - popup.offsetWidth - padding, anchor.left + anchor.width / 2 - popup.offsetWidth / 2))}px`;
    view.setTimeout(() => { total.focus(); total.select(); }, 50);
  }

  private closePopup(): void {
    this.popup?.remove();
    this.popup = null;
  }

  /** The copy number, when two or more tokens share its art and the map shows the numbers. */
  private instanceBadge(token: BoardToken | undefined): number | null {
    if (!token?.instanceNumber || !this.host.tokenSettings().showInstanceBadges) return null;
    const same = this.host.tokens().filter((other) => other.imagePath === token.imagePath).length;
    return same >= 2 ? token.instanceNumber : null;
  }

  /** A button of one of the bars above and below the row: Atlas's ghost icon button. */
  private button(parent: HTMLElement, icon: string, tooltip: string, disabled: boolean, onClick: () => void, extra = ''): HTMLButtonElement {
    const button = this.el('button', `btn btn--ghost btn--icon atlas-initiative-tracker__btn${extra ? ` ${extra}` : ''}`, parent);
    button.type = 'button';
    button.disabled = disabled;
    if (tooltip) {
      button.setAttribute('aria-label', tooltip);
      button.setAttribute('data-tooltip-position', 'bottom');
    }
    if (icon) this.icon(button, icon);
    button.addEventListener('click', (event) => { event.stopPropagation(); onClick(); });
    return button;
  }

  private truce(): SVGSVGElement {
    const svg = this.doc.win.createSvg('svg');
    svg.setAttribute('viewBox', '0 0 512 512');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const path = this.doc.win.createSvg('path');
    path.setAttribute('d', TRUCE_PATH);
    svg.appendChild(path);
    return svg;
  }

  private icon(element: HTMLElement, name: string): void {
    this.host.icon(element, name);
  }

  private el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent: HTMLElement, text?: string): HTMLElementTagNameMap[K] {
    const made = this.doc.win.createEl(tag);
    if (className) made.className = className;
    if (text !== undefined) made.textContent = text;
    parent.appendChild(made);
    return made;
  }
}
