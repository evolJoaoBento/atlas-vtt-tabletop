/**
 * The GM's dice on a board: the toolbar's Dice button and its tray (Atlas's), the dice table its rolls are laid on, the
 * roll's lifetime (`DiceController`), the line over the board telling the GM what the roll waits on (and what it came
 * to), and the finished roll handed to Atlas's roll log on the map view the roll belongs to. A die at rest is picked up
 * with a press, carried under the pointer and thrown when let go (Ctrl: with every die still waiting); thrown again
 * once read, the roll is logged again. The selected token's stat sheet opens from the toolbar too (`SheetDrawer`); its
 * rolls are thrown with the same dice and logged as that token's. The board's tab (and the browser harness) make one
 * per board.
 */
import { DIE_COLOURS } from './diceLook';
import type { Board } from '../board/board';
import { DiceLogPanel, logEntryOf } from '../board/diceLog';
import { diceRulesOf, onRolled, publishRoll, setDieNames, stockRoll, type MapViewLike, type RollResult } from './atlasDice';
import { DiceController } from './diceController';
import { SheetDrawer } from '../sheets/sheetDrawer';
import type { AdvantageSide, PlayerSheet } from '../../packages/atlas-host/src/sheets/sheets';
import type { CardHost } from '../sheets/atlasCard';
import type { ChosenPack } from './dicePack';
import { DicePicker } from './dicePicker';
import { SavedRollsPanel } from './savedRollsPanel';
import { savedRollPlan, type SavedRoll } from './savedRolls';
import type { SavedRollsAccess } from './savedRollsAccess';
import type { DiceRules } from './rollRules';
import { DicePreviews } from './dicePreviews';
import { DicePrompt } from './dicePrompt';
import type { TabletopDiceSettings } from './diceSettings';
import { DiceTable } from './diceTable';
import { DiceTextures } from './diceTextures';
import { listenForDiePresses } from './diePress';
import { DIE_TYPES, type DieType } from './kit/faces';
import { askedSide, explainFormula, parseFormula, type RollRequest } from './rollRules';
import { GENTLE } from './throwInput';

export interface BoardDiceDeps {
  board: Board;
  /** The board's root: the prompt line goes over it, and presses on the dice are taken there first. */
  container: HTMLElement;
  /** The board's map. */
  mapPath(): string;
  /** The Atlas map view a roll on the board's map is logged on (`rollViewFor`); null without one. */
  atlasView(): MapViewLike | null;
  settings(): TabletopDiceSettings;
  pack(): ChosenPack;
  /** The body colour Atlas's dice look gives a die no dice set colours (null: the pack's own). */
  dieBody?(): string | null;
  /** Keeps whether the stat sheet drawer is pinned (read from `settings().sheetPinned`). */
  setSheetPinned?(pinned: boolean): void;
  /** Shown once per message. */
  warn(message: string): void;
  /** The sheet of a token's stat block; null when it links none or it cannot be read. Without it, no sheet. */
  sheetOf?(tokenId: string): Promise<PlayerSheet | null>;
  /** What draws Atlas's own card of a token's stat block, shown in place of the text sheet; null when it links none. */
  cardOf?(tokenId: string): CardHost | null;
  /** The collection's saved rolls beside the tray (Atlas 0.18's); left out, the tray has none. */
  savedRolls?: SavedRollsAccess;
}


export class BoardDice {
  readonly picker: DicePicker;
  readonly log: DiceLogPanel;
  readonly sheet: SheetDrawer | null = null;
  /** The token whose sheet the drawer shows, and the read of it awaited. */
  private sheetToken: string | null = null;
  private sheetRead = 0;
  /** The statblock ability the roll in play was thrown for; null for the picker's rolls. */
  private rollFrom: { abilityName: string; tokenId: string } | null = null;
  /** The rules of the saved roll in play (its own dice, with their names); null for any other roll, thrown by the map's. */
  private rollRules: DiceRules | null = null;
  /** The Atlas map view the log listens on, and how to stop. */
  private heard: { view: MapViewLike; stop: () => void } | null = null;
  private table: DiceTable | null = null;
  private textures: DiceTextures | null = null;
  private controller: DiceController | null = null;
  private readonly prompt: DicePrompt;
  private readonly stops: Array<() => void> = [];
  private disposed = false;
  /** The settings or pack changed: the next roll makes a new table. */
  private stale = false;
  /** What the last finished roll came to: shown on the line while its dice lie on the table. */
  private lastResult: string | null = null;
  /** The pictures of the dice on the tray's buttons, and the pack they were drawn with. */
  private readonly previews: DicePreviews;
  private drawnFor: ChosenPack | null = null;

  constructor(private readonly deps: BoardDiceDeps) {
    const { board, container } = deps;
    const doc = container.ownerDocument;
    // The button is drawn before the picker exists: until then the picker is closed.
    const anchor = board.diceButton({
      isOpen: () => this.picker?.isOpen === true || (!this.sheet && this.log?.isOpen === true),
      toggle: () => {
        if (!this.sheet && this.log?.isOpen) { this.log.close(); return; }
        if (this.picker.isOpen) this.picker.close();
        else this.picker.open();
      },
      close: () => {
        this.picker?.close();
        if (!this.sheet) this.log?.close();
      },
    });
    this.previews = new DicePreviews(doc, () => this.picker?.refreshPictures());
    this.picker = new DicePicker(anchor ?? container, {
      onRoll: (request) => this.roll(request),
      colors: () => [...DIE_COLOURS],
      rules: () => this.rules(),
      picture: (die) => this.previews.url(die),
      onOpenLog: () => this.log.open(),
      ...(deps.savedRolls && {
        saved: {
          ...deps.savedRolls,
          rules: () => this.rules(),
          roll: (preset) => this.rollSaved(preset),
          picture: (sides) => this.previews.url(`d${sides}` as DieType),
          // Atlas's saved rolls panel (React, copied), on the GM's board only.
          mount: (tray, host) => new SavedRollsPanel(tray, host),
        },
      }),
      onOpenChange: (open) => {
        // The dice's pictures, of the pack chosen now.
        const pack = deps.pack();
        if (open && pack !== this.drawnFor) {
          this.drawnFor = pack;
          this.previews.draw(pack, DIE_TYPES);
        }
        this.prompt?.setCovered(open);
        board.refreshToolbar();
      },
    });
    // The selected token's sheet drawer (the command palette's Stat sheet command opens it) also hosts the Dice log tab.
    if (deps.sheetOf) {
      const sheetOn = board.sheetButton({
        isOpen: () => this.sheet?.isOpen === true,
        toggle: () => {
          if (!this.sheet) return;
          if (this.sheet.isOpen && this.sheet.activeTab === 'sheet') this.sheet.close();
          else this.sheet.openTab('sheet');
        },
        // Other panels closing the end-slot panels leave a pinned sheet where it is.
        close: () => this.sheet?.closeUnlessPinned(),
      });
      if (sheetOn) {
        this.sheet = new SheetDrawer(container, {
          onRoll: (formula, label, advantage) => this.sheetRoll(formula, label, advantage),
          pinned: deps.settings().sheetPinned,
          onPinChange: (pinned) => deps.setSheetPinned?.(pinned),
          onOpenChange: (open) => {
            if (open) this.readSheet();
            board.refreshToolbar();
          },
          onTabChange: (tab) => {
            if (tab === 'sheet') this.readSheet();
            board.refreshToolbar();
          },
        });
        this.stops.push(board.onSelect(() => this.readSheet()));
      }
    }
    // The dice log lives on the Stat sheet card's second tab (or falls back to a dropdown if the board has no sheet drawer).
    this.log = this.sheet
      ? new DiceLogPanel(this.sheet.logSlot, {
        toastParent: container,
        embedded: true,
        host: {
          isOpen: () => this.sheet?.isOpen === true && this.sheet.activeTab === 'log',
          open: () => this.sheet?.openTab('log'),
          close: () => { if (this.sheet?.isOpen && this.sheet.activeTab === 'log') this.sheet.close(); },
        },
        onOpenChange: () => board.refreshToolbar(),
      })
      : new DiceLogPanel(anchor ?? container, { toastParent: container, onOpenChange: () => board.refreshToolbar() });
    this.listen();
    // What the roll waits on, as a line over the board, and the throw it asks for (an explosion has no die to click).
    this.prompt = new DicePrompt(container, () => this.controller?.throwPending(GENTLE), () => this.clearTable());
    // A press on a die at rest (Ctrl: every die at rest, bundled): carried under the pointer, and thrown when let go,
    // into the roll and table it was pressed in.
    this.stops.push(listenForDiePresses({
      container,
      canvas: () => board.canvas,
      pickUp: (x, y, all) => {
        const controller = this.controller;
        const table = this.table;
        const id = controller ? board.diceAt(x, y) : null;
        const grab = controller && id !== null ? controller.pickUp(id, all) : null;
        if (!grab || !table) return null;
        // Ctrl: every die at rest is gathered round the pointer at once.
        if (all) table.hold(grab.ids, board.rayAt(x, y));
        // A new table meanwhile (the settings changed) has a controller of its own: the press carries and throws nothing.
        return {
          move: (cx, cy) => { if (this.controller === controller) table.hold(grab.ids, board.rayAt(cx, cy)); },
          release: (flick) => { if (this.controller === controller) grab.release(flick); },
        };
      },
    }));
  }

  /** The log hears the Atlas map view that holds the board's map: it follows when that view opens, closes or moves. */
  listen(): void {
    if (this.disposed) return;
    const view = this.deps.atlasView();
    if (view === this.heard?.view) return;
    this.heard?.stop();
    this.heard = null;
    if (!view) return;
    this.heard = {
      view,
      stop: onRolled(view, (roll) => {
        const entry = logEntryOf(roll);
        if (entry) this.log.add(entry);
      }),
    };
  }

  /** Opens or shuts the dice log (Atlas's command palette: Open dice log). */
  setLogOpen(open: boolean): void {
    if (open) this.picker?.close();
    if ((this.log?.isOpen === true) !== open) this.log?.toggle();
  }

  /** The board shows another scene or map, or closes: the dice go, and the roll in play is never logged. */
  sceneChanged(): void {
    this.lastResult = null;
    this.controller?.sceneChanged();
    this.rollFrom = null;
    this.rollRules = null;
  }

  /** The GM cleared the table: the dice go; a roll not yet complete is never logged. */
  private clearTable(): void {
    this.lastResult = null;
    this.rollFrom = null;
    this.rollRules = null;
    if (this.controller) this.controller.clear();
    else this.showPrompt(null);
  }

  /** The drawer shows the selected token's sheet, read again (the note may have changed); none while it is closed. */
  private readSheet(): void {
    const sheet = this.sheet;
    if (!sheet || this.disposed) return;
    const tokenId = this.deps.board.selected;
    const read = ++this.sheetRead;
    if (tokenId !== this.sheetToken) {
      this.sheetToken = null;
      sheet.show(null);
    }
    if (tokenId === null || !sheet.isOpen) return;
    void (this.deps.sheetOf?.(tokenId) ?? Promise.resolve(null)).catch(() => null).then((found) => {
      // Another token was selected, or the drawer went, meanwhile: this read is no longer wanted.
      if (read !== this.sheetRead || this.disposed) return;
      this.sheetToken = tokenId;
      sheet.show(found, this.deps.cardOf?.(tokenId) ?? null);
    });
  }

  /**
   * A roll from the sheet, thrown gently; a roll still settling is dropped, unpublished, as the picker's Roll does.
   * Logged as the ability of the token whose sheet it is.
   */
  private sheetRoll(formula: string, label: string, advantage?: AdvantageSide): void {
    this.cardRoll(this.sheetToken, formula, label, advantage);
  }

  /** A roll from a stat block card (the drawer's, or the one Ctrl/Cmd + hover opens) of the token `tokenId`. */
  cardRoll(tokenId: string | null, formula: string, label: string, advantage?: AdvantageSide): void {
    if (this.disposed || tokenId === null) return;
    const parsed = parseFormula(formula, this.rules());
    if (!parsed) {
      this.sheet?.notice(`Can't roll ${formula}: ${explainFormula(formula, this.rules()) ?? 'these dice cannot throw it.'}`);
      return;
    }
    const controller = this.ensureTable();
    this.lastResult = null;
    this.rollRules = null;
    this.rollFrom = { abilityName: label, tokenId };
    // Auto roll (the board settings' tick): thrown at once, and a die caught on an edge or an explosion thrown again by
    // itself; otherwise the dice lie on the table for the GM to throw.
    controller.start({ ...askedSide(parsed, advantage), label }, this.deps.settings().autoRoll ? { auto: GENTLE } : {});
  }

  /**
   * The dice settings or pack changed: the next roll is made with them. The dice on the table, and a roll in play,
   * stay as they are until then.
   */
  reset(): void {
    this.stale = true;
  }

  /** Whether the next roll makes a new table (the settings or pack changed since this one was made). */
  get isStale(): boolean {
    return this.stale;
  }

  /** The table, its roll and its textures go. */
  private teardown(): void {
    this.rollFrom = null;
    this.rollRules = null;
    this.controller?.dispose();
    this.controller = null;
    this.table?.dispose();
    this.table = null;
    this.textures?.dispose();
    this.textures = null;
    this.showPrompt(null);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.teardown();
    for (const stop of this.stops) stop();
    this.heard?.stop();
    this.heard = null;
    this.picker.dispose();
    this.previews.dispose();
    this.log.dispose();
    this.sheet?.dispose();
    this.deps.board.diceButton(null);
    this.deps.board.diceLogButton(null);
    this.deps.board.sheetButton(null);
    this.prompt.dispose();
  }

  /** The rules of the board's map, as Atlas has them for its collection. */
  private rules(): ReturnType<typeof diceRulesOf> {
    return diceRulesOf(this.deps.atlasView(), this.deps.mapPath());
  }

  /** A roll from the picker, its dice laid where the camera looks: the picker steps aside so the GM can pick them up. */
  private roll(request: RollRequest): void {
    if (this.disposed) return;
    this.picker.close();
    const controller = this.ensureTable();
    this.rollFrom = null;
    this.rollRules = null;
    this.lastResult = null;
    controller.start(request);
  }

  /**
   * A saved roll of the tray's panel, thrown as any roll of the picker is (its dice laid where the camera looks, logged in
   * Atlas's roll log): a designed roll with its own dice and rules. The reason in words where it cannot be thrown.
   */
  private rollSaved(preset: SavedRoll): string | null {
    if (this.disposed) return null;
    const plan = savedRollPlan(preset, this.rules());
    if ('problem' in plan) return plan.problem;
    this.picker.close();
    const controller = this.ensureTable();
    this.rollFrom = null;
    this.lastResult = null;
    // The set's own rules stay with the roll while it lies on the table: a die thrown again is logged by them too.
    this.rollRules = preset.look ? plan.rules : null;
    controller.start(plan.request, preset.look ? { rules: plan.rules } : {});
    return null;
  }

  /** The table and the roll's controller, made at the first throw, with the pack and settings as they are then. */
  private ensureTable(): DiceController {
    const { board } = this.deps;
    if (this.stale) {
      this.teardown();
      this.stale = false;
    }
    if (this.controller && this.table) {
      board.attachDice(this.table);
      return this.controller;
    }
    const pack = this.deps.pack();
    const textures = new DiceTextures(pack, this.deps.container.ownerDocument, () => board.wake(true));
    const table = new DiceTable({ ...board.diceHost(), pack: () => pack.config, textures: (type, color) => textures.textures(type, color), lookBody: () => this.deps.dieBody?.() ?? null }, this.deps.settings());
    board.attachDice(table);
    this.textures = textures;
    this.table = table;
    this.controller = new DiceController({
      table,
      rules: () => this.rules(),
      publish: (result) => this.publish(result),
      prompt: (text) => this.showPrompt(text),
    });
    return this.controller;
  }

  /** The finished roll to Atlas's roll log, each die's colour named as the picker names it. */
  private publish(result: RollResult): void {
    // Atlas names a die by the name its dice set gives it, never by its colour.
    const names = setDieNames(this.rollRules ?? this.rules());
    const rolls = result.rolls.map((roll) => {
      const name = roll.color ? names.get(roll.color.toLowerCase()) : undefined;
      return name ? { ...roll, colorName: name } : roll;
    });
    // The ability stays with the roll: thrown again, its dice are still that ability's.
    const from = this.rollFrom ?? undefined;
    const roll = stockRoll({ ...result, rolls }, undefined, from) as { formula: string; total: number };
    const said = `${from ? `${from.abilityName}: ` : ''}${roll.formula} = ${roll.total}${result.successes !== undefined ? ` (${result.successes === 1 ? '1 success' : `${result.successes} successes`})` : ''}`;
    if (publishRoll(this.deps.atlasView(), roll)) {
      this.lastResult = said;
      return;
    }
    // Warned once per message; the total stays on the line, so no result is lost.
    this.deps.warn('Tabletop: open this map in Atlas to log dice rolls in its roll log.');
    this.lastResult = `Not logged (open this map in Atlas): ${said}`;
  }

  /**
   * What the roll waits on. Once the controller clears the line (the roll published), what the roll came to stays on
   * it while its dice lie on the table.
   */
  private showPrompt(text: string | null): void {
    if (text === null && this.lastResult !== null) this.prompt.result(`${this.lastResult} · drag a die to throw it again`);
    else this.prompt.show(text);
  }
}
