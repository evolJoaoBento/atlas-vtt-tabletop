/**
 * The look of magical darkness on the GM's board. Atlas's lighting draws a darkness for the GM as a cool violet veil over the
 * dim map (`DARKNESS.gmVeil`, added in linear light where the darkness swallows the light) with only `GM_FLOOR.inDarkness` of the
 * GM's floor left under it, so the map there lies darker than unlit floor; its edge is soft over the last `DARKNESS.rim` world
 * pixels (no more than `rimShare` of the radius), and the walls cut it as they cut the light (`lightReach`, its darkness is the
 * reach's polygon). The players' picture has a fainter veil (`DARKNESS.veil`), shown only where something is swallowed, and
 * Atlas's players' view preview never shows the GM's.
 *
 * Atlas's veil is a picture over everything under it, so the board applies it to every lit surface by where the surface lies on the
 * map: the darknesses' reach (each cut by the walls through Atlas's own `computeVisibility`, as its lights' reach is, with its soft
 * rim, overlaps taking the greater share and never the sum) is painted once into a small mask over the map, and the board's material
 * hook (`zoneHook.ts`, the dark chunk) reads it in every lit material's shader. A wall, a raised shape's top, a prop and a token
 * standing in a darkness take the veil as the ground does. Nothing is made, and no shader carries the chunk, while no darkness lies
 * on the map. A darkness veils its own level's surfaces only (`darkBand`). It is the GM's alone: nothing here is sent to Connect, and `LightRig` keeps giving a darkness no lamp. Pure but for
 * `GmDarkness`, which owns the mask.
 */
import * as THREE from 'three';
import { DARKNESS, GM_FLOOR } from '../atlasPort/app/lighting/lightingConstants';
import { computeVisibility } from '../atlasPort/app/vision/visibility';
import { fogWalls } from './fogWalls';
import { attachDarkRenderer, darkHookOn, detachDarkRenderer, setDarkLit, type DarkUniforms } from './zoneHook';
import { unitsToPx, type BoardLight, type BoardWall } from './walls';

interface Point { x: number; y: number }

/** A darkness lying on the map: where it stands and how far it reaches, map pixels. */
export interface DarkSource {
  id: string;
  x: number;
  y: number;
  radius: number;
}

/** A darkness reaching `radius` is soft over this much of its edge (Atlas: `DARKNESS.rim`, at most `rimShare` of the radius). */
export const softEdge = (radius: number): number => Math.min(DARKNESS.rim, DARKNESS.rimShare * radius);

const linearToSrgb = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.max(v, 0) ** (1 / 2.4) - 0.055);

/**
 * The veil as a layer over a lit surface: Atlas leaves `GM_FLOOR.shown * GM_FLOOR.inDarkness` of the map's colours under the
 * darkness and adds `gmVeil` in linear light, so over the surface (`opacity` covers it) the veil's colour is what it adds, in sRGB,
 * divided by what the layer covers. `color` is in sRGB, each channel 0 to 1. Where the darkness's share is 1 the pixel becomes
 * `pixel * (1 - opacity) + color * opacity`.
 */
export function gmVeilLook(): { color: [number, number, number]; opacity: number } {
  const opacity = 1 - GM_FLOOR.shown * GM_FLOOR.inDarkness;
  const color = DARKNESS.gmVeil.map((channel) => Math.min(1, linearToSrgb(channel) / opacity)) as [number, number, number];
  return { color, opacity };
}

/**
 * The darknesses these lamps put on a map: each one that is on as the rig's lamps are (not switched off, not kept for a darker
 * scene than this one, `ambient` against `activeBelowAmbient`) and has a radius. A darkness's radius is its dim range, and a
 * cast spell's darkness (`spellRuleLights`) says its reach as the bright one. `unitDistance` game units are one `cell`.
 */
export function darkSources(lights: readonly BoardLight[], ambient: number, unitDistance: number, cell: number): DarkSource[] {
  const out: DarkSource[] = [];
  for (const light of lights) {
    if (!light.darkness || light.hidden) continue;
    if (light.activeBelowAmbient !== null && ambient > light.activeBelowAmbient) continue;
    const radius = unitsToPx(Math.max(light.dim, light.bright), unitDistance, cell);
    if (radius > 0) out.push({ id: light.id, x: light.x, y: light.y, radius });
  }
  return out;
}

/** Where a darkness reaches: its circle cut by the walls that block light (Atlas's own sweep, as for every light's reach). */
export function darkReach(source: DarkSource, walls: readonly BoardWall[]): Point[] {
  return computeVisibility({ x: source.x, y: source.y }, source.radius, fogWalls(walls) as never, undefined, 'light');
}

/** The veil acts at every height (no other level is stacked with the shown one). */
export const WHOLE_BAND: readonly [number, number] = [-1e7, 1e7];

/**
 * The heights (world y) the shown level's veil acts between. Atlas lights each level with its own lights (a level below is a lighting
 * engine of its own, `BelowLevel`), so a darkness veils its own level's surfaces and no other's. The board stacks the other levels' floors
 * (and stacked scenes') at their elevations, in squares from the shown level's floor (0), and the veil's mask is by place on the map only, so
 * the pixel's height tells the levels apart: the veil acts from half way down to the nearest level below to the floor of the nearest above.
 * Sunken ground of the shown level is still under it; a wall of a level below that stands taller than half a step is not (documented limit).
 */
export function darkBand(elevations: readonly number[], cell: number): readonly [number, number] {
  let below = -Infinity, above = Infinity;
  for (const elevation of elevations) {
    if (!Number.isFinite(elevation)) continue;
    if (elevation < 0 && elevation > below) below = elevation;
    if (elevation > 0 && elevation < above) above = elevation;
  }
  return [below > -Infinity ? (below * cell) / 2 : WHOLE_BAND[0], above < Infinity ? above * cell : WHOLE_BAND[1]];
}

/** The mask's longest side in texels at most: a bigger map is painted smaller (the edge is soft, and the surface samples it bilinearly). */
export const MASK_MAX = 2048;

/** How much of a map pixel a mask texel is: 1, or less for a map longer than `MASK_MAX`. Pure. */
export function maskScale(width: number, height: number): number {
  const longest = Math.max(width, height);
  return longest > MASK_MAX ? MASK_MAX / longest : 1;
}

/** The gradient of a darkness: whole to this share of its radius, giving the light back over the rest (`softEdge`). Pure. */
export function solidShare(radius: number): number {
  return radius > 0 ? Math.max(0, (radius - softEdge(radius)) / radius) : 0;
}

/** The part of a 2D canvas context the mask is painted with. */
export interface MaskContext {
  save(): void;
  restore(): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  clip(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): { addColorStop(offset: number, color: string): void };
  fillStyle: unknown;
  globalCompositeOperation: string;
}

/**
 * Paints the darknesses' share into a context (red is what is read): black, then each darkness's reach filled with its radial share, white
 * to its soft edge and black at its radius, by `lighten` so two darknesses that meet leave the greater share (Atlas's `dark.r`), never the sum.
 */
export function paintMask(ctx: MaskContext, width: number, height: number, scale: number, shapes: ReadonlyArray<{ source: DarkSource; reach: readonly Point[] }>): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'lighten';
  for (const { source, reach } of shapes) {
    if (reach.length < 3) continue;
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.beginPath();
    reach.forEach((p, i) => { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
    ctx.closePath();
    ctx.clip();
    const gradient = ctx.createRadialGradient(source.x, source.y, 0, source.x, source.y, source.radius);
    gradient.addColorStop(0, '#fff');
    gradient.addColorStop(solidShare(source.radius), '#fff');
    gradient.addColorStop(1, '#000');
    ctx.fillStyle = gradient;
    ctx.fillRect(source.x - source.radius, source.y - source.radius, source.radius * 2, source.radius * 2);
    ctx.restore();
  }
}

/** What the map is for the mask: its size, and whether darkness is wanted at all. */
interface Layout { ambient: number; unitDistance: number; cell: number; enabled: boolean; width: number; height: number }

/** The GM's veil of magical darkness: the mask the lit materials' shaders read. */
export class GmDarkness {
  private readonly renderers = new Set<THREE.WebGLRenderer>();
  private readonly blank = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
  private canvas: HTMLCanvasElement | null = null;
  private texture: THREE.CanvasTexture | null = null;
  private key = '';
  private walls: readonly BoardWall[] | null = null;
  private sources: DarkSource[] = [];
  private size = { width: 0, height: 0 };
  /** The light each darkness a token carries is on, to follow it (`place`). */
  private carried = new Set<string>();
  /** What the mask was last made of, for a look in tests. */
  private shapes = 0;
  private bounds: { x0: number; x1: number; y0: number; y1: number } | null = null;
  /** Whether the view being drawn is the GM's own (`show`). */
  private gmLook = true;
  /** Shared by reference with every shader that reads the veil. */
  readonly uniforms: DarkUniforms = {
    uDarkTex: { value: this.blank },
    uDarkMap: { value: new THREE.Vector2(1, 1) },
    uDarkOn: { value: 0 },
    uDarkAdd: { value: new THREE.Vector3() },
    uDarkKeep: { value: 0 },
    uDarkBand: { value: new THREE.Vector2(WHOLE_BAND[0], WHOLE_BAND[1]) },
  };

  constructor() {
    this.blank.unpackAlignment = 1;
    this.blank.needsUpdate = true;
    const { color, opacity } = gmVeilLook();
    this.uniforms.uDarkAdd.value.set(color[0] * opacity, color[1] * opacity, color[2] * opacity);
    this.uniforms.uDarkKeep.value = opacity;
  }

  /** The heights the veil acts between (`darkBand`): set where the stack of levels is, never per frame. */
  setBand(band: readonly [number, number]): void {
    this.uniforms.uDarkBand.value.set(band[0], band[1]);
  }

  /** The renderer of the board's picture: its lit materials take the chunk while a darkness lies on the map. */
  attach(renderer: THREE.WebGLRenderer): void {
    this.renderers.add(renderer);
    attachDarkRenderer(renderer, this.uniforms);
    setDarkLit(renderer, this.texture !== null);
  }

  detach(renderer: THREE.WebGLRenderer): void {
    this.renderers.delete(renderer);
    detachDarkRenderer(renderer);
  }

  /**
   * Paints the mask for the darknesses these lamps are (made again only when one, or the walls, changed): nothing, no texture and no
   * work, while there is none. A darkness a token carries follows it (`place`).
   */
  update(lights: readonly BoardLight[], walls: readonly BoardWall[], layout: Layout): void {
    const sources = layout.enabled && layout.width > 0 && layout.height > 0 ? darkSources(lights, layout.ambient, layout.unitDistance, layout.cell) : [];
    const key = sources.length === 0 ? '' : `${layout.width}x${layout.height}${JSON.stringify(sources)}`;
    if (key === this.key && (key === '' || walls === this.walls)) return;
    this.key = key;
    this.walls = walls;
    this.sources = sources;
    this.size = { width: layout.width, height: layout.height };
    this.carried = new Set(lights.filter((light) => light.tokenId !== null && light.darkness).map((light) => light.id));
    this.build();
  }

  /** The walls changed (the Wall tool, an undo): a darkness is cut by them anew. Nothing while none lies on the map. */
  rewall(walls: readonly BoardWall[]): void {
    if (this.sources.length === 0 || walls === this.walls) return;
    this.walls = walls;
    this.build();
  }

  /** A token's darkness goes where its token goes. */
  place(id: string, x: number, y: number): void {
    if (this.carried.size === 0 || !this.carried.has(id)) return;
    const source = this.sources.find((one) => one.id === id);
    if (!source || (Math.abs(source.x - x) < 0.25 && Math.abs(source.y - y) < 0.25)) return;
    source.x = x;
    source.y = y;
    this.key = `${this.size.width}x${this.size.height}${JSON.stringify(this.sources)}`;
    this.build();
  }

  private build(): void {
    this.shapes = this.sources.length;
    this.bounds = null;
    if (this.sources.length === 0 || !this.walls || typeof document === 'undefined') { this.clear(); return; }
    const walls = this.walls;
    const shapes = this.sources.map((source) => ({ source, reach: darkReach(source, walls) }));
    if (!shapes.some((shape) => shape.reach.length >= 3)) { this.clear(); return; }
    for (const { reach } of shapes) for (const p of reach) {
      this.bounds = this.bounds ? { x0: Math.min(this.bounds.x0, p.x), x1: Math.max(this.bounds.x1, p.x), y0: Math.min(this.bounds.y0, p.y), y1: Math.max(this.bounds.y1, p.y) } : { x0: p.x, x1: p.x, y0: p.y, y1: p.y };
    }
    const scale = maskScale(this.size.width, this.size.height);
    const width = Math.max(1, Math.ceil(this.size.width * scale)), height = Math.max(1, Math.ceil(this.size.height * scale));
    if (!this.canvas || this.canvas.width !== width || this.canvas.height !== height) {
      this.texture?.dispose();
      this.texture = null;
      this.canvas = document.createElement('canvas');
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const ctx = this.canvas.getContext('2d', { willReadFrequently: false });
    if (!ctx) { this.clear(); return; }
    paintMask(ctx as unknown as MaskContext, width, height, scale, shapes);
    if (!this.texture) {
      const texture = new THREE.CanvasTexture(this.canvas);
      texture.flipY = false;
      texture.colorSpace = THREE.NoColorSpace;
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.generateMipmaps = false;
      this.texture = texture;
      this.uniforms.uDarkTex.value = texture;
    }
    this.texture.needsUpdate = true;
    this.uniforms.uDarkMap.value.set(this.size.width, this.size.height);
    this.apply();
  }

  /** Whether the veil is the GM's to see now: in the GM's own look, never in the players' (the window, the session view, a point of view). */
  show(viewer: 'gm' | 'player', pov: boolean): void {
    this.gmLook = viewer === 'gm' && !pov;
    this.apply();
  }

  private apply(): void {
    const on = this.gmLook && this.texture !== null ? 1 : 0;
    if (this.uniforms.uDarkOn.value !== on) this.uniforms.uDarkOn.value = on;
    for (const renderer of this.renderers) setDarkLit(renderer, this.texture !== null);
  }

  /** The mask's share (0 to 1) at a map point, read back from the painted canvas (for tests). */
  maskAt(x: number, y: number): number {
    if (!this.canvas) return 0;
    const scale = maskScale(this.size.width, this.size.height);
    const px = Math.floor(x * scale), py = Math.floor(y * scale);
    if (px < 0 || py < 0 || px >= this.canvas.width || py >= this.canvas.height) return 0;
    return (this.canvas.getContext('2d')!.getImageData(px, py, 1, 1).data[0] ?? 0) / 255;
  }

  /** For a look in tests: how many darknesses lie on the map, whether the mask is made and read now, the veil's look and the reach's bounds. */
  state(): { band: number[]; sources: number; mask: { width: number; height: number } | null; visible: boolean; hooked: boolean; opacity: number; color: number[]; bounds: { x0: number; x1: number; y0: number; y1: number } | null } {
    const { color, opacity } = gmVeilLook();
    return { band: [this.uniforms.uDarkBand.value.x, this.uniforms.uDarkBand.value.y], sources: this.shapes, mask: this.canvas && this.texture ? { width: this.canvas.width, height: this.canvas.height } : null, visible: this.uniforms.uDarkOn.value > 0.5, hooked: darkHookOn(), opacity, color, bounds: this.bounds };
  }

  private clear(): void {
    this.texture?.dispose();
    this.texture = null;
    this.canvas = null;
    this.uniforms.uDarkTex.value = this.blank;
    this.apply();
  }

  dispose(): void {
    for (const renderer of [...this.renderers]) this.detach(renderer);
    this.clear();
    this.blank.dispose();
  }
}
