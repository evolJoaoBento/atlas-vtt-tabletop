/**
 * The measure tool's range marks on the 3D board, drawn as Atlas draws them (`RangeRings.ts`, `RangeCheck.ts`): the rings
 * of the Ranges mode (a collection's range bands, or the steps of a token's movement) and the range check (a dashed
 * line and the distance between the selected token and the one under the pointer). What a ring reaches, its outline on
 * the grid, its label and the check's line are Atlas's own (`measure/rangeRings.ts`, `rangeOutline.ts`, `rangeCheck.ts`,
 * copied); this file only lays them on the board, over the map as the board draws its other measures: on the map's own height where the ground is flat,
 * and following the raised shapes' tops where it is not (`groundLine.ts`, worked when the marks are built). Nothing is
 * kept or written, and nothing is drawn or done per frame while no mark is shown.
 */
import * as THREE from 'three';
import { rangeCheckLine, rangeCheckText } from '../atlasPort/app/measure/rangeCheck';
import { outlinePointAt, rangeOutline, type RangeOrigin, type RangeOutline } from '../atlasPort/app/measure/rangeOutline';
import type { RangeRing } from '../atlasPort/app/measure/rangeRings';
import type { PlacedToken, TokenGrid } from '../atlasPort/app/measure/tokenDistance';
import { CANVAS_INK, INK_SHADE } from '../atlasPort/app/pixi/utils/canvasInk';
import { FIRST_LABEL, LABEL_STEP, labelHeightPx, layoutRingLabels, RING_LABEL_SCALE } from './rangeLabels';
import { groundLoop, type GroundFn } from './groundLine';
import { dashAlong, lineGeometry, lineMaterial, type LineLoop, type ViewportUniform } from './screenLine';
import { plateTexture } from './textures';

export { FIRST_LABEL, LABEL_STEP };

type Point = { x: number; y: number };

/** Over the map and the darkness, under the tokens' bases: as the board's other measures (`BoardMarks`). */
const LIFT = 1.2;
/** Sides of the polygon a round ring is drawn as. */
const CIRCLE_SIDES = 160;
/**
 * The dark line on either side of a measurement's stroke and the soft shade beyond it, in screen pixels (Atlas's `MEASURE_CASING`,
 * 1.5 wide at 0.7; its shade is four one-pixel bands fading from 0.1 to 0.02, drawn here as one band of their mean).
 */
const CASING = { width: 1.5, alpha: 0.7 } as const;
const SHADE_ALPHA = INK_SHADE.reduce((sum, band) => sum + band.alpha, 0) / INK_SHADE.length;
/** Draw orders: the rings, over the map's own marks and under the tokens' labels and bars (20); the check, over those. */
const RINGS_ORDER = 9;
const CHECK_ORDER = 21;

/** The ground the marks lie on where it is uneven: the height of the surface at a place of the map (game units) and the finest a line is cut along it. */
export interface RangeGround {
  readonly height: GroundFn;
  readonly step: number;
}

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

/**
 * A line along `loops` in screen pixels as Atlas's measure ink is: the accent `CANVAS_INK.stroke` wide, held by its dark casing and a
 * soft shade; one geometry for the three, drawn from `order`.
 */
function line(loops: readonly LineLoop[], color: THREE.ColorRepresentation, viewport: ViewportUniform, order: number, dashed: boolean): THREE.Group {
  const group = new THREE.Group();
  const geometry = lineGeometry(loops);
  const own = geometry.userData.own === true;
  const stroke = CANVAS_INK.stroke;
  const cased = stroke + 2 * CASING.width;
  const shade = cased + 2 * INK_SHADE.reduce((sum, band) => sum + band.width, 0);
  const layers: Array<[number, number, THREE.ColorRepresentation, number]> = [
    [shade, SHADE_ALPHA, 0x000000, order - 0.2],
    [cased, CASING.alpha, 0x000000, order],
    [stroke, 1, color, order + 0.2],
  ];
  for (const [width, alpha, tint, at] of layers) {
    const mesh = new THREE.Mesh(geometry, lineMaterial(tint, alpha, width, viewport, dashed, own));
    mesh.position.y = LIFT;
    mesh.renderOrder = at;
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    group.add(mesh);
  }
  return group;
}

/** A label of `text` at `at`, as tall on screen as Atlas's measure label times `relative` whatever the distance (`pose` sets its size). */
function label(text: string, at: Point, rise: number, relative: number, order: number, anchorY = 0.5): THREE.Sprite {
  const plate = plateTexture(text, 24);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: plate.texture, sizeAttenuation: false, transparent: true, depthTest: false }));
  sprite.userData.aspect = plate.width / plate.height;
  sprite.userData.relative = relative;
  sprite.center.set(0.5, anchorY);
  sprite.position.set(at.x, LIFT + rise, at.y);
  sprite.renderOrder = order;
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

/** The picture the marks are about to be drawn in: its scale (`pixel`, the size a sprite without attenuation needs per screen pixel; `zoom`, screen pixels per map pixel at its focus), its size in CSS pixels and its camera. */
export interface RangeView {
  readonly pixel: number;
  readonly zoom: number;
  readonly width: number;
  readonly height: number;
  readonly camera: THREE.Camera;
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
  private checkLine: THREE.Group | null = null;
  /** The uneven ground the marks were built on (null: flat), and the heights of it already read for the labels. */
  private ground: RangeGround | null = null;
  private readonly heights = new Map<string, number>();
  /** The size of the picture being drawn, shared by every line (`pose`). */
  private readonly viewport: ViewportUniform = { value: new THREE.Vector2(1, 1) };
  /** What the labels were last laid out for: the picture's scale, size and camera; and the grid (map pixels) their size follows. */
  private posed: number[] = [];
  private cell = 70;
  private readonly toView = new THREE.Matrix4();
  private readonly scratch = new THREE.Vector3();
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

  /** The height of the ground at `point` (0 on flat ground), read once for each place until the marks are built again. */
  private riseAt(point: Point): number {
    const ground = this.ground;
    if (!ground) return 0;
    const key = `${point.x},${point.y}`;
    let value = this.heights.get(key);
    if (value === undefined) { value = ground.height(point.x, point.y); this.heights.set(key, value); }
    return value;
  }

  /** `points` as the line they make on the ground the marks stand on (as they are on flat ground). */
  private lifted(points: readonly Point[], closed: boolean): LineLoop {
    const ground = this.ground;
    return { points: ground ? groundLoop(points, closed, ground.height, ground.step) : points, closed };
  }

  /** Shows `rings` around `origin`, in place of what was shown; false (and nothing shown) where no ring has an outline. */
  showRings(origin: RangeOrigin, rings: readonly RangeRing[], grid: TokenGrid, diagonalRule: Parameters<typeof rangeOutline>[3], accent: string, cell: number, ground: RangeGround | null = null): boolean {
    const drawn = drawnRings(origin, rings, grid, diagonalRule);
    this.clearRings();
    if (drawn.length === 0) return false;
    this.ringsDrawn = drawn;
    this.ringsAt = { ...origin };
    this.cell = cell;
    this.ground = ground;
    this.heights.clear();
    drawn.forEach(({ ring, outline }, index) => {
      this.ringGroup.add(line(outlineLoops(outline).map((points) => this.lifted(points, true)), ring.color ?? accent, this.viewport, RINGS_ORDER, false));
      const at = ringLabelPoint(outline, index);
      const text = label(ring.label, at, this.riseAt(at), RING_LABEL_SCALE, RINGS_ORDER + 2);
      this.ringLabels.push(text);
      this.ringGroup.add(text);
    });
    this.posed = [];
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
  showCheck(from: PlacedToken, to: PlacedToken, grid: TokenGrid, settings: Parameters<typeof rangeCheckText>[3], accent: string, cell: number, text: string | null = null, ground: RangeGround | null = null): void {
    this.clearCheck();
    const checkLine = rangeCheckLine(from, to, grid);
    const read = text ?? rangeCheckText(from, to, grid, settings);
    this.checkDrawn = { line: checkLine, text: read };
    this.checkBetween = { from, to };
    this.cell = cell;
    this.ground = ground;
    if (!this.ringsShown) this.heights.clear();
    if (checkLine) {
      this.checkLine = line([this.lifted([checkLine.from, checkLine.to], false)], accent, this.viewport, CHECK_ORDER, true);
      this.checkGroup.add(this.checkLine);
    }
    const beside = checkLine ? { x: (checkLine.from.x + checkLine.to.x) / 2, y: (checkLine.from.y + checkLine.to.y) / 2 } : { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    this.checkLabel = label(read, beside, this.riseAt(beside), 1, CHECK_ORDER + 2, -0.35);
    this.checkGroup.add(this.checkLabel);
    this.posed = [];
  }

  clearCheck(): void {
    if (this.checkDrawn === null) return;
    this.checkDrawn = null;
    this.checkBetween = null;
    this.checkLabel = null;
    this.checkLine = null;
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

  /**
   * Gets the marks ready for the picture about to be drawn (the GM's board, then the players' window): the lines take its size in
   * CSS pixels, and the labels are sized as Atlas sizes them (`labelHeightPx`) and each ring's label placed clear of the labels of the
   * rings inside it as they show on this picture. Only while a mark is shown, and the labels only when the picture's scale, size or
   * camera changed since they were last laid out.
   */
  pose(view: RangeView): void {
    if (this.ringLabels.length === 0 && this.checkLabel === null) return;
    this.viewport.value.set(view.width, view.height);
    const { camera } = view;
    camera.updateMatrixWorld();
    const key = [view.pixel, view.zoom, view.width, view.height, camera.projectionMatrix.elements[0]!, camera.projectionMatrix.elements[5]!, ...camera.matrixWorld.elements];
    if (key.length === this.posed.length && key.every((value, at) => value === this.posed[at])) return;
    this.posed = key;
    const sizes = (relative: number, aspect: number): { width: number; height: number } => {
      const height = labelHeightPx(this.cell, view.zoom, relative);
      return { width: height * aspect, height };
    };
    for (const sprite of [...this.ringLabels, ...(this.checkLabel ? [this.checkLabel] : [])]) {
      const { width, height } = sizes(sprite.userData.relative as number, sprite.userData.aspect as number);
      sprite.scale.set(view.pixel * width, view.pixel * height, 1);
    }
    this.toView.copy(camera.matrixWorld).invert().premultiply(camera.projectionMatrix);
    // A check that climbs a raised shape is dashed by its whole length on this picture.
    if (this.checkLine?.children[0]) dashAlong((this.checkLine.children[0] as THREE.Mesh).geometry, this.toView, view.width, view.height, LIFT);
    if (this.ringLabels.length === 0) return;
    const project = (point: Point): Point | null => {
      this.scratch.set(point.x, LIFT + this.riseAt(point), point.y).applyMatrix4(this.toView);
      return this.scratch.z > 1 || this.scratch.z < -1 ? null : { x: (this.scratch.x * view.width) / 2, y: (this.scratch.y * view.height) / 2 };
    };
    const fits = this.ringsDrawn.map(({ outline }, index) => ({ outline, ...sizes(RING_LABEL_SCALE, this.ringLabels[index]!.userData.aspect as number) }));
    layoutRingLabels(fits, project).forEach((at, index) => this.ringLabels[index]!.position.set(at.x, LIFT + this.riseAt(at), at.y));
  }

  dispose(): void {
    this.clearRings();
    this.clearCheck();
  }
}
