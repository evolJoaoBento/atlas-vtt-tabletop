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
import { attachLiftRenderer, attachZoneRenderer, detachLiftRenderer, detachZoneRenderer, setLiftLit, setZoneLit, type LiftUniforms, type ZoneUniforms } from './zoneHook';
import type { LiftMask } from './liftMask';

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

const maskTexture = (mask: LiftMask): THREE.DataTexture => {
  const texture = new THREE.DataTexture(mask.data, mask.cols, mask.rows, THREE.RedFormat, THREE.UnsignedByteType);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.unpackAlignment = 1;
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

  /**
   * Atlas's lift of dim light perceived as bright (`ambientLift`): where a sense does so, the pixel's light is multiplied by what the lifted
   * ambient light is over the given one: the scene's multiplier (`uLiftBase`) or, where zones lie, the zones' picture's. One picture of
   * where for each of Atlas's two pictures of sight (the players' and the GM's), the viewer's shown at a time (`showLift`).
   */
  readonly lift: LiftUniforms = {
    uLiftTex: { value: this.dark },
    uLiftK: { value: this.dark },
    uLiftMap: { value: new THREE.Vector4(1, 1, 0, 0) },
    uLiftFrame: this.uniforms.uZoneFrame,
    uLiftBase: { value: 1 },
    uLiftOn: { value: 0 },
  };
  private masks: { players: THREE.DataTexture | null; gm: THREE.DataTexture | null } = { players: null, gm: null };
  private liftK: THREE.DataTexture | null = null;
  private base = 1;
  private viewer: 'gm' | 'player' = 'gm';

  /** A renderer that draws this board's scene (the player window's is one too). */
  attach(renderer: THREE.WebGLRenderer): void {
    this.renderers.add(renderer);
    attachZoneRenderer(renderer, this.uniforms);
    attachLiftRenderer(renderer, this.lift);
    setZoneLit(renderer, this.count > 0);
    setLiftLit(renderer, this.lifting);
  }

  detach(renderer: THREE.WebGLRenderer): void {
    this.renderers.delete(renderer);
    detachZoneRenderer(renderer);
    detachLiftRenderer(renderer);
  }

  /** Whether a scene whose own light is lifted by `base` has any lift to show: its own, or a zone's. */
  liftPossible(base: number): boolean {
    return base > 1 || this.liftK !== null;
  }

  /** Whether anything lifts now: a picture of where, and a multiplier above 1 (the scene's or a zone's). */
  private get lifting(): boolean {
    return (this.masks.players !== null || this.masks.gm !== null) && (this.base > 1 || this.liftK !== null);
  }

  /**
   * Takes the pictures of where a sense perceives dim light as bright (null: nowhere), over a map of `map` pixels, and the multiplier the
   * scene's own light has there. Nothing is held while there is no lift to show, and nothing is done per frame.
   */
  setLift(players: LiftMask | null, gm: LiftMask | null, map: { width: number; height: number }, base: number): void {
    this.masks.players?.dispose();
    this.masks.gm?.dispose();
    this.masks = { players: players && maskTexture(players), gm: gm && maskTexture(gm) };
    this.lift.uLiftMap.value.set(map.width, map.height, 0, 0);
    this.showLift(this.viewer, true);
    this.base = base;
    this.lift.uLiftBase.value = Math.max(0, base - 1);
    this.liftSet = true;
    for (const renderer of this.renderers) setLiftLit(renderer, this.lifting);
  }

  /** The multiplier the scene's own light has where a sense lifts (the scene's ambient light changed). */
  setLiftBase(base: number): void {
    if (base === this.base && this.liftSet) return;
    this.liftSet = true;
    this.base = base;
    this.lift.uLiftBase.value = Math.max(0, base - 1);
    for (const renderer of this.renderers) setLiftLit(renderer, this.lifting);
  }
  private liftSet = false;

  /** The picture of where a sense lifts that the view being drawn shows: the players' in theirs, the GM's in the GM's own. */
  showLift(viewer: 'gm' | 'player', force = false): void {
    if (viewer === this.viewer && !force) return;
    this.viewer = viewer;
    const texture = viewer === 'player' ? this.masks.players : this.masks.gm;
    this.lift.uLiftOn.value = texture ? 1 : 0;
    if (texture) this.lift.uLiftTex.value = texture;
  }

  /** The share of the picture of `viewer` at a map point, 0 to 1 (the harness: what the lift picture says there). */
  liftAt(viewer: 'gm' | 'player', x: number, y: number): number {
    const texture = viewer === 'player' ? this.masks.players : this.masks.gm;
    const { x: width, y: height } = this.lift.uLiftMap.value;
    if (!texture || !(width > 0)) return 0;
    const { width: cols, height: rows, data } = texture.image as { width: number; height: number; data: Uint8Array };
    const col = Math.min(cols - 1, Math.max(0, Math.floor((x / width) * cols)));
    const row = Math.min(rows - 1, Math.max(0, Math.floor((y / height) * rows)));
    return data[row * cols + col]! / 255;
  }

  /** Whether lit materials carry the lift chunk, and what is held (the harness). */
  get liftInfo(): { held: boolean; players: boolean; gm: boolean; base: number; zones: boolean; on: number } {
    return { held: this.lifting, players: this.masks.players !== null, gm: this.masks.gm !== null, base: this.base, zones: this.liftK !== null, on: this.lift.uLiftOn.value };
  }

  /** Lights the scene by these zones (none: as it was). Does nothing again for what it already shows. */
  update(input: ZoneInput | null): void {
    const key = !input || input.zones.length === 0 ? '' : JSON.stringify([input.scene.ambient, input.scene.ambientColor ?? null, input.scene.litThreshold ?? null, input.scene.brightThreshold ?? null, input.cell, input.wallReach, input.wallRadius ?? 0, input.zones.map((z) => [z.polygon, z.ambient, z.ambientColor ?? null]), input.walls.map((w) => [w.p1.x, w.p1.y, w.p2.x, w.p2.y])]);
    if (key === this.key) return;
    this.key = key;
    const data = input && key !== '' ? buildZoneMap(input) : null;
    this.release();
    this.count = data?.zones ?? 0;
    this.liftK?.dispose();
    this.liftK = null;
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
      if (data.lift) {
        this.liftK = make(data.lift);
        this.textures.pop();
        this.lift.uLiftK.value = this.liftK;
      }
    } else this.uniforms.uZoneFrame.value.set(0, 0, 0, 0);
    if (!this.liftK) this.lift.uLiftK.value = this.dark;
    for (const renderer of this.renderers) { setZoneLit(renderer, this.count > 0); setLiftLit(renderer, this.lifting); }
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
    for (const key of ['players', 'gm'] as const) { this.masks[key]?.dispose(); this.masks[key] = null; }
    this.liftK?.dispose();
    this.flat.dispose();
    this.dark.dispose();
  }
}
