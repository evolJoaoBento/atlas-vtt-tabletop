/**
 * What players do not see of the board, drawn as dark blocks: the board is covered by the cells of Atlas's darkness
 * raster (`atlasSight.ts`), and every cell Atlas does not show players is covered by a block as tall as the walls, so the
 * floor, the walls and everything standing there are not shown. Runs of cells along a row are one block, so a big map
 * stays a few hundred blocks. Unlit, so it reads as black from any side.
 */
import * as THREE from 'three';
import type { ConeUniforms } from './zoneHook';

/** The veil's colour where the scene sets none. */
export const VEIL_COLOR = 0x070605;
const COLOR = VEIL_COLOR;

/** The cells the board is covered by: `cols` by `rows`, `size` across, the first starting at (startX, startY). */
export interface SightTiles {
  cols: number;
  rows: number;
  size: number;
  startX: number;
  startY: number;
}

/**
 * The veil's ring blocks (hidden cells beside a vision cone's side, `coneMask.ts`): the same dark blocks, but a pixel where the camera's ray, carried on
 * down to the ground, lands on a cell the veil shows is not drawn. A tilted camera looking over the near side of a cone then sees the faded strip of
 * ground itself, not the tall blocks' cell-shaped silhouette standing over it. Nothing hidden shows: the ray lands on shown ground, the blocks stay
 * wherever it would land on a hidden cell, and what stands in the ring is not drawn by its own shader (the cone chunk, `zoneHook.ts`).
 */
const RING_HEAD = `uniform sampler2D uConeMask;
uniform vec2 uConeMap;
uniform float uConeOn;
varying vec3 vRingAt;
`;
const RING_TEST = `
  if (uConeOn > 0.5) {
    vec3 ringRay = vRingAt - cameraPosition;
    if (ringRay.y < -1e-4 && vRingAt.y > 1e-3) {
      vec2 ringLand = vRingAt.xz + ringRay.xz * (vRingAt.y / -ringRay.y);
      vec2 ringUv = ringLand / uConeMap;
      if (ringUv.x >= 0.0 && ringUv.y >= 0.0 && ringUv.x <= 1.0 && ringUv.y <= 1.0 && texture2D(uConeMask, ringUv).a > 0.5) discard;
    }
  }
`;

function ringMaterial(cone: ConeUniforms | undefined): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ color: COLOR, side: THREE.DoubleSide });
  if (!cone) return material;
  material.onBeforeCompile = (shader) => {
    if (shader.fragmentShader.includes('uConeMask')) return;
    shader.uniforms.uConeMask = cone.uConeMask;
    shader.uniforms.uConeMap = cone.uConeMap;
    shader.uniforms.uConeOn = cone.uConeOn;
    shader.vertexShader = `varying vec3 vRingAt;\n${shader.vertexShader}`.replace('#include <project_vertex>', '#include <project_vertex>\n  vRingAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = (RING_HEAD + shader.fragmentShader).replace('void main() {', `void main() {${RING_TEST}`);
  };
  material.customProgramCacheKey = () => 'sight-veil-ring';
  return material;
}

export class SightVeil {
  readonly object3d = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: COLOR, side: THREE.DoubleSide }));
  private key = '';
  /**
   * The ground a vision cone's side fades (`coneShade.ts`): translucent blocks over the cells the veil leaves clear, darker the nearer the
   * side, in the veil's own colour. A child of the veil (it is shown and hidden with it), with no geometry and not drawn while no cone fades.
   */
  private readonly fade = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: COLOR, side: THREE.DoubleSide, transparent: true, vertexColors: true, depthWrite: false }));

  /** The blocks over the hidden cells beside a vision cone's side (`ringMaterial`); no geometry and not drawn while no cone side has any. */
  private readonly ring: THREE.Mesh;

  /** `cone`: the cone fade's uniforms (`coneFadeLayer.ts`), which the ring blocks read to tell where a ray lands; without them there is no ring. */
  constructor(cone?: ConeUniforms) {
    this.ring = new THREE.Mesh(new THREE.BufferGeometry(), ringMaterial(cone));
    this.ring.name = 'sight-veil-ring';
    this.ring.visible = false;
    this.ring.frustumCulled = false;
    this.ring.castShadow = false;
    this.ring.receiveShadow = false;
    this.object3d.add(this.ring);
    this.fade.name = 'sight-veil-fade';
    this.fade.visible = false;
    this.fade.frustumCulled = false;
    this.fade.castShadow = false;
    this.fade.receiveShadow = false;
    this.fade.renderOrder = 1;
    this.object3d.add(this.fade);
    this.object3d.name = 'sight-veil';
    this.object3d.visible = false;
    this.object3d.frustumCulled = false;
    this.object3d.castShadow = false;
    this.object3d.receiveShadow = false;
  }

  /** The colour of the blocks: the scene's unexplored colour (Atlas fills what no token has seen with it); unset, the near-black they were. */
  setColor(css: string | null | undefined): void {
    (this.object3d.material as THREE.MeshBasicMaterial).color.set(css ?? COLOR);
    (this.fade.material as THREE.MeshBasicMaterial).color.set(css ?? COLOR);
    (this.ring.material as THREE.MeshBasicMaterial).color.set(css ?? COLOR);
  }

  /** Whether blocks stand over a cone's side now (the harness). */
  get ringed(): boolean {
    return this.ring.visible;
  }

  /** The ring's blocks, as the harness reads them. */
  get ringMesh(): THREE.Mesh {
    return this.ring;
  }

  /** Takes every block away. */
  clear(): void {
    this.key = '';
    this.object3d.geometry.dispose();
    this.object3d.geometry = new THREE.BufferGeometry();
    this.clearFade();
    this.clearRing();
  }

  private clearRing(): void {
    if (!this.ring.visible && this.ring.geometry.getAttribute('position') === undefined) return;
    this.ring.geometry.dispose();
    this.ring.geometry = new THREE.BufferGeometry();
    this.ring.visible = false;
  }

  private clearFade(): void {
    if (!this.fade.visible && this.fade.geometry.getAttribute('position') === undefined) return;
    this.fade.geometry.dispose();
    this.fade.geometry = new THREE.BufferGeometry();
    this.fade.visible = false;
  }

  /**
   * Covers every square `seen` marks 0 (null clears), as tall as `height`, within the map's `width` x `height`. `shade` (`coneShade`) darkens
   * the squares left clear a part (0 to 255 each): a translucent block over each, the veil's colour; none (or null) draws nothing. `ring` marks
   * (1) the hidden squares whose blocks are the ring's (see-through where the ground behind is shown); none (or null) leaves every block plain.
   */
  update(seen: Uint8Array | null, tiles: SightTiles, map: { width: number; height: number }, height: number, shade: Uint8Array | null = null, ring: Uint8Array | null = null): void {
    if (!seen) {
      this.clear();
      return;
    }
    const key = `${tiles.cols}x${tiles.rows}|${tiles.size}|${tiles.startX},${tiles.startY}|${map.width}x${map.height}|${height}|${seen.join('')}|${shade ? shade.join(',') : ''}|${ring ? ring.join('') : ''}`;
    if (key === this.key) return;
    this.key = key;
    const { cols, rows, size, startX, startY } = tiles;
    // The plain blocks and the ring's, runs of hidden cells along a row each (a ring run ends where a plain cell begins).
    const blocks = (ringed: boolean): THREE.BufferGeometry | null => {
      const positions: number[] = [];
      const quad = (a: number[], b: number[], c: number[], d: number[]): void => { positions.push(...a, ...b, ...c, ...a, ...c, ...d); };
      const mine = (index: number): boolean => !seen[index] && (ring?.[index] === 1) === ringed;
      for (let row = 0; row < rows; row++) {
        const z0 = Math.max(0, startY + row * size);
        const z1 = Math.min(map.height, startY + (row + 1) * size);
        if (z1 <= z0) continue;
        let col = 0;
        while (col < cols) {
          if (!mine(row * cols + col)) { col++; continue; }
          let end = col;
          while (end + 1 < cols && mine(row * cols + end + 1)) end++;
          const x0 = Math.max(0, startX + col * size);
          const x1 = Math.min(map.width, startX + (end + 1) * size);
          col = end + 1;
          if (x1 <= x0) continue;
          // Top and four sides (the bottom is never seen).
          quad([x0, height, z0], [x0, height, z1], [x1, height, z1], [x1, height, z0]);
          quad([x0, 0, z0], [x1, 0, z0], [x1, height, z0], [x0, height, z0]);
          quad([x1, 0, z1], [x0, 0, z1], [x0, height, z1], [x1, height, z1]);
          quad([x0, 0, z1], [x0, 0, z0], [x0, height, z0], [x0, height, z1]);
          quad([x1, 0, z0], [x1, 0, z1], [x1, height, z1], [x1, height, z0]);
        }
      }
      if (positions.length === 0 && ringed) return null;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      return geometry;
    };
    const plain = blocks(false)!;
    this.object3d.geometry.dispose();
    this.object3d.geometry = plain;
    const around = ring ? blocks(true) : null;
    if (around) {
      this.ring.geometry.dispose();
      this.ring.geometry = around;
      this.ring.visible = true;
    } else this.clearRing();
    this.shadeBlocks(shade, seen, tiles, map, height);
  }

  /** The translucent blocks of the cone fade: a top for each darkened square, and a side where the next clear square is darkened less. */
  private shadeBlocks(shade: Uint8Array | null, seen: Uint8Array, tiles: SightTiles, map: { width: number; height: number }, height: number): void {
    if (!shade) { this.clearFade(); return; }
    const { cols, rows, size, startX, startY } = tiles;
    const positions: number[] = [];
    const colors: number[] = [];
    const quad = (alpha: number, a: number[], b: number[], c: number[], d: number[]): void => {
      positions.push(...a, ...b, ...c, ...a, ...c, ...d);
      for (let i = 0; i < 6; i++) colors.push(1, 1, 1, alpha);
    };
    const level = (col: number, row: number): number => (col < 0 || row < 0 || col >= cols || row >= rows || !seen[row * cols + col] ? -1 : shade[row * cols + col]!);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const own = shade[row * cols + col]!;
        if (own === 0 || !seen[row * cols + col]) continue;
        const x0 = Math.max(0, startX + col * size);
        const x1 = Math.min(map.width, startX + (col + 1) * size);
        const z0 = Math.max(0, startY + row * size);
        const z1 = Math.min(map.height, startY + (row + 1) * size);
        if (x1 <= x0 || z1 <= z0) continue;
        const alpha = own / 255;
        quad(alpha, [x0, height, z0], [x0, height, z1], [x1, height, z1], [x1, height, z0]);
        // A side only where the next square is clear and lighter: the veil's own blocks stand over the ones that are hidden.
        if (level(col, row - 1) >= 0 && level(col, row - 1) < own) quad(alpha, [x0, 0, z0], [x1, 0, z0], [x1, height, z0], [x0, height, z0]);
        if (level(col, row + 1) >= 0 && level(col, row + 1) < own) quad(alpha, [x1, 0, z1], [x0, 0, z1], [x0, height, z1], [x1, height, z1]);
        if (level(col - 1, row) >= 0 && level(col - 1, row) < own) quad(alpha, [x0, 0, z1], [x0, 0, z0], [x0, height, z0], [x0, height, z1]);
        if (level(col + 1, row) >= 0 && level(col + 1, row) < own) quad(alpha, [x1, 0, z0], [x1, 0, z1], [x1, height, z1], [x1, height, z0]);
      }
    }
    if (positions.length === 0) { this.clearFade(); return; }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    this.fade.geometry.dispose();
    this.fade.geometry = geometry;
    this.fade.visible = true;
  }

  dispose(): void {
    this.object3d.geometry.dispose();
    this.ring.geometry.dispose();
    (this.ring.material as THREE.Material).dispose();
    this.fade.geometry.dispose();
    (this.fade.material as THREE.Material).dispose();
    (this.object3d.material as THREE.Material).dispose();
    this.object3d.removeFromParent();
  }
}
