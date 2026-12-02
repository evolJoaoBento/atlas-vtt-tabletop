/**
 * Atlas 0.21's "Show toolbar on hover" on the 3D board: while Atlas's setting is on, the toolbar (with the tool bars above it)
 * and the shortcuts bar show only while the pointer is near them, as `useChromeAutoHide` does on Atlas's map. Atlas's own file
 * is a React hook over its 2D view's DOM, so what is Atlas's here is its reach and its peek time (`isNear`, `unitIsNear`,
 * `PEEK_MS`, copied); the board's bars have their own classes, so the units are named here and the look is in styles.css
 * (`[data-chrome-auto-hide]`, `data-near`, `data-peek`). Pointer listeners exist only while the setting is on, and the pointer
 * is read at most once a frame; nothing runs per frame otherwise. There is no level switcher on the board.
 */
import { unitIsNear, type Pointer } from '../atlasPort/app/react/components/chrome-auto-hide/useChromeAutoHide';
import { PEEK_MS } from '../atlasPort/app/react/components/chrome-auto-hide/useToolbarPeek';

const NEAR = 'data-near';
const PEEK = 'data-peek';
const AUTO_HIDE = 'data-chrome-auto-hide';
/** How long the bars take to show (see styles.css), and a frame: they stop hiding once they stand. */
const SHOW_MS = 400;

export interface ToolbarAutoHideHost {
  /** Atlas's "Show toolbar on hover" (off without Atlas, or an Atlas that has none) and the board shows its toolbar (a player's does not). */
  on(): boolean;
  /** The command palette is open: it takes a hidden toolbar's place, so the bars stay as they were. */
  paletteOpen(): boolean;
  /** The bars that hide together (the toolbar and the tool bars above it), then the shortcuts bar. */
  units(): HTMLElement[][];
  /** The tool as the toolbar shows it now: a change of it shows the toolbar for a moment. */
  face(): string;
}

export class ToolbarAutoHide {
  private stop: (() => void) | null = null;
  private leaving: number | undefined;
  private lastFace: string | null = null;
  private peekTimer: number | undefined;
  private peeking: HTMLElement[] = [];

  constructor(private readonly row: HTMLElement, private readonly host: ToolbarAutoHideHost) {}

  /** Follows what Atlas's setting says now (called when it changes and whenever the toolbar refreshes). */
  sync(): void {
    const on = this.host.on();
    if (on && this.stop === null) this.enable();
    else if (!on && this.stop !== null) this.disable();
    if (!on) return;
    const face = this.host.face();
    if (this.lastFace !== null && face !== this.lastFace && !this.host.paletteOpen()) this.peek();
    this.lastFace = face;
  }

  dispose(): void {
    this.disable();
    this.stopLeaving();
  }

  private peek(): void {
    const win = this.row.ownerDocument.defaultView;
    if (!win) return;
    this.endPeek();
    this.peeking = this.host.units()[0] ?? [];
    for (const element of this.peeking) element.setAttribute(PEEK, '');
    this.peekTimer = win.setTimeout(() => this.endPeek(), PEEK_MS);
  }

  private endPeek(): void {
    if (this.peekTimer !== undefined) this.row.ownerDocument.defaultView?.clearTimeout(this.peekTimer);
    this.peekTimer = undefined;
    for (const element of this.peeking) element.removeAttribute(PEEK);
    this.peeking = [];
  }

  private stopLeaving(): void {
    if (this.leaving === undefined) return;
    this.row.ownerDocument.defaultView?.clearTimeout(this.leaving);
    this.leaving = undefined;
  }

  private enable(): void {
    const { row } = this;
    const doc = row.ownerDocument;
    const win = doc.defaultView;
    if (!win) return;
    if (this.leaving !== undefined) {
      this.stopLeaving();
      for (const element of this.host.units().flat()) element.removeAttribute(NEAR);
    }
    for (const bar of this.host.units()[0] ?? []) bar.classList.add('atlas-tabletop-chrome-bar');
    const pointer: Pointer = { x: -Infinity, y: -Infinity, pressed: false };
    let frame = 0;
    const update = (): void => {
      frame = 0;
      if (this.host.paletteOpen()) return;
      const area = (row.parentElement ?? row).getBoundingClientRect();
      const inView = pointer.x >= area.left && pointer.x <= area.right && pointer.y >= area.top && pointer.y <= area.bottom;
      for (const unit of this.host.units()) {
        const shown = unit.some((element) => element.hasAttribute(NEAR));
        const near = inView && unitIsNear(unit.map((element) => element.getBoundingClientRect()), shown, pointer);
        for (const element of unit) element.toggleAttribute(NEAR, near);
      }
    };
    const schedule = (): void => { if (frame === 0) frame = win.requestAnimationFrame(update); };
    const onPointer = (event: PointerEvent): void => {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      // A press counts as a hover at its point (a touch), a move with a button held as a drag.
      pointer.pressed = event.type === 'pointermove' && event.buttons !== 0;
      schedule();
    };
    const onLeave = (): void => { pointer.x = -Infinity; pointer.y = -Infinity; schedule(); };
    row.setAttribute(AUTO_HIDE, '');
    doc.addEventListener('pointermove', onPointer, { capture: true, passive: true });
    doc.addEventListener('pointerdown', onPointer, { capture: true, passive: true });
    doc.documentElement.addEventListener('pointerleave', onLeave);
    this.lastFace = this.host.face();
    this.stop = () => {
      win.cancelAnimationFrame(frame);
      doc.removeEventListener('pointermove', onPointer, { capture: true });
      doc.removeEventListener('pointerdown', onPointer, { capture: true });
      doc.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }

  private disable(): void {
    if (this.stop === null) return;
    this.stop();
    this.stop = null;
    this.lastFace = null;
    this.endPeek();
    const { row } = this;
    const win = row.ownerDocument.defaultView;
    const bars = this.host.units().flat();
    // The bars show as they do near the pointer, and only then stop hiding: a hidden bar would otherwise appear at once.
    for (const element of bars) element.setAttribute(NEAR, '');
    const done = (): void => {
      this.leaving = undefined;
      row.removeAttribute(AUTO_HIDE);
      for (const element of bars) element.removeAttribute(NEAR);
    };
    if (win) this.leaving = win.setTimeout(done, SHOW_MS);
    else done();
  }
}
