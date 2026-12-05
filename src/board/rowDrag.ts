/**
 * Atlas 0.19's `useRowDrag` (src/app/react/hooks/useRowDrag.ts) and `useSidePile` (react/components/useSidePile.ts) for the
 * board's tracker, which is plain DOM rather than React. The behaviour and every constant are Atlas's: the places are reordered
 * by pointer as on a phone's home screen, the held place follows the pointer, the places it passes slide into their neighbour's
 * place by CSS (`translate`), the new order is handed to `onMove` once, on release, a place lands only among its own group
 * (`data-drag-group`), and held near the list's edge a place scrolls it on. Atlas drags a column; the board's tracker is a row,
 * so the column's `vertical` axis has a `horizontal` twin here (left and right edges where Atlas reads top and bottom).
 *
 * Where Atlas's hook hands its state to React, this applies it to the places at once. A drop that changed the order leaves the
 * places as they stand (shifted) for the tracker's next drawing, which glides them home from there (`turnMotion`), as in Atlas.
 */
import { prefersReducedMotion } from '../atlasPort/app/utils/motion';

/** How far a press moves before it is a drag, so a click on a place stays a click. */
const DRAG_THRESHOLD = 4;
/** How near its edge the pointer scrolls a list, and how fast (px per second): from the slowest at the zone's start to the
 * fastest at the edge and past it. Measured in time, so every display scrolls alike. */
const SCROLL_EDGE = 64;
const SCROLL_SLOWEST = 300;
const SCROLL_FASTEST = 2000;
/** A frame that came late (a busy main thread) scrolls no further than one this long would. */
const SCROLL_FRAME_MAX_MS = 50;
/** How long the cards take to pile up as a side is lifted, and to spread out again where it is let go (`useSidePile`). */
const PILE_MS = 320;
const PILE_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)';
/** How long a drop that changed nothing waits for a drawing before the places are put back (a write that failed). */
const DROP_WAIT_MS = 600;

/** The attribute that keeps a place among its own: a held place only lands among places of the same group. */
export const DRAG_GROUP_ATTRIBUTE = 'data-drag-group';

interface Point {
  x: number;
  y: number;
}

/** A place as it was measured at the press: its centre, and its edges. */
interface Box extends Point {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

type Axis = 'both' | 'vertical' | 'horizontal';

interface Drag {
  pointerId: number;
  from: number;
  to: number;
  start: Point;
  /** Where the pointer is now, and how far the list has scrolled since the press. */
  pointer: Point;
  scrolled: number;
  scrollStart: number;
  /** How far the held place has moved in the list's content, scrolling included. */
  delta: Point;
  moved: boolean;
  /** Each place as it was when the drag began. */
  boxes: Box[];
  axis: Axis;
  /** The group of each place (`DRAG_GROUP_ATTRIBUTE`). */
  groups: (string | null)[];
  places: HTMLElement[];
  handle: HTMLElement;
}

export interface RowDragOptions {
  /** The places in their order. */
  places: () => readonly HTMLElement[];
  /** The new order, once, on release: the place at `from` takes the place at `to`. */
  onMove: (from: number, to: number) => void;
  /** A list of one column moves its held place up and down only; of one row, left and right only. */
  axis?: Axis;
  /** The element the places scroll in: held near its edge, a place scrolls it on. */
  scroller?: () => HTMLElement | null;
  /** A place is pressed (before it is a drag), lifted (the press became a drag) and put down. `changed`: the order changes. */
  onPress?: (index: number, place: HTMLElement) => void;
  onLift?: (index: number, place: HTMLElement) => void;
  onRest?: (index: number, place: HTMLElement, changed: boolean) => void;
  /** A drop that changed nothing: the places are back in their layout (after `onRest`). */
  onPut?: (index: number, place: HTMLElement) => void;
  /** The held place glides home from where it was let go when the order did not change. Default true. */
  glideHome?: boolean;
}

function landing(drag: Drag, index: number): Point {
  const held = drag.boxes[drag.from]!;
  const at = drag.boxes[index]!;
  if (drag.axis === 'vertical') return { x: 0, y: index > drag.from ? at.bottom - held.bottom : at.top - held.top };
  if (drag.axis === 'horizontal') return { x: index > drag.from ? at.right - held.right : at.left - held.left, y: 0 };
  return { x: at.x - held.x, y: at.y - held.y };
}

/** The places of the held one's group. */
function ownPlaces(drag: Drag): number[] {
  return drag.boxes.flatMap((_, index) => (drag.groups[index] === drag.groups[drag.from] ? [index] : []));
}

/** The place of the held one's group whose landing lies nearest `delta`. */
function nearest(drag: Drag, delta: Point): number {
  let best = drag.from;
  let distance = Number.POSITIVE_INFINITY;
  for (const index of ownPlaces(drag)) {
    const at = landing(drag, index);
    const d = (at.x - delta.x) ** 2 + (at.y - delta.y) ** 2;
    if (d < distance) {
      best = index;
      distance = d;
    }
  }
  return best;
}

/** How far the held place may move either way: as far as the first and last places of its group. */
function groupReach(drag: Drag): { min: Point; max: Point } {
  const reach = ownPlaces(drag).map((index) => landing(drag, index));
  const xs = reach.map((at) => at.x);
  const ys = reach.map((at) => at.y);
  return { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } };
}

/** The drag with the pointer at `pointer` and the list scrolled `scrolled` since the press. */
function follow(drag: Drag, pointer: Point, scrolled: number): Drag {
  const moved = drag.moved || Math.hypot(pointer.x - drag.start.x, pointer.y - drag.start.y) > DRAG_THRESHOLD;
  const { min, max } = groupReach(drag);
  const pulled = {
    x: drag.axis === 'vertical' ? 0 : pointer.x - drag.start.x + (drag.axis === 'horizontal' ? scrolled : 0),
    y: drag.axis === 'horizontal' ? 0 : pointer.y - drag.start.y + scrolled,
  };
  const delta = { x: Math.min(Math.max(pulled.x, min.x), max.x), y: Math.min(Math.max(pulled.y, min.y), max.y) };
  const to = moved ? nearest(drag, delta) : drag.from;
  return { ...drag, pointer, scrolled, delta, moved, to };
}

/** How fast to scroll `box` (px per second) with the pointer at `at` along the axis: none unless near an edge, and none past the group's end. */
function edgeScroll(box: DOMRect, pointer: Point, drag: Drag): number {
  const { min, max } = groupReach(drag);
  const speed = (distance: number): number => {
    const depth = Math.min(1, (SCROLL_EDGE - distance) / SCROLL_EDGE);
    return SCROLL_SLOWEST + (SCROLL_FASTEST - SCROLL_SLOWEST) * depth * depth;
  };
  if (drag.axis === 'horizontal') {
    if (pointer.x - box.left < SCROLL_EDGE && drag.delta.x > min.x) return -speed(pointer.x - box.left);
    if (box.right - pointer.x < SCROLL_EDGE && drag.delta.x < max.x) return speed(box.right - pointer.x);
    return 0;
  }
  if (pointer.y - box.top < SCROLL_EDGE && drag.delta.y > min.y) return -speed(pointer.y - box.top);
  if (box.bottom - pointer.y < SCROLL_EDGE && drag.delta.y < max.y) return speed(box.bottom - pointer.y);
  return 0;
}

/** The `translate` an element is drawn with now. */
function translationOf(element: Element): Point {
  const style = element.ownerDocument.defaultView?.getComputedStyle(element).translate ?? 'none';
  const [x = '0', y = '0'] = style === 'none' ? [] : style.split(' ');
  return { x: parseFloat(x) || 0, y: parseFloat(y) || 0 };
}

/**
 * Where `element` stands in its layout, `scrolled` since the press added back: its centre as drawn (a lift's scale and
 * a shiver's turn leave it), without its `translate`, and its layout size.
 */
function measure(element: HTMLElement, axis: Axis, scrolled = 0): Box {
  const rect = element.getBoundingClientRect();
  const moved = translationOf(element);
  const height = element.offsetHeight || rect.height;
  const width = element.offsetWidth || rect.width;
  const x = rect.left + rect.width / 2 - moved.x + (axis === 'horizontal' ? scrolled : 0);
  const y = rect.top + rect.height / 2 - moved.y + (axis === 'horizontal' ? 0 : scrolled);
  return { x, y, top: y - height / 2, bottom: y + height / 2, left: x - width / 2, right: x + width / 2 };
}

/** The click a drop ends in is no click on what was dropped: it is taken before anything hears it. */
function swallowNextClick(win: Window): void {
  const swallow = (event: MouseEvent): void => {
    event.stopPropagation();
    event.preventDefault();
  };
  win.addEventListener('click', swallow, { capture: true, once: true });
  // A drop that ends outside the place sends no click: the next real one must not be taken
  win.setTimeout(() => win.removeEventListener('click', swallow, { capture: true }), 0);
}

export class RowDrag {
  private drag: Drag | null = null;
  /** The places as they were when the drag began, kept from a drop that changed the order until the tracker is drawn again. */
  private dropped: { places: HTMLElement[]; from: number; timer: number } | null = null;
  private frame = 0;
  private lastFrame: number | null = null;
  /** What a step scrolled less than asked, as the list scrolls by whole pixels on some screens. */
  private carry = 0;

  constructor(private readonly options: RowDragOptions) {}

  /** The place being held, or null. */
  get held(): number | null {
    return this.drag?.moved ? this.drag.from : null;
  }

  /** A drop changed the order and the tracker is not yet drawn with it: the places stand where they were let go. */
  get settling(): boolean {
    return this.dropped !== null;
  }

  /** The tracker is drawn anew: a press that is no drag yet is given up (its place is gone). */
  release(): void {
    if (this.drag && !this.drag.moved) this.drag = null;
  }

  /** A place is held and moving: the tracker must not be drawn anew. */
  get holding(): boolean {
    return this.drag?.moved === true;
  }

  /** Makes `handle` start a drag of `place` (a press on it; the place itself, or a heading on it). */
  attach(handle: HTMLElement, place: HTMLElement = handle): void {
    handle.addEventListener('pointerdown', (event) => this.press(handle, place, event));
    handle.addEventListener('pointermove', (event) => this.move(event));
    handle.addEventListener('pointerup', (event) => this.up(event));
    handle.addEventListener('pointercancel', () => this.cancel());
  }

  private press(handle: HTMLElement, place: HTMLElement, event: PointerEvent): void {
    if (event.button !== 0) return;
    this.forget();
    const { axis = 'both', scroller } = this.options;
    const places = [...this.options.places()];
    const index = places.indexOf(place);
    if (index < 0) return;
    const start = { x: event.clientX, y: event.clientY };
    const box = scroller?.();
    this.drag = {
      pointerId: event.pointerId, from: index, to: index, start, pointer: start, scrolled: 0,
      scrollStart: (axis === 'horizontal' ? box?.scrollLeft : box?.scrollTop) ?? 0,
      delta: { x: 0, y: 0 }, moved: false, boxes: places.map((element) => measure(element, axis)),
      groups: places.map((element) => element.getAttribute(DRAG_GROUP_ATTRIBUTE)), axis, places, handle,
    };
    this.options.onPress?.(index, place);
  }

  private move(event: PointerEvent): void {
    const now = this.drag;
    if (!now || event.pointerId !== now.pointerId) return;
    // Released elsewhere before it became a drag: the press is over
    if ((event.buttons & 1) === 0) {
      this.drag = null;
      return;
    }
    const next = follow(now, { x: event.clientX, y: event.clientY }, now.scrolled);
    this.drag = next;
    if (next.moved && !now.moved) {
      now.handle.setPointerCapture(event.pointerId);
      this.lift(next);
    }
    this.apply();
  }

  /** The press became a drag: the places are told, measured again once the lift is laid out, and the list starts to scroll with the pointer. */
  private lift(now: Drag): void {
    const place = now.places[now.from]!;
    this.options.onLift?.(now.from, place);
    // A place may change its shape as it is lifted (a side piles its cards up): measured again, before it is painted
    this.drag = follow({ ...now, boxes: now.places.map((element) => measure(element, now.axis, now.scrolled)) }, now.pointer, now.scrolled);
    this.startScrolling();
  }

  private startScrolling(): void {
    const box = this.options.scroller?.();
    const now = this.drag;
    if (!box || !now) return;
    const view = box.ownerDocument.defaultView ?? window;
    this.lastFrame = null;
    this.carry = 0;
    const tick = (time: number): void => {
      const current = this.drag;
      if (!current?.moved) return;
      const elapsed = this.lastFrame === null ? 0 : Math.min(time - this.lastFrame, SCROLL_FRAME_MAX_MS);
      this.lastFrame = time;
      const horizontal = current.axis === 'horizontal';
      const speed = edgeScroll(box.getBoundingClientRect(), current.pointer, current);
      if (speed === 0) this.carry = 0;
      else {
        const target = (horizontal ? box.scrollLeft : box.scrollTop) + this.carry + (speed * elapsed) / 1000;
        // The list glides when it is scrolled (`scroll-behavior: smooth`); a drag moves it at once
        box.scrollTo(horizontal ? { left: target, behavior: 'instant' } : { top: target, behavior: 'instant' });
        this.carry = Math.max(-1, Math.min(1, target - (horizontal ? box.scrollLeft : box.scrollTop)));
      }
      // The pointer made a scroll too (a wheel): the held place follows it
      const scrolled = (horizontal ? box.scrollLeft : box.scrollTop) - current.scrollStart;
      if (scrolled !== current.scrolled) {
        this.drag = follow(current, current.pointer, scrolled);
        this.apply();
      }
      this.frame = view.requestAnimationFrame(tick);
    };
    this.frame = view.requestAnimationFrame(tick);
  }

  private stopScrolling(): void {
    if (this.frame === 0) return;
    const view = this.options.scroller?.()?.ownerDocument.defaultView ?? window;
    view.cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  /** How far the place at `index` stands aside (or, held, follows the pointer), as a CSS `translate`. */
  private offsetOf(index: number): string | undefined {
    const now = this.drag;
    if (!now?.moved) return undefined;
    const { from, to, delta, boxes } = now;
    if (index === from) return `${delta.x}px ${delta.y}px`;
    // The places between take one step towards where the held one came from: in a column by the held one's height and the
    // gap beside it, in a row by its width and the gap, elsewhere into their neighbour's place.
    const step = from < to && index > from && index <= to ? -1 : to < from && index >= to && index < from ? 1 : 0;
    if (step === 0) return '0 0';
    if (now.axis === 'vertical') {
      const by = step < 0 ? boxes[from]!.top - boxes[from + 1]!.top : boxes[from]!.bottom - boxes[from - 1]!.bottom;
      return `0px ${by}px`;
    }
    if (now.axis === 'horizontal') {
      const by = step < 0 ? boxes[from]!.left - boxes[from + 1]!.left : boxes[from]!.right - boxes[from - 1]!.right;
      return `${by}px 0px`;
    }
    const own = boxes[index]!;
    const into = boxes[index + step]!;
    return `${into.x - own.x}px ${into.y - own.y}px`;
  }

  private apply(): void {
    const now = this.drag;
    if (!now) return;
    now.places.forEach((place, index) => {
      const offset = this.offsetOf(index);
      if (offset === undefined) place.style.removeProperty('translate');
      else place.style.translate = offset;
      if (now.moved && index === now.from) place.setAttribute('data-held', '');
      else place.removeAttribute('data-held');
    });
  }

  private up(event: PointerEvent): void {
    const now = this.drag;
    if (!now || event.pointerId !== now.pointerId) return;
    this.drag = null;
    this.stopScrolling();
    if (!now.moved) return;
    const view = now.handle.ownerDocument.defaultView ?? window;
    swallowNextClick(view);
    const changed = now.to !== now.from;
    const held = now.places[now.from]!;
    const where = { ...now.delta };
    if (changed) {
      // Left as it stands: the tracker is drawn again with the new order and the cards glide home from here
      this.dropped = { places: now.places, from: now.from, timer: view.setTimeout(() => this.forget(true), DROP_WAIT_MS) };
      this.options.onRest?.(now.from, held, true);
      this.options.onMove(now.from, now.to);
      return;
    }
    this.options.onRest?.(now.from, held, false);
    this.put(now.places, now.from);
    this.options.onPut?.(now.from, held);
    if (this.options.glideHome !== false && Math.hypot(where.x, where.y) >= 0.5 && typeof held.animate === 'function' && !prefersReducedMotion(held)) {
      held.animate([{ translate: `${where.x}px ${where.y}px`, offset: 0 }], { duration: PILE_MS, easing: PILE_EASING, fill: 'backwards' });
    }
  }

  /** The places back where the layout has them. */
  private put(places: readonly HTMLElement[], from: number): void {
    for (const [index, place] of places.entries()) {
      place.style.removeProperty('translate');
      if (index === from) place.removeAttribute('data-held');
    }
  }

  /** The tracker is drawn again: what a drop left shifted is gone with the old drawing. */
  drawn(): void {
    if (!this.dropped) return;
    this.options.scroller?.()?.ownerDocument.defaultView?.clearTimeout(this.dropped.timer);
    this.dropped = null;
  }

  /** Nothing drew the tracker after a drop that changed the order: the places go back (a write that failed). */
  private forget(fromTimer = false): void {
    const dropped = this.dropped;
    if (!dropped) return;
    if (!fromTimer) this.options.scroller?.()?.ownerDocument.defaultView?.clearTimeout(dropped.timer);
    this.dropped = null;
    this.put(dropped.places, dropped.from);
    this.options.onPut?.(dropped.from, dropped.places[dropped.from]!);
  }

  /** A press or drag given up (the pointer was cancelled, or the tracker closes): nothing is dropped. */
  cancel(): void {
    const now = this.drag;
    this.drag = null;
    this.stopScrolling();
    this.forget();
    if (!now?.moved) return;
    this.options.onRest?.(now.from, now.places[now.from]!, false);
    this.put(now.places, now.from);
    this.options.onPut?.(now.from, now.places[now.from]!);
  }
}

/** Where a card stood in its side (its `translate` included), and how it was turned and faded. */
interface Drawn {
  x: number;
  y: number;
  rotate: string;
  opacity: string;
}

function drawnOf(card: HTMLElement): Drawn {
  const style = card.ownerDocument.defaultView?.getComputedStyle(card);
  const moved = translationOf(card);
  return {
    x: card.offsetLeft + moved.x,
    y: card.offsetTop + moved.y,
    rotate: !style || style.rotate === 'none' ? '0deg' : style.rotate,
    opacity: style?.opacity ?? '1',
  };
}

const cardsOf = (side: HTMLElement): HTMLElement[] => [...side.querySelectorAll<HTMLElement>(':scope > .atlas-initiative-card')];

/**
 * A side held by its heading piles its cards up behind its first, as a phone stacks what it carries, so a side of twenty is
 * carried like one card; let go, they spread out into the side again (`useSidePile`). The pile itself is the stylesheet's (the
 * held side's cards share one place); this moves the cards between their places. `record` is called with the side as it is
 * pressed and as it is let go; `moved` once the side's look changed (lifted, or put down where the order did not change). Where
 * the drop changed the order the cards already glide to their new places (`turnMotion`, from where the pile was).
 */
export class SidePile {
  private side: HTMLElement | null = null;
  private cards = new Map<HTMLElement, Drawn>();
  private sideMoved: Point = { x: 0, y: 0 };

  record(side: HTMLElement | null): void {
    this.side = side;
    this.cards = new Map(side ? cardsOf(side).map((card) => [card, drawnOf(card)]) : []);
    this.sideMoved = side ? translationOf(side) : { x: 0, y: 0 };
  }

  /** The cards (and, put down, the side) glide from where `record` saw them to where they stand now. */
  moved(held: boolean): void {
    const element = this.side;
    if (!element || typeof element.animate !== 'function' || prefersReducedMotion(element)) return;
    const now = cardsOf(element);
    if (!held && now.some((card) => card.getAnimations().length > 0)) return;
    for (const card of now) {
      const was = this.cards.get(card);
      if (!was) continue;
      card.animate(
        [{ translate: `${was.x - card.offsetLeft}px ${was.y - card.offsetTop}px`, rotate: was.rotate, opacity: was.opacity, offset: 0 }],
        { duration: PILE_MS, easing: PILE_EASING, fill: 'backwards' },
      );
    }
    // Let go where it was lifted, the side itself comes home from where the pointer left it
    const { x, y } = this.sideMoved;
    if (!held && Math.hypot(x, y) >= 0.5) {
      element.animate([{ translate: `${x}px ${y}px`, offset: 0 }], { duration: PILE_MS, easing: PILE_EASING, fill: 'backwards' });
    }
  }
}
