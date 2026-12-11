/**
 * The scene's weather (Atlas 0.22: snow, rain, embers, a sandstorm, drifting clouds or mist) drawn in 3D. Atlas draws it as a
 * flat overlay on the screen; here it stands in the world, so it works at every zoom and tilt:
 *
 * - snow, rain, embers and sand are instanced particles in a box that follows what each camera looks at, wrapped round the
 *   box so a fixed few thousand always fill it; they move in the vertex shader from a few uniforms (the wind and fall carried
 *   a particle since the weather began, and the time), so no frame touches a particle on the CPU;
 * - clouds are shadows drifting over the floor, mist and a sandstorm's dust a few soft noisy sheets near the floor.
 *
 * Everything is depth tested (walls, props and minis hide it), kept to the map, and kept off ground the players do not see
 * (`show`): the particles read the players' seen cells, so weather never draws over what they have not seen. Nothing is
 * made while a scene has no weather, and no frame asks anything of it (`active`).
 */
import * as THREE from 'three';
import { readSceneWeather } from '../atlasPort/app/lighting/sceneWeather';
import type { QualityPreset } from './quality';
import { attachCloudRenderer, detachCloudRenderer, setCloudLit, type CloudUniforms, type ZoneUniforms } from './zoneHook';
import { LOW_SHEET, PARTICLES, TINTS, focusOf, isParticleKind, lowerLevels, particleCount, splashCapacity, splashExtra, particleSeeds, particleVelocity, sheetPace, tileableNoise, weatherBox, weatherLight, windOnFloor, type ParticleKind, type SceneWeather, type WeatherKind } from './weatherModel';

export { readSceneWeather };

/** The map the weather lies over: its size and grid square (world units). */
export interface WeatherArea {
  width: number;
  height: number;
  cell: number;
}

/** The cells the players see (1 seen, 0 not), as the veil of unseen ground has them (`sightVeil.ts`): `size` across, from the map's origin. */
export interface SeenCells {
  cols: number;
  rows: number;
  size: number;
  shown: Uint8Array;
}

/** Which look of the board hides ground: the players' (`sight`), a token's point of view being previewed (`pov`), or none. */
export type SeenWhich = 'sight' | 'pov' | null;

/** What the particles' camera sees: where it looks on the floor and how far that is. */
interface Focus {
  x: number;
  z: number;
  distance: number;
}


/**
 * What lights a flake or a sheet of dust: the scene's light level (`uLook`, `weatherLight`) as the zones of Atlas say it where it lies
 * (the same picture the floor reads, `zoneLight.ts`), and the board's own lamps (Atlas's lights, with their falloff and their colour)
 * added on top, as three.js lights a surface. Atlas draws this weather under its lighting, so snow beside a torch is bright and snow in
 * the dark is dark; embers (not `LIT`) and a cloud's shadow take none of it. A lamp's light is the floor's: its colour and falloff, over pi.
 */
const LIGHT_HEAD = `
#include <common>
#include <lights_pars_begin>
uniform sampler2D uZoneMul;
uniform sampler2D uZoneAdd;
uniform vec4 uZoneFrame;
/** The most lamps one pixel or flake reads, nearest to farthest in the order three.js lists them. */
const int LAMP_CAP = 10;

vec3 litAt(vec3 view, vec2 ground, float look) {
  vec3 lit = vec3(look);
  if (uZoneFrame.z > 0.0) {
    vec2 zoneUv = (ground - uZoneFrame.xy) * uZoneFrame.zw;
    if (zoneUv.x >= 0.0 && zoneUv.y >= 0.0 && zoneUv.x <= 1.0 && zoneUv.y <= 1.0) {
      // What the floor does in its output colours (the ratio multiplies, a brighter zone adds), worked in them here and brought back.
      vec3 shown = pow(lit * texture2D(uZoneMul, zoneUv).rgb, vec3(1.0 / 2.2)) + pow(texture2D(uZoneAdd, zoneUv).rgb, vec3(1.0 / 2.2));
      lit = pow(shown, vec3(2.2));
    }
  }
  vec3 lamps = vec3(0.0);
  IncidentLight incident;
#if NUM_POINT_LIGHTS > 0
  for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
    if (i >= LAMP_CAP) break;
    getPointLightInfo(pointLights[i], view, incident);
    lamps += incident.color;
  }
#endif
#if NUM_SPOT_LIGHTS > 0
  for (int i = 0; i < NUM_SPOT_LIGHTS; i++) {
    if (i >= LAMP_CAP) break;
    getSpotLightInfo(spotLights[i], view, incident);
    lamps += incident.color;
  }
#endif
  return min(lit + lamps * (RECIPROCAL_PI * 0.8), vec3(1.6));
}
`;

const PARTICLE_VERTEX = `
#ifdef LIT
${LIGHT_HEAD}
#endif
attribute vec4 aSeed;
uniform vec2 uCenter;
uniform vec2 uBox;
uniform vec3 uPhase;
uniform vec3 uVel;
uniform float uStreak;
uniform float uTime;
uniform float uCell;
uniform vec4 uMap;
uniform vec2 uView;
uniform float uFocus;
uniform float uSize;
uniform float uDepth;
uniform vec4 uLevels;
uniform float uLevelCount;
uniform float uRingBase;
uniform float uWidth;
uniform sampler2D uSeen;
uniform vec3 uSeenInfo;
uniform float uSeenOn;
varying vec2 vUv;
varying float vAlpha;
varying float vAge;
varying float vSeed;
varying vec3 vLit;
// The particle's place on the map, for the GM's grey (the sheets' vWorld).
varying vec2 vWorld;
uniform float uLook;

void main() {
  float r1 = fract(aSeed.w * 37.17);
  float r2 = fract(aSeed.w * 91.73 + 0.31);
  float r3 = fract(aSeed.w * 13.59 + 0.77);
  float pace = mix(0.7, 1.3, r1);
  // Over a level that has an opening to a level below, what falls goes on down through it: the box reaches uDepth below the floor (what the floor stands on hides it by the depth test).
  float column = uBox.y + uDepth;
  vec3 q = vec3(aSeed.x * uBox.x, aSeed.y * column, aSeed.z * uBox.x) + uPhase * pace;
#ifdef SNOW
  q.xz += vec2(sin(uTime * (0.9 + r2 * 1.3) + aSeed.w * 60.0), cos(uTime * (0.7 + r3 * 1.1) + aSeed.w * 40.0)) * uCell * 0.3 * (0.4 + r3);
#endif
#ifdef EMBERS
  q.xz += vec2(sin(uTime * (0.6 + r2) + aSeed.w * 50.0), cos(uTime * (0.5 + r3 * 1.3) + aSeed.w * 30.0)) * uCell * 0.55 * (0.3 + r3);
#endif
  vec2 rel = mod(q.xz - uCenter + 0.5 * uBox.x, uBox.x) - 0.5 * uBox.x;
  vec3 p = vec3(uCenter.x + rel.x, mod(q.y, column) - uDepth, uCenter.y + rel.y);
  float edge = max(abs(rel.x), abs(rel.y)) / (0.5 * uBox.x);
  float h = (p.y + uDepth) / column;
  float fade = 1.0 - smoothstep(0.7, 1.0, edge);
#ifdef SPLASH
  // The first uRingBase rings are on the shown floor; the ones after them are the levels below's own, over an opening (what the floors between hide by the depth test), taking the levels in turn.
  float ringFloor = 0.0;
  if (uLevelCount > 0.5 && float(gl_InstanceID) >= uRingBase) {
    ringFloor = -uLevels[(gl_InstanceID - int(uRingBase)) % int(uLevelCount)];
  }
  p.y = ringFloor + uCell * 0.06;
#endif
#if defined(SNOW)
  fade *= smoothstep(0.0, 0.025, h) * (1.0 - smoothstep(0.88, 1.0, h));
#elif defined(EMBERS)
  fade *= smoothstep(0.0, 0.03, h) * (1.0 - smoothstep(0.5, 1.0, h));
#elif defined(SAND)
  fade *= smoothstep(0.0, 0.04, h) * (1.0 - smoothstep(0.85, 1.0, h));
#elif defined(RAIN)
  fade *= 1.0 - smoothstep(0.9, 1.0, h);
#endif
  // Only over the map, softly at its edge.
  fade *= smoothstep(0.0, uCell * 1.5, min(min(p.x - uMap.x, uMap.z - p.x), min(p.z - uMap.y, uMap.w - p.z)));
  // Only over ground the players see.
  if (uSeenOn > 0.5) {
    vec2 at = vec2(p.x / (uSeenInfo.x * uSeenInfo.z), p.z / (uSeenInfo.y * uSeenInfo.z));
    fade *= texture2D(uSeen, at).r;
  }
  vWorld = p.xz;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
#ifdef LIT
  vLit = litAt(mv.xyz, p.xz, uLook);
#else
  vLit = vec3(1.0);
#endif
  float depth = -mv.z;
  // Not right in front of the eye.
  fade *= smoothstep(0.1 * uFocus, 0.28 * uFocus, depth);
  float pxWorld = 2.0 * depth / (projectionMatrix[1][1] * uView.y);
  vAge = h;
  vSeed = aSeed.w;
#ifdef SPLASH
  float life = fract(uTime * (0.5 + r1 * 0.9) + aSeed.w * 7.0);
  float radius = uCell * (0.035 + 0.11 * life) * (0.6 + 0.8 * r2);
  vec3 corner = vec3(p.x + position.x * radius, p.y, p.z + position.y * radius);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(corner, 1.0);
  vUv = position.xy;
  vAge = life;
  vAlpha = fade * (1.0 - life) * smoothstep(0.0, 0.08, life);
#elif defined(STREAK)
  float span = uStreak * (0.75 + 0.5 * r2);
  vec4 mvTail = modelViewMatrix * vec4(p - uVel * span, 1.0);
  vec4 c0 = projectionMatrix * mv;
  vec4 c1 = projectionMatrix * mvTail;
  if (c0.w < 0.05 || c1.w < 0.05) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vAlpha = 0.0; vUv = vec2(0.0); return; }
  vec2 dirPx = (c0.xy / c0.w - c1.xy / c1.w) * uView * 0.5;
  float len = length(dirPx);
  vec2 dir = len > 1e-3 ? dirPx / len : vec2(0.0, 1.0);
  vec2 perp = vec2(-dir.y, dir.x);
  float w = uWidth * (0.7 + 0.7 * r3) * clamp(pow(uFocus / depth, 0.45), 0.6, 1.8);
  vec4 base = position.x > 0.0 ? c0 : c1;
  vec2 shift = (perp * position.y * w + dir * position.x * w) / (0.5 * uView);
  gl_Position = base;
  gl_Position.xy += shift * base.w;
  vUv = vec2(position.x * 0.5 + 0.5, position.y);
  // A streak shorter than it is wide is a dot: as bright as the energy it has.
  vAlpha = fade * clamp(len / (w * 2.0), 0.3, 1.0);
#else
  float radius = uSize * uBox.x * (0.5 + 1.5 * r2 * r2);
  float least = 0.8 * pxWorld;
  float shown = max(radius, least);
  shown = min(shown, 12.0 * pxWorld);
  vAlpha = fade * min(1.0, (radius * radius) / (shown * shown) * 1.6 + 0.25);
  mv.xy += position.xy * shown;
  gl_Position = projectionMatrix * mv;
  vUv = position.xy;
#endif
}
`;

const PARTICLE_FRAGMENT = `
uniform vec3 uTint;
uniform float uOpacity;
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
varying float vAge;
varying float vSeed;
varying vec3 vLit;
varying vec2 vWorld;

void main() {
  if (vAlpha <= 0.002) discard;
#if defined(SPLASH)
  float d = length(vUv);
  float ring = 1.0 - smoothstep(0.0, 0.22, abs(d - 0.72));
  float a = ring * vAlpha * uOpacity * 0.7 * step(d, 1.0);
  vec3 colour = uTint;
#elif defined(EMBERS)
  float across = abs(vUv.y);
  float along = vUv.x;
  float body = (1.0 - smoothstep(0.35, 1.0, across)) * smoothstep(0.0, 0.7, along);
  float head = exp(-3.0 * (across * across + (1.0 - along) * (1.0 - along) * 1.5));
  float flare = 0.62 + 0.38 * sin(uTime * (4.0 + 5.0 * fract(vSeed * 7.0)) + vSeed * 90.0);
  float heat = 1.0 - smoothstep(0.0, 0.5, vAge);
  vec3 hot = mix(vec3(1.0, 0.33, 0.04), vec3(1.0, 0.76, 0.34), heat * 0.75);
  vec3 colour = mix(hot, vec3(0.55, 0.06, 0.01), smoothstep(0.25, 0.5, vAge));
  float a = (body * 0.8 + head * 0.7) * flare * vAlpha * uOpacity;
  colour *= 1.2;
#elif defined(STREAK)
  float across = abs(vUv.y);
  float along = vUv.x;
  float a = (1.0 - across * across) * mix(0.15, 1.0, smoothstep(0.0, 1.0, along)) * vAlpha * uOpacity;
  vec3 colour = uTint;
#else
  float d = length(vUv);
  float soft = mix(0.35, 0.85, fract(vSeed * 5.0));
  float a = (1.0 - smoothstep(1.0 - soft, 1.0, d)) * vAlpha * uOpacity;
  vec3 colour = uTint;
#endif
  if (a <= 0.002) discard;
  gl_FragColor = vec4(colour * vLit, a);
#include <colorspace_fragment>
}
`;

const SHEET_VERTEX = `
varying vec2 vWorld;
varying vec3 vView;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xz;
  vView = (viewMatrix * world).xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const SHEET_FRAGMENT = `
#ifdef LIT
${LIGHT_HEAD}
#endif
varying vec3 vView;
uniform sampler2D uNoise;
uniform sampler2D uSeen;
uniform vec3 uSeenInfo;
uniform float uSeenOn;
uniform vec2 uDrift;
uniform vec2 uOffset;
uniform float uCell;
uniform float uDensity;
uniform float uLook;
uniform float uStrength;
uniform vec3 uTint;
uniform vec3 uTint2;
uniform vec2 uGust;
uniform vec2 uWind;
uniform float uHigh;
varying vec2 vWorld;

void main() {
  vec2 w = vWorld - uDrift;
#if defined(VEIL)
  // Atlas's veil over the ground under snow (pale) and rain (grey, dark): its strength swells and thins in gusts that sweep with the wind.
  float g = 0.6 * texture2D(uNoise, w / (uCell * 30.0) + uOffset).r + 0.4 * texture2D(uNoise, (w - uDrift * 0.5) / (uCell * 13.0) + uOffset * 1.7).g;
  float a = uStrength * mix(uGust.x, uGust.y, smoothstep(0.3, 0.7, g));
#ifdef LIT
  vec3 colour = uTint * litAt(vView, vWorld, uLook);
#else
  vec3 colour = uTint;
#endif
#elif defined(WISPS)
  // High wisps of cloud, drawn out along the wind: thin streaks on a layer high over the map, faded where they come close to the eye.
  vec2 along = uWind;
  vec2 across = vec2(-uWind.y, uWind.x);
  vec2 u = vec2(dot(w, along), dot(w, across));
  float n = 0.6 * texture2D(uNoise, vec2(u.x / (uCell * 70.0), u.y / (uCell * 15.0)) + uOffset).r
          + 0.4 * texture2D(uNoise, vec2(u.x / (uCell * 34.0), u.y / (uCell * 8.0)) + uOffset * 1.7).g;
  float wisp = smoothstep(mix(0.5, 0.38, uDensity), 0.7, n);
  float apart = smoothstep(0.1 * uHigh, 0.4 * uHigh, length(vView));
  float a = uStrength * wisp * apart;
  vec3 colour = uTint * min(uLook + 0.2, 1.0);
#elif defined(CLOUDS)
  float n = 0.55 * texture2D(uNoise, w / (uCell * 44.0) + uOffset).r
          + 0.3 * texture2D(uNoise, (w - uDrift * 0.35) / (uCell * 19.0) + uOffset * 1.7).g
          + 0.15 * texture2D(uNoise, (w - uDrift * 0.6) / (uCell * 8.0) + uOffset * 2.9).b;
  float cover = mix(0.62, 0.42, uDensity);
  float shade = smoothstep(cover - 0.09, cover + 0.13, n);
  float a = uStrength * shade * uLook;
  vec3 colour = uTint;
#else
  float n = 0.55 * texture2D(uNoise, w / (uCell * 15.0) + uOffset).r
          + 0.45 * texture2D(uNoise, (w - uDrift * 0.4) / (uCell * 33.0) + uOffset * 1.6).g;
  float bank = smoothstep(mix(0.58, 0.36, uDensity), 0.78, n);
  float a = uStrength * bank;
  vec3 colour = mix(uTint, uTint2, smoothstep(0.45, 0.8, n)) * litAt(vView, vWorld, uLook);
#endif
  if (uSeenOn > 0.5) a *= texture2D(uSeen, vec2(vWorld.x / (uSeenInfo.x * uSeenInfo.z), vWorld.y / (uSeenInfo.y * uSeenInfo.z))).r;
  if (a <= 0.002) discard;
  gl_FragColor = vec4(colour, a);
#include <colorspace_fragment>
}
`;

const toLinear = (rgb: readonly [number, number, number]): THREE.Color => new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace);

/** The quad every particle is: a pair of triangles on the corners (-1,-1) to (1,1). */
function quad(): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

/** How the particles of each kind are drawn: the sprite, the blending, how big and wide. */
interface Style {
  defines: Record<string, string>;
  additive: boolean;
  /** Radius as a share of the box's side (round particles). */
  size: number;
  /** Width in screen pixels (streaks). */
  width: number;
  opacity: number;
  /** The box's height, in squares at most (0: the box's own). */
  tall: number;
}

const STYLES: Readonly<Record<ParticleKind, Style>> = {
  snow: { defines: { SNOW: '' }, additive: false, size: 0.0012, width: 0, opacity: 0.95, tall: 0 },
  rain: { defines: { RAIN: '', STREAK: '' }, additive: false, size: 0, width: 1.0, opacity: 0.5, tall: 0 },
  embers: { defines: { EMBERS: '', STREAK: '', ADD: '' }, additive: true, size: 0, width: 2.6, opacity: 1, tall: 12 },
  sand: { defines: { SAND: '', STREAK: '' }, additive: false, size: 0, width: 1.2, opacity: 0.4, tall: 9 },
};

interface Sheet {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  /** Squares above the floor. */
  lift: number;
  /** How fast this sheet drifts against the first. */
  pace: number;
  strength: number;
}

interface Drawn {
  kind: WeatherKind;
  /** The most particles this kind has (at its quality). */
  capacity: number;
  particles: THREE.Mesh | null;
  splashes: THREE.Mesh | null;
  /** The rings on the shown floor now, and the most rings the buffer holds with the levels below's. */
  splashBase: number;
  splashCapacity: number;
  sheets: Sheet[];
  /** Copies of the low sheets (mist, sand) lying on the levels below, seen through an opening: they share the sheets' geometry and material. */
  lower: THREE.Mesh[];
  /** The grey veil over the floor under snow and rain. */
  veil: Sheet | null;
  /** High wisps of cloud over the map (clouds only). */
  wisps: Sheet | null;
  noise: THREE.DataTexture | null;
}

/** The sheets of a kind that is drawn as sheets: their heights above the floor (squares), strength (alpha) and drift pace against the first. */
const SHEETS: Readonly<Record<'clouds' | 'mist' | 'sand', ReadonlyArray<{ lift: number; strength: number; pace: number }>>> = {
  clouds: [{ lift: 0.06, strength: 0.42, pace: 1 }],
  mist: [{ lift: 0.1, strength: 0.34, pace: 1 }, { lift: 0.4, strength: 0.28, pace: 0.8 }, { lift: 0.8, strength: 0.22, pace: 1.2 }, { lift: 1.35, strength: 0.16, pace: 0.65 }],
  sand: [{ lift: 0.25, strength: 0.3, pace: 1 }, { lift: 0.9, strength: 0.24, pace: 1.3 }, { lift: 2, strength: 0.18, pace: 0.8 }],
};

/** Atlas's veil: its colour (sRGB), how strongly it lies at density 0 and 1, and how far gusts swing it (`snowGlsl.ts`, `rainGlsl.ts`). */
const VEILS: Readonly<Record<'snow' | 'rain', { tint: readonly [number, number, number]; base: number; swell: number; gust: readonly [number, number] }>> = {
  snow: { tint: [0.9, 0.93, 0.98], base: 0.03, swell: 0.2, gust: [0.6, 1.3] },
  rain: { tint: [0.03, 0.045, 0.07], base: 0.06, swell: 0.1, gust: [0.8, 1.15] },
};

/** The height above the floor (squares) from which a surface takes the clouds' shadows itself: below it the sheet over the floor is what shadows it. */
const CLOUD_FLOOR = 0.12;

/** How high the wisps of cloud float over the map, as a share of its long side, and how thick they are at the most. */
const WISP_HEIGHT = 0.4;
const WISP_STRENGTH = 0.38;

export class BoardWeather {
  readonly object3d = new THREE.Group();
  private weather: SceneWeather | null = null;
  private area: WeatherArea = { width: 0, height: 0, cell: 0 };
  private preset: Pick<QualityPreset, 'maxPixelRatio' | 'textureSide' | 'bare'> = { maxPixelRatio: 1.5 };
  private light = 1;
  private drawn: Drawn | null = null;
  private seen: { sight: SeenCells | null; pov: SeenCells | null } = { sight: null, pov: null };
  private textures = new Map<SeenCells, THREE.DataTexture>();
  private which: SeenWhich = null;
  private time = 0;
  private readonly phase = new THREE.Vector3();
  private readonly drift = new THREE.Vector2();
  private readonly eye = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly view = new THREE.Vector2();
  /** The one-texel textures a sampler is bound to when the viewer sees all ('open') or nothing ('shut'): made when needed, freed with the weather. */
  private stands: { open: THREE.DataTexture | null; shut: THREE.DataTexture | null } = { open: null, shut: null };
  private lastFocus: Focus = { x: 0, z: 0, distance: 1 };
  private lastBox = { width: 1, height: 1 };
  /** The picture of Atlas's light zones the floor reads (`zoneLight.ts`), shared by reference; null: none held (no zone). */
  private zones: ZoneUniforms | null = null;
  /** How far below the floor the levels below that an opening shows lie (world units, nearest first): what falls and what lies over the floor goes down to them. */
  private depths: number[] = [];
  /** The renderers that draw this board (its own and the players' window's): the clouds' shadows on the tops of things are put on their materials while clouds are drawn. */
  private readonly renderers = new Set<THREE.WebGLRenderer>();
  /** What the cloud shadow chunk of `zoneHook.ts` reads: the shadow sheet's own pattern (`drift` is shared, the first sheet drifting at pace 1). */
  readonly cloudUniforms: CloudUniforms = {
    uCloudNoise: { value: null },
    uCloudDrift: { value: this.drift },
    uCloudOffset: { value: new THREE.Vector2(0, 0) },
    uCloudInfo: { value: new THREE.Vector4(1, 0.5, 0.42, 0) },
  };

  constructor() {
    this.object3d.name = 'weather';
    this.object3d.visible = false;
  }

  /** The zone picture the lit weather reads, the same the floor reads (set once by the board, before any weather is made). */
  setZones(zones: ZoneUniforms): void {
    this.zones = zones;
  }

  /** A renderer that draws this board's scene: while clouds are drawn their shadows fall on the tops of things in it too. */
  attachRenderer(renderer: THREE.WebGLRenderer): void {
    this.renderers.add(renderer);
    attachCloudRenderer(renderer, this.cloudUniforms);
    setCloudLit(renderer, this.drawn?.kind === 'clouds');
  }

  detachRenderer(renderer: THREE.WebGLRenderer): void {
    this.renderers.delete(renderer);
    detachCloudRenderer(renderer);
  }

  /** The cloud shadow chunk is on the materials while clouds are drawn, and off (the shaders as they were) otherwise. */
  private syncClouds(): void {
    const on = this.drawn?.kind === 'clouds';
    for (const renderer of this.renderers) setCloudLit(renderer, on);
  }

  /**
   * The levels below the one shown, that an opening of its floor shows (`depths`, world units below the floor). The snow and rain fall on down
   * to the deepest, through the opening (the shown floor and each floor between hide them everywhere else, by the depth test). The veil and the
   * clouds' shadows are sheets that cover the whole map just over the floor, so they already lie over an opening, over the level below it. The
   * rain's splash rings land on the levels below too, and mist and sand's low sheets are copied down to each (the nearest three). Nothing is made
   * while there is none.
   */
  setLower(depths: readonly number[]): void {
    const next = [...new Set(depths.filter((depth) => Number.isFinite(depth) && depth > 0).map((depth) => Math.round(depth * 100) / 100))].sort((a, b) => a - b);
    if (next.length === this.depths.length && next.every((depth, index) => depth === this.depths[index])) return;
    this.depths = next;
    this.syncLower();
  }

  /** Sets how many rings are drawn: the shown floor's own, and the levels below's on top while an opening shows any. */
  private sizeSplashes(): void {
    const drawn = this.drawn;
    if (!drawn?.splashes) return;
    const material = drawn.splashes.material as THREE.ShaderMaterial;
    const count = material.uniforms.uLevelCount!.value as number;
    material.uniforms.uRingBase!.value = drawn.splashBase;
    (drawn.splashes.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.min(drawn.splashBase + splashExtra(drawn.splashBase, count), drawn.splashCapacity);
    material.uniformsNeedUpdate = true;
  }

  private syncLower(): void {
    const drawn = this.drawn;
    if (!drawn) return;
    const deepest = drawn.kind === 'snow' || drawn.kind === 'rain' ? (this.depths[this.depths.length - 1] ?? 0) : 0;
    const particles = drawn.particles?.material as THREE.ShaderMaterial | undefined;
    if (particles) { particles.uniforms.uDepth!.value = deepest; particles.uniformsNeedUpdate = true; }
    // The rain's splash rings land on the levels below too.
    const splashes = drawn.splashes?.material as THREE.ShaderMaterial | undefined;
    if (splashes) {
      const { levels, count } = lowerLevels(this.depths);
      (splashes.uniforms.uLevels!.value as THREE.Vector4).set(levels[0], levels[1], levels[2], levels[3]);
      splashes.uniforms.uLevelCount!.value = count;
      splashes.uniformsNeedUpdate = true;
      this.sizeSplashes();
    }
    // Mist and sand's low sheets lie on each level below as well, where an opening shows it; none are made while there is none.
    for (const copy of drawn.lower) this.object3d.remove(copy);
    drawn.lower = [];
    if (drawn.kind === 'mist' || drawn.kind === 'sand') {
      const { levels, count } = lowerLevels(this.depths);
      for (let level = 0; level < count; level++) {
        for (const sheet of drawn.sheets) {
          if (sheet.lift >= LOW_SHEET) continue;
          const copy = new THREE.Mesh(sheet.mesh.geometry, sheet.material);
          copy.position.set(sheet.mesh.position.x, sheet.mesh.position.y - levels[level]!, sheet.mesh.position.z);
          copy.renderOrder = sheet.mesh.renderOrder;
          copy.frustumCulled = false;
          copy.castShadow = false;
          copy.receiveShadow = false;
          this.object3d.add(copy);
          drawn.lower.push(copy);
        }
      }
    }
  }

  /** Whether any weather is drawn: while it is not, nothing here is made and no frame has to ask. */
  get active(): boolean {
    return this.drawn !== null;
  }

  /** What is drawn now, for tests. */
  info(): { kind: WeatherKind | null; particles: number; capacity: number; splashes: number; splashBase: number; sheets: number; lowerSheets: number; splashLevels: number; depth: number; veil: boolean; wisps: boolean; seenOn: boolean; focus: Focus; box: { width: number; height: number }; velocity: { x: number; y: number; z: number } | null; streak: number; streaked: boolean; phase: { x: number; y: number; z: number }; look: number; drift: { x: number; y: number }; meshes: number; textures: number } {
    const drawn = this.drawn;
    const material = drawn?.particles?.material as THREE.ShaderMaterial | undefined;
    const geometry = drawn?.particles?.geometry as THREE.InstancedBufferGeometry | undefined;
    const vel = material?.uniforms.uVel?.value as THREE.Vector3 | undefined;
    return {
      kind: drawn?.kind ?? null,
      particles: geometry?.instanceCount ?? 0,
      capacity: drawn?.capacity ?? 0,
      splashes: (drawn?.splashes?.geometry as THREE.InstancedBufferGeometry | undefined)?.instanceCount ?? 0,
      splashBase: drawn?.splashBase ?? 0,
      sheets: drawn?.sheets.length ?? 0,
      lowerSheets: drawn?.lower.length ?? 0,
      splashLevels: (drawn?.splashes?.material as THREE.ShaderMaterial | undefined)?.uniforms.uLevelCount?.value ?? 0,
      depth: this.depths[this.depths.length - 1] ?? 0,
      veil: drawn?.veil !== null && drawn?.veil !== undefined,
      wisps: drawn?.wisps !== null && drawn?.wisps !== undefined,
      seenOn: this.which !== null,
      focus: { ...this.lastFocus },
      box: { ...this.lastBox },
      velocity: vel ? { x: vel.x, y: vel.y, z: vel.z } : null,
      streak: (material?.uniforms.uStreak?.value as number | undefined) ?? 0,
      streaked: material?.defines?.STREAK !== undefined,
      phase: { x: this.phase.x, y: this.phase.y, z: this.phase.z },
      look: this.light,
      drift: { x: this.drift.x, y: this.drift.y },
      meshes: this.object3d.children.length,
      textures: this.textures.size,
    };
  }

  /**
   * The weather as the map has it (none: null), over `area`, at this quality; `light` is how bright the scene is (`weatherLight`).
   * A change of kind or quality makes the meshes again; a change of wind or density only sets uniforms.
   */
  set(weather: SceneWeather | null, area: WeatherArea, preset: Pick<QualityPreset, 'maxPixelRatio' | 'textureSide' | 'bare'>, light: number): void {
    const wanted = weather !== null && weather.density > 0 && area.cell > 0 && area.width > 0 && area.height > 0;
    this.weather = wanted ? weather : null;
    this.area = area;
    this.preset = preset;
    this.light = light;
    if (!this.weather) {
      this.clear();
      this.syncClouds();
      return;
    }
    const capacity = isParticleKind(this.weather.kind) ? particleCount(this.weather.kind, 1, preset) : 0;
    if (!this.drawn || this.drawn.kind !== this.weather.kind || this.drawn.capacity !== capacity || this.areaKey !== this.keyOf(area)) this.build(this.weather.kind, capacity);
    this.areaKey = this.keyOf(area);
    this.apply();
    this.syncClouds();
  }

  private areaKey = '';
  private keyOf(area: WeatherArea): string {
    return `${area.width}x${area.height}@${area.cell}`;
  }

  /** The cells the players see (and a token's point of view), as the veil has them; null for none. Kept, not drawn from, until a viewer looks through them. */
  setSeen(seen: { sight: SeenCells | null; pov: SeenCells | null }): void {
    this.seen = seen;
    for (const [cells, texture] of this.textures) {
      if (cells !== seen.sight && cells !== seen.pov) { texture.dispose(); this.textures.delete(cells); }
    }
    if (this.drawn) this.show(this.which);
  }

  /** Draws for a viewer who sees only the cells of `which` (null: all of the map, as the GM sees it). */
  show(which: SeenWhich): void {
    const drawn = this.drawn;
    this.which = which;
    if (!drawn) return;
    const cells = which === null ? null : this.seen[which];
    const texture = cells ? this.textureOf(cells) : null;
    // A viewer who sees through a mask that is not known yet sees nothing of the weather.
    const on = which !== null;
    for (const material of this.materials()) {
      const uniforms = material.uniforms;
      uniforms.uSeenOn!.value = on ? 1 : 0;
      uniforms.uSeen!.value = texture ?? this.stand(on ? 'shut' : 'open');
      uniforms.uSeenInfo!.value.set(cells?.cols ?? 1, cells?.rows ?? 1, cells?.size ?? 1);
      material.uniformsNeedUpdate = true;
    }
  }

  private stand(which: 'open' | 'shut'): THREE.DataTexture {
    let texture = this.stands[which];
    if (!texture) {
      texture = new THREE.DataTexture(new Uint8Array(which === 'open' ? [255, 255, 255, 255] : [0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
      texture.needsUpdate = true;
      this.stands[which] = texture;
    }
    return texture;
  }

  private textureOf(cells: SeenCells): THREE.DataTexture {
    let texture = this.textures.get(cells);
    if (!texture) {
      const bytes = new Uint8Array(cells.shown.length);
      for (let i = 0; i < bytes.length; i++) bytes[i] = cells.shown[i] ? 255 : 0;
      texture = new THREE.DataTexture(bytes, cells.cols, cells.rows, THREE.RedFormat, THREE.UnsignedByteType);
      texture.magFilter = THREE.NearestFilter;
      texture.minFilter = THREE.NearestFilter;
      texture.unpackAlignment = 1;
      texture.needsUpdate = true;
      this.textures.set(cells, texture);
    }
    return texture;
  }

  /** Moves the weather on by `dt` seconds. Returns whether it is moving (the board keeps drawing). */
  step(dt: number): boolean {
    const drawn = this.drawn;
    const weather = this.weather;
    if (!drawn || !weather) return false;
    this.time = (this.time + dt) % 3600;
    const cell = this.area.cell;
    if (isParticleKind(drawn.kind)) {
      const velocity = particleVelocity(drawn.kind, weather);
      this.phase.x = (this.phase.x + velocity.x * cell * dt) % 1e6;
      this.phase.y = (this.phase.y + velocity.y * cell * dt) % 1e6;
      this.phase.z = (this.phase.z + velocity.z * cell * dt) % 1e6;
    }
    const sheets = drawn.kind === 'clouds' || drawn.kind === 'mist' || drawn.kind === 'sand' ? drawn.kind : drawn.veil ? 'mist' : null;
    if (sheets) {
      const wind = windOnFloor(weather.direction);
      const pace = sheetPace(sheets, weather.speed) * cell * dt;
      this.drift.x = (this.drift.x + wind.x * pace) % 1e7;
      this.drift.y = (this.drift.y + wind.z * pace) % 1e7;
    }
    for (const material of this.materials()) {
      const u = material.uniforms;
      u.uTime!.value = this.time;
      u.uPhase?.value.copy(this.phase);
      material.uniformsNeedUpdate = true;
    }
    for (const sheet of [...drawn.sheets, ...(drawn.veil ? [drawn.veil] : []), ...(drawn.wisps ? [drawn.wisps] : [])]) {
      sheet.material.uniforms.uDrift!.value.copy(this.drift).multiplyScalar(sheet.pace);
      sheet.material.uniformsNeedUpdate = true;
    }
    return true;
  }

  private materials(): THREE.ShaderMaterial[] {
    const drawn = this.drawn;
    if (!drawn) return [];
    const out: THREE.ShaderMaterial[] = [];
    if (drawn.particles) out.push(drawn.particles.material as THREE.ShaderMaterial);
    if (drawn.splashes) out.push(drawn.splashes.material as THREE.ShaderMaterial);
    for (const sheet of drawn.sheets) out.push(sheet.material);
    if (drawn.veil) out.push(drawn.veil.material);
    if (drawn.wisps) out.push(drawn.wisps.material);
    return out;
  }

  /** Sets what a change of wind, density or light changes. */
  private apply(): void {
    const drawn = this.drawn;
    const weather = this.weather;
    if (!drawn || !weather) return;
    const cell = this.area.cell;
    const kind = drawn.kind;
    const look = this.light;
    if (drawn.particles && isParticleKind(kind)) {
      const material = drawn.particles.material as THREE.ShaderMaterial;
      const velocity = particleVelocity(kind, weather);
      material.uniforms.uVel!.value.set(velocity.x * cell, velocity.y * cell, velocity.z * cell);
      material.uniforms.uStreak!.value = PARTICLES[kind].streak;
      material.uniforms.uLook!.value = kind === 'embers' ? 1 : look;
      const share = particleCount(kind, weather.density, this.preset);
      (drawn.particles.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.min(share, drawn.capacity);
      material.uniformsNeedUpdate = true;
      if (drawn.splashes) {
        const splash = drawn.splashes.material as THREE.ShaderMaterial;
        splash.uniforms.uLook!.value = look;
        drawn.splashBase = Math.round(Math.min(share, drawn.capacity) * 0.1);
        splash.uniformsNeedUpdate = true;
        this.sizeSplashes();
      }
    }
    for (const sheet of drawn.sheets) {
      const u = sheet.material.uniforms;
      u.uDensity!.value = weather.density;
      u.uLook!.value = look;
      u.uStrength!.value = kind === 'clouds' ? sheet.strength : sheet.strength * (kind === 'mist' ? 0.3 + 1.1 * weather.density : 0.2 + 1.3 * weather.density);
      sheet.material.uniformsNeedUpdate = true;
    }
    if (kind === 'clouds') {
      const sheet = drawn.sheets[0];
      this.cloudUniforms.uCloudNoise.value = drawn.noise;
      this.cloudUniforms.uCloudInfo.value.set(cell, weather.density, (sheet?.strength ?? 0.42) * look, CLOUD_FLOOR * cell);
    }
    if (drawn.veil && (kind === 'snow' || kind === 'rain')) {
      const look = VEILS[kind];
      const u = drawn.veil.material.uniforms;
      u.uStrength!.value = look.base + look.swell * (kind === 'snow' ? weather.density * weather.density : weather.density);
      u.uLook!.value = this.light;
      drawn.veil.material.uniformsNeedUpdate = true;
    }
    if (drawn.wisps) {
      const u = drawn.wisps.material.uniforms;
      u.uStrength!.value = WISP_STRENGTH * (0.35 + 0.65 * weather.density);
      u.uLook!.value = this.light;
      const wind = windOnFloor(weather.direction);
      u.uWind!.value.set(wind.x, wind.z);
      drawn.wisps.material.uniformsNeedUpdate = true;
    }
    this.show(this.which);
  }

  /** Makes the meshes of `kind`, `capacity` particles at most. */
  private build(kind: WeatherKind, capacity: number): void {
    this.clear();
    const cell = this.area.cell;
    const drawn: Drawn = { kind, capacity, particles: null, splashes: null, splashBase: 0, splashCapacity: 0, sheets: [], lower: [], veil: null, wisps: null, noise: null };
    this.drawn = drawn;
    this.phase.set(0, 0, 0);
    this.drift.set(0, 0);
    const common = (): Record<string, THREE.IUniform> => ({
      uSeen: { value: this.stand('open') },
      uSeenInfo: { value: new THREE.Vector3(1, 1, 1) },
      uSeenOn: { value: 0 },
      uCell: { value: cell },
      uLook: { value: 1 },
      uTime: { value: 0 },
      uZoneMul: this.zones?.uZoneMul ?? { value: this.stand('open') },
      uZoneAdd: this.zones?.uZoneAdd ?? { value: this.stand('shut') },
      uZoneFrame: this.zones?.uZoneFrame ?? { value: new THREE.Vector4(0, 0, 0, 0) },
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
    });
    if (isParticleKind(kind)) {
      const style = STYLES[kind];
      const tint = toLinear(TINTS[kind]);
      const make = (defines: Record<string, string>, seeds: Float32Array, count: number, extra: Record<string, THREE.IUniform>, blending: THREE.Blending, order: number): THREE.Mesh => {
        const geometry = quad();
        geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
        geometry.instanceCount = count;
        const material = new THREE.ShaderMaterial({
          defines: kind === 'embers' ? defines : { ...defines, LIT: '' },
          lights: kind !== 'embers',
          vertexShader: PARTICLE_VERTEX,
          fragmentShader: PARTICLE_FRAGMENT,
          uniforms: {
            ...common(),
            uCenter: { value: new THREE.Vector2() },
            uBox: { value: new THREE.Vector2(1, 1) },
            uPhase: { value: new THREE.Vector3() },
            uVel: { value: new THREE.Vector3() },
            uStreak: { value: 0 },
            uMap: { value: new THREE.Vector4(0, 0, this.area.width, this.area.height) },
            uView: { value: new THREE.Vector2(1, 1) },
            uFocus: { value: 1 },
            uSize: { value: style.size },
            uWidth: { value: style.width },
            uDepth: { value: 0 },
            uLevels: { value: new THREE.Vector4() },
            uLevelCount: { value: 0 },
            uRingBase: { value: 0 },
            uTint: { value: new THREE.Vector3(tint.r, tint.g, tint.b) },
            uOpacity: { value: style.opacity },
            ...extra,
          },
          transparent: true,
          depthTest: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.frustumCulled = false;
        mesh.renderOrder = order;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        material.userData.greyWorld = true;
        mesh.onBeforeRender = (renderer, _scene, camera) => this.beforeRender(renderer, camera, mesh, kind);
        this.object3d.add(mesh);
        return mesh;
      };
      drawn.particles = make(style.defines, particleSeeds(Math.max(capacity, 1), 3), capacity, {}, style.additive ? THREE.AdditiveBlending : THREE.NormalBlending, 6);
      if (kind === 'rain') {
        const count = Math.round(capacity * 0.1);
        drawn.splashCapacity = splashCapacity(count);
        drawn.splashes = make({ RAIN: '', SPLASH: '' }, particleSeeds(Math.max(drawn.splashCapacity, 1), 9), drawn.splashCapacity, {}, THREE.NormalBlending, 5);
      }
    }
    if (kind === 'clouds' || kind === 'mist' || kind === 'sand') {
      drawn.noise = new THREE.DataTexture(tileableNoise(128), 128, 128, THREE.RGBAFormat);
      drawn.noise.wrapS = THREE.RepeatWrapping;
      drawn.noise.wrapT = THREE.RepeatWrapping;
      drawn.noise.magFilter = THREE.LinearFilter;
      drawn.noise.minFilter = THREE.LinearFilter;
      drawn.noise.needsUpdate = true;
      const tint = toLinear(kind === 'sand' ? [0.66, 0.5, 0.3] : TINTS[kind]);
      const tint2 = toLinear(kind === 'sand' ? [0.86, 0.74, 0.54] : [0.95, 0.96, 0.97]);
      const list = SHEETS[kind];
      list.forEach((spec, index) => {
        const geometry = new THREE.PlaneGeometry(this.area.width, this.area.height).rotateX(-Math.PI / 2);
        const material = new THREE.ShaderMaterial({
          defines: kind === 'clouds' ? { CLOUDS: '' } : { LIT: '' },
          lights: kind !== 'clouds',
          vertexShader: SHEET_VERTEX,
          fragmentShader: SHEET_FRAGMENT,
          uniforms: {
            ...common(),
            uNoise: { value: drawn.noise },
            uDrift: { value: new THREE.Vector2() },
            uOffset: { value: new THREE.Vector2(0.37 * index, 0.61 * index) },
            uDensity: { value: 0.5 },
            uStrength: { value: spec.strength },
            uTint: { value: new THREE.Vector3(tint.r, tint.g, tint.b) },
            uTint2: { value: new THREE.Vector3(tint2.r, tint2.g, tint2.b) },
          },
          transparent: true,
          depthTest: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          polygonOffset: kind === 'clouds',
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(this.area.width / 2, spec.lift * cell, this.area.height / 2);
        mesh.renderOrder = 4 + index;
        mesh.frustumCulled = false;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        material.userData.greyWorld = true;
        this.object3d.add(mesh);
        drawn.sheets.push({ mesh, material, lift: spec.lift, pace: spec.pace, strength: spec.strength });
      });
      if (kind === 'clouds') {
      const high = Math.max(this.area.width, this.area.height) * WISP_HEIGHT;
      const tintW = toLinear([0.97, 0.98, 1]);
      const geometry = new THREE.PlaneGeometry(this.area.width, this.area.height).rotateX(-Math.PI / 2);
      const material = new THREE.ShaderMaterial({
        defines: { WISPS: '' },
        vertexShader: SHEET_VERTEX,
        fragmentShader: SHEET_FRAGMENT,
        uniforms: {
          ...common(),
          uNoise: { value: drawn.noise },
          uDrift: { value: new THREE.Vector2() },
          uOffset: { value: new THREE.Vector2(0.71, 0.33) },
          uDensity: { value: 0.5 },
          uStrength: { value: WISP_STRENGTH },
          uTint: { value: new THREE.Vector3(tintW.r, tintW.g, tintW.b) },
          uTint2: { value: new THREE.Vector3(tintW.r, tintW.g, tintW.b) },
          uWind: { value: new THREE.Vector2(0, 1) },
          uHigh: { value: high },
        },
        transparent: true,
        depthTest: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(this.area.width / 2, high, this.area.height / 2);
      mesh.renderOrder = 8;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      material.userData.greyWorld = true;
      this.object3d.add(mesh);
      drawn.wisps = { mesh, material, lift: high / cell, pace: 1.6, strength: WISP_STRENGTH };
      }
    }
    if (kind === 'snow' || kind === 'rain') {
      drawn.noise = new THREE.DataTexture(tileableNoise(128), 128, 128, THREE.RGBAFormat);
      drawn.noise.wrapS = THREE.RepeatWrapping;
      drawn.noise.wrapT = THREE.RepeatWrapping;
      drawn.noise.magFilter = THREE.LinearFilter;
      drawn.noise.minFilter = THREE.LinearFilter;
      drawn.noise.needsUpdate = true;
      const look = VEILS[kind];
      const tint = toLinear(look.tint);
      const geometry = new THREE.PlaneGeometry(this.area.width, this.area.height).rotateX(-Math.PI / 2);
      const material = new THREE.ShaderMaterial({
        defines: kind === 'snow' ? { VEIL: '', LIT: '' } : { VEIL: '' },
        lights: kind === 'snow',
        vertexShader: SHEET_VERTEX,
        fragmentShader: SHEET_FRAGMENT,
        uniforms: {
          ...common(),
          uNoise: { value: drawn.noise },
          uDrift: { value: new THREE.Vector2() },
          uOffset: { value: new THREE.Vector2(0.53, 0.19) },
          uDensity: { value: 0.5 },
          uStrength: { value: look.base },
          uTint: { value: new THREE.Vector3(tint.r, tint.g, tint.b) },
          uTint2: { value: new THREE.Vector3(tint.r, tint.g, tint.b) },
          uGust: { value: new THREE.Vector2(look.gust[0], look.gust[1]) },
        },
        transparent: true,
        depthTest: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(this.area.width / 2, 0.03 * cell, this.area.height / 2);
      mesh.renderOrder = 3;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      material.userData.greyWorld = true;
      this.object3d.add(mesh);
      drawn.veil = { mesh, material, lift: 0.03, pace: 1, strength: look.base };
    }
    this.object3d.visible = true;
    this.syncLower();
  }

  /** Before each draw of a particle mesh: the box round what this camera looks at (the GM's and the players' differ). */
  private beforeRender(renderer: THREE.WebGLRenderer, camera: THREE.Camera, mesh: THREE.Mesh, kind: ParticleKind): void {
    const cell = this.area.cell;
    camera.getWorldPosition(this.eye);
    camera.getWorldDirection(this.look);
    const reach = Math.max(this.area.width, this.area.height) * 0.6;
    const focus = focusOf(this.eye, this.look, reach);
    const box = weatherBox(focus.distance, cell);
    const tall = STYLES[kind].tall;
    const height = tall > 0 ? Math.min(box.height, tall * cell) : box.height;
    this.lastFocus = focus;
    this.lastBox = { width: box.width, height };
    const target = renderer.getRenderTarget();
    if (target) this.view.set(target.width, target.height);
    else renderer.getDrawingBufferSize(this.view);
    const uniforms = (mesh.material as THREE.ShaderMaterial).uniforms;
    uniforms.uCenter!.value.set(focus.x, focus.z);
    uniforms.uBox!.value.set(box.width, height);
    uniforms.uView!.value.copy(this.view);
    uniforms.uFocus!.value = Math.max(focus.distance, cell);
    (mesh.material as THREE.ShaderMaterial).uniformsNeedUpdate = true;
  }

  /** Takes every mesh away: nothing of the weather stays made. */
  private clear(): void {
    const drawn = this.drawn;
    this.drawn = null;
    this.object3d.visible = false;
    if (!drawn) return;
    for (const child of [...this.object3d.children]) {
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      this.object3d.remove(child);
    }
    drawn.noise?.dispose();
    this.stands.open?.dispose();
    this.stands.shut?.dispose();
    this.stands = { open: null, shut: null };
    for (const texture of this.textures.values()) texture.dispose();
    this.textures.clear();
  }

  dispose(): void {
    this.clear();
    for (const renderer of [...this.renderers]) this.detachRenderer(renderer);
    this.object3d.removeFromParent();
  }
}

/** How the weather is lit in a scene: see `weatherLight`. */
export { weatherLight, weatherBox };
export type { WeatherKind, SceneWeather };
