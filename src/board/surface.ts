/**
 * The table itself: the map image on a flat board at the image's own size, with Atlas's grid drawn over it, a wooden
 * frame around it and a floor beneath, so nothing outside the map reads as a void. World (x, y) on the map is
 * (x, 0, y) here: screen right is +x, the map's top is toward -z.
 */
import { releaseTexture } from './textures';
import * as THREE from 'three';
import { styledGrid } from './gridLines';
import type { BoardGrid } from './mapModel';
import { FADED_LAYER_OPACITY, type LayerLook } from './quality';
import { cutShadow, cutWith, type OpeningCut } from './openingCut';

const FRAME_COLOR = 0x3b2a1d;
const FLOOR_COLOR = 0x17120e;
/** The grid sits a hair above the image (and is drawn in front of it in depth) so it never fights it. */
const GRID_LIFT = 0.4;

/** Black or white, whichever stands out on the image, the way Atlas picks a grid colour that was not set. */
function contrastColor(image: CanvasImageSource & { width: number; height: number }): string {
  try {
    const canvas = createEl('canvas');
    canvas.width = 16;
    canvas.height = 16;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.drawImage(image, 0, 0, 16, 16);
    const { data } = context.getImageData(0, 0, 16, 16);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    return sum / (data.length / 4) > 128 ? '#000000' : '#ffffff';
  } catch {
    return '#000000';
  }
}

/** Segments (x1, y1, x2, y2 in map pixels) as flat strips `width` wide lying on the board. */
export function stripGeometry(segments: readonly number[], width: number): THREE.BufferGeometry {
  const positions = new Float32Array((segments.length / 4) * 18);
  const half = width / 2;
  let at = 0;
  for (let i = 0; i < segments.length; i += 4) {
    const [x1, y1, x2, y2] = [segments[i], segments[i + 1], segments[i + 2], segments[i + 3]];
    const length = Math.hypot(x2 - x1, y2 - y1) || 1;
    const nx = (-(y2 - y1) / length) * half;
    const ny = ((x2 - x1) / length) * half;
    const corners = [[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 + nx, y1 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny]];
    for (const [x, y] of corners) {
      positions[at++] = x!;
      positions[at++] = GRID_LIFT;
      positions[at++] = y!;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

/** The mat round the map on the table (the extra board): a dark felt. */
const MAT_COLOR = 0x3a3530;

export class BoardSurface {
  readonly object3d = new THREE.Group();
  private floor: THREE.Mesh | null = null;
  /** The frame and the floor under the table: they go down with the lowest map of a stack. */
  private readonly table = new THREE.Group();
  private readonly plane: THREE.Mesh;
  private readonly image: THREE.MeshStandardMaterial;
  private grid: THREE.Mesh | null = null;
  /** The table's brown frame, and the mat between it and the map (the extra board round the map). */
  private frame: THREE.Mesh | null = null;
  private mat: THREE.Mesh | null = null;
  private border = 0;
  private depth = 0;
  /** The cut of the openings in this floor (a level with a hole in it), null for a whole floor. */
  private cut: OpeningCut | null = null;

  /**
   * `width` and `height`: the world's size. `laid`: the map image's own size and where Atlas's stretch puts it
   * (`stretchPlacement`); without it the image fills the world.
   */
  constructor(
    readonly width: number,
    readonly height: number,
    private readonly gridState: BoardGrid,
    laid?: { image: { width: number; height: number }; placement: { rotation: number; centre: { x: number; y: number }; scale: { x: number; y: number } } },
    /** Where the image lies in the world, as `BoardMap.world.matrix` (a player's map): it replaces `laid`. */
    matrix?: readonly [number, number, number, number, number, number],
  ) {
    const span = Math.max(width, height);
    this.image = new THREE.MeshStandardMaterial({ color: 0x55504a, roughness: 0.9, metalness: 0 });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(laid?.image.width ?? width, laid?.image.height ?? height).rotateX(-Math.PI / 2), this.image);
    plane.receiveShadow = true;
    this.plane = plane;
    if (matrix) {
      // The unit square (corner at the origin, the map's top toward -z) carried by the matrix into the world.
      plane.geometry.dispose();
      plane.geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0.5, 0, 0.5);
      const [a, b, c, d, e, f] = matrix;
      plane.matrixAutoUpdate = false;
      plane.matrix.set(a, 0, c, e, 0, 1, 0, 0, b, 0, d, f, 0, 0, 0, 1);
    }
    // A stretched image is a turned plane inside a group scaled across and along the map: scaling turned geometry shears it.
    const laying = new THREE.Group();
    if (matrix) {
      // placed by its matrix above
    } else if (laid) {
      plane.position.set(laid.placement.centre.x, 0, laid.placement.centre.y);
      plane.rotation.y = laid.placement.rotation;
      laying.scale.set(laid.placement.scale.x, 1, laid.placement.scale.y);
    } else {
      plane.position.set(width / 2, 0, height / 2);
    }
    laying.add(plane);

    const border = span * 0.04;
    const depth = span * 0.03;
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(width + border * 2, depth, height + border * 2),
      new THREE.MeshStandardMaterial({ color: FRAME_COLOR, roughness: 0.75, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 4 }),
    );
    // Sunk by a share of the map, and pushed back in depth: far out the depth buffer cannot tell a half unit, and the frame showed through the map.
    frame.position.set(width / 2, -depth / 2 - Math.max(0.5, span * 0.002), height / 2);
    frame.receiveShadow = true;
    this.frame = frame;
    this.border = border;
    this.depth = depth;

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(span * 30, span * 30).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: FLOOR_COLOR, roughness: 1 }));
    floor.position.set(width / 2, -depth * 3, height / 2);
    floor.receiveShadow = true;
    this.floor = floor;
    this.table.add(floor, frame);
    this.object3d.add(this.table, laying);
  }

  /**
   * This map is stacked above others: the table goes down to `lowest` (in map pixels, negative), and its image is drawn
   * as an upper layer would be (`look`): its transparent parts cut out, half see-through, or left out. Null look: a
   * plain map again.
   */
  stack(lowest: number, look: LayerLook | null): void {
    this.table.position.y = Math.min(0, lowest);
    const { image } = this;
    const upper = look !== null;
    image.alphaTest = look === 'solid' ? 0.5 : 0;
    image.transparent = look === 'faded';
    image.opacity = look === 'faded' ? FADED_LAYER_OPACITY : 1;
    image.depthWrite = look !== 'faded';
    image.needsUpdate = true;
    this.plane.castShadow = look === 'solid';
    this.plane.visible = look !== 'transparent';
    this.plane.renderOrder = upper && look === 'faded' ? 1 : 0;
    this.cutShadow();
  }

  /**
   * The floor is open where the level has openings (`cut`): the image, the grid over it and the shadow it casts are cut
   * there. Null puts the floor back whole, as if it had never been cut.
   */
  setOpenings(cut: OpeningCut | null): void {
    this.cut = cut;
    cutWith(this.image, cut);
    if (this.grid) cutWith(this.grid.material as THREE.Material, cut);
    this.cutShadow();
  }

  private cutShadow(): void {
    cutShadow(this.plane, this.image, this.cut);
  }

  /** The material of the map image, for the see-through cut. */
  get imageMaterial(): THREE.Material {
    return this.image;
  }

  /** The floor beyond the table, made wider to run out to the horizon (it fades into the sky's colour there). */
  widenFloor(factor: number): void {
    this.floor?.scale.set(factor, 1, factor);
  }

  /**
   * Extra board round the map (`margin` world units each way, where minis can stand): the frame grows out round it
   * and a plain mat lies between the frame and the map. 0 takes it back to the map's own size.
   */
  setMargin(margin: number): void {
    const frame = this.frame;
    if (!frame) return;
    const m = Math.max(0, margin);
    frame.geometry.dispose();
    frame.geometry = new THREE.BoxGeometry(this.width + (this.border + m) * 2, this.depth, this.height + (this.border + m) * 2);
    if (m > 0 && !this.mat) {
      this.mat = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: MAT_COLOR, roughness: 0.95, metalness: 0 }));
      this.mat.receiveShadow = true;
      this.table.add(this.mat);
    }
    if (this.mat) {
      this.mat.visible = m > 0;
      this.mat.scale.set(this.width + m * 2, 1, this.height + m * 2);
      // Between the frame's top and the map, so the map is drawn over it.
      this.mat.position.set(this.width / 2, frame.position.y + this.depth / 2 + 0.25, this.height / 2);
    }
  }

  /** Shows the table (its frame, the mat and the floor round it), or leaves it out: the plane to the horizon takes its place. */
  showTable(visible: boolean): void {
    this.table.visible = visible;
  }

  /** Shows the floor round the table, or leaves it out (augmented reality: the real table is round the map). */
  showFloor(visible: boolean): void {
    if (this.floor) this.floor.visible = visible;
  }

  /** Lays the map image on the board (null keeps the plain board) and draws the grid in its colour. */
  setImage(texture: THREE.Texture | null): void {
    this.image.map = texture;
    this.image.color.set(texture ? 0xffffff : 0x55504a);
    this.image.needsUpdate = true;
    this.cutShadow();
    this.drawGrid(texture?.image as (CanvasImageSource & { width: number; height: number }) | undefined);
  }

  private drawGrid(image: (CanvasImageSource & { width: number; height: number }) | undefined): void {
    if (this.grid) {
      this.grid.removeFromParent();
      this.grid.geometry.dispose();
      (this.grid.material as THREE.Material).dispose();
      this.grid = null;
    }
    const grid = this.gridState;
    if (!grid.enabled || !grid.visible) return;
    const color = grid.color ?? (image ? contrastColor(image) : '#000000');
    // Atlas's line width, in map pixels: a strip, since WebGL draws lines one pixel thin whatever the width.
    const geometry = stripGeometry(styledGrid(grid, this.width, this.height).segments, Math.max(0.5, grid.lineWidth));
    this.grid = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: grid.opacity, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    // The GM's grey reaches the grid's lines (Atlas draws its grid under the lighting and the fog, so both mark it); the memory does not.
    (this.grid.material as THREE.Material).userData.greyLit = true;
    this.object3d.add(this.grid);
    if (this.cut) cutWith(this.grid.material as THREE.Material, this.cut);
  }

  dispose(): void {
    this.object3d.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.geometry) return;
      mesh.geometry.dispose();
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
    });
    releaseTexture(this.image.map);
  }
}
