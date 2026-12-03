/**
 * Atlas's explored memory on the 3D board, laid over the ground as one flat sheet (as the zones' light is: `zoneLight.ts`). Two looks,
 * as Atlas has them:
 *
 * - `remembered`, the players' picture (their window, the GM's session view): where the party has explored and no token sees now, the
 *   map shows dim and without its colours (Atlas's composite draws it as the map's grey at a few hundredths of its light, which a sheet
 *   over the lit floor can only stand for: a dark neutral laid over it). Where a token sees now it shows as lit; where nothing was
 *   explored the board's veil (`sightVeil.ts`) already hides it.
 * - `tint`, the GM's overlay while the Wall tool is in its Explored memory mode (Atlas's `ExploredOverlay`): the memory's own coverage
 *   in the theme's accent, faint, so the GM sees what they are editing. Atlas's GM view shows no memory otherwise.
 *
 * The sheet reads two small textures: the coverage (one byte per texel, soft edges by bilinear filtering) and what is seen now (the
 * players' darkness raster without the memory folded in, `SightWatch`). Nothing is made until there is coverage to show, and it is
 * built again only when the coverage or what is seen changed, so a board with no memory pays nothing per frame.
 */
import * as THREE from 'three';
import { cutWith, type OpeningCut } from './openingCut';
import type { ExploredSnapshot } from './exploredMemory';
import type { SightCells } from './atlasSight';

/** Just over the map and its grid (the zones' light lies at 0.55), under what stands on it. */
const LIFT = 0.58;
/** How much of the floor's own look a remembered place keeps. */
const REMEMBERED_ALPHA = 0.78;
/** The neutral a remembered place is mixed towards (linear): darker than the unlit floor, and without a hue. */
const REMEMBERED_GREY = 0.012;
/** Atlas's GM overlay is faint (`OVERLAY_ALPHA`): the map and its light stay readable through it. */
const TINT_ALPHA = 0.22;

export type ExploredLook = 'off' | 'remembered' | 'tint';

const VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = `
uniform sampler2D uMemory;
uniform sampler2D uLive;
uniform vec2 uLiveScale;
uniform float uMode;
uniform vec3 uTint;
varying vec2 vUv;
void main() {
  float explored = texture2D(uMemory, vUv).r;
  if (uMode < 0.5) {
    // Remembered: explored, and not seen now.
    float live = texture2D(uLive, vUv * uLiveScale).r;
    float a = explored * (1.0 - live) * ${REMEMBERED_ALPHA.toFixed(3)};
    if (a < 0.003) discard;
    gl_FragColor = vec4(vec3(${REMEMBERED_GREY.toFixed(4)}), a);
  } else {
    float a = explored * ${TINT_ALPHA.toFixed(3)};
    if (a < 0.003) discard;
    gl_FragColor = vec4(uTint, a);
  }
}`;

const dataTexture = (data: Uint8Array, width: number, height: number): THREE.DataTexture => {
  const texture = new THREE.DataTexture(data, width, height, THREE.RedFormat, THREE.UnsignedByteType);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
};

export class ExploredLayer {
  readonly object3d = new THREE.Mesh();
  private material: THREE.ShaderMaterial | null = null;
  /** The cut of the floor under it, if the floor has openings. */
  private cut: OpeningCut | null = null;
  private memory: THREE.DataTexture | null = null;
  private live: THREE.DataTexture | null = null;
  private fromSnapshot: ExploredSnapshot | null = null;
  private fromLive: SightCells | null | undefined = undefined;
  private size = '';
  private liveSize = '';

  constructor() {
    this.object3d.name = 'explored-memory';
    this.object3d.visible = false;
    this.object3d.frustumCulled = false;
    this.object3d.renderOrder = 1;
    this.object3d.castShadow = false;
    this.object3d.receiveShadow = false;
  }

  /** Whether there is a sheet to show (some coverage). */
  get made(): boolean {
    return this.memory !== null;
  }

  /**
   * Takes the coverage and what is seen now (`live`: the players' picture without memory; null where it is not known). Built again
   * only for what changed; without coverage everything is let go.
   */
  update(snapshot: ExploredSnapshot | null, live: SightCells | null, map: { width: number; height: number }): void {
    if (!snapshot || !(map.width > 0) || !(map.height > 0)) {
      this.clear();
      return;
    }
    if (!this.material) {
      this.material = new THREE.ShaderMaterial({
        vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
        uniforms: { uMemory: { value: null }, uLive: { value: null }, uLiveScale: { value: new THREE.Vector2(1, 1) }, uMode: { value: 0 }, uTint: { value: new THREE.Color(0xffffff) } },
      });
      this.object3d.material = this.material;
      if (this.cut) cutWith(this.material, this.cut);
    }
    const size = `${map.width}x${map.height}`;
    if (size !== this.size) {
      this.size = size;
      this.object3d.geometry.dispose();
      this.object3d.geometry = new THREE.PlaneGeometry(map.width, map.height).rotateX(Math.PI / 2).translate(map.width / 2, LIFT, map.height / 2);
    }
    if (snapshot !== this.fromSnapshot && (!this.fromSnapshot || snapshot.version !== this.fromSnapshot.version || snapshot.coverage !== this.fromSnapshot.coverage)) {
      this.fromSnapshot = snapshot;
      if (this.memory && (this.memory.image.width !== snapshot.columns || this.memory.image.height !== snapshot.rows)) { this.memory.dispose(); this.memory = null; }
      if (this.memory) {
        // The same texels, changed: the picture's data is the coverage itself.
        this.memory.image.data = snapshot.coverage;
        this.memory.needsUpdate = true;
      } else {
        this.memory = dataTexture(snapshot.coverage, snapshot.columns, snapshot.rows);
      }
      this.material.uniforms.uMemory!.value = this.memory;
    }
    if (live !== this.fromLive || size !== this.liveSize) {
      this.liveSize = size;
      this.fromLive = live;
      this.live?.dispose();
      this.live = null;
      if (live) {
        // The cells hold 0 or 1; a texture reads a byte as 0 to 1 by its 255ths.
        this.live = dataTexture(live.shown.map((cell) => (cell ? 255 : 0)), live.cols, live.rows);
        // The cells are blocks; smoothing their edges keeps the remembered look from stepping.
        this.live.minFilter = this.live.magFilter = THREE.LinearFilter;
      }
      this.material.uniforms.uLive!.value = this.live ?? this.memory;
      if (live) (this.material.uniforms.uLiveScale!.value as THREE.Vector2).set(map.width / (live.cols * live.cellSize), map.height / (live.rows * live.cellSize));
    }
  }

  /**
   * How the sheet shows in this picture. `remembered` needs what is seen now; without it (not known), nothing is drawn. `tint` takes the
   * theme's accent (a CSS colour).
   */
  show(look: ExploredLook, tint?: string): void {
    const material = this.material;
    const shown = !!material && this.memory !== null && look !== 'off' && (look === 'tint' || this.live !== null);
    this.object3d.visible = shown;
    if (!shown || !material) return;
    material.uniforms.uMode!.value = look === 'tint' ? 1 : 0;
    if (look === 'tint' && tint) material.uniforms.uTint!.value.set(tint);
  }

  /** The sheet is open where the level's floor has openings (`cut`): the memory of a floor is not drawn over a hole. Kept for a sheet made later. */
  setOpenings(cut: OpeningCut | null): void {
    this.cut = cut;
    if (this.material) cutWith(this.material, cut);
  }

  private clear(): void {
    this.object3d.visible = false;
    this.fromSnapshot = null;
    this.fromLive = undefined;
    this.size = '';
    this.liveSize = '';
    this.memory?.dispose();
    this.live?.dispose();
    this.memory = null;
    this.live = null;
    this.material?.dispose();
    this.material = null;
    this.object3d.geometry.dispose();
    this.object3d.geometry = new THREE.BufferGeometry();
  }

  dispose(): void {
    this.clear();
    this.object3d.removeFromParent();
  }
}
