/**
 * Hovering a combatant's card names every condition it is under in one tooltip (Atlas's `CardConditionsTooltip`): a row each, its
 * badge (a valued condition's number in the pip) and its name ("Frightened 2"), in Atlas's `atlas-initiative-conditions-tip` markup.
 * Atlas's tracker stands at the right edge and its tooltip opens to its left, away from the edge; the board's tracker is a row across
 * the top, so the tooltip opens below the card, centred on it, `TRACKER_GAP` from it (Atlas's 16: past the tracker's inset and border).
 * Timing is Radix's under Atlas's provider: it opens after 300 ms, at once when another tooltip closed within 300 ms, and closes on
 * leaving the card, a press, Escape, or while the card is dragged or its number typed (`suppressed`). A combatant without conditions
 * has none. The tooltip takes no pointer (`disableHoverableContent`). While it shows, `announce` says which combatant it names
 * (Atlas's `onOpenChange`: `showCombatantConditions` / `hideCombatantConditions`), so the players' list shows the same beside it.
 */
import { createConditionBadge } from '../atlasPort/app/packages/components/shared/conditionBadgeElement';
import type { ActiveCondition } from './cardConditions';

const OPEN_DELAY_MS = 300;
const SKIP_DELAY_MS = 300;
const EXIT_MS = 100;
/** How far the tooltip stands from the card: past the tracker's inset and border, and a tooltip's gap beyond (Atlas's `TRACKER_GAP`). */
const TRACKER_GAP = 16;
const EDGE_MARGIN = 8;
/** A badge in the tooltip, in CSS pixels (as Atlas's rows). */
const BADGE_SIZE = 18;

export interface CardConditionsTipSource {
  /** Every condition the combatant is under, as the card's last drawing read them. */
  conditions(): readonly ActiveCondition[];
  /** Kept shut, as while the card is dragged or its number typed. */
  suppressed(): boolean;
}

export class CardConditionsTip {
  private readonly el: HTMLElement;
  private readonly list: HTMLElement;
  private active: { entryId: string; card: HTMLElement; source: CardConditionsTipSource } | null = null;
  private openTimer: number | null = null;
  private closeTimer: number | null = null;
  private closedAt = -Infinity;
  private readonly onKey: (event: KeyboardEvent) => void;
  /** The combatant the tooltip was last announced for, until it closes. */
  private announced: string | null = null;

  constructor(private readonly host: HTMLElement, private readonly announce?: (entryId: string, shown: boolean) => void) {
    const doc = host.ownerDocument;
    this.el = doc.createElement('div');
    this.el.className = 'tooltip-content atlas-tabletop-atlas-tooltip atlas-tabletop-conditions-tip';
    this.el.setAttribute('role', 'tooltip');
    this.el.dataset.side = 'bottom';
    this.el.dataset.state = 'closed';
    this.el.hidden = true;
    this.list = doc.createElement('ul');
    this.list.className = 'atlas-initiative-conditions-tip';
    this.el.appendChild(this.list);
    host.appendChild(this.el);
    this.onKey = (event) => { if (event.key === 'Escape' && !this.el.hidden) this.hide(); };
    doc.addEventListener('keydown', this.onKey, true);
  }

  private get win(): Window { return this.host.ownerDocument.defaultView ?? window; }

  /** Wires the card's hover; the card is drawn anew with each drawing, so its listeners go with it. */
  attach(card: HTMLElement, entryId: string, source: CardConditionsTipSource): void {
    card.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch') return;
      this.schedule(card, entryId, source);
    });
    card.addEventListener('pointerleave', () => { if (this.active?.card === card || this.active?.entryId === entryId) this.closeAnimated(); else this.clearOpenTimer(); });
    card.addEventListener('pointerdown', () => this.hide());
  }

  /** After the tracker is drawn again: the tooltip that shows stays on its combatant's new card, reading its conditions anew. */
  refresh(find: (entryId: string) => HTMLElement | null, sourceOf: (entryId: string) => CardConditionsTipSource | null): void {
    if (!this.active || this.el.hidden) return;
    const card = find(this.active.entryId);
    const source = sourceOf(this.active.entryId);
    if (!card || !source) { this.hide(); return; }
    this.active = { entryId: this.active.entryId, card, source };
    if (source.suppressed() || source.conditions().length === 0) { this.hide(); return; }
    this.render(card, source.conditions());
  }

  hide(): void {
    this.clearOpenTimer();
    this.clearCloseTimer();
    if (!this.el.hidden) this.closedAt = performance.now();
    this.active = null;
    this.say(null);
    this.el.dataset.state = 'closed';
    this.el.hidden = true;
  }

  /** Tells the host which combatant's tooltip shows (null: none), once per change; the one before is let go first, as Atlas's tooltips close before another opens. */
  private say(entryId: string | null): void {
    if (this.announced === entryId) return;
    const before = this.announced;
    this.announced = entryId;
    if (before !== null) this.announce?.(before, false);
    if (entryId !== null) this.announce?.(entryId, true);
  }

  dispose(): void {
    this.hide();
    this.host.ownerDocument.removeEventListener('keydown', this.onKey, true);
    this.el.remove();
  }

  private schedule(card: HTMLElement, entryId: string, source: CardConditionsTipSource): void {
    this.clearOpenTimer();
    this.clearCloseTimer();
    const warm = !this.el.hidden || performance.now() - this.closedAt < SKIP_DELAY_MS;
    if (warm) { this.show(card, entryId, source); return; }
    this.openTimer = this.win.setTimeout(() => { this.openTimer = null; this.show(card, entryId, source); }, OPEN_DELAY_MS);
  }

  private show(card: HTMLElement, entryId: string, source: CardConditionsTipSource): void {
    this.clearCloseTimer();
    const conditions = source.conditions();
    if (conditions.length === 0 || source.suppressed()) { this.hide(); return; }
    this.active = { entryId, card, source };
    this.render(card, conditions);
    this.say(entryId);
  }

  private render(card: HTMLElement, conditions: readonly ActiveCondition[]): void {
    this.list.replaceChildren();
    for (const condition of conditions) {
      const row = this.host.ownerDocument.createElement('li');
      row.className = 'atlas-initiative-conditions-tip__row';
      createConditionBadge(row, condition, BADGE_SIZE);
      const name = this.host.ownerDocument.createElement('span');
      name.className = 'atlas-initiative-conditions-tip__name';
      name.textContent = condition.name;
      row.appendChild(name);
      this.list.appendChild(row);
    }
    this.el.hidden = false;
    this.el.dataset.state = 'open';
    const cardRect = card.getBoundingClientRect();
    const hostRect = this.host.getBoundingClientRect();
    const width = this.el.offsetWidth;
    const rawLeft = (cardRect.left - hostRect.left) + cardRect.width / 2 - width / 2;
    const left = Math.min(Math.max(EDGE_MARGIN, rawLeft), Math.max(EDGE_MARGIN, hostRect.width - width - EDGE_MARGIN));
    this.el.style.left = `${Math.round(left)}px`;
    this.el.style.top = `${Math.round((cardRect.bottom - hostRect.top) + TRACKER_GAP)}px`;
  }

  private closeAnimated(): void {
    this.clearOpenTimer();
    this.clearCloseTimer();
    this.active = null;
    this.say(null);
    if (this.el.hidden) return;
    this.closedAt = performance.now();
    this.el.dataset.state = 'closed';
    this.closeTimer = this.win.setTimeout(() => { this.closeTimer = null; if (!this.active) this.el.hidden = true; }, EXIT_MS);
  }

  private clearOpenTimer(): void {
    if (this.openTimer !== null) { this.win.clearTimeout(this.openTimer); this.openTimer = null; }
  }

  private clearCloseTimer(): void {
    if (this.closeTimer !== null) { this.win.clearTimeout(this.closeTimer); this.closeTimer = null; }
  }
}
