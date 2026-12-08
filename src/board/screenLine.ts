/**
 * Lines on the board that are as wide on screen at every distance and at every angle of the camera, as Atlas's measure ink
 * is (it draws in screen pixels). A flat strip lying on the ground thins with the camera's tilt and with the distance; these are
 * laid out by the vertex shader instead: each point of a polyline is moved sideways by half the line's width in screen pixels,
 * mitred where two segments meet (one piece, so a translucent line never doubles where its segments meet), and an open end
 * is capped. Nothing is done per frame: the picture's size is a uniform the board sets before it draws a picture.
 *
 * A line may be dashed in screen pixels too (Atlas's range check: 5 on, 7 off, the count worked out from the line's length on
 * screen, at most `MAX_DASHES`); `dashLayout` is that rule, and the fragment shader below mirrors it.
 */
import * as THREE from 'three';

type Point = { x: number; y: number };

/** A dash and the gap after it, in Atlas's proportion (5 and 7 screen pixels), and the most dashes a line has (`RangeCheck.ts`). */
export const DASH = { on: 5, off: 7 } as const;
export const MAX_DASHES = 160;

/** A polyline of the board: its points in map pixels, and whether it closes on itself. */
export interface LineLoop {
  readonly points: readonly Point[];
  readonly closed: boolean;
}

/** Where a dashed line of `length` screen pixels has its dashes: how many, how far apart their starts are, how long each is, and the gap left before the first. */
export function dashLayout(length: number): { count: number; step: number; on: number; lead: number } {
  const count = Math.max(1, Math.min(MAX_DASHES, Math.round(length / (DASH.on + DASH.off))));
  const step = length / count;
  const on = step * (DASH.on / (DASH.on + DASH.off));
  return { count, step, on, lead: (step - on) / 2 };
}

/**
 * The geometry of `loops` as a triangle strip per loop: two vertices (a side each) for every point, with the point before and the
 * point after it (what the shader joins by) and `info` = (side, cap): the cap is -1 at an open line's first point, 1 at its last.
 * Positions are on the ground plane (y 0); the mesh sets the height.
 */
export function lineGeometry(loops: readonly LineLoop[]): THREE.BufferGeometry {
  let vertices = 0;
  let indices = 0;
  for (const loop of loops) {
    const count = loop.points.length;
    if (count < 2) continue;
    const pairs = loop.closed ? count + 1 : count;
    vertices += pairs * 2;
    indices += (pairs - 1) * 6;
  }
  const position = new Float32Array(vertices * 3);
  const before = new Float32Array(vertices * 3);
  const after = new Float32Array(vertices * 3);
  const info = new Float32Array(vertices * 2);
  const index = new Uint32Array(indices);
  let v = 0;
  let at = 0;
  for (const loop of loops) {
    const points = loop.points;
    const count = points.length;
    if (count < 2) continue;
    const pairs = loop.closed ? count + 1 : count;
    const first = v;
    for (let i = 0; i < pairs; i++) {
      const here = loop.closed ? i % count : i;
      const prev = loop.closed ? (here + count - 1) % count : Math.max(0, here - 1);
      const next = loop.closed ? (here + 1) % count : Math.min(count - 1, here + 1);
      const cap = loop.closed ? 0 : i === 0 ? -1 : i === count - 1 ? 1 : 0;
      for (const side of [-1, 1]) {
        position.set([points[here]!.x, 0, points[here]!.y], v * 3);
        before.set([points[prev]!.x, 0, points[prev]!.y], v * 3);
        after.set([points[next]!.x, 0, points[next]!.y], v * 3);
        info.set([side, cap], v * 2);
        v++;
      }
    }
    for (let i = 0; i < pairs - 1; i++) {
      const a = first + i * 2;
      index.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], at);
      at += 6;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('before', new THREE.BufferAttribute(before, 3));
  geometry.setAttribute('after', new THREE.BufferAttribute(after, 3));
  geometry.setAttribute('info', new THREE.BufferAttribute(info, 2));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

const VERTEX = /* glsl */ `
uniform vec2 uViewport;
uniform float uHalf;
attribute vec3 before;
attribute vec3 after;
attribute vec2 info;
varying float vAcross;
varying float vAlong;
varying float vLength;

vec4 clipOf(vec3 point) { return projectionMatrix * modelViewMatrix * vec4(point, 1.0); }
vec2 pixelsOf(vec4 clip) { return clip.xy / max(clip.w, 0.01) * 0.5 * uViewport; }

void main() {
  vec4 here = clipOf(position);
  if (here.w < 0.01) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAcross = 0.0; vAlong = 0.0; vLength = 0.0;
    return;
  }
  vec2 s = pixelsOf(here);
  vec2 into = s - pixelsOf(clipOf(before));
  vec2 out_ = pixelsOf(clipOf(after)) - s;
  float lengthIn = length(into);
  float lengthOut = length(out_);
  vec2 a = lengthIn > 1e-4 ? into / lengthIn : (lengthOut > 1e-4 ? out_ / lengthOut : vec2(1.0, 0.0));
  vec2 b = lengthOut > 1e-4 ? out_ / lengthOut : a;
  vec2 tangent = a + b;
  float tangentLength = length(tangent);
  tangent = tangentLength > 1e-3 ? tangent / tangentLength : b;
  vec2 miter = vec2(-tangent.y, tangent.x);
  vec2 normal = vec2(-b.y, b.x);
  float half_ = uHalf + 0.5;
  float reach = half_ / max(dot(miter, normal), 0.5);
  vec2 moved = s + miter * info.x * reach + tangent * info.y * half_;
  vAcross = info.x * half_;
  vLength = info.y < 0.0 ? lengthOut : (info.y > 0.0 ? lengthIn : 0.0);
  vAlong = info.y < 0.0 ? -half_ : (info.y > 0.0 ? vLength + half_ : 0.0);
  gl_Position = vec4(moved / (0.5 * uViewport) * here.w, here.z, here.w);
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uHalf;
uniform float uDash;
varying float vAcross;
varying float vAlong;
varying float vLength;

void main() {
  float cover = clamp(uHalf + 0.5 - abs(vAcross), 0.0, 1.0);
  if (uDash > 0.5) {
    float count = max(1.0, min(${MAX_DASHES}.0, floor(vLength / ${DASH.on + DASH.off}.0 + 0.5)));
    float step_ = vLength / count;
    float on = step_ * ${DASH.on}.0 / ${DASH.on + DASH.off}.0;
    float lead = (step_ - on) * 0.5;
    float local = mod(vAlong - lead, step_);
    if (local > on + uHalf && local < step_ - uHalf) discard;
  }
  gl_FragColor = vec4(uColor, uOpacity * cover);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** The size of the picture being drawn, in CSS pixels: set before each picture (the GM's, the players' window) is drawn. */
export type ViewportUniform = { value: THREE.Vector2 };

/** A line `width` screen pixels wide in `color`, dashed or not, drawn over everything at `order`. */
export function lineMaterial(color: THREE.ColorRepresentation, opacity: number, width: number, viewport: ViewportUniform, dashed: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uViewport: viewport,
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uHalf: { value: width / 2 },
      uDash: { value: dashed ? 1 : 0 },
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
}
