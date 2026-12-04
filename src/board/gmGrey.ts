/**
 * How the GM sees ground the players cannot see (Atlas 0.22's `fog/gmHiddenLook.ts`): under manual fog, or out of every token's sight, the
 * map and whatever stands there lose most of their colour and some light and take a cool cast, so hidden and clear ground tell apart at a
 * glance and the map under the fog stays readable. Clear ground is left as it is.
 *
 * The look itself is Atlas's `gmHidden` (its constants and GLSL are used as they are); every lit material of the board works it in its own
 * shader (`zoneHook.ts`'s grey chunk), by where the pixel lies on the map, reading the two small textures this layer holds:
 * - the fog's shape (the cloud's own painting, blurred at the edge, over the fog's frame), at the GM's fog opacity, as Atlas's fog filter marks
 *   what its mesh covers;
 * - what no token sees now (the players' sight cells without the explored memory folded in, as Atlas's GM composite marks unseen ground), at
 *   `GM_UNSEEN_STRENGTH`.
 * Where both hold, unseen first and fog over it, as Atlas draws them. Atlas's plain fog in the GM's view is this look and no black overlay, so
 * the board's black cloud is not drawn over it (`replacesCloud`); fog with a picture keeps its picture and is not marked.
 *
 * Nothing is made while the switch is off, in the players' pictures or with nothing hidden (no texture, no chunk in any shader); the textures
 * are made again only when the fog, the sight or the map's size changes, and the GM's fog opacity is a uniform.
 */
import * as THREE from 'three';
import { GM_UNSEEN_STRENGTH } from '../atlasPort/app/fog/gmHiddenLook';
import { readGmFogOpacity } from '../atlasPort/app/fog/gmFogOpacity';
import type { SightCells } from './atlasSight';
import { cloudFrame } from './fogCloud';
import type { FogArea } from './fog';
import { paintShape } from './fogVolume';
import { attachGreyRenderer, detachGreyRenderer, setGreyLit, type GreyUniforms } from './zoneHook';

/** What decides how hidden ground is marked in one picture. */
export interface GreyWanted {
  /** The GM's switch (on unless the GM turned it off). */
  enabled: boolean;
  /** Whether this picture is the GM's own view of the map: not the players' look, not a previewed point of view, not a player's board. */
  gmPicture: boolean;
  /** Whether manual fog holds any ground, and whether it wears a picture (which Atlas shows instead of the look). */
  fog: boolean;
  fogPictured: boolean;
  /** Whether the players' sight leaves some of the map unseen. */
  unseen: boolean;
  /** The GM's fog opacity (Atlas's setting, 0.1 to 1). */
  opacity: number | null | undefined;
}

/** How strongly each kind of hidden ground is marked in the picture (0: not at all). Pure. */
export interface GreyPlan {
  fog: number;
  seen: number;
  /** Whether the look stands in for the fog's black cloud (plain fog in the GM's view). */
  replacesCloud: boolean;
}

export function greyPlan(wanted: GreyWanted): GreyPlan {
  if (!wanted.enabled || !wanted.gmPicture) return { fog: 0, seen: 0, replacesCloud: false };
  const fog = wanted.fog && !wanted.fogPictured ? readGmFogOpacity(wanted.opacity) : 0;
  return { fog, seen: wanted.unseen ? GM_UNSEEN_STRENGTH : 0, replacesCloud: fog > 0 };
}

/** Whether the sight cells leave any ground unseen (a cell not 1). Pure. */
export function anyUnseen(cells: SightCells | null | undefined): cells is SightCells {
  if (!cells || !(cells.cols > 0) || !(cells.rows > 0)) return false;
  const { shown } = cells;
  for (let i = 0; i < shown.length; i++) if (shown[i] !== 1) return true;
  return false;
}

/** The sight cells as a texture's bytes: 255 where players see, 0 where not. Pure. */
export function seenBytes(cells: SightCells): Uint8Array {
  const out = new Uint8Array(cells.shown.length);
  for (let i = 0; i < out.length; i++) out[i] = cells.shown[i] === 1 ? 255 : 0;
  return out;
}

const dummy = (): THREE.DataTexture => {
  const texture = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
};

export class GmGrey {
  private readonly renderers = new Set<THREE.WebGLRenderer>();
  private readonly blank = dummy();
  /** The fog's shape and the sight's cells as textures (`board.grey.fogTexture`: the harness reads whether it is kept). */
  private fogTexture: THREE.CanvasTexture | null = null;
  private seenTexture: THREE.DataTexture | null = null;
  private fogFrom: readonly FogArea[] | null = null;
  private fogCell = 0;
  private seenFrom: SightCells | null = null;
  private seenSize = '';
  /** What the textures are made for now (the switch, and where hidden ground comes from). */
  private wantFog = false;
  /** Shared by reference with every shader that reads the grey. */
  readonly uniforms: GreyUniforms = {
    uGreyFogTex: { value: this.blank },
    uGreyFogFrame: { value: new THREE.Vector4(0, 0, 0, 0) },
    uGreyFog: { value: 0 },
    uGreySeenTex: { value: this.blank },
    uGreySeenSize: { value: new THREE.Vector2(1, 1) },
    uGreySeen: { value: 0 },
  };

  /** The renderer of the GM's own picture (the players' window's is never given: its shaders never carry the grey). */
  attach(renderer: THREE.WebGLRenderer): void {
    this.renderers.add(renderer);
    attachGreyRenderer(renderer, this.uniforms);
    setGreyLit(renderer, this.made);
  }

  detach(renderer: THREE.WebGLRenderer): void {
    this.renderers.delete(renderer);
    detachGreyRenderer(renderer);
  }

  /** Whether there is hidden ground to show (some texture is held). */
  get made(): boolean {
    return this.fogTexture !== null || this.seenTexture !== null;
  }

  /** Whether the manual fog's shape is held, and what is unseen by sight. */
  get holds(): { fog: boolean; seen: boolean } {
    return { fog: this.fogTexture !== null, seen: this.seenTexture !== null };
  }

  /**
   * Takes what is hidden: the fog's areas (null: none, or not asked for), the cell of the grid, and the players' sight cells (null: none, or not
   * asked for). Made again only for what changed; what is no longer asked for is let go.
   */
  update(areas: readonly FogArea[] | null, cell: number, cells: SightCells | null, map: { width: number; height: number }): void {
    this.updateFog(areas && areas.length > 0 ? areas : null, cell > 0 ? cell : 70);
    this.updateSeen(cells, map);
    for (const renderer of this.renderers) setGreyLit(renderer, this.made);
  }

  private updateFog(areas: readonly FogArea[] | null, cell: number): void {
    if (areas === this.fogFrom && cell === this.fogCell) return;
    this.fogFrom = areas;
    this.fogCell = cell;
    this.fogTexture?.dispose();
    this.fogTexture = null;
    this.uniforms.uGreyFogTex.value = this.blank;
    this.wantFog = false;
    if (!areas) return;
    const frame = cloudFrame(areas, cell);
    const texture = frame ? paintShape(areas, frame, cell, false) : null;
    if (!frame || !texture) return;
    this.fogTexture = texture;
    this.wantFog = true;
    this.uniforms.uGreyFogTex.value = texture;
    this.uniforms.uGreyFogFrame.value.set(frame.minX, frame.minY, 1 / frame.width, 1 / frame.height);
  }

  private updateSeen(cells: SightCells | null, map: { width: number; height: number }): void {
    const size = cells ? `${cells.cols}x${cells.rows}x${cells.cellSize}` : '';
    if (cells === this.seenFrom && size === this.seenSize) return;
    this.seenFrom = cells;
    this.seenSize = size;
    this.seenTexture?.dispose();
    this.seenTexture = null;
    this.uniforms.uGreySeenTex.value = this.blank;
    if (!cells || !anyUnseen(cells) || !(map.width > 0)) return;
    const texture = new THREE.DataTexture(seenBytes(cells), cells.cols, cells.rows, THREE.RedFormat, THREE.UnsignedByteType);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = false;
    texture.unpackAlignment = 1;
    texture.needsUpdate = true;
    this.seenTexture = texture;
    this.uniforms.uGreySeenTex.value = texture;
    this.uniforms.uGreySeenSize.value.set(cells.cols * cells.cellSize, cells.rows * cells.cellSize);
  }

  /**
   * How strongly each kind of hidden ground is marked in the picture drawn next: the plan's strengths, for what is held. Returns whether the
   * look now stands in for the fog's cloud (the fog's shape is held and marked).
   */
  show(plan: GreyPlan): boolean {
    const fog = this.wantFog && plan.fog > 0 ? plan.fog : 0;
    const seen = this.seenTexture !== null ? plan.seen : 0;
    if (this.uniforms.uGreyFog.value !== fog) this.uniforms.uGreyFog.value = fog;
    if (this.uniforms.uGreySeen.value !== seen) this.uniforms.uGreySeen.value = seen;
    return fog > 0 && plan.replacesCloud;
  }

  dispose(): void {
    for (const renderer of [...this.renderers]) this.detach(renderer);
    this.fogTexture?.dispose();
    this.seenTexture?.dispose();
    this.blank.dispose();
    this.fogTexture = null;
    this.seenTexture = null;
  }
}
