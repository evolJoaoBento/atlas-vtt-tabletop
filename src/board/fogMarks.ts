/**
 * The lines the fog tool marks the ground with while a shape is under way (Atlas 0.18's `fogMarkLines.ts`, `FogPolygon`'s
 * outline, `fogOutlines.ts` and `FogSnapGuide.ts`): a light line (red where it reveals) over a dark one, both as wide on
 * screen at any camera distance, drawn as flat triangles on the ground like the brush's ring; the polygon's corners; and
 * the guide that shows what a point snapped to. Flat meshes with depth test off, render order 20 to 22.
 */
import * as THREE from 'three';
import type { FogMarks, FogPoint } from './fogGesture';
import type { FogGuideMark } from './fogSnapping';
import { framesDiffer, isFrame, toGround, toPixels, type PixelFrame } from './pixelFrame';

/** Screen pixels, as Atlas's `FOG_MARK`, `CORNER`, `FogSnapGuide`. */
export const MARK_LINE = { width: 2, casing: 4, alpha: 0.6, casingAlpha: 0.4, faintAlpha: 0.3 } as const;
export const MARK_CORNER = { radius: 3, first: 5.5 } as const;
export const GUIDE = { ring: 5, ringWidth: 2, ringHalo: 4.5, lineWidth: 1.5, lineHalo: 3.5, haloAlpha: 0.45 } as const;
const PAINT = 0xffffff;
const ERASE = 0xff4444;
const HEIGHT = 0.45;
/** Past this many points a path gets no round joins (a long lasso). */
const JOINS_UNTIL = 300;

export interface StrokedPath {
  points: readonly FogPoint[];
  closed: boolean;
  width: number;
}

/** Triangles (x, y pairs, three corners each, flat array) of `paths` stroked `width` units wide, with round joins on short paths. */
export function strokeTriangles(paths: readonly StrokedPath[]): number[] {
  const out: number[] = [];
  const quad = (ax: number, ay: number, bx: number, by: number, half: number): void => {
    const dx = bx - ax;
    const dy = by - ay;
    const length = Math.hypot(dx, dy);
    if (!(length > 0)) return;
    const nx = (-dy / length) * half;
    const ny = (dx / length) * half;
    out.push(ax + nx, ay + ny, ax - nx, ay - ny, bx + nx, by + ny, bx + nx, by + ny, ax - nx, ay - ny, bx - nx, by - ny);
  };
  for (const { points, closed, width } of paths) {
    const half = width / 2;
    const n = points.length;
    for (let i = 0; i + 1 < n; i += 1) quad(points[i]!.x, points[i]!.y, points[i + 1]!.x, points[i + 1]!.y, half);
    if (closed && n > 2) quad(points[n - 1]!.x, points[n - 1]!.y, points[0]!.x, points[0]!.y, half);
    if (n <= JOINS_UNTIL) for (const point of points) disc(out, point, half, 8);
  }
  return out;
}

/** Triangles of a disc of `radius` at `at`. */
export function disc(out: number[], at: FogPoint, radius: number, sides = 16): void {
  for (let i = 0; i < sides; i += 1) {
    const a = (i / sides) * Math.PI * 2;
    const b = ((i + 1) / sides) * Math.PI * 2;
    out.push(at.x, at.y, at.x + Math.cos(a) * radius, at.y + Math.sin(a) * radius, at.x + Math.cos(b) * radius, at.y + Math.sin(b) * radius);
  }
}

/** A circle as a closed path of `sides` corners. */
export function circlePath(at: FogPoint, radius: number, sides = 24): FogPoint[] {
  return Array.from({ length: sides }, (_, i) => ({ x: at.x + Math.cos((i / sides) * Math.PI * 2) * radius, y: at.y + Math.sin((i / sides) * Math.PI * 2) * radius }));
}

/** One flat layer: a mesh of triangles in one colour and opacity. */
class Layer {
  readonly mesh: THREE.Mesh;

  constructor(parent: THREE.Object3D, name: string, order: number) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    this.mesh.renderOrder = order;
    this.mesh.raycast = () => {};
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    parent.add(this.mesh);
  }

  /** Shows `triangles` (x, y of the map; the ground's z) in `color` at `alpha`; none hides the layer. */
  set(triangles: number[], color: THREE.ColorRepresentation, alpha: number): void {
    if (triangles.length === 0) { this.mesh.visible = false; return; }
    const positions = new Float32Array((triangles.length / 2) * 3);
    for (let i = 0, j = 0; i < triangles.length; i += 2, j += 3) { positions[j] = triangles[i]!; positions[j + 1] = HEIGHT; positions[j + 2] = triangles[i + 1]!; }
    this.mesh.geometry.dispose();
    this.mesh.geometry = new THREE.BufferGeometry();
    this.mesh.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = this.mesh.material as THREE.MeshBasicMaterial;
    material.color.set(color);
    material.opacity = alpha;
    this.mesh.visible = true;
  }

  dispose(parent: THREE.Object3D): void {
    parent.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

export class FogMarksView {
  private readonly casing: Layer;
  private readonly line: Layer;
  private readonly faint: Layer;
  private readonly dotCasing: Layer;
  private readonly dots: Layer;
  private readonly guideHalo: Layer;
  private readonly guideLine: Layer;
  private marks: FogMarks | null = null;
  private guideMark: FogGuideMark | null = null;
  private color: number = PAINT;
  /** How a screen pixel lay on the ground when the layers were last built. */
  private built: PixelFrame | null = null;

  constructor(private readonly parent: THREE.Object3D, private readonly accent: () => THREE.ColorRepresentation) {
    this.casing = new Layer(parent, 'fog-mark-casing', 20);
    this.line = new Layer(parent, 'fog-mark-line', 21);
    this.faint = new Layer(parent, 'fog-mark-faint', 21);
    this.dotCasing = new Layer(parent, 'fog-mark-dot-casing', 21);
    this.dots = new Layer(parent, 'fog-mark-dots', 22);
    this.guideHalo = new Layer(parent, 'fog-guide-halo', 22);
    this.guideLine = new Layer(parent, 'fog-guide', 23);
  }

  /** Which layers show, for tests: names of the visible ones. */
  get shown(): string[] {
    return [this.casing, this.line, this.faint, this.dotCasing, this.dots, this.guideHalo, this.guideLine].filter((layer) => layer.mesh.visible).map((layer) => layer.mesh.name);
  }

  get guide(): FogGuideMark | null { return this.guideMark; }
  get current(): FogMarks | null { return this.marks; }
  get lineColor(): number { return (this.line.mesh.material as THREE.MeshBasicMaterial).color.getHex(); }

  /** Sets what the marks show (null: nothing) and the colour of the tool's lines; `frame`: how a screen pixel lies on the ground. */
  setMarks(marks: FogMarks | null, erasing: boolean, frame: PixelFrame): void {
    this.marks = marks;
    this.color = erasing ? ERASE : PAINT;
    this.rebuild(frame);
  }

  setGuide(mark: FogGuideMark | null, frame: PixelFrame): void {
    this.guideMark = mark;
    this.rebuild(frame);
  }

  /** The camera moved: the lines keep their width on screen. */
  frame(frame: PixelFrame): void {
    if (!isFrame(frame) || (this.marks === null && this.guideMark === null)) return;
    if (!this.built || framesDiffer(frame, this.built, 0.005)) this.rebuild(frame);
  }

  clear(): void {
    this.marks = null;
    this.guideMark = null;
    for (const layer of [this.casing, this.line, this.faint, this.dotCasing, this.dots, this.guideHalo, this.guideLine]) layer.mesh.visible = false;
  }

  dispose(): void {
    for (const layer of [this.casing, this.line, this.faint, this.dotCasing, this.dots, this.guideHalo, this.guideLine]) layer.dispose(this.parent);
  }

  /**
   * Draws the marks where a unit is a screen pixel (the map's places through `frame`), then lays the triangles on the
   * ground: a line is as wide on screen deep as across, a dot round on screen, on a low camera too.
   */
  private rebuild(frame: PixelFrame): void {
    if (!isFrame(frame)) return;
    this.built = frame;
    const inPixels = (point: FogPoint): FogPoint => toPixels(frame, point);
    const onGround = (triangles: number[]): number[] => {
      const out = new Array<number>(triangles.length);
      for (let i = 0; i < triangles.length; i += 2) {
        const at = toGround(frame, { x: triangles[i]!, y: triangles[i + 1]! });
        out[i] = at.x;
        out[i + 1] = at.y;
      }
      return out;
    };
    this.buildMarks(inPixels, onGround);
    this.buildGuide(inPixels, onGround);
  }

  private buildMarks(inPixels: (point: FogPoint) => FogPoint, onGround: (triangles: number[]) => number[]): void {
    const marks = this.marks;
    if (!marks) { for (const layer of [this.casing, this.line, this.faint, this.dotCasing, this.dots]) layer.set([], 0, 0); return; }
    const color: THREE.ColorRepresentation = marks.accent ? this.accent() : this.color;
    const paths = marks.paths.map((path) => ({ ...path, points: path.points.map(inPixels) }));
    // The first corner of a polygon is ringed (the corner a click closes it on).
    const ring = marks.ring ? [circlePath(inPixels(marks.ring), MARK_CORNER.first)] : [];
    const stroked = (width: number): StrokedPath[] => [...paths.map((path) => ({ points: path.points, closed: path.closed, width })), ...ring.map((points) => ({ points, closed: true, width }))];
    this.casing.set(onGround(strokeTriangles(stroked(MARK_LINE.casing))), 0x000000, MARK_LINE.casingAlpha);
    const alpha = marks.paths.find((path) => path.alpha !== undefined)?.alpha ?? MARK_LINE.alpha;
    this.line.set(onGround(strokeTriangles(stroked(MARK_LINE.width))), color, alpha);
    this.faint.set(marks.faint ? onGround(strokeTriangles(marks.faint.map((pair) => ({ points: pair.map(inPixels), closed: false, width: MARK_LINE.width })))) : [], color, MARK_LINE.faintAlpha);
    const dotCasing: number[] = [];
    const dots: number[] = [];
    for (const point of marks.dots ?? []) { const at = inPixels(point); disc(dotCasing, at, MARK_CORNER.radius + 1); disc(dots, at, MARK_CORNER.radius); }
    this.dotCasing.set(onGround(dotCasing), 0x000000, MARK_LINE.casingAlpha);
    this.dots.set(onGround(dots), color, 1);
  }

  private buildGuide(inPixels: (point: FogPoint) => FogPoint, onGround: (triangles: number[]) => number[]): void {
    const mark = this.guideMark;
    if (!mark) { this.guideHalo.set([], 0, 0); this.guideLine.set([], 0, 0); return; }
    const ring = circlePath(inPixels(mark.point), GUIDE.ring);
    const line = mark.from && mark.to ? [inPixels(mark.from), inPixels(mark.to)] : null;
    const paths = (ringWidth: number, lineWidth: number): StrokedPath[] => [{ points: ring, closed: true, width: ringWidth }, ...(line ? [{ points: line, closed: false, width: lineWidth }] : [])];
    this.guideHalo.set(onGround(strokeTriangles(paths(GUIDE.ringHalo, GUIDE.lineHalo))), 0x000000, GUIDE.haloAlpha);
    this.guideLine.set(onGround(strokeTriangles(paths(GUIDE.ringWidth, GUIDE.lineWidth))), this.accent(), 1);
  }
}
