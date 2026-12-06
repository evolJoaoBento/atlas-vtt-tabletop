/**
 * The measure tool's range marks on the 3D board, drawn as Atlas draws them (`RangeRings.ts`, `RangeCheck.ts`): the rings
 * of the Ranges mode (a collection's range bands, or the steps of a token's movement) and the range check (a dashed
 * line and the distance between the selected token and the one under the pointer). What a ring reaches, its outline on
 * the grid, its label and the check's line are Atlas's own (`measure/rangeRings.ts`, `rangeOutline.ts`, `rangeCheck.ts`,
 * copied); this file only lays them on the board, flat over the map as the board draws its other measures. Nothing is
 * kept or written, and nothing is drawn or done per frame while no mark is shown.
 */
import * as THREE from 'three';
import { rangeCheckLine, rangeCheckText } from '../atlasPort/app/measure/rangeCheck';
import { outlinePointAt, rangeOutline, type RangeOrigin, type RangeOutline } from '../atlasPort/app/measure/rangeOutline';
import type { RangeRing } from '../atlasPort/app/measure/rangeRings';
import type { PlacedToken, TokenGrid } from '../atlasPort/app/measure/tokenDistance';
import { stripGeometry } from './surface';
import { plateTexture } from './textures';

type Point = { x: number; y: number };

/** Over the map and the darkness, under the tokens' bases: as the board's other measures (`BoardMarks`). */
const LIFT = 1.2;
/** A ring's label beside a measurement's distance: the same plate, smaller (Atlas's `LABEL_SIZE`). */
const RING_LABEL_SCALE = 0.8;
/** The check's label, as the board's ruler labels: this many screen pixels tall. */
const LABEL_PX = 22;
/** Where the first ring's label stands on its ring: up and to the right (Atlas's `FIRST_LABEL`). */
export const FIRST_LABEL = -Math.PI / 3;
/** Each further ring's label stands this much further round, so the labels of neighbouring rings stand apart (Atlas's `LABEL_STEP`). */
export const LABEL_STEP = (24 * Math.PI) / 180;
/** Sides of the polygon a round ring is drawn as. */
const CIRCLE_SIDES = 160;
/** A dash and the gap after it, in Atlas's proportion (5 and 7 pixels), and the most dashes a line has. */
const DASH = { on: 5, off: 7 } as const;
const MAX_DASHES = 160;
/** How long a dash and its gap are, in cells, where the line is not longer than `MAX_DASHES` of them. */
const DASH_CELLS = 0.3;

/** A ring as it is drawn: what it says, its colour and where its line runs. */
export interface DrawnRing {
  readonly ring: RangeRing;
  readonly outline: RangeOutline;
}

/** The closed loops a ring's outline is drawn along, in map pixels: a round ring is a polygon of `CIRCLE_SIDES` sides. */
export function outlineLoops(outline: RangeOutline): Point[][] {
  if (outline.kind === 'cells') return outline.loops.map((loop) => loop.map((point) => ({ x: point.x, y: point.y })));
  const { centre, radius } = outline;
  const loop: Point[] = [];
  for (let side = 0; side < CIRCLE_SIDES; side++) {
    const angle = (side / CIRCLE_SIDES) * Math.PI * 2;
    loop.push({ x: centre.x + Math.cos(angle) * radius, y: centre.y + Math.sin(angle) * radius });
  }
  return [loop];
}

/** Where ring number `index` (0 innermost) names itself: on its line, a step further round for each ring inside it. */
export function ringLabelPoint(outline: RangeOutline, index: number): Point {
  return outlinePointAt(outline, FIRST_LABEL + index * LABEL_STEP);
}

/** The rings around `origin` as Atlas draws them: each with its outline, the ones without any (no reach) left out. */
export function drawnRings(origin: RangeOrigin, rings: readonly RangeRing[], grid: TokenGrid, diagonalRule: Parameters<typeof rangeOutline>[3]): DrawnRing[] {
  return rings.flatMap((ring) => {
    const outline = rangeOutline(origin, ring.reach, grid, diagonalRule);
    return outline ? [{ ring, outline }] : [];
  });
}

/** The dashes (x1, y1, x2, y2 in map pixels) the check's line is drawn as, of one length, with half a gap before the first and after the last. */
export function checkDashes(from: Point, to: Point, cell: number): number[] {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (!(length > 0)) return [];
  const count = Math.max(1, Math.min(MAX_DASHES, Math.round(length / (cell * DASH_CELLS))));
  const step = length / count;
  const on = step * (DASH.on / (DASH.on + DASH.off));
  const ux = (to.x - from.x) / length;
  const uy = (to.y - from.y) / length;
  const lead = (step - on) / 2;
  const dashes: number[] = [];
  for (let i = 0; i < count; i++) {
    const start = lead + i * step;
    dashes.push(from.x + ux * start, from.y + uy * start, from.x + ux * (start + on), from.y + uy * (start + on));
  }
  return dashes;
}

const flatMaterial = (color: THREE.ColorRepresentation, opacity: number): THREE.MeshBasicMaterial =>
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, depthTest: false, side: THREE.DoubleSide });

/** A line along `segments` (x1, y1, x2, y2 in map pixels), as the board's measures are drawn: a strip over a dark edge. */
function line(segments: readonly number[], color: THREE.ColorRepresentation, cell: number): THREE.Group {
  const group = new THREE.Group();
  const edge = new THREE.Mesh(stripGeometry(segments, cell * 0.12), flatMaterial(0x000000, 0.3));
  const strip = new THREE.Mesh(stripGeometry(segments, cell * 0.07), flatMaterial(color, 0.95));
  edge.position.y = LIFT;
  strip.position.y = LIFT + 0.2;
  edge.renderOrder = 9;
  strip.renderOrder = 10;
  group.add(edge, strip);
  return group;
}

/** A label of `text` at `at`, `px` screen pixels tall whatever the distance (`pose` sets its size). */
function label(text: string, at: Point, relative: number, anchorY = 0.5): THREE.Sprite {
  const plate = plateTexture(text, 24);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: plate.texture, sizeAttenuation: false, transparent: true, depthTest: false }));
  sprite.userData.aspect = plate.width / plate.height;
  sprite.userData.relative = relative;
  sprite.center.set(0.5, anchorY);
  sprite.position.set(at.x, LIFT, at.y);
  sprite.renderOrder = 11;
  return sprite;
}

function disposeTree(object: THREE.Object3D): void {
  object.traverse((node) => {
    const mesh = node as THREE.Mesh;
    mesh.geometry?.dispose();
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    for (const one of Array.isArray(material) ? material : material ? [material] : []) {
      (one as THREE.SpriteMaterial).map?.dispose();
      one.dispose();
    }
  });
}

/** What of the marks may be seen in a picture. */
export interface RangeAudience {
  readonly rings: boolean;
  readonly check: boolean;
}

export class RangeMarks {
  readonly object3d = new THREE.Group();
  private readonly ringGroup = new THREE.Group();
  private readonly checkGroup = new THREE.Group();
  private ringLabels: THREE.Sprite[] = [];
  private checkLabel: THREE.Sprite | null = null;
  private pixel = 0;
  /** The rings and the check as drawn, for tests and for what tells whether anything changed. */
  private ringsDrawn: DrawnRing[] = [];
  private checkDrawn: { line: { from: Point; to: Point } | null; text: string } | null = null;
  /** Where the rings stand and between which places the check runs, for what players are told (`rangeTold.ts`). */
  private ringsAt: RangeOrigin | null = null;
  private checkBetween: { from: PlacedToken; to: PlacedToken } | null = null;

  constructor() {
    this.object3d.name = 'range-marks';
    this.ringGroup.name = 'range-rings';
    this.checkGroup.name = 'range-check';
    this.object3d.add(this.ringGroup, this.checkGroup);
  }

  /** Whether any mark is on the board. */
  get shown(): boolean {
    return this.ringsDrawn.length > 0 || this.checkDrawn !== null;
  }

  get ringsShown(): boolean {
    return this.ringsDrawn.length > 0;
  }

  get checkShown(): boolean {
    return this.checkDrawn !== null;
  }

  /** The rings as drawn, innermost first; for tests. */
  get rings(): readonly DrawnRing[] {
    return this.ringsDrawn;
  }

  /** The place the rings stand around, as drawn; null while none show. */
  get ringsOrigin(): RangeOrigin | null {
    return this.ringsAt;
  }

  /** The two places the check runs between, as drawn; null while none shows. */
  get checkPlaces(): { from: PlacedToken; to: PlacedToken } | null {
    return this.checkBetween;
  }

  /** What the check reads and where its line runs (null for tokens whose spaces touch); null while it shows none; for tests. */
  get check(): { line: { from: Point; to: Point } | null; text: string } | null {
    return this.checkDrawn;
  }

  /** Shows `rings` around `origin`, in place of what was shown; false (and nothing shown) where no ring has an outline. */
  showRings(origin: RangeOrigin, rings: readonly RangeRing[], grid: TokenGrid, diagonalRule: Parameters<typeof rangeOutline>[3], accent: string, cell: number): boolean {
    const drawn = drawnRings(origin, rings, grid, diagonalRule);
    this.clearRings();
    if (drawn.length === 0) return false;
    this.ringsDrawn = drawn;
    this.ringsAt = { ...origin };
    drawn.forEach(({ ring, outline }, index) => {
      const segments: number[] = [];
      for (const loop of outlineLoops(outline)) {
        loop.forEach((from, at) => {
          const to = loop[(at + 1) % loop.length]!;
          segments.push(from.x, from.y, to.x, to.y);
        });
      }
      this.ringGroup.add(line(segments, ring.color ?? accent, cell));
      const text = label(ring.label, ringLabelPoint(outline, index), RING_LABEL_SCALE);
      this.ringLabels.push(text);
      this.ringGroup.add(text);
    });
    this.pixel = 0;
    return true;
  }

  clearRings(): void {
    if (this.ringsDrawn.length === 0) return;
    this.ringsDrawn = [];
    this.ringsAt = null;
    this.ringLabels = [];
    for (const child of [...this.ringGroup.children]) {
      this.ringGroup.remove(child);
      disposeTree(child);
    }
  }

  /**
   * Shows the range check between `from` and `to`: a dashed line along the line between their centres from the edge of
   * one's space to the edge of the other's, and the distance (Atlas's `rangeCheckText`, or `text` where it is told). The
   * label stands above the line, or above the place where touching tokens meet.
   */
  showCheck(from: PlacedToken, to: PlacedToken, grid: TokenGrid, settings: Parameters<typeof rangeCheckText>[3], accent: string, cell: number, text: string | null = null): void {
    this.clearCheck();
    const checkLine = rangeCheckLine(from, to, grid);
    const read = text ?? rangeCheckText(from, to, grid, settings);
    this.checkDrawn = { line: checkLine, text: read };
    this.checkBetween = { from, to };
    if (checkLine) this.checkGroup.add(line(checkDashes(checkLine.from, checkLine.to, cell), accent, cell));
    const beside = checkLine ? { x: (checkLine.from.x + checkLine.to.x) / 2, y: (checkLine.from.y + checkLine.to.y) / 2 } : { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    this.checkLabel = label(read, beside, 1, -0.35);
    this.checkGroup.add(this.checkLabel);
    this.pixel = 0;
  }

  clearCheck(): void {
    if (this.checkDrawn === null) return;
    this.checkDrawn = null;
    this.checkBetween = null;
    this.checkLabel = null;
    for (const child of [...this.checkGroup.children]) {
      this.checkGroup.remove(child);
      disposeTree(child);
    }
  }

  /** What a picture shows of them: the GM's board all, the players' window what the GM lets them see. */
  show(audience: RangeAudience): void {
    this.ringGroup.visible = audience.rings;
    this.checkGroup.visible = audience.check;
  }

  /** Sizes the labels for a picture whose pixels are `pixel` (as `BoardMarks` sizes its labels); only while a label is shown, and only when the size changed. */
  pose(pixel: number): void {
    if (pixel === this.pixel || (this.ringLabels.length === 0 && this.checkLabel === null)) return;
    this.pixel = pixel;
    for (const sprite of [...this.ringLabels, ...(this.checkLabel ? [this.checkLabel] : [])]) {
      const height = LABEL_PX * (sprite.userData.relative as number);
      sprite.scale.set(pixel * height * (sprite.userData.aspect as number), pixel * height, 1);
    }
  }

  dispose(): void {
    this.clearRings();
    this.clearCheck();
  }
}
