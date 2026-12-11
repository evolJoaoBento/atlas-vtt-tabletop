/**
 * Mod (Cmd on macOS, Ctrl elsewhere) held over a tracker card opens the combatant's statblock, as in Atlas's tracker
 * (`useCardPreviewHover`): pressed while the pointer rests on the card, or held while it comes in or moves. A pointer event
 * says whether Mod is held, so it is believed over what the keys said: a release never heard must not open previews without
 * Mod. Leaving a card without Mod ends the preview; with Mod it stays, so the pointer can move into it, and letting Mod go
 * ends it (Atlas's preview lives while Mod is held). Atlas hangs this on each card; the board's cards are drawn anew on
 * every change, so one follower hears the whole panel and knows a card by its entry's id.
 */

/** What the follower needs of a pointer event. */
export interface HoverPointer {
  /** The entry whose card lies under the pointer; null over none. */
  entry: string | null;
  /** Whether Mod is held, as the event says. */
  mod: boolean;
}

export interface CardPreviewHoverHost {
  /** Whether the entry has a statblock to show and its card is on the screen. */
  canPreview(entry: string): boolean;
  /** Opens the entry's statblock beside its card. */
  show(entry: string): void;
  /** Closes the statblock that was opened. */
  end(): void;
}

export class CardPreviewHover {
  private inside: string | null = null;
  private mod = false;
  private shown: string | null = null;

  constructor(private readonly host: CardPreviewHoverHost) {}

  /** The entry whose statblock is open through this hover; null for none. */
  get previewed(): string | null {
    return this.shown;
  }

  /** The pointer came onto the panel, or moved over it. */
  pointer({ entry, mod }: HoverPointer): void {
    const left = this.inside !== null && this.inside !== entry;
    this.inside = entry;
    this.mod = mod;
    // A card left without Mod ends its preview; with Mod it stays until another card takes it.
    if (left && !mod) this.close();
    this.open();
  }

  /** The pointer left the panel. */
  leave(mod: boolean): void {
    this.inside = null;
    this.mod = mod;
    if (!mod) this.close();
  }

  /** The Mod key went down or came up. */
  key(down: boolean): void {
    this.mod = down;
    if (down) this.open();
    else this.close();
  }

  /** The window lost the keys: a release would not be heard. */
  blur(): void {
    this.mod = false;
  }

  /** Something else closed the statblock (a press outside it, the card's menu). */
  ended(): void {
    this.shown = null;
  }

  private open(): void {
    const entry = this.inside;
    if (!this.mod || entry === null || entry === this.shown || !this.host.canPreview(entry)) return;
    this.shown = entry;
    this.host.show(entry);
  }

  private close(): void {
    if (this.shown === null) return;
    this.shown = null;
    this.host.end();
  }
}
