/**
 * Atlas's light zones on the 3D board's lighting. A zone is an area whose own ambient light (a level and a tint) replaces the scene's
 * inside its polygon, later zones over earlier ones (`ambientAt`, `lightZoneList`), with a soft edge half a cell wide. The board lights
 * with daylight at the scene's ambient level, so the zones are worked out as a small picture of the map (`zoneMap.ts`: the ratio of the
 * zones' light to the scene's, what a brighter zone adds, and what the walls take) that every lit material reads (`zoneHook.ts`): the
 * ground, tokens, minis, walls and props in a zone are lit as the zone says, by one mechanism. Nothing is made while the map has no
 * zone that changes the light (no picture, no card texture, the materials' shaders as they were), and nothing is done per frame.
 */
import * as THREE from 'three';
import { buildZoneMap, type SceneLight, type WallLine, type ZoneShape } from './zoneMap';
import { attachZoneRenderer, detachZoneRenderer, setZoneLit, type ZoneUniforms } from './zoneHook';

export type { SceneLight, ZoneShape } from './zoneMap';

/** What the picture is made from. */
export interface ZoneInput {
  zones: readonly ZoneShape[];
  scene: SceneLight;
  cell: number;
  walls: readonly WallLine[];
  wallReach: number;
  wallRadius?: number;
}

const neutral = (value: number): THREE.DataTexture => {
  const texture = new THREE.DataTexture(new Uint8Array([value, value, value, 255]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
};

export class ZoneLight {
  private readonly renderers = new Set<THREE.WebGLRenderer>();
  private key = '';
  private count = 0;
  private readonly textures: THREE.DataTexture[] = [];
  /** What a shader reads where there is no picture: no change. */
  private readonly flat = neutral(255);
  private readonly dark = neutral(0);
  /** Shared by reference with every shader that reads the zones. */
  readonly uniforms: ZoneUniforms = {
    uZoneMul: { value: this.flat },
    uZoneAdd: { value: this.dark },
    uZoneWall: { value: this.flat },
    uZoneFrame: { value: new THREE.Vector4(0, 0, 0, 0) },
  };

  /** A renderer that draws this board's scene (the player window's is one too). */
  attach(renderer: THREE.WebGLRenderer): void {
    this.renderers.add(renderer);
    attachZoneRenderer(renderer, this.uniforms);
    setZoneLit(renderer, this.count > 0);
  }

  detach(renderer: THREE.WebGLRenderer): void {
    this.renderers.delete(renderer);
    detachZoneRenderer(renderer);
  }

  /** Lights the scene by these zones (none: as it was). Does nothing again for what it already shows. */
  update(input: ZoneInput | null): void {
    const key = !input || input.zones.length === 0 ? '' : JSON.stringify([input.scene.ambient, input.scene.ambientColor ?? null, input.cell, input.wallReach, input.wallRadius ?? 0, input.zones.map((z) => [z.polygon, z.ambient, z.ambientColor ?? null]), input.walls.map((w) => [w.p1.x, w.p1.y, w.p2.x, w.p2.y])]);
    if (key === this.key) return;
    this.key = key;
    const data = input && key !== '' ? buildZoneMap(input) : null;
    this.release();
    this.count = data?.zones ?? 0;
    if (data) {
      const make = (bytes: Uint8Array): THREE.DataTexture => {
        const texture = new THREE.DataTexture(bytes, data.cols, data.rows, THREE.RGBAFormat, THREE.UnsignedByteType);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.minFilter = THREE.LinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.generateMipmaps = false;
        texture.needsUpdate = true;
        this.textures.push(texture);
        return texture;
      };
      this.uniforms.uZoneMul.value = make(data.mul);
      this.uniforms.uZoneAdd.value = make(data.add);
      this.uniforms.uZoneWall.value = make(data.wall);
      this.uniforms.uZoneFrame.value.set(data.x0, data.y0, 1 / data.width, 1 / data.height);
    } else this.uniforms.uZoneFrame.value.set(0, 0, 0, 0);
    for (const renderer of this.renderers) setZoneLit(renderer, this.count > 0);
  }

  /** How many zones change the light (the harness). */
  get sheets(): number {
    return this.count;
  }

  /** How many pictures are held on the card (the harness: none without a zone). */
  get pictures(): number {
    return this.textures.length;
  }

  private release(): void {
    for (const texture of this.textures.splice(0)) texture.dispose();
    this.uniforms.uZoneMul.value = this.flat;
    this.uniforms.uZoneAdd.value = this.dark;
    this.uniforms.uZoneWall.value = this.flat;
  }

  dispose(): void {
    for (const renderer of [...this.renderers]) this.detach(renderer);
    this.release();
    this.flat.dispose();
    this.dark.dispose();
  }
}
