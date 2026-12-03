/**
 * Cuts a floor where the level has an opening (`levelOpenings.ts`): the fragment shader of the floor's material, its shadow's depth
 * and a lamp's shadow distance each drop the fragments over an open texel of a small mask texture, so the hole is a straight cut
 * through the floor at any camera and any light. A material is given the cut only while its level has openings and is put back as it
 * was when it has none (a level with no openings pays for none of it, shader or texture).
 */
import * as THREE from 'three';
import { sameMask, type OpeningMask } from './levelOpenings';

/**
 * What one floor's cut is made of: the mask on the graphics card and the frame that places it on the board. One per floor for as
 * long as the floor is cut: a changed mask replaces its texture in place, so the shaders already made read the new holes.
 */
export class OpeningCut {
  private texture: THREE.DataTexture | null = null;
  /** What players are shown of the floor, where it is not what the GM sees (a level below: `setPlayer`); drawn by `useFor(true)`. */
  private playerTexture: THREE.DataTexture | null = null;
  private playerFrame: THREE.Vector4 | null = null;
  /** The mask's corner and one over its size, in world units (x, z): the shader finds a texel by them. */
  readonly frame = { value: new THREE.Vector4() };
  readonly mask = { value: null as THREE.DataTexture | null };
  private readonly gmFrame = new THREE.Vector4();
  /** The mask it holds, so the same one again is not uploaded again. */
  private held: OpeningMask | null = null;
  private heldPlayer: OpeningMask | null = null;
  private forPlayer = false;

  private static make(source: OpeningMask): THREE.DataTexture {
    const texture = new THREE.DataTexture(source.data, source.columns, source.rows, THREE.RedFormat, THREE.UnsignedByteType);
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.unpackAlignment = 1;
    texture.needsUpdate = true;
    return texture;
  }

  set(source: OpeningMask): void {
    if (this.held && sameMask(this.held, source)) return;
    this.held = source;
    this.texture?.dispose();
    this.texture = OpeningCut.make(source);
    this.gmFrame.set(source.x, source.y, 1 / source.width, 1 / source.height);
    this.bind();
  }

  /**
   * The cut players see (null: the GM's again): a second mask on the same floor, swapped in with `useFor(true)` while the players' picture is
   * drawn. Swapping costs a pointer, not an upload, so the one scene can be drawn for both in a frame.
   */
  setPlayer(source: OpeningMask | null): void {
    if (source === null) {
      if (!this.heldPlayer) return;
      this.heldPlayer = null;
      this.playerTexture?.dispose();
      this.playerTexture = null;
      this.playerFrame = null;
    } else {
      if (this.heldPlayer && sameMask(this.heldPlayer, source)) return;
      this.heldPlayer = source;
      this.playerTexture?.dispose();
      this.playerTexture = OpeningCut.make(source);
      this.playerFrame = new THREE.Vector4(source.x, source.y, 1 / source.width, 1 / source.height);
    }
    this.bind();
  }

  /** Which cut the next draw reads: the players' (where it has one) or the GM's. */
  useFor(player: boolean): void {
    if (player === this.forPlayer) return;
    this.forPlayer = player;
    this.bind();
  }

  get hasPlayer(): boolean {
    return this.heldPlayer !== null;
  }

  private bind(): void {
    const player = this.forPlayer && this.playerTexture !== null && this.playerFrame !== null;
    this.mask.value = player ? this.playerTexture : this.texture;
    this.frame.value.copy(player ? this.playerFrame! : this.gmFrame);
  }

  dispose(): void {
    this.texture?.dispose();
    this.playerTexture?.dispose();
    this.texture = null;
    this.playerTexture = null;
    this.held = null;
    this.heldPlayer = null;
    this.playerFrame = null;
  }
}

interface Kept {
  before: THREE.Material['onBeforeCompile'];
  key: THREE.Material['customProgramCacheKey'];
}

const KEPT = new WeakMap<THREE.Material, Kept>();

const VERTEX = 'varying vec2 vOpenAt;\n';
const FRAGMENT = `uniform sampler2D uOpenMask;
uniform vec4 uOpenFrame;
varying vec2 vOpenAt;
`;
const TEST = `
  vec2 openUv = (vOpenAt - uOpenFrame.xy) * uOpenFrame.zw;
  if (openUv.x >= 0.0 && openUv.y >= 0.0 && openUv.x < 1.0 && openUv.y < 1.0 && texture2D(uOpenMask, openUv).r > 0.0) discard;
`;

/**
 * Gives `material` the cut `cut` (or takes it away: null). The cut's textures stay the caller's to dispose. Chains after
 * whatever the material already adds to its shader (the see-through cut, the ground's untiling).
 */
export function cutWith(material: THREE.Material, cut: OpeningCut | null): void {
  const kept = KEPT.get(material);
  if (!cut) {
    if (!kept) return;
    KEPT.delete(material);
    delete material.userData.openingCut;
    material.onBeforeCompile = kept.before;
    material.customProgramCacheKey = kept.key;
    material.needsUpdate = true;
    return;
  }
  // Already cut by this one (its uniforms are the cut's own, read by reference): nothing to compile.
  if (kept && material.userData.openingCut === cut) return;
  if (kept) cutWith(material, null);
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey.bind(material);
  KEPT.set(material, { before, key: material.customProgramCacheKey });
  material.userData.openingCut = cut;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    const now = material.userData.openingCut as OpeningCut;
    shader.uniforms.uOpenMask = now.mask;
    shader.uniforms.uOpenFrame = now.frame;
    // A sheet with a shader of its own (the explored memory's) has no chunks to hook: its main is, and the vertex it reads is `position`.
    const raw = (material as THREE.ShaderMaterial).isShaderMaterial === true;
    shader.vertexShader = raw
      ? `${VERTEX}${shader.vertexShader}`.replace(/void main\(\)\s*\{/, 'void main() {\n  vOpenAt = (modelMatrix * vec4(position, 1.0)).xz;')
      : `${VERTEX}${shader.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vOpenAt = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = raw
      ? `${FRAGMENT}${shader.fragmentShader}`.replace(/void main\(\)\s*\{/, `void main() {${TEST}`)
      : `${FRAGMENT}${shader.fragmentShader}`.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${TEST}`);
  };
  material.customProgramCacheKey = () => `${key()}|opening-cut`;
  material.needsUpdate = true;
}

/**
 * The shadow a cut floor casts: the sun's (depth) and a lamp's (distance) materials, with the picture's own cut-outs, cut too.
 * `image` is the floor's material, whose map and alpha test they follow; null `cut` puts the shadow back to what three makes.
 */
export function cutShadow(mesh: THREE.Mesh, image: THREE.MeshStandardMaterial, cut: OpeningCut | null): void {
  if (!cut) {
    for (const material of [mesh.customDepthMaterial, mesh.customDistanceMaterial]) material?.dispose();
    mesh.customDepthMaterial = undefined as never;
    mesh.customDistanceMaterial = undefined as never;
    return;
  }
  const depth = (mesh.customDepthMaterial as THREE.MeshDepthMaterial | undefined) ?? new THREE.MeshDepthMaterial();
  const distance = (mesh.customDistanceMaterial as THREE.MeshDistanceMaterial | undefined) ?? new THREE.MeshDistanceMaterial();
  for (const material of [depth, distance]) {
    if (material.map !== image.map || material.alphaTest !== image.alphaTest) {
      material.map = image.map;
      material.alphaTest = image.alphaTest;
      material.needsUpdate = true;
    }
    cutWith(material, cut);
  }
  mesh.customDepthMaterial = depth;
  mesh.customDistanceMaterial = distance;
}
