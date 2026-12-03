/**
 * How the light of Atlas's zones reaches everything the board lights (tokens, minis, walls, props, the ground): one chunk added to the end of
 * the fragment shader of every lit material, which reads the zone picture (`zoneMap.ts`) by where the pixel lies on the map and multiplies
 * and adds what the zones say (`zoneLight.ts` owns the picture and its uniforms).
 *
 * The chunk is added by a hook on `Material.prototype.onBeforeCompile` and `customProgramCacheKey`, so a material needs no care at its
 * making and one that sets its own hook (the ground's untiling, a downed token's grey, a wall's parallax and cutaway) is chained, not replaced:
 * the property stays what it was set to, and what three reads is that with the zone chunk after it. While no board has a zone the hook
 * changes nothing at all: no chunk, the key as it was, so no shader, texture or sample is paid for. When the first zone comes (or the last
 * goes) every material made so far is compiled again once (`needsUpdate`), the ones made after come with the right shader.
 *
 * The same hook carries the second chunk, Atlas's explored memory as the players see it (`exploredLayer.ts` owns its textures): where the
 * party has explored and no token sees now, the pixel is the map's grey at a few hundredths of its light (Atlas's composite: the luma of
 * the albedo times `MEMORY_SHOWN`, times the scene's explored colour), taken from `diffuseColor`, the material's own colour before light. Its
 * own flag (`memoryLit`) comes with the first coverage and goes with the last; the zone chunk and this one are added independently.
 */
import * as THREE from 'three';

/** The picture and the frame that places it on the map, shared by reference with every shader the chunk is added to. */
export interface ZoneUniforms {
  uZoneMul: { value: THREE.Texture };
  uZoneAdd: { value: THREE.Texture };
  uZoneWall: { value: THREE.Texture };
  /** The picture's corner (x, z) and one over its size, in map pixels. */
  uZoneFrame: { value: THREE.Vector4 };
}

type Before = (shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer) => void;
type Key = () => string;

/** What the explored memory chunk reads, shared by reference with every shader it is added to (`exploredLayer.ts` owns it). */
export interface MemoryUniforms {
  /** The coverage (one byte per texel, over the whole map) and what tokens see now (cells of the players' raster, over the map's corner). */
  uMemTex: { value: THREE.Texture | null };
  uMemLive: { value: THREE.Texture | null };
  /** The map's size in map pixels, and what scales a map point to the live picture's (its cells may reach past the map). */
  uMemMap: { value: THREE.Vector4 };
  /** 1 where this picture shows the memory (the players'), else 0: no recompile to switch it. */
  uMemOn: { value: number };
  /** The scene's explored colour, linear (white unless the scene says). */
  uMemTint: { value: THREE.Color };
}

/** The boards' renderers that show zone light, and the uniforms each reads. */
const shown = new Map<THREE.WebGLRenderer, ZoneUniforms>();
/** The renderers whose board has a zone now: while there is one, every lit material carries the chunk. */
const lit = new Set<THREE.WebGLRenderer>();
const known = new Set<WeakRef<THREE.Material>>();
/** The boards' renderers that can show the explored memory, the uniforms each reads, and those whose board holds some now. */
const memoryShown = new Map<THREE.WebGLRenderer, MemoryUniforms>();
const memoryLit = new Set<THREE.WebGLRenderer>();
const refs = new WeakMap<THREE.Material, WeakRef<THREE.Material>>();
const own = new WeakMap<THREE.Material, { before?: Before; key?: Key }>();
let installed = false;

const proto = THREE.Material.prototype as unknown as { onBeforeCompile: Before; customProgramCacheKey: Key };
const baseBefore = proto.onBeforeCompile;
const baseKey = proto.customProgramCacheKey;

/** Whether the zone chunk is on the materials now. */
export const zoneHookOn = (): boolean => lit.size > 0;
/** Whether the explored memory chunk is on the materials now. */
export const memoryHookOn = (): boolean => memoryLit.size > 0;
const anyOn = (): boolean => lit.size > 0 || memoryLit.size > 0;

/** How many materials the hook has seen compile (the harness: none while no zone has ever been lit). */
export function zoneHookSeen(): number {
  let n = 0;
  for (const ref of known) { if (ref.deref()) n++; else known.delete(ref); }
  return n;
}

/** A material the memory's look reaches: every lit one (whose `diffuseColor` is the albedo) and those that opt in (`memoryLit`: the grid). */
function memoryEligible(material: THREE.Material): boolean {
  const m = material as THREE.Material & { isMeshStandardMaterial?: boolean; isMeshLambertMaterial?: boolean; isMeshPhongMaterial?: boolean; isMeshToonMaterial?: boolean; isMeshBasicMaterial?: boolean; isLineBasicMaterial?: boolean };
  if (material.userData.memorySkip) return false;
  return !!(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isMeshToonMaterial || ((m.isMeshBasicMaterial || m.isLineBasicMaterial) && material.userData.memoryLit));
}

function eligible(material: THREE.Material): boolean {
  const m = material as THREE.Material & { isMeshStandardMaterial?: boolean; isMeshLambertMaterial?: boolean; isMeshPhongMaterial?: boolean; isMeshToonMaterial?: boolean };
  if (material.userData.zoneSkip) return false;
  return !!(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isMeshToonMaterial || material.userData.zoneLit);
}

const VERTEX_HEAD = 'varying vec2 vZoneAt;\n';
const VERTEX_SET = `
  { vec4 zoneP = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
    zoneP = instanceMatrix * zoneP;
#endif
    vZoneAt = (modelMatrix * zoneP).xz; }`;
const FRAGMENT_HEAD = `uniform sampler2D uZoneMul;
uniform sampler2D uZoneAdd;
uniform sampler2D uZoneWall;
uniform vec4 uZoneFrame;
varying vec2 vZoneAt;
`;
/**
 * What a see-through material (water, glass) keeps of its own: the ground seen through it was drawn into the transmission picture
 * already lit by the zones (or remembered), so only the part that is not transmitted takes the chunk.
 */
const THROUGH_MIX = (now: string, lit: string): string => `#ifdef USE_TRANSMISSION
      ${now} = mix(${lit}, ${now}, clamp(material.transmission, 0.0, 1.0));
#else
      ${now} = ${lit};
#endif`;
const fragmentSet = (wall: boolean): string => `
  { vec2 zoneUv = (vZoneAt - uZoneFrame.xy) * uZoneFrame.zw;
    if (zoneUv.x >= 0.0 && zoneUv.y >= 0.0 && zoneUv.x <= 1.0 && zoneUv.y <= 1.0) {
      vec3 zoneMul = texture2D(uZoneMul, zoneUv).rgb;
${wall ? '      zoneMul = min(zoneMul, texture2D(uZoneWall, zoneUv).rgb);\n' : ''}      vec3 zoneAdd = texture2D(uZoneAdd, zoneUv).rgb;
      vec3 zoneLit = gl_FragColor.rgb * linearToOutputTexel(vec4(zoneMul, 1.0)).rgb + linearToOutputTexel(vec4(zoneAdd, 1.0)).rgb;
${THROUGH_MIX('gl_FragColor.rgb', 'zoneLit')}
    } }`;

const MEMORY_HEAD = `uniform sampler2D uMemTex;
uniform sampler2D uMemLive;
uniform vec4 uMemMap;
uniform float uMemOn;
uniform vec3 uMemTint;
`;
/** Atlas's `MEMORY_SHOWN`: how much of the map's grey a remembered place keeps (`compositeUpscaleShader.ts`). */
const MEMORY_SHOWN = '0.07';
const memorySet = `
  if (uMemOn > 0.5) {
    vec2 memUv = vZoneAt / uMemMap.xy;
    if (memUv.x >= 0.0 && memUv.y >= 0.0 && memUv.x <= 1.0 && memUv.y <= 1.0) {
      float memExplored = texture2D(uMemTex, memUv).r;
      float memSeen = texture2D(uMemLive, memUv * uMemMap.zw).r;
      if (memExplored > 0.003) {
        float memGrey = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        vec3 memNow = gl_FragColor.rgb;
        vec3 memShown = linearToOutputTexel(vec4(vec3(memGrey * ${MEMORY_SHOWN}) * uMemTint, 1.0)).rgb;
        // Out of sight the pixel is the memory. In sight the memory makes up what the live picture lacks of the memory's own brightness
        // (the lacking of Atlas's composite): nothing where the picture is as bright, all of it in the dark, so a light fades into the memory beneath it.
        float memLacking = max(dot(memShown - memNow, vec3(0.2126, 0.7152, 0.0722)), 0.0) / max(dot(memShown, vec3(0.2126, 0.7152, 0.0722)), 1e-5);
        vec3 memLit = mix(mix(memNow, memShown, memExplored), memNow + memShown * (memExplored * memLacking), memSeen);
${THROUGH_MIX('gl_FragColor.rgb', 'memLit')}
      }
    }
  }`;

function addChunk(material: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer): void {
  const zone = lit.size > 0 && eligible(material) ? shown.get(renderer) : undefined;
  const memory = memoryLit.size > 0 && memoryEligible(material) ? memoryShown.get(renderer) : undefined;
  // Chained hooks (a copy that kept the hooked read) add each once.
  const addZone = !!zone && !shader.fragmentShader.includes('uZoneFrame');
  const addMemory = !!memory && !shader.fragmentShader.includes('uMemTex');
  if (!addZone && !addMemory) return;
  if (!shader.vertexShader.includes('#include <project_vertex>') || !shader.fragmentShader.includes('#include <dithering_fragment>')) return;
  let fragment = shader.fragmentShader;
  let head = '';
  let set = '';
  if (addZone) {
    Object.assign(shader.uniforms, zone);
    head += FRAGMENT_HEAD.replace('varying vec2 vZoneAt;\n', '');
    set += fragmentSet(!!material.userData.zoneWall);
  }
  if (addMemory) {
    Object.assign(shader.uniforms, memory);
    head += MEMORY_HEAD;
    set += memorySet;
  }
  // Both chunks read where the pixel lies on the map: one varying, made once.
  if (!shader.vertexShader.includes('varying vec2 vZoneAt')) {
    shader.vertexShader = (VERTEX_HEAD + shader.vertexShader).replace('#include <project_vertex>', `#include <project_vertex>${VERTEX_SET}`);
  }
  if (!fragment.includes('varying vec2 vZoneAt') && !head.includes('varying vec2 vZoneAt')) head += 'varying vec2 vZoneAt;\n';
  fragment = (head + fragment).replace('#include <dithering_fragment>', `#include <dithering_fragment>${set}`);
  shader.fragmentShader = fragment;
}

function install(): void {
  if (installed) return;
  installed = true;
  Object.defineProperty(THREE.Material.prototype, 'onBeforeCompile', {
    configurable: true,
    get(this: THREE.Material): Before {
      const mine = own.get(this)?.before ?? baseBefore;
      if (!anyOn()) return mine;
      const material = this;
      const wrapped: Before = function (shader, renderer) {
        mine.call(material, shader, renderer);
        if (anyOn()) addChunk(material, shader, renderer);
      };
      // What a hook set on the material (a flag the code reads back) and what three keys the program by when the material gave no key of its own.
      Object.assign(wrapped, mine);
      wrapped.toString = () => mine.toString();
      return wrapped;
    },
    set(this: THREE.Material, fn: Before) {
      const entry = own.get(this) ?? {};
      entry.before = fn;
      own.set(this, entry);
    },
  });
  Object.defineProperty(THREE.Material.prototype, 'customProgramCacheKey', {
    configurable: true,
    get(this: THREE.Material): Key {
      const mine = own.get(this)?.key ?? baseKey;
      const material = this;
      return function () {
        let ref = refs.get(material);
        if (!ref) { ref = new WeakRef(material); refs.set(material, ref); known.add(ref); }
        const key = mine.call(material);
        return `${key}${zoneHookOn() && eligible(material) ? `|zone${material.userData.zoneWall ? '-wall' : ''}` : ''}${memoryHookOn() && memoryEligible(material) ? '|mem' : ''}`;
      };
    },
    set(this: THREE.Material, fn: Key) {
      const entry = own.get(this) ?? {};
      entry.key = fn;
      own.set(this, entry);
    },
  });
}

/** Every material the hook has seen compile is compiled again (the chunk came or went). */
function recompile(): void {
  for (const ref of known) {
    const material = ref.deref();
    if (material) material.needsUpdate = true; else known.delete(ref);
  }
}

/** A board's renderer can show the explored memory read from `uniforms`. */
export function attachMemoryRenderer(renderer: THREE.WebGLRenderer, uniforms: MemoryUniforms): void {
  install();
  memoryShown.set(renderer, uniforms);
}

export function detachMemoryRenderer(renderer: THREE.WebGLRenderer): void {
  memoryShown.delete(renderer);
  if (memoryLit.delete(renderer) && memoryLit.size === 0) recompile();
}

/** The board of this renderer holds explored memory (or holds none now): the chunk goes onto every material that takes it (or off), once. */
export function setMemoryLit(renderer: THREE.WebGLRenderer, on: boolean): void {
  if (on === memoryLit.has(renderer)) return;
  if (on) {
    memoryLit.add(renderer);
    if (memoryLit.size === 1) recompile();
  } else {
    memoryLit.delete(renderer);
    if (memoryLit.size === 0) recompile();
  }
}

/** A board's renderer shows zone light read from `uniforms`. */
export function attachZoneRenderer(renderer: THREE.WebGLRenderer, uniforms: ZoneUniforms): void {
  // Installed with the first board, so every material that compiles after is known and can be compiled again when the first zone comes.
  install();
  shown.set(renderer, uniforms);
}

export function detachZoneRenderer(renderer: THREE.WebGLRenderer): void {
  shown.delete(renderer);
  if (lit.delete(renderer) && lit.size === 0) recompile();
}

/** The board of this renderer has a zone (or has none now): the chunk goes onto every lit material (or off), once. */
export function setZoneLit(renderer: THREE.WebGLRenderer, on: boolean): void {
  if (on === lit.has(renderer)) return;
  if (on) {
    lit.add(renderer);
    if (lit.size === 1) recompile();
  } else {
    lit.delete(renderer);
    if (lit.size === 0) recompile();
  }
}
