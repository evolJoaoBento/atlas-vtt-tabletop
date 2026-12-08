/**
 * How big a range mark's label is on screen, and where a ring's label stands so that it covers none of the labels of the rings
 * inside it: Atlas's own rules (`MeasureLabel`, `RangeRings.placeLabel`) worked on the board's screen. Atlas keeps labels and
 * lines the same size on screen as the map is zoomed; its pill is token UI, `labelScale` world units per UI unit, so it holds
 * a selected nameplate's size on screen, and grows only past the size a token's UI rests at when zoomed far in.
 */
import { outlinePointAt, type RangeOutline } from '../atlasPort/app/measure/rangeOutline';
import { INK_SHADE_REACH } from '../atlasPort/app/pixi/utils/canvasInk';
import { LABEL_LOOK, labelScale } from '../atlasPort/app/pixi/utils/measureLabelLayout';

type Point = { x: number; y: number };

/** Where the first ring's label stands on its ring: up and to the right (Atlas's `FIRST_LABEL`). */
export const FIRST_LABEL = -Math.PI / 3;
/** Each further ring's label stands this much further round, so the labels of neighbouring rings stand apart (Atlas's `LABEL_STEP`). */
export const LABEL_STEP = (24 * Math.PI) / 180;
/** How many steps further a label goes at most to keep clear of the labels before it (Atlas's `MAX_LABEL_STEPS`). */
export const MAX_LABEL_STEPS = 12;
/** A ring's label beside a measurement's distance: the same pill, smaller (Atlas's `LABEL_SIZE`). */
export const RING_LABEL_SCALE = 0.8;

/** How tall Atlas's measure label (times `relative`) is on screen, in CSS pixels, for a grid of `gridSize` map pixels at `zoom` screen pixels per map pixel. */
export function labelHeightPx(gridSize: number, zoom: number, relative: number): number {
  const view = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return LABEL_LOOK.height * labelScale(gridSize, view) * view * relative;
}

/** A label of `width` x `height` screen pixels standing at `point` of the map. */
export interface LabelFit {
  readonly outline: RangeOutline;
  readonly width: number;
  readonly height: number;
}

/** A box on screen: its middle and half its width and height, the soft shade round the label included. */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly halfWidth: number;
  readonly halfHeight: number;
}

const covers = (a: Box, b: Box): boolean => Math.abs(a.x - b.x) < a.halfWidth + b.halfWidth && Math.abs(a.y - b.y) < a.halfHeight + b.halfHeight;

/**
 * Where each ring's label (innermost first) stands: on its ring at its own angle (`FIRST_LABEL`, a step further round for each ring
 * inside it), and where that would cover a label placed before it, a step further round again, up to `MAX_LABEL_STEPS` times
 * (Atlas's rule). `project` takes a point of the map to screen pixels (null where it cannot be seen, which then covers nothing).
 */
export function layoutRingLabels(rings: readonly LabelFit[], project: (point: Point) => Point | null): Point[] {
  const placed: Box[] = [];
  return rings.map(({ outline, width, height }, index) => {
    let at: Point = outlinePointAt(outline, FIRST_LABEL + index * LABEL_STEP);
    for (let step = 0; ; step++) {
      at = outlinePointAt(outline, FIRST_LABEL + index * LABEL_STEP + step * LABEL_STEP);
      const screen = project(at);
      if (!screen) return at;
      const box: Box = { x: screen.x, y: screen.y, halfWidth: width / 2 + INK_SHADE_REACH, halfHeight: height / 2 + INK_SHADE_REACH };
      if (step >= MAX_LABEL_STEPS || !placed.some((other) => covers(box, other))) {
        placed.push(box);
        return at;
      }
    }
  });
}
