/**
 * What the Draw tool's pen can see: how far the nearest solid thing drawn under each pixel of the board is from the
 * camera, so a place the pointer's ray meets on a surface can be told hidden (something solid is drawn in front of it:
 * another level's floor or roof, a prop, a token's figure) without casting the ray through every mesh of the scene
 * (another level's layer can be a million corners).
 *
 * The scene's solid meshes are drawn once into a small float picture, each pixel its distance from the camera, and the
 * picture is read back; it is drawn again when the camera has moved or after a while (what stands may change). What is
 * see-through (ink, water, fog, the tool's marks) and what is no surface (lines, sprites, points) is left out, so it
 * never hides what is under it.
 */
import * as THREE from 'three';

/** The picture is this share of the canvas across. */
const SCALE = 0.5;
/** It is drawn again after this long even if the camera stayed (milliseconds). */
const STALE_MS = 1500;

const VERTEX = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
varying vec3 vViewPosition;
void main() {
  #include <skinbase_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vViewPosition = mvPosition.xyz;
}`;
const FRAGMENT = /* glsl */ `
varying vec3 vViewPosition;
void main() { gl_FragColor = vec4(length(vViewPosition), 0.0, 0.0, 1.0); }`;

/** Whether an object is a solid surface that hides what is behind it. */
function solid(object: THREE.Object3D): boolean {
  const mesh = object as THREE.Mesh;
  if (!mesh.isMesh) return false;
  if (mesh.userData.gmOnly === true) return false;
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return materials.some((material) => !!material && material.visible && !material.transparent && material.depthWrite !== false);
}

export class PaintDepth {
  private target: THREE.WebGLRenderTarget | null = null;
  private pixels: Float32Array | null = null;
  private readonly material = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.DoubleSide });
  private key = '';
  private drawnAt = 0;
  private width = 0;
  private height = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /**
   * Whether the place `distance` from the camera along the ray through the canvas point (`x`, `y`, 0 to 1 from its top
   * left) is hidden: something solid is drawn nearer under that point. `version` names what stands on the board: the
   * picture is drawn again when it changes.
   */
  hidden(scene: THREE.Scene, camera: THREE.PerspectiveCamera, x: number, y: number, distance: number, version = ''): boolean {
    this.draw(scene, camera, version);
    const pixels = this.pixels;
    if (!pixels || x < 0 || y < 0 || x > 1 || y > 1) return false;
    const px = Math.min(this.width - 1, Math.floor(x * this.width));
    const py = Math.min(this.height - 1, Math.floor((1 - y) * this.height));
    const nearest = pixels[(py * this.width + px) * 4]!;
    // Nothing drawn there (cleared to 0), or the surface itself: not hidden. Slack for the picture's coarser pixels.
    if (!(nearest > 0)) return false;
    return nearest < distance - Math.max(2, distance * 0.01);
  }

  /** Draws the picture again where the camera moved, the canvas changed size, or it is stale. */
  private draw(scene: THREE.Scene, camera: THREE.PerspectiveCamera, version: string): void {
    const size = this.renderer.getSize(new THREE.Vector2());
    const width = Math.max(1, Math.round(size.x * SCALE));
    const height = Math.max(1, Math.round(size.y * SCALE));
    camera.updateMatrixWorld();
    const key = `${version}|${width}x${height}|${camera.matrixWorld.elements.join(',')}|${camera.projectionMatrix.elements.join(',')}`;
    const now = performance.now();
    if (key === this.key && now - this.drawnAt < STALE_MS && this.pixels) return;
    this.key = key;
    this.drawnAt = now;
    if (!this.target || this.width !== width || this.height !== height) {
      this.target?.dispose();
      this.target = new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: true });
      this.width = width;
      this.height = height;
      this.pixels = new Float32Array(width * height * 4);
    }
    // Only the solid meshes are drawn: everything else is hidden for the pass and shown again after it.
    const hiddenForPass: THREE.Object3D[] = [];
    scene.traverse((object) => {
      if (object === scene || !object.visible) return;
      const surface = (object as THREE.Mesh).isMesh || (object as THREE.Line).isLine || (object as THREE.Points).isPoints || (object as THREE.Sprite).isSprite;
      if (surface && !solid(object)) { object.visible = false; hiddenForPass.push(object); }
    });
    const before = { target: this.renderer.getRenderTarget(), override: scene.overrideMaterial, background: scene.background, fog: scene.fog, clear: this.renderer.getClearColor(new THREE.Color()), alpha: this.renderer.getClearAlpha(), autoClear: this.renderer.autoClear };
    try {
      scene.overrideMaterial = this.material;
      scene.background = null;
      scene.fog = null;
      this.renderer.setRenderTarget(this.target);
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.autoClear = true;
      this.renderer.clear();
      this.renderer.render(scene, camera);
      this.renderer.readRenderTargetPixels(this.target!, 0, 0, width, height, this.pixels!);
    } finally {
      scene.overrideMaterial = before.override;
      scene.background = before.background;
      scene.fog = before.fog;
      this.renderer.setRenderTarget(before.target);
      this.renderer.setClearColor(before.clear, before.alpha);
      this.renderer.autoClear = before.autoClear;
      for (const object of hiddenForPass) object.visible = true;
    }
  }

  /** The picture is drawn again at the next question (what stands changed). */
  forget(): void {
    this.key = '';
  }

  dispose(): void {
    this.target?.dispose();
    this.material.dispose();
  }
}
