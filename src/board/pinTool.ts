/**
 * Atlas's Note Pin tool (P) on the GM's board: Atlas 0.21's own `NotePinTool` (copied), driven as Atlas's map drives it.
 * Its picker asks for the pin's icon and note (a search of the vault's notes, maps and encounter folders, or a note or a
 * dungeon made for it), its cell switch (Shift) puts the pin in the middle of a square or links a hex, and it writes the
 * pin with Atlas's own store actions, so the 2D map and the board show and undo the same pin. The board stands in for
 * Atlas's pin renderer: it tells the tool where the pointer is on the ground and draws the preview the tool asks for
 * (`pinPlacing.ts`). Atlas's pin menu (open, edit, preview, who may read it, its name, a copy, delete) is Atlas's too.
 *
 * The tool reads its map's store. It is handed a view of the store of the Atlas view that holds the map in which the
 * tool in use is the board's (the 2D map keeps its own), the GM view is the board's (session view shows the
 * players' look) and the level shown is the board's, so taking up the tool here does not change Atlas's map, and the
 * reverse, and a pin placed on the board is on the level the board shows.
 */
import type { App } from 'obsidian';
import type { StoreApi } from 'zustand';
import { NotePinTool } from '../atlasPort/app/tools/NotePinTool';
import { EventEmitter } from '../atlasPort/app/utils/typedEmitter';
import { pinActions } from '../atlasPort/app/selection/pinActionList';
import { isPinLabelKind, nextPinLabel } from '../atlasPort/app/tools/pinLabels';
import { levelObjects } from '../atlasPort/app/levels/levelObjects';
import { hasLevels, resolveLevel, viewedLevelId, type LevelView } from '../atlasPort/app/levels/sceneLevels';
import { axialToPixel, hexCellExtent, hexVertices, pixelToAxial, type Point } from '../atlasPort/app/grid/hexGeometry';
import { hexLayoutOfGrid, hexLinkAt } from '../atlasPort/app/grid/hexLinks';
import { axialKey, hexLattice } from '../atlasPort/app/grid/hexLattice';
import { cellNumberer, type CellNumberer } from '../atlasPort/app/grid/cellNumbersInRect';
import { noteLinkTitle } from '../atlasPort/app/utils/pathUtils';
import { squareCellCentre, squareGridOf } from '../atlasPort/app/grid/squareLattice';
import { toolSwitch } from '../atlasPort/app/types/toolSwitches';
import { runHistoryTransaction } from '../atlasPort/app/stores/history';
import type { MenuEntry } from './atlasMenu';
import { rowOf } from './atlasMenuRows';
import type { BoardPinTool, PinCell, PinCellSwitch, PinToolBoard } from './pinPlacing';

/** One of Atlas's menu rows (its `ContextMenuEntry`), as the pin menu's actions carry them. */
type ContextMenuEntry = Record<string, unknown>;

/** The part of Atlas's map state the tool and the pin menu read and write; Atlas's own `ViewAtlasState`. */
type AtlasMapState = Record<string, unknown> & LevelView & {
  activeTool?: string;
  isGMView?: boolean;
  grid?: { enabled?: boolean; type: string; size: number; offsetX?: number; offsetY?: number } | null;
  objects?: { pins?: Record<string, PinRecord> };
  toolSwitches?: Record<string, boolean>;
  setToolSwitch?(id: string, on: boolean): void;
  addNotePin?(x: number, y: number, notePath: string, icon?: string, options?: Record<string, unknown>): string;
  patchObject?(kind: 'pins', id: string, patch: Record<string, unknown>): void;
};
interface PinRecord { id: string; x: number; y: number; notePath?: string; icon?: string; hex?: boolean }
type Listener = (state: AtlasMapState, previous: AtlasMapState) => void;

export interface AtlasPinToolDeps {
  app: App;
  /** The store of the Atlas view that holds the board's map; null while none does. */
  store(): StoreApi<AtlasMapState> | null;
  /** Whether the board shows the GM's view (not the players' look of session view). */
  gmView(): boolean;
  board(): PinToolBoard | null;
  /** Atlas's key for the tool, as the shortcut help writes it. */
  hotkey(): string | null;
  /** The level the board shows (null: the scene has none), which may not be the one Atlas's view shows. */
  level(): string | null;
}

/** Atlas's highlight stroke, as a share of a cell (`HexLinkRenderer`). */
const CELL_STROKE = 0.04;

const EMPTY: AtlasMapState = {};

export class AtlasPinTool implements BoardPinTool {
  private readonly bus = new EventEmitter();
  private readonly listeners = new Set<Listener>();
  private readonly tool: NotePinTool;
  /** The store view the tool and the pin menu are handed: Atlas's map, with the board's tool and view. */
  readonly view: StoreApi<AtlasMapState>;
  private on = false;
  /** Set while the board opens the picker (a click, a menu's Edit): only then does it answer where a place is on screen. */
  private asking = false;
  private icon = 'pin';

  constructor(private readonly deps: AtlasPinToolDeps) {
    const state = (): AtlasMapState => {
      const store = deps.store();
      const real = store?.getState() ?? EMPTY;
      const level = deps.level();
      const shown = level !== null && hasLevels(real.levels) ? { viewedLevel: level } : {};
      return {
        ...real,
        ...shown,
        activeTool: this.on ? 'note-pin' : 'move',
        isGMView: deps.gmView(),
        ...(store && real.addNotePin && { addNotePin: this.addOnBoardLevel(store) }),
      };
    };
    this.view = {
      getState: state,
      getInitialState: state,
      setState: (partial, replace) => deps.store()?.setState(partial as never, replace as never),
      subscribe: (listener: Listener) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
      },
    } as StoreApi<AtlasMapState>;
    this.bus.on('pin-preview-update', (preview: { x: number; y: number; icon: string }) => {
      this.icon = preview.icon;
      this.show(preview.x, preview.y);
    });
    this.bus.on('pin-preview-update-icon', (preview: { icon: string }) => { this.icon = preview.icon; this.showAgain(); });
    this.bus.on('pin-preview-show', (preview: { icon: string }) => { this.icon = preview.icon; });
    this.bus.on('pin-preview-hide', () => { this.shown = null; deps.board()?.showPinPreview(null); });
    this.bus.on('hex-link-preview', (center: Point) => { deps.board()?.showPinCell(this.cellAt(center)); });
    this.bus.on('hex-link-preview-hide', () => { deps.board()?.showPinCell(null); });
    window.addEventListener('get-viewport-position', this.place, true);
    this.tool = new NotePinTool(this.bus, deps.app, this.view as never);
  }

  private shown: { x: number; y: number } | null = null;
  /** Numbers a hex at a time, as Atlas's hex chip does, so a gigapixel map is never numbered whole. */
  private numbering: { key: string; number: CellNumberer } | null = null;

  /**
   * Atlas's `addNotePin` files the pin on the level Atlas's view shows; where the board shows another, the pin goes on
   * the board's, in the same step of Atlas's undo.
   */
  private addOnBoardLevel(store: StoreApi<AtlasMapState>): NonNullable<AtlasMapState['addNotePin']> {
    return (x, y, notePath, icon, options) => {
      const real = store.getState();
      const add = real.addNotePin!;
      const level = this.deps.level();
      const wanted = level !== null && hasLevels(real.levels) ? resolveLevel(real.levels, level) : null;
      if (wanted === null || wanted === viewedLevelId(real)) return add(x, y, notePath, icon, options);
      return runHistoryTransaction(store, () => {
        const id = add(x, y, notePath, icon, options);
        store.getState().patchObject?.('pins', id, { level: wanted });
        return id;
      });
    };
  }

  /** The cell Atlas lights up around `center` (a hex's or a square's middle), inset by its stroke; null on a map without a grid. */
  private cellAt(center: Point): PinCell | null {
    if (!this.deps.gmView()) return null;
    const grid = this.view.getState().grid;
    const hex = hexLayoutOfGrid(grid as never);
    if (hex) {
      const stroke = hex.size * CELL_STROKE;
      const inset = 1 - stroke / hex.size;
      return {
        stroke,
        points: hexVertices(hex, center).map((v) => ({ x: center.x + (v.x - center.x) * inset, y: center.y + (v.y - center.y) * inset })),
        chip: this.chipAt(hex, center),
      };
    }
    const square = squareGridOf(grid as never);
    if (!square) return null;
    const middle = squareCellCentre(square, center);
    const stroke = square.size * CELL_STROKE;
    const half = (square.size - stroke) / 2;
    return {
      stroke,
      points: [
        { x: middle.x - half, y: middle.y - half }, { x: middle.x + half, y: middle.y - half },
        { x: middle.x + half, y: middle.y + half }, { x: middle.x - half, y: middle.y + half },
      ],
    };
  }

  /**
   * Atlas's chip over the lit hex (`HexLinkRenderer`): the hex's number in the grid's format (column and row when the grid
   * shows none) and the name of the note linked at that hex; null where there is neither.
   */
  private chipAt(layout: NonNullable<ReturnType<typeof hexLayoutOfGrid>>, center: Point): PinCell['chip'] | undefined {
    const state = this.view.getState();
    const pins = state.objects ? (levelObjects(state as never) as { pins?: Record<string, never> }).pins ?? {} : {};
    const hex = pixelToAxial(layout, center);
    const link = hexLinkAt(pins, layout, center);
    const number = this.numberOf(layout, hex, state.grid as { cellNumbers?: string } | null | undefined);
    const title = link?.notePath ? noteLinkTitle(link.notePath) : undefined;
    if (!number && !title) return undefined;
    return { ...(number && { number }), ...(title && { title }), middle: axialToPixel(layout, hex), height: hexCellExtent(layout).height };
  }

  /** The hex's number in the grid's format, or column and row when the grid shows none (Atlas's `numberOf`). */
  private numberOf(layout: NonNullable<ReturnType<typeof hexLayoutOfGrid>>, hex: { q: number; r: number }, grid: { cellNumbers?: string } | null | undefined): string | undefined {
    const map = this.deps.board()?.mapRect();
    if (!map) return undefined;
    const format = (grid?.cellNumbers ?? 'column-row') as Parameters<typeof cellNumberer>[2];
    const key = JSON.stringify([layout, map, format]);
    if (this.numbering?.key !== key) this.numbering = { key, number: cellNumberer(hexLattice(layout), map, format) };
    const centre = axialToPixel(layout, hex);
    const wanted = axialKey(hex);
    return this.numbering.number({ x: centre.x - 1, y: centre.y - 1, width: 2, height: 2 }).find((cell) => cell.key === wanted)?.label;
  }

  private show(x: number, y: number): void {
    this.shown = { x, y };
    const state = this.deps.store() ? this.view.getState() : null;
    const pins = state?.objects ? (levelObjects(state as never) as { pins?: Record<string, unknown> }).pins ?? {} : {};
    const label = isPinLabelKind(this.icon) ? nextPinLabel(pins as never, this.icon) : null;
    this.deps.board()?.showPinPreview({ x, y, icon: this.icon, label });
  }

  private showAgain(): void {
    if (this.shown) this.show(this.shown.x, this.shown.y);
  }

  /** Atlas's picker asks where its pin is on screen (`get-viewport-position`): the board answers for its own picker. */
  private readonly place = (event: Event): void => {
    if (!this.asking) return;
    const { worldX, worldY, callback } = (event as CustomEvent<{ worldX: number; worldY: number; callback(x: number, y: number): void }>).detail;
    const at = this.deps.board()?.pinScreenPoint(worldX, worldY);
    if (!at) return;
    // Atlas's own map hears it too: the board's answer is the one kept, and no later listener moves the picker again.
    event.stopImmediatePropagation();
    callback(at.x, at.y);
  };

  /** Runs what opens the picker, answering its question of where it stands. */
  private asked(run: () => void): void {
    this.asking = true;
    try { run(); } finally { this.asking = false; }
  }

  get active(): boolean { return this.on; }

  setOn(on: boolean): void {
    if (on === this.on) return;
    const previous = this.view.getState();
    this.on = on;
    const next = this.view.getState();
    this.bus.emit('tool-changed', on ? 'note-pin' : 'move');
    for (const listener of [...this.listeners]) listener(next, previous);
  }

  pointer(at: { x: number; y: number } | null, shift: boolean): void {
    // Atlas's map state is read for the cell switch and the grid: none while no Atlas view holds the map.
    if (!this.on || !at || !this.deps.store()) return;
    this.bus.emit('viewport-pointer-move', { worldX: at.x, worldY: at.y, shiftKey: shift });
  }

  click(at: { x: number; y: number }, shift: boolean): void {
    if (!this.on || !this.deps.store()) return;
    const screen = this.deps.board()?.pinScreenPoint(at.x, at.y) ?? { x: 0, y: 0 };
    this.asked(() => this.bus.emit('canvas-click', { x: screen.x, y: screen.y, worldX: at.x, worldY: at.y, shiftKey: shift }));
  }

  open(id: string): boolean {
    const pin = this.pin(id);
    if (!pin) return false;
    this.tool.openLinkedNote(pin as never);
    return true;
  }

  move(id: string, x: number, y: number): boolean {
    const state = this.deps.store()?.getState();
    if (!state?.patchObject || !this.pin(id)) return false;
    state.patchObject('pins', id, { x, y });
    return true;
  }


  hotkey(): string | null { return this.deps.hotkey(); }

  cellSwitch(): PinCellSwitch | null {
    if (!this.deps.store()) return null;
    const state = this.view.getState();
    const hex = hexLayoutOfGrid(state.grid as never) !== null;
    const unavailable = !hex && squareGridOf(state.grid as never) === null;
    return { hex, on: toolSwitch(state, 'pinCell'), unavailable };
  }

  setCellSwitch(on: boolean): void {
    this.deps.store()?.getState().setToolSwitch?.('pinCell', on);
  }

  /** Atlas's pin menu for the pin, as the board's menu rows: open, edit, preview, who may read it, its name, a copy, delete. */
  menu(id: string, at: { x: number; y: number }): MenuEntry[] {
    const pin = this.pin(id);
    if (!pin) return [];
    return pinActions(this.view as never, pin as never, at).flatMap((action): MenuEntry[] => {
      if (action.kind === 'row') return rowOf(action.row);
      if (action.kind === 'choices') {
        const choices = action.choices;
        return [{ type: 'submenu', label: action.label, icon: action.icon ?? '', children: () => (typeof choices === 'function' ? choices() : choices).flatMap(rowOf) }];
      }
      return [{
        type: 'item', label: action.label, ...(action.icon && { icon: action.icon }), ...(action.checked !== undefined && { checked: action.checked }),
        ...(!action.enabled && { disabled: true }), ...(action.destructive && { destructive: true }),
        onClick: () => this.asked(() => { void action.run(); }),
      }];
    });
  }

  private pin(id: string): PinRecord | null {
    const pins = this.deps.store()?.getState().objects?.pins;
    return pins && Object.hasOwn(pins, id) ? pins[id]! : null;
  }

  dispose(): void {
    this.setOn(false);
    this.tool.destroy();
    window.removeEventListener('get-viewport-position', this.place, true);
    this.bus.removeAllListeners();
    this.listeners.clear();
  }
}
