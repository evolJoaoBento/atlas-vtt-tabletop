/**
 * The sides of vision cones, faded per pixel (the chunk in `zoneHook.ts`, the cells it fades in `coneMask.ts`). This owns what that chunk reads:
 * for each picture the board makes a veil for (the players' sight, the GM's previewed point of view) the cells' picture and the cone regions it
 * stands for; and which of the two the shader is given now (`show`, the one whose veil is shown in the picture being drawn: the GM's board and the
 * player window draw the same scene one after the other).
 *
 * Nothing is made, held or drawn while no sight has a cone: no texture, and the chunk is on no material (`setConeLit`).
 */
import * as THREE from 'three';
import { coneFade } from '../atlasPort/app/lighting/lightingConstants';
import { MAX_CONE_REGIONS, type ConeMask } from './coneMask';
import { attachConeRenderer, detachConeRenderer, setConeLit, type ConeUniforms } from './zoneHook';

export type ConePicture = 'sight' | 'pov';

/** The picture's bytes, four a cell: the regions' bits (low byte, high byte), 255 on a ring cell (a hidden one the veil draws see-through), 255 on a shown cell. */
export function coneTexels(mask: ConeMask): Uint8Array {
  const out = new Uint8Array(mask.cols * mask.rows * 4);
  for (let i = 0; i < mask.cols * mask.rows; i++) {
    out[i * 4] = mask.bits[i * 2]!;
    out[i * 4 + 1] = mask.bits[i * 2 + 1]!;
    out[i * 4 + 2] = mask.ring[i] ? 255 : 0;
    out[i * 4 + 3] = mask.shown[i] === 1 ? 255 : 0;
  }
  return out;
}

interface Held {
  texture: THREE.DataTexture;
  mask: ConeMask;
  /** The veil's colour (a CSS colour, or what the veil takes where the scene sets none). */
  color: string | number;
}

export class ConeFadeLayer {
  readonly uniforms: ConeUniforms = {
    uConeMask: { value: null },
    uConeMap: { value: new THREE.Vector2(1, 1) },
    uConeOn: { value: 0 },
    uConeColor: { value: new THREE.Color(0) },
    uConeA: { value: Array.from({ length: MAX_CONE_REGIONS }, () => new THREE.Vector4()) },
    uConeB: { value: Array.from({ length: MAX_CONE_REGIONS }, () => new THREE.Vector4()) },
  };
  private readonly held = new Map<ConePicture, Held>();
  private readonly renderers = new Set<THREE.WebGLRenderer>();
  private shown: ConePicture | null = null;
  /** What the uniforms hold now (the held picture itself), so a draw that changed nothing writes nothing. */
  private given: Held | null | undefined = undefined;

  attach(renderer: THREE.WebGLRenderer): void {
    this.renderers.add(renderer);
    attachConeRenderer(renderer, this.uniforms);
    setConeLit(renderer, this.held.size > 0);
  }

  detach(renderer: THREE.WebGLRenderer): void {
    this.renderers.delete(renderer);
    detachConeRenderer(renderer);
  }

  /** Whether a picture holds a fade now (the harness). */
  holds(which: ConePicture): boolean {
    return this.held.has(which);
  }

  /** The picture of `which` takes `mask` (null: none) and the veil's `color`. */
  set(which: ConePicture, mask: ConeMask | null, color: string | number = 0): void {
    const before = this.held.get(which);
    if (before) {
      before.texture.dispose();
      this.held.delete(which);
    }
    if (mask) {
      const texture = new THREE.DataTexture(coneTexels(mask), mask.cols, mask.rows, THREE.RGBAFormat, THREE.UnsignedByteType);
      texture.minFilter = texture.magFilter = THREE.NearestFilter;
      texture.generateMipmaps = false;
      texture.needsUpdate = true;
      this.held.set(which, { texture, mask, color });
    }
    if (this.given === before) this.given = undefined;
    for (const renderer of this.renderers) setConeLit(renderer, this.held.size > 0);
    this.apply();
  }

  /** Which picture the shader gives now: the one whose veil the picture being drawn shows (none: no fade). */
  show(which: ConePicture | null): void {
    if (which === this.shown) return;
    this.shown = which;
    this.apply();
  }

  private apply(): void {
    const held = this.shown ? this.held.get(this.shown) ?? null : null;
    if (held === this.given) return;
    this.given = held;
    const u = this.uniforms;
    if (!held) {
      u.uConeOn.value = 0;
      return;
    }
    const { mask } = held;
    u.uConeMask.value = held.texture;
    u.uConeMap.value.set(mask.cols * mask.size, mask.rows * mask.size);
    u.uConeColor.value.set(held.color);
    mask.regions.forEach((region, i) => {
      const cone = region.cone!;
      u.uConeA.value[i]!.set(region.origin.x, region.origin.y, Math.cos(cone.facing), Math.sin(cone.facing));
      u.uConeB.value[i]!.set(cone.angle / 2, 1 / coneFade(cone.angle), cone.apex, 0);
    });
    u.uConeOn.value = 1;
  }

  dispose(): void {
    for (const renderer of [...this.renderers]) this.detach(renderer);
    for (const held of this.held.values()) held.texture.dispose();
    this.held.clear();
    this.given = undefined;
    this.uniforms.uConeOn.value = 0;
  }
}
