/**
 * How a screen pixel lies on the ground at a place: the map step for one pixel to the right and one down. Looking straight
 * down a pixel is a square of the map; on a low camera the ground is squashed in depth, and a pixel down covers more of the
 * map than one across. The fog tool measures its reach and draws its marks in pixels through it, so both are as wide on
 * screen in every direction (Atlas's 2D map has the same scale every way).
 */
import type { FogPoint } from './fogGesture';

export interface PixelFrame {
  readonly right: FogPoint;
  readonly down: FogPoint;
}

/** A pixel of `px` map pixels every way (the camera straight above). */
export function evenFrame(px: number): PixelFrame {
  return { right: { x: px, y: 0 }, down: { x: 0, y: px } };
}

const determinant = ({ right, down }: PixelFrame): number => right.x * down.y - down.x * right.y;

/** Whether the frame turns pixels into map pixels and back: finite, and not flat (the ground seen edge on, at the horizon). */
export function isFrame(frame: PixelFrame | null | undefined): frame is PixelFrame {
  if (!frame) return false;
  const values = [frame.right.x, frame.right.y, frame.down.x, frame.down.y];
  if (!values.every(Number.isFinite)) return false;
  const scale = Math.max(...values.map(Math.abs));
  return scale > 0 && Math.abs(determinant(frame)) > scale * scale * 1e-9;
}

/** A map step (`step`) in screen pixels. */
export function toPixels(frame: PixelFrame, step: FogPoint): FogPoint {
  const { right, down } = frame;
  const d = determinant(frame);
  return { x: (step.x * down.y - step.y * down.x) / d, y: (step.y * right.x - step.x * right.y) / d };
}

/** A step of screen pixels (`step`) on the map. */
export function toGround(frame: PixelFrame, step: FogPoint): FogPoint {
  return { x: frame.right.x * step.x + frame.down.x * step.y, y: frame.right.y * step.x + frame.down.y * step.y };
}

/** How many screen pixels lie between two places of the map, as the frame measures them. */
export function pixelsBetween(frame: PixelFrame, a: FogPoint, b: FogPoint): number {
  const step = toPixels(frame, { x: b.x - a.x, y: b.y - a.y });
  return Math.hypot(step.x, step.y);
}

/** Whether two frames differ by more than `share` of their size (the marks are rebuilt then). */
export function framesDiffer(a: PixelFrame, b: PixelFrame, share: number): boolean {
  const pairs = [[a.right.x, b.right.x], [a.right.y, b.right.y], [a.down.x, b.down.x], [a.down.y, b.down.y]] as const;
  const size = Math.max(...pairs.flatMap(([p, q]) => [Math.abs(p), Math.abs(q)]));
  return pairs.some(([p, q]) => Math.abs(p - q) > size * share);
}
