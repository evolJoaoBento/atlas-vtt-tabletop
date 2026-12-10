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
 *
 * A fourth chunk carries the weather's clouds: while the scene's weather is clouds, the shadows that drift over the floor (a sheet of their own,
 * `weather.ts`) also fall on the tops of whatever stands above it (a raised shape, a wall, a prop, a mini), by the same pattern read at the pixel's
 * place on the map. Its own flag (`cloudsLit`) comes with the clouds and goes with them; it too is added independently of the others.
 *
 * The fifth chunk is the GM's look of hidden ground (`gmGrey.ts` owns its two textures): in the GM's picture, ground the players cannot see (under
 * manual fog, or out of every token's sight) and whatever stands on it loses its colour and some light and takes a cool cast, by Atlas's own
 * `gmHidden` (`fog/gmHiddenLook.ts`, used as it is). Its own flag (`greyLit`) comes with the first hidden ground and goes with the last.
 *
 * The sixth is the sides of the players' vision cones (`coneFadeLayer.ts`, `coneMask.ts`): where a cone's side crosses ground the veil shows, the pixel
 * fades towards the veil's colour by Atlas's own `fadeOf(inside / coneFade)`, worked per pixel from the cones' origins and angles (a few uniforms) at
 * the cells a small picture marks. It lies before the memory's chunk, so remembered ground fades to its remembered look and not to the veil's colour.
 * Its own flag (`coneLit`) comes with the first cone and goes with the last.
 *
 * The seventh is the GM's veil of magical darkness (`gmDarkness.ts` owns its mask): where a darkness lies on the map the pixel keeps less of its
 * own colour and takes Atlas's violet veil, by the share the mask holds at the pixel's place, so a wall, a raised shape's top, a prop or a token
 * standing in a darkness is veiled as the ground is. Its own flag (`darkLit`) comes with the first darkness and goes with the last; the GM's
 * look and the players' are told apart by a uniform, with no recompile.
 */
import * as THREE from 'three';
import { GM_HIDDEN_GLSL } from '../atlasPort/app/fog/gmHiddenLook';
import { FADE_POWER } from '../atlasPort/app/lighting/lightingConstants';

/** The picture and the frame that places it on the map, shared by reference with every shader the chunk is added to. */
export interface ZoneUniforms {
  uZoneMul: { value: THREE.Texture };
  uZoneAdd: { value: THREE.Texture };
  uZoneWall: { value: THREE.Texture };
  /** The picture's corner (x, z) and one over its size, in map pixels. */
  uZoneFrame: { value: THREE.Vector4 };
}

/** What the lift chunk reads (Atlas's `ambientLift`: ambient light raised where a sense perceives dim light as bright), shared by reference with every shader it is added to. */
export interface LiftUniforms {
  /** Where a sense perceives dim light as bright in the picture shown (one byte a texel over the map; `uLiftOn` says whether there is one). */
  uLiftTex: { value: THREE.Texture };
  /** The multiplier of the pixel's light where that holds, as a share of `LIFT_MAX`, over the zones' picture's frame (`uLiftFrame`, the zones' own). */
  uLiftK: { value: THREE.Texture };
  /** The map's size in map pixels. */
  uLiftMap: { value: THREE.Vector4 };
  uLiftFrame: { value: THREE.Vector4 };
  /** The multiplier the scene's own light has where it holds, outside the zones' picture. */
  uLiftBase: { value: number };
  /** 1 where this picture lifts (a picture of where is there), else 0: no recompile to switch it. */
  uLiftOn: { value: number };
}

/** What the cloud shadow chunk reads, shared by reference with every shader it is added to (`weather.ts` owns it): the shadow sheet's own pattern. */
export interface CloudUniforms {
  uCloudNoise: { value: THREE.Texture | null };
  /** How far the pattern has drifted (map pixels), and the pattern's offset. */
  uCloudDrift: { value: THREE.Vector2 };
  uCloudOffset: { value: THREE.Vector2 };
  /** A map square in pixels, the cloud cover (0 to 1), how dark the shadows are (the sheet's alpha) and the height above which a surface takes them (world y). */
  uCloudInfo: { value: THREE.Vector4 };
}

/** What the GM's grey chunk reads, shared by reference with every shader it is added to (`gmGrey.ts` owns it). */
export interface GreyUniforms {
  /** Manual fog laid over the map (one byte a texel: how deep in the fog), its corner (x, z) and one over its size in map pixels. */
  uGreyFogTex: { value: THREE.Texture };
  uGreyFogFrame: { value: THREE.Vector4 };
  /** How strongly fog marks what it hides in this picture (the GM's fog opacity); 0: none, the chunk does nothing for it. */
  uGreyFog: { value: number };
  /** What no token sees (one byte a cell, 255 where seen) over the map's corner, and the map pixels it covers. */
  uGreySeenTex: { value: THREE.Texture };
  uGreySeenSize: { value: THREE.Vector2 };
  /** How strongly unseen ground is marked in this picture; 0: none. */
  uGreySeen: { value: number };
}

/** What the cone fade chunk reads, shared by reference with every shader it is added to (`coneFadeLayer.ts` owns it). */
export interface ConeUniforms {
  /** Which cone regions hold each cell of the veil (r, g: one bit a region; b: a ring cell; a: a shown cell), nearest-filtered over the map's corner. */
  uConeMask: { value: THREE.Texture | null };
  /** The picture's extent in map pixels. */
  uConeMap: { value: THREE.Vector2 };
  /** 1 where this picture fades cones (the one shown now has some), else 0: no recompile to switch it. */
  uConeOn: { value: number };
  /** The veil's colour, linear. */
  uConeColor: { value: THREE.Color };
  /** Each region: origin (x, y) and the facing's cosine and sine; half the cone's angle, one over its fade, the viewer's own radius. */
  uConeA: { value: THREE.Vector4[] };
  uConeB: { value: THREE.Vector4[] };
}

/** What the GM's darkness chunk reads, shared by reference with every shader it is added to (`gmDarkness.ts` owns it). */
export interface DarkUniforms {
  /** Where darkness lies (red: its share, 0 to 1) over the map's corner, and the map's size in map pixels. */
  uDarkTex: { value: THREE.Texture | null };
  uDarkMap: { value: THREE.Vector2 };
  /** 1 where this picture shows the GM's veil, else 0: no recompile to switch it. */
  uDarkOn: { value: number };
  /** What full darkness adds, sRGB, and the share of the pixel's colour it takes away. */
  uDarkAdd: { value: THREE.Vector3 };
  uDarkKeep: { value: number };
  /** The heights (world y) the veil acts between: the shown level's own surfaces, not another level's seen at the same place (lowest, highest). */
  uDarkBand: { value: THREE.Vector2 };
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
/** The boards' renderers that can lift ambient light, the uniforms each reads, and those whose board has a lift to show now. */
const liftShown = new Map<THREE.WebGLRenderer, LiftUniforms>();
const liftLit = new Set<THREE.WebGLRenderer>();
/** The boards' renderers that can show cloud shadows on the tops of things, the uniforms each reads, and those whose board has clouds now. */
const cloudShown = new Map<THREE.WebGLRenderer, CloudUniforms>();
const cloudLit = new Set<THREE.WebGLRenderer>();
/** The boards' renderers that can show the GM's grey, the uniforms each reads, and those whose board has hidden ground to show now. */
const greyShown = new Map<THREE.WebGLRenderer, GreyUniforms>();
const greyLit = new Set<THREE.WebGLRenderer>();
/** The boards' renderers that can fade a vision cone's sides, the uniforms each reads, and those whose board holds a cone's fade now. */
const coneShown = new Map<THREE.WebGLRenderer, ConeUniforms>();
const coneLit = new Set<THREE.WebGLRenderer>();
/** The boards' renderers that can show the GM's veil of darkness, the uniforms each reads, and those whose board has a darkness now. */
const darkShown = new Map<THREE.WebGLRenderer, DarkUniforms>();
const darkLit = new Set<THREE.WebGLRenderer>();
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
/** Whether the ambient lift chunk is on the materials now. */
export const liftHookOn = (): boolean => liftLit.size > 0;
/** Whether the cloud shadow chunk is on the materials now. */
export const cloudHookOn = (): boolean => cloudLit.size > 0;
/** Whether the GM's grey chunk is on the materials now. */
export const greyHookOn = (): boolean => greyLit.size > 0;
/** Whether the cone fade chunk is on the materials now. */
export const coneHookOn = (): boolean => coneLit.size > 0;
/** Whether the GM's darkness chunk is on the materials now. */
export const darkHookOn = (): boolean => darkLit.size > 0;
const anyOn = (): boolean => darkLit.size > 0 || lit.size > 0 || memoryLit.size > 0 || liftLit.size > 0 || cloudLit.size > 0 || greyLit.size > 0 || coneLit.size > 0;
/**
 * Whether any chunk has ever been on. three keeps each material's programs by key and, on going back to one it compiled before, does not
 * give the material that program's uniforms again: the ones of the last compile stay (a program with the chunk, seen again after one without,
 * would read uniforms nobody uploads any more). So from the first chunk on, every compile carries every chunk's uniforms (a program that
 * has no use for them ignores them), and a program found again finds them.
 */
let everOn = false;
const carry = (shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer): void => {
  for (const uniforms of [shown.get(renderer), memoryShown.get(renderer), liftShown.get(renderer), cloudShown.get(renderer), greyShown.get(renderer), coneShown.get(renderer), darkShown.get(renderer)]) {
    if (uniforms) Object.assign(shader.uniforms, uniforms);
  }
};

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

/**
 * A material the GM's grey reaches: those the memory reaches, the grid's lines (`greyLit`, which the memory leaves alone), the weather's sheets
 * (`greyWorld`: a shader of its own that gives the pixel's map place as `vWorld`) and the sprites of a token's labels and bars (`greyLabel`).
 */
function greyEligible(material: THREE.Material): boolean {
  const m = material as THREE.Material & { isMeshBasicMaterial?: boolean; isLineBasicMaterial?: boolean };
  if (material.userData.memorySkip) return false;
  return memoryEligible(material) || !!((m.isMeshBasicMaterial || m.isLineBasicMaterial) && material.userData.greyLit) || !!material.userData.greyWorld || !!material.userData.greyLabel;
}

/** A material the GM's veil of darkness reaches: every lit one, and the grid's lines (which are drawn lit by the same rule as the grey). */
function darkEligible(material: THREE.Material): boolean {
  const m = material as THREE.Material & { isMeshBasicMaterial?: boolean; isLineBasicMaterial?: boolean };
  if (material.userData.memorySkip) return false;
  return memoryEligible(material) || !!((m.isMeshBasicMaterial || m.isLineBasicMaterial) && material.userData.greyLit);
}

/** A material the cone fade reaches: what the zones' light or the memory's look reaches (the pixel fades to what the veil would leave of it). */
function coneEligible(material: THREE.Material): boolean {
  return eligible(material) || memoryEligible(material);
}

/**
 * A material the veil's ring hides (`sightVeil.ts`): everything depth-tested that the cone fade does not reach and that draws a map position, the ring's blocks
 * being all that hid it: the built-in meshes, lines and points (lights' bulbs, areas, spell meshes), and shader materials that give their pixel's place as
 * `vWorld` (spells' effects). Not what is drawn over everything (`depthTest` off: the veil never hid it), the weather (it keeps off hidden ground by its own cells),
 * the fog's volume (`ringSkip`: players see the fog, it is what hides) and sprites (pins, labels: hidden with what they belong to).
 */
function ringEligible(material: THREE.Material): boolean {
  const m = material as THREE.Material & { isShaderMaterial?: boolean; isRawShaderMaterial?: boolean; isSpriteMaterial?: boolean };
  if (coneEligible(material) || material.userData.ringSkip || material.userData.greyWorld || material.userData.greyLabel || !material.depthTest) return false;
  return !m.isSpriteMaterial && !m.isRawShaderMaterial;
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

const LIFT_HEAD = `uniform sampler2D uLiftTex;
uniform sampler2D uLiftK;
uniform vec4 uLiftMap;
uniform vec4 uLiftFrame;
uniform float uLiftBase;
uniform float uLiftOn;
`;
/** The most the lift picture holds: `LIFT_MAX` of `zoneMap.ts`. */
const LIFT_MAX = '8.0';
/**
 * Atlas's `ambientLift`: where a sense perceives dim light as bright (the picture's byte, its sight alpha), the ambient light is raised to the
 * lifted one, as the composite mixes the lit pixel and the one lit as bright by that alpha. Only the ambient light is raised: the lamps' light
 * stays as it is. What the pixel gains is its albedo (`diffuseColor`) lit by the added ambient light, worked in linear light and converted once.
 * The added light is the scene's ambient light's share the picture holds (`uLiftBase` outside the zones' frame), times what the board's own
 * ambient light is here: the hemisphere's and the sun's (the board has one of each), which the board sets to the scene's ambient level, and not the lamps (the point
 * and spot lights); a material three does not light (a drawing, a stamp, a mark) has the scene's light as its colour, so it gains its colour.
 */
const liftSet = (lit: boolean): string => `
  if (uLiftOn > 0.5) {
    vec2 liftUv = vZoneAt / uLiftMap.xy;
    if (liftUv.x >= 0.0 && liftUv.y >= 0.0 && liftUv.x <= 1.0 && liftUv.y <= 1.0) {
      float liftSeen = texture2D(uLiftTex, liftUv).r;
      if (liftSeen > 0.003) {
        vec3 liftAdds = vec3(uLiftBase);
        vec2 liftZone = (vZoneAt - uLiftFrame.xy) * uLiftFrame.zw;
        if (uLiftFrame.z > 0.0 && liftZone.x >= 0.0 && liftZone.y >= 0.0 && liftZone.x <= 1.0 && liftZone.y <= 1.0) liftAdds = texture2D(uLiftK, liftZone).rgb * ${LIFT_MAX};
${lit ? `        vec3 liftAmbient = vec3(0.0);
#if NUM_HEMI_LIGHTS > 0
        liftAmbient += getHemisphereLightIrradiance(hemisphereLights[0], normal);
#endif
#if NUM_DIR_LIGHTS > 0
        liftAmbient += saturate(dot(normal, directionalLights[0].direction)) * directionalLights[0].color;
#endif
        vec3 liftGain = diffuseColor.rgb * RECIPROCAL_PI * liftAmbient * liftAdds * liftSeen;` : `        vec3 liftGain = diffuseColor.rgb * liftAdds * liftSeen;`}
        vec3 liftNow = gl_FragColor.rgb;
        vec3 liftOut = liftNow * (liftNow * (liftNow * 0.305306011 + 0.682171111) + 0.012522878);
        vec3 liftLit = linearToOutputTexel(vec4(liftOut + liftGain, 1.0)).rgb;
${THROUGH_MIX('gl_FragColor.rgb', 'liftLit')}
      }
    }
  }`;

const CLOUD_HEAD = `uniform sampler2D uCloudNoise;
uniform vec2 uCloudDrift;
uniform vec2 uCloudOffset;
uniform vec4 uCloudInfo;
varying vec3 vCloudAt;
`;
/**
 * The shadow sheet's pattern (`weather.ts`, `SHEET_FRAGMENT`) darkening the output where the surface faces up and stands above the floor (the
 * sheet lies at the floor and is hidden by anything above it). A surface's facing is read from its own derivatives, so the sides of a wall or a
 * prop take none and every material is handled alike.
 */
const cloudSet = `
  if (vCloudAt.y > uCloudInfo.w) {
    vec3 cloudNormal = normalize(cross(dFdx(vCloudAt), dFdy(vCloudAt)));
    if (abs(cloudNormal.y) > 0.7) {
      vec2 cloudW = vCloudAt.xz - uCloudDrift;
      float cloudN = 0.55 * texture2D(uCloudNoise, cloudW / (uCloudInfo.x * 44.0) + uCloudOffset).r
                   + 0.3 * texture2D(uCloudNoise, (cloudW - uCloudDrift * 0.35) / (uCloudInfo.x * 19.0) + uCloudOffset * 1.7).g
                   + 0.15 * texture2D(uCloudNoise, (cloudW - uCloudDrift * 0.6) / (uCloudInfo.x * 8.0) + uCloudOffset * 2.9).b;
      float cloudCover = mix(0.62, 0.42, uCloudInfo.y);
      float cloudShade = uCloudInfo.z * smoothstep(cloudCover - 0.09, cloudCover + 0.13, cloudN);
      gl_FragColor.rgb *= 1.0 - cloudShade;
    }
  }`;

const DARK_HEAD = `uniform sampler2D uDarkTex;
uniform vec2 uDarkMap;
uniform float uDarkOn;
uniform vec3 uDarkAdd;
uniform float uDarkKeep;
uniform vec2 uDarkBand;
varying float vDarkY;
// The veil is Atlas's, worked in the colour as shown (sRGB); this pixel is in the output's own encoding, which is linear while the board draws into the effects' target.
vec3 darkEncode(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
vec3 darkDecode(vec3 c) { return mix(c / 12.92, pow((max(c, vec3(0.0)) + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c)); }
`;
/**
 * Atlas's GM veil (compositeShader.ts): where the darkness swallows the light (the mask's share, the greater of the darknesses that meet), the pixel keeps
 * 1 - keep * share of its colour and gains add * share, the veil's violet. Worked per pixel by where it lies on the map, so whatever stands in the darkness takes it.
 */
const darkSet = `
  if (uDarkOn > 0.5 && vDarkY >= uDarkBand.x && vDarkY < uDarkBand.y) {
    vec2 darkUv = vZoneAt / uDarkMap;
    if (darkUv.x >= 0.0 && darkUv.y >= 0.0 && darkUv.x <= 1.0 && darkUv.y <= 1.0) {
      float darkShare = texture2D(uDarkTex, darkUv).r;
      if (darkShare > 0.004) {
        bool darkLinear = linearToOutputTexel(vec4(0.5)).r < 0.6;
        vec3 darkNow = darkLinear ? darkEncode(gl_FragColor.rgb) : gl_FragColor.rgb;
        vec3 darkOut = darkNow * (1.0 - uDarkKeep * darkShare) + uDarkAdd * darkShare;
        vec3 darkLitColor = darkLinear ? darkDecode(darkOut) : darkOut;
${THROUGH_MIX('gl_FragColor.rgb', 'darkLitColor')}
      }
    }
  }`;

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

const CONE_HEAD = `uniform sampler2D uConeMask;
uniform vec2 uConeMap;
uniform float uConeOn;
uniform vec3 uConeColor;
uniform vec4 uConeA[16];
uniform vec4 uConeB[16];
// Atlas's \`fadeOf\` (lightingConstants.ts): 0 where the fade ends, 1 where it begins.
float coneFadeOf(float u) { float c = clamp(u, 0.0, 1.0); return pow(c * (2.0 - c), ${(1.5 * FADE_POWER).toFixed(3)}); }
`;
/**
 * The sides of vision cones (Atlas's \`sightShader.ts\`): inside a cone's side the picture is \`fadeOf(inside / coneFade)\` of what it would be (0 on the
 * side itself), the viewer's own space whole, and the meshes of a sight combine by the larger. The picture marks the shown cells such cones hold
 * (\`coneMask.ts\`), so the pixel works out each of those regions' share from its own place and takes the best; what is left of 1 darkens it to the
 * veil's colour, or, where the scene's memory holds the ground, to nothing (the memory chunk after this one then makes up its remembered look).
 */
const coneSet = (memory: boolean, toneMapped: boolean): string => `
  if (uConeOn > 0.5) {
    vec2 coneUv = vZoneAt / uConeMap;
    if (coneUv.x >= 0.0 && coneUv.y >= 0.0 && coneUv.x <= 1.0 && coneUv.y <= 1.0) {
      vec4 coneBits = texture2D(uConeMask, coneUv);
      int coneHeld = int(coneBits.r * 255.0 + 0.5) + int(coneBits.g * 255.0 + 0.5) * 256;
      // A ring cell (hidden, beside a cone's side: the veil draws it see-through where the ground behind is shown): what stands there is not drawn, as the veil's block was
      // all that hid it, so a wall or a shape in it shows no outline against the shown ground behind. Ring cells are never marked.
      if (coneBits.b > 0.5) discard;
      if (coneHeld != 0) {
        float coneBest = 0.0;
        for (int i = 0; i < 16; i++) {
          if (((coneHeld >> i) & 1) == 0) continue;
          vec4 coneA = uConeA[i];
          vec4 coneB = uConeB[i];
          vec2 coneV = vZoneAt - coneA.xy;
          float coneD = length(coneV);
          float coneShare = 1.0;
          if (coneD > coneB.z) {
            float coneAlong = clamp(dot(coneV, coneA.zw) / max(coneD, 1e-4), -1.0, 1.0);
            coneShare = coneFadeOf((coneB.x - acos(coneAlong)) * coneB.y);
          }
          coneBest = max(coneBest, coneShare);
        }
        float coneAlpha = 1.0 - coneBest;
        if (coneAlpha > 0.002) {
          vec3 coneColor = uConeColor;
${toneMapped ? '#ifdef TONE_MAPPING\n          coneColor = toneMapping(coneColor);\n#endif\n' : ''}          float coneKeep = 0.0;
${memory ? `          if (uMemOn > 0.5) {
            vec2 coneMemUv = vZoneAt / uMemMap.xy;
            if (coneMemUv.x >= 0.0 && coneMemUv.y >= 0.0 && coneMemUv.x <= 1.0 && coneMemUv.y <= 1.0) coneKeep = texture2D(uMemTex, coneMemUv).r;
          }
` : ''}          vec3 coneTo = linearToOutputTexel(vec4(coneColor, 1.0)).rgb * (1.0 - coneKeep);
          vec3 coneLit = mix(gl_FragColor.rgb, coneTo, coneAlpha);
${THROUGH_MIX('gl_FragColor.rgb', 'coneLit')}
        }
      }
    }
  }`;

const RING_HEAD = `uniform sampler2D uConeMask;
uniform vec2 uConeMap;
uniform float uConeOn;
`;
/** A ring cell of the veil (`coneMask.ts`): what stands there is not drawn, `at` being the pixel's place on the map. */
const ringSet = (at: string): string => `
  if (uConeOn > 0.5) {
    vec2 ringUv = ${at} / uConeMap;
    if (ringUv.x >= 0.0 && ringUv.y >= 0.0 && ringUv.x <= 1.0 && ringUv.y <= 1.0 && texture2D(uConeMask, ringUv).b > 0.5) discard;
  }`;

const GREY_HEAD = `uniform sampler2D uGreyFogTex;
uniform vec4 uGreyFogFrame;
uniform float uGreyFog;
uniform sampler2D uGreySeenTex;
uniform vec2 uGreySeenSize;
uniform float uGreySeen;
${GM_HIDDEN_GLSL}
// \`gmHidden\` works in the colour as shown (sRGB); this pixel is in the output's own encoding, which is linear while the board draws into the effects' target.
vec3 greyEncode(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
vec3 greyDecode(vec3 c) { return mix(c / 12.92, pow((max(c, vec3(0.0)) + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c)); }
`;
/**
 * Atlas's two ways of marking hidden ground for the GM, one over the other as Atlas draws them: first what no token sees (its composite mixes the
 * look in by how much of the ground is unseen), then manual fog (its filter mixes the look in by how much the fog covers). Both read the pixel's
 * place on the map; clear ground is not touched. Whatever stands there takes it, by the pixel it is drawn as.
 */
const greySetAt = (at: string, unseen: boolean): string => `
  if (uGreyFog > 0.0 || ${unseen ? 'uGreySeen > 0.0' : 'false'}) {
    float greyUnseen = 0.0;
    float greyFogged = 0.0;
    if (${unseen ? 'uGreySeen > 0.0' : 'false'}) {
      vec2 greySeenUv = ${at} / uGreySeenSize;
      if (greySeenUv.x >= 0.0 && greySeenUv.y >= 0.0 && greySeenUv.x <= 1.0 && greySeenUv.y <= 1.0) greyUnseen = 1.0 - texture2D(uGreySeenTex, greySeenUv).r;
    }
    if (uGreyFog > 0.0) {
      vec2 greyFogUv = (${at} - uGreyFogFrame.xy) * uGreyFogFrame.zw;
      if (greyFogUv.x >= 0.0 && greyFogUv.y >= 0.0 && greyFogUv.x <= 1.0 && greyFogUv.y <= 1.0) greyFogged = smoothstep(0.35, 0.65, texture2D(uGreyFogTex, greyFogUv).r);
    }
    if (greyUnseen > 0.004 || greyFogged > 0.004) {
      bool greyLinear = linearToOutputTexel(vec4(0.5)).r < 0.6;
      vec3 greyNow = gl_FragColor.rgb;
      vec3 greyColor = greyLinear ? greyEncode(greyNow) : greyNow;
      greyColor = mix(greyColor, gmHidden(greyColor, uGreySeen), greyUnseen);
      greyColor = mix(greyColor, gmHidden(greyColor, uGreyFog), greyFogged);
      vec3 greyLit = greyLinear ? greyDecode(greyColor) : greyColor;
${unseen ? THROUGH_MIX('gl_FragColor.rgb', 'greyLit') : '      gl_FragColor.rgb = greyLit;'}
    }
  }`;
const greySet = greySetAt('vZoneAt', true);
/** What Atlas's lighting does not reach (its token labels and bars stand above it) is marked by the fog alone. */
const greyFogOnlySet = (at: string): string => greySetAt(at, false);

/**
 * The grey on a shader that is not three's own (so has no `project_vertex`): the weather's sheets know their map place (`vWorld`) and are marked by
 * both kinds of hidden ground; a token's label sprite is marked as one point, where it stands, by the fog alone (Atlas's labels and bars lie above its
 * lighting and under its fog filter).
 */
function addGreyShader(material: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms, grey: GreyUniforms): void {
  if (shader.fragmentShader.includes('uGreyFog')) return;
  Object.assign(shader.uniforms, grey);
  if (material.userData.greyLabel) {
    if (!shader.vertexShader.includes('void main() {') || !shader.fragmentShader.includes('#include <fog_fragment>')) return;
    shader.vertexShader = ('varying vec2 vGreyAt;' + String.fromCharCode(10) + shader.vertexShader).replace('void main() {', 'void main() { vGreyAt = modelMatrix[3].xz;');
    shader.fragmentShader = ('varying vec2 vGreyAt;' + String.fromCharCode(10) + GREY_HEAD + shader.fragmentShader).replace('#include <fog_fragment>', `#include <fog_fragment>${greyFogOnlySet('vGreyAt')}`);
    return;
  }
  if (!shader.fragmentShader.includes('#include <colorspace_fragment>') || !shader.fragmentShader.includes('varying vec2 vWorld')) return;
  shader.fragmentShader = (GREY_HEAD + shader.fragmentShader).replace('#include <colorspace_fragment>', `#include <colorspace_fragment>${greySet.replaceAll('vZoneAt', 'vWorld')}`);
}

function addChunk(material: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer): void {
  const zone = lit.size > 0 && eligible(material) ? shown.get(renderer) : undefined;
  const memory = memoryLit.size > 0 && memoryEligible(material) ? memoryShown.get(renderer) : undefined;
  const lift = liftLit.size > 0 && eligible(material) ? liftShown.get(renderer) : undefined;
  // Chained hooks (a copy that kept the hooked read) add each once.
  const cloud = cloudLit.size > 0 && eligible(material) ? cloudShown.get(renderer) : undefined;
  const grey = greyLit.size > 0 && greyEligible(material) ? greyShown.get(renderer) : undefined;
  const cone = coneLit.size > 0 && coneEligible(material) ? coneShown.get(renderer) : undefined;
  const addCone = !!cone && !shader.fragmentShader.includes('uConeMask');
  const ring = coneLit.size > 0 && ringEligible(material) ? coneShown.get(renderer) : undefined;
  const addRing = !!ring && !shader.fragmentShader.includes('uConeMask');
  const dark = darkLit.size > 0 && darkEligible(material) ? darkShown.get(renderer) : undefined;
  const addDark = !!dark && !shader.fragmentShader.includes('uDarkTex');
  const addGrey = !!grey && !shader.fragmentShader.includes('uGreyFog');
  const addCloud = !!cloud && !shader.fragmentShader.includes('uCloudNoise');
  const addZone = !!zone && !shader.fragmentShader.includes('uZoneFrame');
  const addMemory = !!memory && !shader.fragmentShader.includes('uMemTex');
  const addLift = !!lift && !shader.fragmentShader.includes('uLiftTex');
  if (!addZone && !addMemory && !addLift && !addCloud && !addGrey && !addCone && !addRing && !addDark) return;
  // A shader material that gives its pixel's place (`vWorld`): the test goes first in its main.
  if (addRing && !shader.vertexShader.includes('#include <project_vertex>')) {
    if (/varying vec3 vWorld;/.test(shader.vertexShader) && /varying vec3 vWorld;/.test(shader.fragmentShader) && shader.fragmentShader.includes('void main() {')) {
      Object.assign(shader.uniforms, ring!);
      shader.fragmentShader = (RING_HEAD + shader.fragmentShader).replace('void main() {', `void main() {${ringSet('vWorld.xz')}`);
    }
    return;
  }
  if (material.userData.greyWorld || material.userData.greyLabel) {
    if (addGrey) addGreyShader(material, shader, grey!);
    return;
  }
  if (!shader.vertexShader.includes('#include <project_vertex>') || !shader.fragmentShader.includes('#include <dithering_fragment>')) return;
  let fragment = shader.fragmentShader;
  let head = '';
  let set = '';
  if (addZone) {
    Object.assign(shader.uniforms, zone);
    head += FRAGMENT_HEAD.replace('varying vec2 vZoneAt;\n', '');
    set += fragmentSet(!!material.userData.zoneWall);
  }
  // The lift comes after the zones' light (it raises that light) and before the memory (which makes up what the lit pixel lacks).
  if (addLift) {
    Object.assign(shader.uniforms, lift);
    head += LIFT_HEAD;
    set += liftSet(!(material as THREE.Material & { isMeshBasicMaterial?: boolean }).isMeshBasicMaterial && !(material as THREE.Material & { isLineBasicMaterial?: boolean }).isLineBasicMaterial);
  }
  // The cone's sides fade before the memory, which then makes up the remembered look of what the fade darkened.
  if (addCone) {
    Object.assign(shader.uniforms, cone);
    head += CONE_HEAD;
    set += coneSet(!!memory || fragment.includes('uMemTex'), fragment.includes('#include <tonemapping_pars_fragment>'));
  }
  if (addMemory) {
    Object.assign(shader.uniforms, memory);
    head += MEMORY_HEAD;
    set += memorySet;
  }
  if (addRing) {
    Object.assign(shader.uniforms, ring!);
    head += RING_HEAD;
    set += ringSet('vZoneAt');
  }
  // The GM's grey after the memory (which the GM's picture does not show): the pixel as lit, then marked as hidden ground.
  if (addGrey) {
    Object.assign(shader.uniforms, grey);
    head += GREY_HEAD;
    set += greySet;
  }
  // The GM's veil of darkness over the pixel as lit (and as the grey marked it).
  if (addDark) {
    Object.assign(shader.uniforms, dark);
    head += DARK_HEAD;
    set += darkSet;
  }
  // The clouds' shadows come last: over the light, and over the memory's grey (a shadow darkens whatever is shown).
  if (addCloud) {
    Object.assign(shader.uniforms, cloud);
    head += CLOUD_HEAD;
    set += cloudSet;
    shader.vertexShader = ('varying vec3 vCloudAt;' + String.fromCharCode(10) + shader.vertexShader).replace('#include <project_vertex>', `#include <project_vertex>
  { vec4 cloudP = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
    cloudP = instanceMatrix * cloudP;
#endif
    vCloudAt = (modelMatrix * cloudP).xyz; }`);
  }
  // The veil acts on the shown level's own surfaces only: the height of the pixel tells it from another level's at the same place.
  if (addDark && !shader.vertexShader.includes('varying float vDarkY')) {
    shader.vertexShader = ('varying float vDarkY;' + String.fromCharCode(10) + shader.vertexShader).replace('#include <project_vertex>', `#include <project_vertex>
  { vec4 darkP = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
    darkP = instanceMatrix * darkP;
#endif
    vDarkY = (modelMatrix * darkP).y; }`);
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
      if (!anyOn() && !everOn) return mine;
      const material = this;
      const wrapped: Before = function (shader, renderer) {
        mine.call(material, shader, renderer);
        if (everOn) carry(shader, renderer);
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
        return `${key}${zoneHookOn() && eligible(material) ? `|zone${material.userData.zoneWall ? '-wall' : ''}` : ''}${liftHookOn() && eligible(material) ? '|lift' : ''}${memoryHookOn() && memoryEligible(material) ? '|mem' : ''}${cloudHookOn() && eligible(material) ? '|cloud' : ''}${greyHookOn() && greyEligible(material) ? '|grey' : ''}${coneHookOn() && coneEligible(material) ? '|cone' : ''}${coneHookOn() && ringEligible(material) ? '|ring' : ''}${darkHookOn() && darkEligible(material) ? '|dark' : ''}`;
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
    everOn = true;
    memoryLit.add(renderer);
    if (memoryLit.size === 1) recompile();
  } else {
    memoryLit.delete(renderer);
    if (memoryLit.size === 0) recompile();
  }
}

/** A board's renderer can lift ambient light read from `uniforms`. */
export function attachLiftRenderer(renderer: THREE.WebGLRenderer, uniforms: LiftUniforms): void {
  install();
  liftShown.set(renderer, uniforms);
}

export function detachLiftRenderer(renderer: THREE.WebGLRenderer): void {
  liftShown.delete(renderer);
  if (liftLit.delete(renderer) && liftLit.size === 0) recompile();
}

/** The board of this renderer has a lift to show (or has none now): the chunk goes onto every lit material (or off), once. */
export function setLiftLit(renderer: THREE.WebGLRenderer, on: boolean): void {
  if (on === liftLit.has(renderer)) return;
  if (on) {
    everOn = true;
    liftLit.add(renderer);
    if (liftLit.size === 1) recompile();
  } else {
    liftLit.delete(renderer);
    if (liftLit.size === 0) recompile();
  }
}

/** A board's renderer can show the GM's grey on hidden ground, read from `uniforms`. */
export function attachGreyRenderer(renderer: THREE.WebGLRenderer, uniforms: GreyUniforms): void {
  install();
  greyShown.set(renderer, uniforms);
}

export function detachGreyRenderer(renderer: THREE.WebGLRenderer): void {
  greyShown.delete(renderer);
  if (greyLit.delete(renderer) && greyLit.size === 0) recompile();
}

/** The board of this renderer has hidden ground to show the GM (or has none now): the chunk goes onto every material that takes it (or off), once. */
export function setGreyLit(renderer: THREE.WebGLRenderer, on: boolean): void {
  if (on === greyLit.has(renderer)) return;
  if (on) {
    everOn = true;
    greyLit.add(renderer);
    if (greyLit.size === 1) recompile();
  } else {
    greyLit.delete(renderer);
    if (greyLit.size === 0) recompile();
  }
}

/** A board's renderer can fade vision cones' sides, read from `uniforms`. */
export function attachConeRenderer(renderer: THREE.WebGLRenderer, uniforms: ConeUniforms): void {
  install();
  coneShown.set(renderer, uniforms);
}

export function detachConeRenderer(renderer: THREE.WebGLRenderer): void {
  coneShown.delete(renderer);
  if (coneLit.delete(renderer) && coneLit.size === 0) recompile();
}

/** The board of this renderer holds a cone's fade (or holds none now): the chunk goes onto every material that takes it (or off), once. */
export function setConeLit(renderer: THREE.WebGLRenderer, on: boolean): void {
  if (on === coneLit.has(renderer)) return;
  if (on) {
    everOn = true;
    coneLit.add(renderer);
    if (coneLit.size === 1) recompile();
  } else {
    coneLit.delete(renderer);
    if (coneLit.size === 0) recompile();
  }
}

/** A board's renderer can show cloud shadows on the tops of things, read from `uniforms`. */
export function attachCloudRenderer(renderer: THREE.WebGLRenderer, uniforms: CloudUniforms): void {
  install();
  cloudShown.set(renderer, uniforms);
}

export function detachCloudRenderer(renderer: THREE.WebGLRenderer): void {
  cloudShown.delete(renderer);
  if (cloudLit.delete(renderer) && cloudLit.size === 0) recompile();
}

/** The board of this renderer has clouds (or has none now): the chunk goes onto every lit material (or off), once. */
export function setCloudLit(renderer: THREE.WebGLRenderer, on: boolean): void {
  if (on === cloudLit.has(renderer)) return;
  if (on) {
    everOn = true;
    cloudLit.add(renderer);
    if (cloudLit.size === 1) recompile();
  } else {
    cloudLit.delete(renderer);
    if (cloudLit.size === 0) recompile();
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
    everOn = true;
    lit.add(renderer);
    if (lit.size === 1) recompile();
  } else {
    lit.delete(renderer);
    if (lit.size === 0) recompile();
  }
}

/** A board's renderer can show the GM's veil of darkness read from `uniforms`. */
export function attachDarkRenderer(renderer: THREE.WebGLRenderer, uniforms: DarkUniforms): void {
  install();
  darkShown.set(renderer, uniforms);
}

export function detachDarkRenderer(renderer: THREE.WebGLRenderer): void {
  darkShown.delete(renderer);
  if (darkLit.delete(renderer) && darkLit.size === 0) recompile();
}

/** The board of this renderer has a darkness on its map (or has none now): the chunk goes onto every lit material (or off), once. */
export function setDarkLit(renderer: THREE.WebGLRenderer, on: boolean): void {
  if (on === darkLit.has(renderer)) return;
  if (on) {
    everOn = true;
    darkLit.add(renderer);
    if (darkLit.size === 1) recompile();
  } else {
    darkLit.delete(renderer);
    if (darkLit.size === 0) recompile();
  }
}
