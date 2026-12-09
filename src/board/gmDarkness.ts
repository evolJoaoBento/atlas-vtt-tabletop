/**
 * The look of magical darkness on the GM's board. Atlas's lighting draws a darkness for the GM as a cool violet veil over the
 * dim map (`DARKNESS.gmVeil`, added in linear light where the darkness swallows the light) with only `GM_FLOOR.inDarkness` of the
 * GM's floor left under it, so the map there lies darker than unlit floor; its edge is soft over the last `DARKNESS.rim` world
 * pixels (no more than `rimShare` of the radius), and the walls cut it as they cut the light (`lightReach`, its darkness is the
 * reach's polygon). The players' picture has a fainter veil (`DARKNESS.veil`), shown only where something is swallowed, and
 * Atlas's players' view preview never shows the GM's.
 *
 * The board draws the same on the ground: one sheet over the map for every darkness that lies on it (a placed light with darkness
 * on, a kept area's magical darkness, a cast spell's), cut by the walls through Atlas's own `computeVisibility` as its lights'
 * reach is, in one draw call, and nothing at all while no darkness lies on the map. It is the GM's alone: nothing here is sent
 * to Connect, and `LightRig` keeps giving a darkness no lamp. Pure but for `GmDarkness`, which owns the sheet.
 */
import * as THREE from 'three';
import { DARKNESS, GM_FLOOR } from '../atlasPort/app/lighting/lightingConstants';
import { computeVisibility } from '../atlasPort/app/vision/visibility';
import { fogWalls } from './fogWalls';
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
 * The veil as a layer over the board's ground: Atlas leaves `GM_FLOOR.shown * GM_FLOOR.inDarkness` of the map's colours under the
 * darkness and adds `gmVeil` in linear light, so over the map (`opacity` covers it) the veil's colour is what it adds, in sRGB,
 * divided by what the layer covers. `color` is in sRGB, each channel 0 to 1.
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

/**
 * The sheet's triangles: a fan from each darkness's middle over its reach. Three numbers a vertex: the position, then the
 * darkness's middle and radius, and its soft edge, which the shader fades the edge by (`softEdge`).
 */
export interface DarkGeometry {
  /** Map x, map y of every vertex. */
  position: Float32Array;
  /** The vertex's darkness: middle x, middle y, radius, soft edge. */
  source: Float32Array;
  count: number;
}

export function darkGeometry(shapes: ReadonlyArray<{ source: DarkSource; reach: readonly Point[] }>): DarkGeometry {
  let triangles = 0;
  for (const { reach } of shapes) if (reach.length >= 3) triangles += reach.length;
  const position = new Float32Array(triangles * 6);
  const source = new Float32Array(triangles * 12);
  let at = 0;
  for (const { source: dark, reach } of shapes) {
    if (reach.length < 3) continue;
    const soft = softEdge(dark.radius);
    const vertex = (x: number, y: number): void => {
      position[at * 2] = x; position[at * 2 + 1] = y;
      source[at * 4] = dark.x; source[at * 4 + 1] = dark.y; source[at * 4 + 2] = dark.radius; source[at * 4 + 3] = soft;
      at += 1;
    };
    for (let i = 0; i < reach.length; i++) {
      const a = reach[i]!, b = reach[(i + 1) % reach.length]!;
      vertex(dark.x, dark.y); vertex(a.x, a.y); vertex(b.x, b.y);
    }
  }
  return { position, source, count: at };
}

/** Just over the map and its grid, under the marks, the range marks and everything standing on it. */
const LIFT = 0.5;
/** The stencil value a sheet fragment leaves: two darknesses that meet are one darkness, drawn once (Atlas takes the greater share, never the sum). */
const STENCIL_REF = 2;

const VERTEX = /* glsl */ `
attribute vec4 aSource;
varying vec2 vAt;
varying vec4 vSource;
void main() {
  vAt = position.xz;
  vSource = aSource;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying vec2 vAt;
varying vec4 vSource;
void main() {
  // Atlas: the darkness is whole to its radius and gives the light back over its last soft edge.
  float share = clamp((vSource.z - distance(vAt, vSource.xy)) / max(vSource.w, 1e-3), 0.0, 1.0);
  gl_FragColor = vec4(uColor, uOpacity * share);
}`;

/** The GM's sheet of magical darkness over the ground. */
export class GmDarkness {
  readonly object3d = new THREE.Group();
  private readonly material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { uColor: { value: new THREE.Color() }, uOpacity: { value: 1 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    stencilWrite: true,
    stencilRef: STENCIL_REF,
    stencilFunc: THREE.NotEqualStencilFunc,
    stencilZPass: THREE.ReplaceStencilOp,
  });
  private mesh: THREE.Mesh | null = null;
  private key = '';
  private walls: readonly BoardWall[] | null = null;
  private sources: DarkSource[] = [];
  /** The light each darkness a token carries is on, to follow it (`place`). */
  private carried = new Set<string>();
  /** What the sheet was last made of, for a look in tests. */
  private shapes = 0;
  /** Whether the view being drawn is the GM's own (`show`). */
  private gmLook = true;

  constructor() {
    this.object3d.name = 'gm-darkness';
    this.object3d.visible = false;
    const { color, opacity } = gmVeilLook();
    // Straight sRGB values: the sheet's shader writes them as they are.
    this.material.uniforms.uColor!.value.setRGB(color[0], color[1], color[2], THREE.LinearSRGBColorSpace);
    this.material.uniforms.uOpacity!.value = opacity;
  }

  /**
   * Lays the sheet for the darknesses these lamps are (made again only when one, or the walls, changed): nothing, no mesh and no
   * work, while there is none. A darkness a token carries follows it (`place`).
   */
  update(lights: readonly BoardLight[], walls: readonly BoardWall[], layout: { ambient: number; unitDistance: number; cell: number; enabled: boolean }): void {
    const sources = layout.enabled ? darkSources(lights, layout.ambient, layout.unitDistance, layout.cell) : [];
    const key = sources.length === 0 ? '' : JSON.stringify(sources);
    if (key === this.key && (key === '' || walls === this.walls)) return;
    this.key = key;
    this.walls = walls;
    this.sources = sources;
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
    this.key = JSON.stringify(this.sources);
    this.build();
  }

  private build(): void {
    this.clear();
    this.shapes = this.sources.length;
    if (this.sources.length === 0 || !this.walls) { this.object3d.visible = false; return; }
    const walls = this.walls;
    const geometry = darkGeometry(this.sources.map((source) => ({ source, reach: darkReach(source, walls) })));
    if (geometry.count === 0) { this.object3d.visible = false; return; }
    const buffer = new THREE.BufferGeometry();
    // The sheet lies flat: map x and y are the board's x and z, at the lift.
    const position = new Float32Array(geometry.count * 3);
    for (let i = 0; i < geometry.count; i++) { position[i * 3] = geometry.position[i * 2]!; position[i * 3 + 1] = LIFT; position[i * 3 + 2] = geometry.position[i * 2 + 1]!; }
    buffer.setAttribute('position', new THREE.BufferAttribute(position, 3));
    buffer.setAttribute('aSource', new THREE.BufferAttribute(geometry.source.subarray(0, geometry.count * 4), 4));
    this.mesh = new THREE.Mesh(buffer, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.name = 'gm-darkness-sheet';
    this.object3d.add(this.mesh);
    this.object3d.visible = this.gmLook;
  }

  /** Whether the sheet is the GM's to see now: in the GM's own look, never in the players' (the window, the session view, a point of view). */
  show(viewer: 'gm' | 'player', pov: boolean): void {
    this.gmLook = viewer === 'gm' && !pov;
    const on = this.gmLook && this.mesh !== null;
    if (this.object3d.visible !== on) this.object3d.visible = on;
  }

  /** For a look in tests: how many darknesses lie on the map, the sheet's triangles, and whether it is drawn. */
  state(): { sources: number; triangles: number; visible: boolean; opacity: number; color: number[]; bounds: { x0: number; x1: number; y0: number; y1: number } | null } {
    const geometry = this.mesh?.geometry.getAttribute('position');
    const { color } = gmVeilLook();
    let bounds: { x0: number; x1: number; y0: number; y1: number } | null = null;
    for (let i = 0; geometry && i < geometry.count; i++) {
      const x = geometry.getX(i), y = geometry.getZ(i);
      bounds = bounds ? { x0: Math.min(bounds.x0, x), x1: Math.max(bounds.x1, x), y0: Math.min(bounds.y0, y), y1: Math.max(bounds.y1, y) } : { x0: x, x1: x, y0: y, y1: y };
    }
    return { sources: this.shapes, triangles: geometry ? geometry.count / 3 : 0, visible: this.object3d.visible && this.mesh !== null, opacity: this.material.uniforms.uOpacity!.value as number, color, bounds };
  }

  private clear(): void {
    if (!this.mesh) return;
    this.mesh.geometry.dispose();
    this.mesh.removeFromParent();
    this.mesh = null;
  }

  dispose(): void {
    this.clear();
    this.material.dispose();
    this.object3d.removeFromParent();
  }
}
