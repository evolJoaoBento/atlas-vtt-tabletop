/**
 * Atlas's Wall tool, Explored memory mode, on the 3D board: Atlas 0.21's `ExploredBrush` press logic without its Pixi layer. A stroke
 * with the brush, the lasso or the rectangle marks an area as explored (Reveal) or takes its memory away (Forget). While the pointer is
 * down the stroke shows only as a preview on the floor; the release applies it to the memory as one undo step (Atlas's own edit, made
 * by the lighting of the Atlas view that holds the map: `BoardExplored.edit`), so a stroke that is cancelled (Escape, a lost pointer,
 * another mode or tool, the players' view, a changed choice) leaves nothing. Atlas takes no key in this mode (no Alt for the opposite):
 * what a stroke does is the bar's Reveal / Forget choice, kept in the view's store (`exploredBrush`).
 */
import { ShapeStroke } from '../atlasPort/app/tools/shapeStroke';
import type { ExploredBrushOptions } from '../atlasPort/app/lighting/exploredEdits';
import type { BoardExplored } from './exploredMemory';
import type { Point, RoomsPreview } from './wallPick';

/** Why the mode takes no stroke now (`BoardExplored.why`), as the board says it. */
export function memoryReason(why: 'memory' | 'engine' | 'level'): string {
  if (why === 'memory') return 'Explored memory needs a lit scene that remembers what was explored';
  if (why === 'engine') return 'Atlas\'s lighting is not running for this map, so its memory cannot be edited here';
  return 'Atlas\'s own map shows another level; show this level there to edit its explored memory';
}

export interface MemoryHost {
  /** The tool's view of Atlas's store: the brush's choices. */
  state(): Record<string, any>;
  explored(): BoardExplored | null;
  notice(text: string): void;
  /** What is under way changed: the preview is made again. */
  changed(): void;
}

export class BoardMemoryBrush {
  private readonly stroke = new ShapeStroke();
  private pointer: Point | null = null;

  constructor(private readonly host: MemoryHost) {}

  /** A stroke is held by the pointer. */
  get busy(): boolean {
    return this.stroke.active;
  }

  private get options(): ExploredBrushOptions {
    return this.host.state().exploredBrush as ExploredBrushOptions;
  }

  /** Where a press lands now: the stroke begins, unless the memory cannot be edited (the reason is said, once). */
  pointerDown(point: Point): boolean {
    const explored = this.host.explored();
    const why = explored ? explored.why() : 'memory';
    if (why !== null) {
      this.host.notice(memoryReason(why));
      return false;
    }
    const { shape, brushSize } = this.options;
    this.stroke.mode = shape;
    this.stroke.brushRadius = brushSize;
    this.pointer = point;
    this.stroke.begin(point);
    this.host.changed();
    return true;
  }

  pointerMove(point: Point): void {
    this.pointer = point;
    if (this.stroke.active) this.stroke.extend(point);
    this.host.changed();
  }

  /** The pointer left the board: the brush's ring goes until it is back; a stroke under way goes on. */
  pointerLeft(): void {
    this.pointer = null;
    this.host.changed();
  }

  /** The release applies the stroke: one undo step, or none when it marked no area (or Atlas changed nothing). */
  pointerUp(): void {
    if (!this.stroke.active) return;
    const area = this.stroke.finish();
    if (area) this.host.explored()?.edit({ mode: this.options.mode, area });
    this.host.changed();
  }

  /** Escape drops the stroke under way. */
  handleEscape(): boolean {
    if (!this.stroke.active) return false;
    this.stop();
    return true;
  }

  /** Drops the stroke under way: nothing of it reaches the memory. */
  stop(): void {
    this.stroke.cancel();
    this.host.changed();
  }

  /** The press is lost (a second finger, a touch the system took): the stroke goes. */
  abort(): void {
    this.stop();
  }

  /** The choices changed: a stroke under way was begun with other ones, and is dropped (Atlas's brush does the same). */
  choicesChanged(): void {
    if (this.stroke.active) this.stop();
  }

  /** The stroke under way and the brush under the pointer, as the board draws the Rooms mode's: white where it reveals, red where it forgets. */
  preview(): RoomsPreview | null {
    const { mode, shape, brushSize } = this.options;
    const out: RoomsPreview = { filling: mode === 'forget', polygon: null, line: [], dots: [], trail: null, ring: null, lead: null };
    let any = false;
    if (shape === 'brush' && this.pointer) {
      out.ring = { at: this.pointer, radius: this.stroke.active ? this.stroke.brushRadius : brushSize };
      any = true;
    }
    if (!this.stroke.active) return any ? out : null;
    if (this.stroke.mode === 'lasso') { out.line = [...this.stroke.outline()]; any = true; }
    const covered = this.stroke.shape();
    if (covered?.type === 'rectangle') {
      const { x, y, width, height } = covered;
      out.polygon = [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];
      any = true;
    } else if (covered?.type === 'lasso') {
      out.polygon = covered.points;
      out.line = covered.points;
      any = true;
    } else if (covered?.type === 'brush') {
      out.trail = { points: covered.points, radius: covered.brushRadius };
      any = true;
    }
    return any ? out : null;
  }
}
