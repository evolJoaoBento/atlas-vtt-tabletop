/**
 * The scene's weather on the 3D board, what needs no GPU: Atlas's four numbers (`SceneWeather`, read with its own
 * `readSceneWeather`) turned into the board's world (map pixels, `x` along the map and `z` down it, `y` up) and into what
 * each kind draws. Atlas draws its weather as a flat screen overlay (`pixi/weather/`); the board draws it as particles
 * in a box that follows the camera, so what is here is the box, the winds, the budgets and the noise the shaders read.
 */
import type { SceneWeather, WeatherKind } from '../atlasPort/app/lighting/sceneWeather';
import type { FogArea } from './fog';
import type { QualityPreset } from './quality';

export type { SceneWeather, WeatherKind };

interface Vector2 { x: number; z: number }

/**
 * Where a wind of `direction` degrees blows to on the floor (Atlas: clockwise from up the map, the map's y down): 0 is up the
 * map (towards `-z`), 90 to the right. A unit vector.
 */
export function windOnFloor(direction: number): Vector2 {
  const angle = (direction * Math.PI) / 180;
  return { x: Math.sin(angle), z: -Math.cos(angle) };
}

/** Every kind weather has, as Atlas names them. */
export const KINDS: readonly WeatherKind[] = ['snow', 'rain', 'embers', 'sand', 'clouds', 'mist'];

/** The kinds drawn as particles (the others are sheets over the floor). */
export type ParticleKind = 'snow' | 'rain' | 'embers' | 'sand';

export function isParticleKind(kind: WeatherKind): kind is ParticleKind {
  return kind === 'snow' || kind === 'rain' || kind === 'embers' || kind === 'sand';
}

/**
 * How a kind of particle moves and how many of it there are at most (at full quality and density), speeds in grid squares a
 * second: `fall` is how fast it goes down (negative: up), `drift` and `gale` how fast the wind carries it sideways at no wind
 * and at the hardest. `streak` is the time a particle's streak spans (0 draws it round).
 */
export interface ParticleLook {
  count: number;
  fall: number;
  drift: number;
  gale: number;
  streak: number;
}

export const PARTICLES: Readonly<Record<ParticleKind, ParticleLook>> = {
  snow: { count: 9000, fall: 0.9, drift: 0.12, gale: 3.2, streak: 0 },
  rain: { count: 7000, fall: 15, drift: 0.4, gale: 9, streak: 1 / 38 },
  embers: { count: 2600, fall: -1.25, drift: 0.2, gale: 2.4, streak: 1 / 26 },
  sand: { count: 6500, fall: 0.35, drift: 4.5, gale: 21, streak: 1 / 22 },
};

/** The velocity of a particle kind in the world, squares a second (`x` and `z` along the floor, `y` up): the wind's push and the fall. */
export function particleVelocity(kind: ParticleKind, weather: Pick<SceneWeather, 'direction' | 'speed'>): { x: number; y: number; z: number } {
  const look = PARTICLES[kind];
  const wind = windOnFloor(weather.direction);
  const pace = look.drift + (look.gale - look.drift) * weather.speed;
  return { x: wind.x * pace, y: -look.fall, z: wind.z * pace };
}

/** How fast a sheet of mist, a bank of sand haze or a cloud's shadow drifts, squares a second, by wind speed 0 to 1. */
export function sheetPace(kind: 'clouds' | 'mist' | 'sand', speed: number): number {
  if (kind === 'clouds') return 0.2 + 3.2 * speed;
  if (kind === 'mist') return 0.1 + 1.4 * speed;
  return 3 + 14 * speed;
}

/** The share of a kind's particles drawn at a density: none at 0 (Atlas draws none), a sprinkle at the least, all at 1. */
export function densityShare(density: number): number {
  if (!(density > 0)) return 0;
  return Math.min(1, 0.06 + 0.94 * Math.min(1, density));
}

/**
 * How much of its particles the board draws at a quality: the preset's own, and fewer on the lean modes (a phone: `lean`
 * keeps the textures at 4096, `leanest` is `bare`). Never more than all.
 */
export function qualityShare(preset: Pick<QualityPreset, 'maxPixelRatio' | 'textureSide' | 'bare'>): number {
  const base = preset.maxPixelRatio >= 2 ? 1 : preset.maxPixelRatio >= 1.5 ? 0.7 : 0.4;
  return preset.bare ? base * 0.5 : preset.textureSide !== undefined ? base * 0.6 : base;
}

/** How many particles of `kind` are drawn at this weather and quality. */
export function particleCount(kind: ParticleKind, density: number, preset: Pick<QualityPreset, 'maxPixelRatio' | 'textureSide' | 'bare'>): number {
  return Math.round(PARTICLES[kind].count * qualityShare(preset) * densityShare(density));
}

/** The box of particles that follows the camera: its side (`width`, along the floor) and its height, world units. */
export interface WeatherBox {
  width: number;
  height: number;
}

/**
 * The box round what the camera looks at, from how far the camera is from it (`distance`) and the grid's square (`cell`): as
 * wide as about two and a half times that distance, so the particles in view stay as dense on the screen at every zoom, but
 * never smaller than a few squares nor larger than the map's reach.
 */
export function weatherBox(distance: number, cell: number): WeatherBox {
  const least = cell * 8;
  const wanted = Math.min(Math.max(distance * 2.5, least), cell * 110);
  // In steps (a tenth wider each), so a zoom does not move the particles about at every wheel click: the box changes size seldom.
  const step = Math.round(Math.log(wanted / least) / Math.log(BOX_STEP));
  const width = Math.min(least * BOX_STEP ** step, cell * 110);
  return { width, height: width * 0.75 };
}

/** How much wider each size of box is than the one before. */
export const BOX_STEP = 1.3;

/**
 * Where on the floor the camera looks (the point of the ground plane `y = 0` its axis hits) and how far that is: for a camera
 * at `eye` looking along the unit vector `look`. One that looks up, or at the horizon, takes the point `reach` away on the
 * floor under the way it looks.
 */
export function focusOf(eye: { x: number; y: number; z: number }, look: { x: number; y: number; z: number }, reach: number): { x: number; z: number; distance: number } {
  if (look.y < -0.05 && eye.y > 0) {
    const t = -eye.y / look.y;
    return { x: eye.x + look.x * t, z: eye.z + look.z * t, distance: Math.min(t, reach) };
  }
  const flat = Math.hypot(look.x, look.z) || 1;
  return { x: eye.x + (look.x / flat) * reach, z: eye.z + (look.z / flat) * reach, distance: reach };
}

/** A small deterministic random generator (mulberry32), so the particles of a weather are the same every time. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Seeds for `count` particles: four numbers each, from 0 to 1 (a place in the box and one more to vary the particle by).
 * Stratified in the box's floor so no two stand alike or in a knot.
 */
export function particleSeeds(count: number, seed = 7): Float32Array {
  const random = seeded(seed);
  const out = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    out[i * 4] = random();
    out[i * 4 + 1] = random();
    out[i * 4 + 2] = random();
    out[i * 4 + 3] = random();
  }
  return out;
}

/**
 * A tileable noise, `size` pixels square and four channels (`size` a power of two): each channel is several octaves of smooth
 * lattice noise whose lattice wraps, so the picture repeats without a seam. The shaders of clouds, mist and sand read it
 * instead of working noise out for every pixel.
 */
export function tileableNoise(size: number, seed = 11): Uint8Array {
  const random = seeded(seed);
  const out = new Uint8Array(size * size * 4);
  const smooth = (t: number): number => t * t * (3 - 2 * t);
  for (let channel = 0; channel < 4; channel++) {
    const octaves = [4, 8, 16, 32].map((period) => {
      const lattice = new Float32Array(period * period);
      for (let i = 0; i < lattice.length; i++) lattice[i] = random();
      return { period, lattice };
    });
    const weights = [0.5, 0.28, 0.14, 0.08];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let sum = 0;
        for (let o = 0; o < octaves.length; o++) {
          const { period, lattice } = octaves[o]!;
          const fx = (x / size) * period;
          const fy = (y / size) * period;
          const x0 = Math.floor(fx);
          const y0 = Math.floor(fy);
          const tx = smooth(fx - x0);
          const ty = smooth(fy - y0);
          const at = (cx: number, cy: number): number => lattice[(cy % period) * period + (cx % period)]!;
          const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
          const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
          sum += (top * (1 - ty) + bottom * ty) * weights[o]!;
        }
        out[(y * size + x) * 4 + channel] = Math.round(Math.min(1, Math.max(0, sum)) * 255);
      }
    }
  }
  return out;
}

/**
 * How bright the weather is in a scene: the light level of a lit scene (Atlas draws weather under its lighting, so snow in the
 * dark is dark) kept above a floor so it is still faintly seen, and 1 where the scene is not lit.
 */
export function weatherLight(lit: boolean, ambient: number): number {
  if (!lit) return 1;
  const level = Math.min(1, Math.max(0, Number.isFinite(ambient) ? ambient : 1));
  return 0.28 + 0.72 * level;
}

/** Where a streak's kind gets its tint, linear colours, for the shaders. */
export const TINTS: Readonly<Record<WeatherKind, readonly [number, number, number]>> = {
  snow: [0.95, 0.97, 1],
  rain: [0.78, 0.84, 0.93],
  embers: [1, 0.55, 0.12],
  sand: [0.93, 0.82, 0.62],
  clouds: [0, 0.01, 0.03],
  mist: [0.82, 0.85, 0.9],
};

/** The most cells a side of the seen mask has, so a very large map keeps a small texture. */
const MASK_SIDE = 320;

/**
 * The ground a Connect player is shown, from what covers it: `covers` are the areas of the GM's fog and of the lighting's darkness (each list
 * its own, so two lists that overlap never cancel). A cell is seen (1) where no area holds its centre, in the cells of half a grid square, or
 * larger on a very large map. Null where nothing covers the map: nothing is kept from the weather then.
 */
export function seenOutside(covers: ReadonlyArray<readonly FogArea[]>, width: number, height: number, cell: number): { cols: number; rows: number; size: number; shown: Uint8Array } | null {
  if (covers.every((areas) => areas.length === 0) || !(width > 0) || !(height > 0)) return null;
  const size = Math.max(cell / 2, Math.max(width, height) / MASK_SIDE, 1);
  const cols = Math.max(1, Math.ceil(width / size));
  const rows = Math.max(1, Math.ceil(height / size));
  const shown = new Uint8Array(cols * rows).fill(1);
  for (const areas of covers) {
    // Each list is one even-odd shape (outlines and their holes, islands in a hole being outlines of their own): its spans along each row.
    const edges: Array<{ ax: number; ay: number; bx: number; by: number }> = [];
    for (const area of areas) for (const ring of [area.outer, ...area.holes]) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!;
        const b = ring[(i + 1) % ring.length]!;
        if (a.y !== b.y) edges.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y });
      }
    }
    for (let row = 0; row < rows; row++) {
      const y = (row + 0.5) * size;
      const hits: number[] = [];
      for (const edge of edges) {
        if ((edge.ay > y) !== (edge.by > y)) hits.push(edge.ax + ((y - edge.ay) / (edge.by - edge.ay)) * (edge.bx - edge.ax));
      }
      hits.sort((p, q) => p - q);
      for (let k = 0; k + 1 < hits.length; k += 2) {
        const from = Math.max(0, Math.ceil(hits[k]! / size - 0.5));
        const to = Math.min(cols - 1, Math.ceil(hits[k + 1]! / size - 0.5) - 1);
        for (let col = from; col <= to; col++) shown[row * cols + col] = 0;
      }
    }
  }
  return { cols, rows, size, shown };
}

/** The most levels below the shown one the weather's rings and sheets are put on (the nearest). */
export const LOWER_MAX = 3;

/** The sheets of mist and sand that lie low enough (squares over the floor) to be copied down through an opening: the higher ones are haze in the air. */
export const LOW_SHEET = 1;

/** The depths (world units below the floor, nearest first) the weather also lies on, at most `LOWER_MAX`, as the shader reads them: four slots, the first `count` set. */
export function lowerLevels(depths: readonly number[]): { levels: [number, number, number, number]; count: number } {
  const used = depths.filter((depth) => Number.isFinite(depth) && depth > 0).sort((a, b) => a - b).slice(0, LOWER_MAX);
  const levels: [number, number, number, number] = [0, 0, 0, 0];
  used.forEach((depth, index) => { levels[index] = depth; });
  return { levels, count: used.length };
}

/** The rings each level below an opening gets, as a share of the shown floor's own (they come on top: the shown floor keeps all of its). */
export const LOWER_RING_SHARE = 0.5;

/** The most splash instances a buffer holds for `base` rings on the shown floor: those and the most the levels below add. */
export function splashCapacity(base: number): number {
  return base + Math.round(base * LOWER_RING_SHARE * LOWER_MAX);
}

/** How many rings the `count` levels below add to `base` on the shown floor (none while there is no level). */
export function splashExtra(base: number, count: number): number {
  return count > 0 ? Math.round(base * LOWER_RING_SHARE * Math.min(count, LOWER_MAX)) : 0;
}

/** How far below the shown floor splash ring `index` falls: the first `base` rings are on the shown floor, the ones after them go round the `count` levels below in turn (the shader does the same). */
export function splashFloor(index: number, base: number, levels: readonly number[], count: number): number {
  if (!(count > 0) || index < base) return 0;
  return levels[(index - base) % count] ?? 0;
}
