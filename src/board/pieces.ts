/**
 * What stands on the board: tokens, pins and props.
 *
 * A token floats a little above its spot. Without a mini it is a disc (its art on top of a thick coin, Atlas's ring
 * around it) or a standee (its art upright on a round base, turned to face the camera). With a mini there is no
 * disc: the mini stands on the board inside Atlas's ring and moves the way Tabletop's minis always have
 * (`MiniFigure`). A hidden token is half transparent with Atlas's crossed-out eye over it, as the GM sees it in Atlas.
 *
 * A pin is Atlas's pin, kept one size on screen like Atlas's, with its title over it. A prop is a GLB standing on the
 * board, sized to a grid cell.
 */
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { MiniPlacement } from '../assignments';
import { MiniFigure } from '../figure';
import { MINI_BASE_COLOR, MINI_BASE_THICKNESS, miniBaseGeometry } from '../miniBase';
import type { LoadedMini } from '../library';
import type { TokenStyle, PropPlacement } from './boardData';
import { hexCenter, ringDiameter, tokenDiameter } from './geometry';
import { isDowned, type BoardGrid, type BoardIcon, type BoardInk, type BoardPin, type BoardText, type BoardToken } from './mapModel';
import { inkTriangles3d, type InkGround } from './ink3d';
import { PROP_FILL } from './propSize';
import { cutWith, type OpeningCut } from './openingCut';
import type { ResourceDefinition } from './resources';
import { mapIconSvg } from './mapIcons';
import { pinShownName } from './pinIcons';
import { canvasTexture, delayedMarkerTexture, downedMarkerTexture, hiddenMarkerTexture, loadImageTexture, pinTexture, plateTexture } from './textures';

/**
 * How far a token floats over the board, and how thick its disc is, as shares of its diameter. A token with a mini has
 * no disc: the mini stands on the board inside the token's ring.
 */
const DISC_LIFT = 0.15;
const DISC_THICKNESS = 0.12;
/** How high a carried token is held, as a share of its diameter, so a leaning mini never dips into the board. */
const CARRY_HEIGHT = 0.35;
/** How fast it is picked up and set down, per second. */
const CARRY_SPEED = 12;
/** How fast a downed figure falls over, per second. */
const FALL_SPEED = 8;

/**
 * Greys out a material (a downed token, as Atlas greys it): a step added at the end of its shader, switched by a
 * uniform so toggling it needs no recompile.
 */
function setGrey(root: THREE.Object3D, grey: boolean): void {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const data = material.userData as { grey?: number; greyUniform?: { value: number }; greyHooked?: boolean };
      data.grey = grey ? 1 : 0;
      const uniform = data.greyUniform;
      if (uniform) { uniform.value = data.grey; continue; }
      // Hooked the first time it is greyed: a token never downed costs no shader recompile.
      if (data.greyHooked || !grey) continue;
      data.greyHooked = true;
      material.onBeforeCompile = (shader) => {
        const greyUniform = { value: data.grey ?? 0 };
        shader.uniforms.uGrey = greyUniform;
        data.greyUniform = greyUniform;
        shader.fragmentShader = `uniform float uGrey;\n${shader.fragmentShader}`.replace(
          '#include <dithering_fragment>',
          '#include <dithering_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114))), uGrey);',
        );
      };
      material.customProgramCacheKey = () => 'tabletop-grey';
      material.needsUpdate = true;
    }
  });
}
/** The standee's base, as a share of the diameter. */
const STANDEE_BASE = 0.9;
const STANDEE_BASE_THICKNESS = 0.06;
const HIDDEN_OPACITY = 0.5;
/** A pin's size on screen (Atlas: a 20 px radius), and its title's. */
const PIN_PX = 40;
const TITLE_PX = 22;
/** How far a pin floats over the board, in grid cells. */
export const PIN_LIFT = 0.6;

const EDGE_COLOR = 0x2b2118;
/** Where art is clearer than this the disc shows what lies under it, as Atlas draws its art on no coin (the standee is cut the same). */
const ART_CUT = 0.5;
/**
 * A mini's blob shadow: its radius as a share of the token's diameter, how far it falls away from the sun (which
 * shines from the map's top left), and how dark it is.
 */
const BLOB_RADIUS = 0.9;
const BLOB_OFFSET = 0.18;
const BLOB_OPACITY = 0.7;

let blobTexture: THREE.Texture | null = null;

/** A soft round shadow, drawn once and shared by every mini (never freed with a piece). */
function blob(): THREE.Texture {
  if (blobTexture) return blobTexture;
  const canvas = createEl('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d')!;
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(0,0,0,1)');
  gradient.addColorStop(0.55, 'rgba(0,0,0,0.75)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  blobTexture = new THREE.CanvasTexture(canvas);
  return blobTexture;
}

/** What a piece needs from the board each frame. */
export interface PoseContext {
  dt: number;
  now: number;
  /** Screen pixels per world unit at the camera's target, for the minis' lean. */
  zoom: number;
  /** The camera's yaw, which standees turn to face. */
  yaw: number;
  /** The sprite scale of one screen pixel (see `screenScale`). */
  pixel: number;
}

/**
 * Frees a piece's own geometry and materials. Textures are freed only with `ownMaps`: token art and a GLB's textures
 * are shared and outlive the piece, while a pin's drawn canvases are its own. A copy of a GLB shares its geometry
 * too, so it is freed without `ownGeometry`.
 */
function disposeTree(root: THREE.Object3D, ownMaps = false, ownGeometry = true): void {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (ownGeometry) mesh.geometry?.dispose();
    const materials = mesh.material ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : [];
    for (const material of materials) {
      if (ownMaps) (material as THREE.MeshBasicMaterial).map?.dispose();
      material.dispose();
    }
  });
}

export class TokenPiece {
  /** At the token's spot on the board; everything of the token hangs from it. */
  readonly object3d = new THREE.Group();
  /** An invisible column over the token that the pointer hits, mini or not. */
  readonly hitTarget: THREE.Mesh;
  /** Tips the token over when it is downed; the body hangs from it. */
  readonly fall = new THREE.Group();
  /** What stays on the board when the figure falls: the ring and the blob shadow. */
  private readonly ground = new THREE.Group();
  private readonly body = new THREE.Group();
  private fallen = 0;
  private skull: THREE.Sprite | null = null;
  private clock: THREE.Sprite | null = null;
  private readonly materials: THREE.Material[] = [];
  private art: THREE.Texture | null = null;
  private style: TokenStyle = 'disc';
  private figure: MiniFigure | null = null;
  private model: LoadedMini | null = null;
  private placement: MiniPlacement | null = null;
  private standee: THREE.Group | null = null;
  private marker: THREE.Sprite | null = null;
  private token: BoardToken;
  /** Being carried: it rises off the board, and sets down when let go. */
  carried = false;
  /** Whether a mini casts its own shadow or has a soft blob under it (the board's quality). */
  private miniShadows: 'real' | 'blob' = 'blob';
  private blobShadow: THREE.Mesh | null = null;
  private carry = 0;
  /** A thin line from a token standing at a height (Atlas 0.15) down to the floor under it; made when first needed. */
  private drop: THREE.Line | null = null;

  constructor(token: BoardToken, private readonly grid: BoardGrid, private definitions: readonly ResourceDefinition[]) {
    this.token = token;
    this.fall.add(this.body);
    this.object3d.add(this.fall, this.ground);
    this.hitTarget = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 16), new THREE.MeshBasicMaterial({ visible: false }));
    this.hitTarget.userData.tokenId = token.id;
    this.object3d.add(this.hitTarget);
    this.build();
  }

  get id(): string {
    return this.token.id;
  }

  get diameter(): number {
    return tokenDiameter(this.grid, this.token.size);
  }

  /** How high the disc floats: a token with a mini stands on the board. */
  private get lift(): number {
    return this.model ? 0 : this.diameter * DISC_LIFT;
  }

  private get thickness(): number {
    if (this.model) return this.hasBase ? this.diameter * MINI_BASE_THICKNESS : 0;
    return this.diameter * DISC_THICKNESS;
  }

  /** Whether a base is drawn under the mini: the mini stands on top of it. */
  private get hasBase(): boolean {
    return this.model !== null && (this.placement?.base ?? 'none') !== 'none';
  }

  /** The height of the disc's top face over the board, where a mini stands. */
  get top(): number {
    return this.lift + this.thickness;
  }

  /** How tall the token stands upright. */
  private uprightHeight(): number {
    if (this.model && this.placement) {
      const base = (this.diameter * this.placement.scale * 0.9) / this.model.footprint;
      return this.top + this.model.height * base;
    }
    if (this.style === 'standee') return this.diameter * STANDEE_BASE_THICKNESS + this.standeeHeight();
    return this.top;
  }

  /** Whether a downed token tips over: a mini or a standee does; a disc already lies flat. */
  private get tips(): boolean {
    return this.model !== null || this.style === 'standee';
  }

  /** How tall the token is now, for the labels over it: lower as a downed figure falls. */
  figureHeight(): number {
    const upright = this.uprightHeight();
    if (!this.tips) return upright;
    return upright + (this.diameter * 0.45 - upright) * this.fallen;
  }

  get animating(): boolean {
    return (this.figure?.animating ?? false) || this.carry !== (this.carried ? 1 : 0) || this.fallen !== (this.downed ? 1 : 0);
  }

  /** A creature with a defeating resource spent, as Atlas draws it: greyed out, with a skull, and here lying down. */
  get downed(): boolean {
    return isDowned(this.token, this.definitions);
  }

  update(token: BoardToken, definitions: readonly ResourceDefinition[]): void {
    const wasDowned = this.downed;
    const rebuild = token.size !== this.token.size || token.rotation !== this.token.rotation || token.showRing !== this.token.showRing || token.ringColor !== this.token.ringColor || token.hidden !== this.token.hidden;
    this.token = token;
    this.definitions = definitions;
    if (rebuild) this.build();
    else if (wasDowned !== this.downed) this.markDowned();
  }

  /** A clock over the token while its combatant holds its turn back. */
  setDelayed(delayed: boolean): void {
    if (delayed && !this.clock) {
      this.clock = new THREE.Sprite(new THREE.SpriteMaterial({ map: delayedMarkerTexture(), sizeAttenuation: false, depthTest: false, transparent: true }));
      this.clock.renderOrder = 10;
      this.clock.position.y = this.diameter * 0.45;
      this.object3d.add(this.clock);
    } else if (!delayed && this.clock) {
      this.clock.removeFromParent();
      this.clock.material.map?.dispose();
      this.clock.material.dispose();
      this.clock = null;
    }
  }

  /** Whether the clock shows. */
  get delayed(): boolean {
    return this.clock !== null;
  }

  /** Greys the token and shows the skull while it is downed. */
  private markDowned(): void {
    setGrey(this.body, this.downed);
    setGrey(this.ground, this.downed);
    if (this.downed && !this.skull) {
      this.skull = new THREE.Sprite(new THREE.SpriteMaterial({ map: downedMarkerTexture(), sizeAttenuation: false, depthTest: false, transparent: true }));
      this.skull.renderOrder = 10;
      this.skull.position.y = this.diameter * 0.45;
      this.object3d.add(this.skull);
    } else if (!this.downed && this.skull) {
      this.skull.removeFromParent();
      this.skull.material.map?.dispose();
      this.skull.material.dispose();
      this.skull = null;
    }
  }

  setArt(texture: THREE.Texture | null): void {
    if (this.art === texture) return;
    this.art = texture;
    this.build();
  }

  setStyle(style: TokenStyle): void {
    if (this.style === style) return;
    this.style = style;
    this.build();
  }

  /** The mini's own turn in degrees, null for a token with no mini. */
  get miniTurn(): number | null {
    return this.model && this.placement ? this.placement.turn : null;
  }

  /** Turns the mini now (a drag shows it before it is saved). */
  turnMini(turn: number): void {
    if (this.placement) this.placement = { ...this.placement, turn };
  }

  setMini(model: LoadedMini | null, placement: MiniPlacement | null): void {
    if (model === this.model && placement?.mini === this.placement?.mini && placement?.scale === this.placement?.scale && placement?.turn === this.placement?.turn && placement?.base === this.placement?.base) return;
    const changedModel = model !== this.model;
    const changedBase = placement?.base !== this.placement?.base;
    this.model = model;
    this.placement = placement;
    if (changedModel || changedBase || !model) this.build();
  }

  /** Draws the token at (x, y) on the map this frame, standing `stand` over the floor (on a solid prop). */
  pose(x: number, y: number, context: PoseContext, stand = 0): void {
    const goal = this.carried ? 1 : 0;
    this.carry += (goal - this.carry) * (1 - Math.exp(-CARRY_SPEED * context.dt));
    if (Math.abs(goal - this.carry) < 1e-3) this.carry = goal;
    // A downed mini or standee tips over onto its side; a disc is already lying flat.
    const fallGoal = this.downed ? 1 : 0;
    this.fallen += (fallGoal - this.fallen) * (1 - Math.exp(-FALL_SPEED * context.dt));
    if (Math.abs(fallGoal - this.fallen) < 1e-3) this.fallen = fallGoal;
    // It falls toward screen right and lies centred over its own cell, raised by about its thickness.
    const tips = this.tips;
    this.fall.rotation.z = tips ? -this.fallen * (Math.PI / 2) : 0;
    this.fall.position.set(tips ? -this.fallen * (this.uprightHeight() / 2) : 0, tips ? this.fallen * this.diameter * 0.2 : 0, 0);
    if (this.skull) this.skull.scale.setScalar(context.pixel * Math.min(40, this.diameter * 0.5) * 0.6);
    if (this.clock) this.clock.scale.setScalar(context.pixel * Math.min(40, this.diameter * 0.5) * 0.6);
    this.object3d.position.set(x, stand + this.carry * this.diameter * CARRY_HEIGHT, y);
    // A standee faces the camera while it stands; once it has fallen it stays as it lies.
    if (this.standee && this.fallen === 0) this.standee.rotation.y = context.yaw;
    if (this.marker) this.marker.scale.setScalar(context.pixel * Math.min(40, this.diameter * 0.5) * 0.6);
    if (this.figure && this.placement) {
      this.figure.pose({
        x: 0, y: 0, worldX: x, worldY: y, zoom: context.zoom,
        size: this.diameter, scale: this.placement.scale, turn: this.token.rotation + this.placement.turn, dt: context.dt, now: context.now,
      });
    }
    const height = this.figureHeight();
    const radius = ringDiameter(this.grid, this.token.size) / 2;
    this.hitTarget.scale.set(radius, height, radius);
    this.hitTarget.position.y = height / 2;
  }

  /**
   * The line down to the floor under a token that stands `depth` over it (Atlas 0.15's height); none at 0. It hangs
   * from the token, so it follows the figure; the floor is that of the level, or of a solid prop it stands on.
   */
  setDrop(depth: number): void {
    const shown = Number.isFinite(depth) && depth > 0.5;
    if (!shown && !this.drop) return;
    if (!this.drop) {
      const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -1, 0)]);
      this.drop = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, depthWrite: false }));
      this.drop.name = 'height-drop';
      this.drop.renderOrder = 2;
      this.object3d.add(this.drop);
    }
    this.drop.visible = shown;
    if (shown) this.drop.scale.set(1, depth, 1);
  }

  /** How far the drop line reaches down now (0 without one): what the board and its tests read. */
  get dropDepth(): number {
    return this.drop?.visible ? this.drop.scale.y : 0;
  }

  shake(now: number): void {
    this.figure?.shake(now);
  }

  /** A mini's shadow: the model's own (sharp, costs a second drawing of it) or a soft blob under it. */
  setMiniShadows(mode: 'real' | 'blob'): void {
    this.miniShadows = mode;
    if (this.blobShadow) this.blobShadow.visible = mode === 'blob';
    this.figure?.anchor.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.userData.fromMini = true;
      mesh.castShadow = mode === 'real';
    });
  }

  private material(options: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
    const hidden = this.token.hidden;
    const opacity = hidden ? HIDDEN_OPACITY : 1;
    // three tests the alpha after the opacity is applied: scale the cut by it, so a hidden token's art is cut where a shown one's is.
    const alphaTest = options.alphaTest ? options.alphaTest * opacity : options.alphaTest;
    const material = new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.05, ...options, alphaTest, transparent: hidden || options.transparent === true, opacity });
    this.materials.push(material);
    return material;
  }

  private standeeHeight(): number {
    const image = this.art?.image as { width?: number; height?: number } | undefined;
    const aspect = image?.width && image.height ? image.height / image.width : 1;
    return this.diameter * aspect;
  }

  /** Builds the token's meshes for its current style, art, mini and ring. */
  private build(): void {
    this.figure?.dispose();
    this.figure = null;
    disposeTree(this.body);
    this.body.clear();
    disposeTree(this.ground);
    this.ground.clear();
    this.materials.length = 0;
    this.standee = null;
    this.blobShadow = null;
    if (this.marker) {
      this.marker.removeFromParent();
      this.marker.material.map?.dispose();
      this.marker.material.dispose();
      this.marker = null;
    }
    const d = this.diameter;
    const ringColor = new THREE.Color(this.token.ringColor);
    const artColor = this.art ? 0xffffff : ringColor.getHex();

    if (this.style === 'standee' && !this.model) {
      const base = new THREE.Mesh(new THREE.CylinderGeometry((d * STANDEE_BASE) / 2, (d * STANDEE_BASE) / 2, d * STANDEE_BASE_THICKNESS, 48), this.material({ color: this.token.showRing ? ringColor : EDGE_COLOR }));
      base.position.y = (d * STANDEE_BASE_THICKNESS) / 2;
      base.castShadow = true;
      base.receiveShadow = true;
      const height = this.standeeHeight();
      const card = new THREE.Mesh(new THREE.PlaneGeometry(d, height), this.material({ map: this.art, color: artColor, side: THREE.DoubleSide, alphaTest: ART_CUT }));
      card.position.y = d * STANDEE_BASE_THICKNESS + height / 2;
      card.castShadow = true;
      this.standee = new THREE.Group();
      this.standee.add(card);
      this.body.add(base, this.standee);
    } else {
      if (!this.model) {
        const { thickness } = this;
        const coin = new THREE.Mesh(new THREE.CylinderGeometry(d / 2, d / 2, thickness, 64, 1, true), this.material({ color: EDGE_COLOR }));
        coin.position.y = this.lift + thickness / 2;
        coin.castShadow = true;
        coin.receiveShadow = true;
        const face = new THREE.Mesh(new THREE.CircleGeometry(d / 2, 64).rotateX(-Math.PI / 2), this.material({ map: this.art, color: artColor, polygonOffset: true, polygonOffsetFactor: -1, alphaTest: this.art ? ART_CUT : 0 }));
        face.position.y = this.top + 0.05;
        // Atlas turns the art clockwise on screen: about +y that is a negative turn.
        face.rotation.y = -THREE.MathUtils.degToRad(this.token.rotation);
        face.receiveShadow = true;
        // The face, cut out where the art is clear, throws the disc's shadow (the coin is only its edge).
        face.castShadow = true;
        this.body.add(coin, face);
      }
      if (this.model && this.hasBase) {
        const { thickness } = this;
        const base = new THREE.Mesh(miniBaseGeometry(this.placement?.base === 'square' ? 'square' : 'round', d), this.material({ color: MINI_BASE_COLOR, roughness: 0.55, metalness: 0.1 }));
        base.position.y = thickness / 2;
        base.castShadow = true;
        base.receiveShadow = true;
        base.userData.miniBase = true;
        this.body.add(base);
      }
      // A token with a mini stands on the board without a ring.
      if (this.token.showRing && !this.model) {
        const outer = ringDiameter(this.grid, this.token.size) / 2;
        const tube = Math.max(0.5, (outer - d / 2) / 2);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(d / 2 + tube, tube, 12, 64).rotateX(Math.PI / 2), this.material({ color: ringColor, metalness: 0.3, roughness: 0.4 }));
        // Around the disc's top edge; with a mini, lying on the board.
        ring.position.y = this.top;
        ring.castShadow = true;
        // On the ground: a downed figure tips over, its ring stays.
        this.ground.add(ring);
      }
    }

    if (this.model && this.placement) {
      const figure = new MiniFigure();
      figure.attach(this.model);
      const holder = new THREE.Group();
      holder.position.y = this.top;
      holder.add(figure.anchor);
      this.body.add(holder);
      if (this.token.hidden) figure.fade(HIDDEN_OPACITY);
      this.figure = figure;
      const shadow = new THREE.Mesh(
        new THREE.CircleGeometry(d * BLOB_RADIUS, 32).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({
          map: blob(), transparent: true, opacity: BLOB_OPACITY * (this.token.hidden ? HIDDEN_OPACITY : 1), depthWrite: false,
          polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
        }),
      );
      shadow.userData.blobShadow = true;
      // A hair over the board: depth is coarse this far from the camera, so it is also pulled forward when drawn.
      shadow.position.set(d * BLOB_OFFSET, d * 0.01, d * BLOB_OFFSET);
      shadow.renderOrder = -1;
      this.blobShadow = shadow;
      this.ground.add(shadow);
      this.setMiniShadows(this.miniShadows);
    }

    this.markDowned();
    if (this.token.hidden) {
      this.marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: hiddenMarkerTexture(), sizeAttenuation: false, depthTest: false, transparent: true }));
      this.marker.renderOrder = 10;
      this.marker.position.y = this.top + d * 0.2;
      this.object3d.add(this.marker);
    }
  }

  dispose(): void {
    this.figure?.dispose();
    this.figure = null;
    if (this.skull) {
      this.skull.material.map?.dispose();
      this.skull.material.dispose();
    }
    if (this.clock) {
      this.clock.material.map?.dispose();
      this.clock.material.dispose();
    }
    if (this.marker) {
      this.marker.material.map?.dispose();
      this.marker.material.dispose();
    }
    disposeTree(this.body);
    this.hitTarget.geometry.dispose();
    (this.hitTarget.material as THREE.Material).dispose();
    this.object3d.removeFromParent();
  }
}

export class PinPiece {
  readonly object3d = new THREE.Group();
  readonly hitTarget: THREE.Sprite;
  private readonly title: THREE.Sprite | null;
  private readonly titleAspect: number;

  /** Where it stands on the map (a hex pin at its hex's centre), and the height of the ground there as last found (`standAt`). */
  readonly ground: { at: { x: number; y: number }; stand?: { x: number; y: number; version: number; value: number } };
  private readonly lift: number;

  constructor(readonly pin: BoardPin, private readonly grid: BoardGrid) {
    const at = pin.hex && grid.type !== 'square' ? hexCenter(grid, pin.x, pin.y) : { x: pin.x, y: pin.y };
    this.ground = { at };
    this.lift = grid.size * PIN_LIFT;
    this.object3d.position.set(at.x, this.lift, at.y);
    this.hitTarget = new THREE.Sprite(new THREE.SpriteMaterial({ map: pinTexture(pin), sizeAttenuation: false, transparent: true }));
    this.hitTarget.userData.pinId = pin.id;
    this.object3d.add(this.hitTarget);
    const text = pinShownName(pin);
    if (text) {
      const plate = plateTexture(text);
      this.title = new THREE.Sprite(new THREE.SpriteMaterial({ map: plate.texture, sizeAttenuation: false, transparent: true }));
      this.title.center.set(0.5, 0);
      this.titleAspect = plate.width / plate.height;
      this.object3d.add(this.title);
    } else {
      this.title = null;
      this.titleAspect = 1;
    }
  }

  /** Moves the pin to a place of the map (dragged): its ground is found there again. */
  moveTo(x: number, y: number): void {
    const at = this.pin.hex && this.grid.type !== 'square' ? hexCenter(this.grid, x, y) : { x, y };
    this.ground.at = at;
    delete this.ground.stand;
    this.object3d.position.x = at.x;
    this.object3d.position.z = at.y;
  }

  /** Stands the pin on the ground under it: `height`, the top of a raised shape or a solid prop there, or 0 (the floor). */
  standOn(height: number): void {
    this.object3d.position.y = height + this.lift;
  }

  /** Keeps the pin and its title one size on screen. */
  pose(context: PoseContext): void {
    this.hitTarget.scale.setScalar(context.pixel * PIN_PX);
    if (this.title) {
      this.title.scale.set(context.pixel * TITLE_PX * this.titleAspect, context.pixel * TITLE_PX, 1);
      // Over the pin: half the pin and a small gap up, in the sprite's own screen units.
      this.title.center.set(0.5, -((PIN_PX / 2 + 4) / TITLE_PX));
    }
  }

  dispose(): void {
    disposeTree(this.object3d, true);
    this.object3d.removeFromParent();
  }
}

/** How high a carried prop floats, in grid squares. */
const PROP_CARRY = 0.3;

export class PropPiece {
  private lifted = false;
  /** How high it stands: on a solid prop under it, else 0. */
  private base = 0;
  readonly object3d = new THREE.Group();
  readonly hitTarget: THREE.Mesh;
  private model: THREE.Object3D | null = null;
  /** Whether `model` is a copy of a GLB (whose geometry is shared) rather than the placeholder. */
  private fromGlb = false;

  constructor(public placement: PropPlacement, private readonly grid: BoardGrid) {
    this.hitTarget = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 12), new THREE.MeshBasicMaterial({ visible: false }));
    this.hitTarget.userData.propId = placement.id;
    this.object3d.add(this.hitTarget);
    this.place(placement.x, placement.y);
    this.setModel(null);
  }

  get id(): string {
    return this.placement.id;
  }

  /** Stands the prop's GLB on its spot, a cell across at scale 1. Null shows a placeholder box while it loads. */
  setModel(model: LoadedMini | null): void {
    if (this.model) {
      this.model.removeFromParent();
      disposeTree(this.model, false, !this.fromGlb);
    }
    this.fromGlb = model !== null;
    const cell = this.grid.size * PROP_FILL * this.placement.scale;
    let height = cell * 0.5;
    if (model) {
      const copy = cloneSkinned(model.scene);
      const scale = cell / model.footprint;
      copy.scale.setScalar(scale);
      // Materials are cloned so disposing this copy never touches the shared GLB.
      copy.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map((material) => material.clone()) : mesh.material.clone();
      });
      height = model.height * scale;
      this.model = copy;
    } else {
      this.model = new THREE.Mesh(new THREE.BoxGeometry(cell, height, cell), new THREE.MeshStandardMaterial({ color: 0x8a7a66, transparent: true, opacity: 0.5 }));
      this.model.position.y = height / 2;
    }
    this.model.rotation.y = -THREE.MathUtils.degToRad(this.placement.rotation);
    this.object3d.add(this.model);
    this.hitTarget.scale.set(cell / 2, height, cell / 2);
    this.hitTarget.position.y = height / 2;
  }

  place(x: number, y: number): void {
    this.object3d.position.set(x, this.base + (this.carried ? this.grid.size * PROP_CARRY : 0), y);
  }

  /** Stands it on what is under it (the top of a solid prop), or on the floor at 0. */
  setBase(height: number): void {
    this.base = height;
    this.object3d.position.y = height + (this.lifted ? this.grid.size * PROP_CARRY : 0);
  }

  /** Picked up (in Edit mode): it floats a little over the floor, as a token does. */
  set carried(on: boolean) {
    this.lifted = on;
    this.object3d.position.y = this.base + (on ? this.grid.size * PROP_CARRY : 0);
  }

  get carried(): boolean {
    return this.lifted;
  }

  /** Shows the prop at another scale while one is dragged (its placement's scale stays until saved). */
  preview(scale: number | null): void {
    this.object3d.scale.setScalar(scale === null ? 1 : scale / (this.placement.scale || 1));
  }

  /** What a token set on it stands on (its model, or the box while it loads). */
  get body(): THREE.Object3D | null {
    return this.model;
  }

  dispose(): void {
    if (this.model) disposeTree(this.model, false, !this.fromGlb);
    this.hitTarget.geometry.dispose();
    (this.hitTarget.material as THREE.Material).dispose();
    this.object3d.removeFromParent();
  }
}

/** An icon stamp lying on the map, as Atlas stamps it: the glyph alone, in its colour, a cell across. */
export class IconPiece {
  readonly object3d: THREE.Mesh;
  /** The glyph is drawn (it loads from an SVG). */
  ready = false;
  private disposed = false;
  /** Whether the picture being drawn shows it (the players' leaves out what the GM hid): it shows once its glyph is in. */
  private wanted = true;

  /** Shows it in the picture being drawn, or leaves it out; a glyph still loading follows when it is in. */
  show(on: boolean): void {
    this.wanted = on;
    this.object3d.visible = this.ready && on;
  }

  /** `ground` is the height of what stands under it (a raised shape's top), for a stamp on the ground. */
  constructor(readonly icon: BoardIcon, onReady: () => void, ground = 0) {
    const material = new THREE.MeshBasicMaterial({ transparent: true, opacity: icon.opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, side: THREE.DoubleSide });
    material.userData.zoneLit = true;
    material.userData.memoryLit = true;
    const wall = icon.wall;
    // On a wall's top it lies flat at the top's height.
    if (wall?.top) ground = wall.heights[0] ?? 0;
    if (wall && !wall.top) {
      // Stamped on an upright face: standing in it, just off it, upright as drawn there (its turn about the face's normal).
      this.object3d = new THREE.Mesh(new THREE.PlaneGeometry(icon.size, icon.size), material);
      this.object3d.position.set(icon.x + wall.normal.x * 0.6, wall.heights[0] ?? 0, icon.y + wall.normal.y * 0.6);
      this.object3d.rotation.set(0, Math.atan2(wall.normal.x, wall.normal.y), 0);
      this.object3d.rotateZ(-(icon.rotation * Math.PI) / 180);
    } else {
      this.object3d = new THREE.Mesh(new THREE.PlaneGeometry(icon.size, icon.size).rotateX(-Math.PI / 2), material);
      this.object3d.position.set(icon.x, ground + 0.5, icon.y);
      // A stamp's turn (Atlas 0.16), clockwise on screen: the map's y runs along +z, so a clockwise turn is negative about +y.
      this.object3d.rotation.y = -(icon.rotation * Math.PI) / 180;
    }
    this.object3d.renderOrder = 2 + icon.rank * 1e-4;
    this.object3d.visible = false;
    const svg = mapIconSvg(icon.icon, icon.color);
    if (!svg) return;
    void loadImageTexture(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`).then((texture) => {
      if (this.disposed) { texture.dispose(); return; }
      material.map = texture;
      material.needsUpdate = true;
      this.ready = true;
      this.object3d.visible = this.wanted;
      onReady();
    }, () => undefined);
  }

  get id(): string {
    return this.icon.id;
  }

  /** The cut it wears now (the floor under a stamp on the ground has openings), kept for the check. */
  cut: OpeningCut | null = null;

  /** A stamp on the ground is open where the level's floor has openings (`cut`); one on an upright face or a wall's top is left whole. Null puts it whole. */
  setOpenings(cut: OpeningCut | null): void {
    if (this.icon.wall) return;
    this.cut = cut;
    cutWith(this.object3d.material as THREE.Material, cut);
  }

  dispose(): void {
    this.disposed = true;
    disposeTree(this.object3d, true);
    this.object3d.removeFromParent();
  }
}

/** The pixels a text's texture holds per map pixel: sharp when the camera comes close, within a GPU's limits. */
const TEXT_SHARPNESS = 4;
const MAX_TEXT_TEXELS = 2048;

/**
 * A text label lying on the map, as Atlas draws it: its lines in its font and colour, centred on its place, on its box
 * when it has one (the box at the text's opacity, the letters solid), turned clockwise and scaled. Read-only.
 */
export class TextPiece {
  readonly object3d: THREE.Mesh;

  constructor(readonly label: BoardText) {
    const family = /[\s,]/.test(label.fontFamily) && !/["']/.test(label.fontFamily) ? `"${label.fontFamily}"` : label.fontFamily;
    const font = `${label.italic ? 'italic ' : ''}${label.bold ? 'bold ' : ''}${label.fontSize}px ${family}, sans-serif`;
    const measure = createEl('canvas').getContext('2d')!;
    measure.font = font;
    const lines = label.text.split('\n');
    const lineHeight = label.fontSize * 1.25;
    const textWidth = Math.max(1, ...lines.map((line) => measure.measureText(line).width));
    const textHeight = lines.length * lineHeight;
    const pad = label.backgroundColor ? label.padding : 2;
    const width = textWidth + pad * 2;
    const height = textHeight + pad * 2;
    const sharp = Math.min(TEXT_SHARPNESS, MAX_TEXT_TEXELS / width, MAX_TEXT_TEXELS / height);
    const texture = canvasTexture(Math.ceil(width * sharp), Math.ceil(height * sharp), (context) => {
      context.scale(sharp, sharp);
      if (label.backgroundColor) {
        context.globalAlpha = label.opacity;
        context.fillStyle = label.backgroundColor;
        context.beginPath();
        context.roundRect(0, 0, width, height, label.borderRadius);
        context.fill();
        context.globalAlpha = 1;
      }
      context.font = font;
      context.fillStyle = label.color;
      context.textBaseline = 'middle';
      context.textAlign = label.align;
      const x = label.align === 'left' ? pad : label.align === 'right' ? width - pad : width / 2;
      lines.forEach((line, i) => context.fillText(line, x, pad + lineHeight * (i + 0.5)));
    });
    const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    material.userData.zoneLit = true;
    material.userData.memoryLit = true;
    this.object3d = new THREE.Mesh(new THREE.PlaneGeometry(width * label.scale, height * label.scale).rotateX(-Math.PI / 2), material);
    this.object3d.position.set(label.x, 0.6, label.y);
    this.object3d.rotation.y = -THREE.MathUtils.degToRad(label.rotation);
    // In Atlas 0.16's one order of drawings, texts and stamps: a box drawn over a text hides it.
    this.object3d.renderOrder = 2 + label.rank * 1e-4;
  }

  /** The cut it wears now, kept for the check. */
  cut: OpeningCut | null = null;

  /** A text is open where the level's floor has openings (`cut`). Null puts it whole. */
  setOpenings(cut: OpeningCut | null): void {
    this.cut = cut;
    cutWith(this.object3d.material as THREE.Material, cut);
  }

  dispose(): void {
    const material = this.object3d.material as THREE.MeshBasicMaterial;
    material.map?.dispose();
    material.dispose();
    this.object3d.geometry.dispose();
    this.object3d.removeFromParent();
  }
}

/** The stencil numbers see-through ink takes in turn (`InkPiece`). */
let inkStencil = 1;
function nextInkStencil(): number {
  inkStencil = inkStencil >= 255 ? 2 : inkStencil + 1;
  return inkStencil;
}

/** Ink lies just over the map and the grid, under texts (Atlas draws its texts above its drawings). */
const INK_LIFT = 0.55;

/**
 * A drawing lying on the map, as Atlas draws it: a line through its points in its colour and width, round at its ends
 * and corners, dashed or dotted, with its arrowheads, and a closed one's inside. On the board it lies on what stands
 * under it (`ground`: a stroke over a raised shape climbs it), and one painted on an upright face stands in it
 * (`ink3d.ts`). Its `rank` is its place among the map's strokes: a later one lies over an earlier one. Read-only.
 */
export class InkPiece {
  readonly object3d: THREE.Mesh;

  constructor(readonly ink: BoardInk, ground: Omit<InkGround, 'lift'> = { height: null, step: 0 }) {
    const triangles = inkTriangles3d({
      points: ink.points, width: ink.width, closed: ink.closed, fill: ink.fill, holes: ink.holes,
      dash: ink.dash ?? null, ends: ink.ends ?? null, wall: ink.wall ?? null,
    }, { ...ground, lift: INK_LIFT });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(triangles.line, 3));
    const material = new THREE.MeshBasicMaterial({
      color: ink.color, opacity: ink.opacity, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3,
    });
    // Atlas lights its drawings, stamps and texts under the lighting like the floor: they take the zones' light and the remembered look.
    material.userData.zoneLit = true;
    material.userData.memoryLit = true;
    // See-through ink is drawn once over each pixel, as Atlas draws it: where the line crosses itself (a pen's scribble,
    // a corner's two caps) it is no darker. Each such line marks the pixels it drew in the stencil with a number of its
    // own (2 to 255; 1 is the pieces' and dice's outlines) and draws nowhere already marked with it.
    if (ink.opacity < 1) {
      Object.assign(material, {
        stencilWrite: true, stencilRef: nextInkStencil(), stencilFunc: THREE.NotEqualStencilFunc,
        stencilZPass: THREE.ReplaceStencilOp, stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp,
      });
    }
    this.object3d = new THREE.Mesh(geometry, material);
    // In Atlas 0.16's one order of drawings, texts and stamps (`rank`), after the map.
    this.object3d.renderOrder = 2 + ink.rank * 1e-4;
    // A closed drawing's inside (Atlas 0.16): in its colour, solid, or soft (a quarter of it); under its line.
    if (triangles.fill.length > 0) {
      const shape = new THREE.BufferGeometry();
      shape.setAttribute('position', new THREE.Float32BufferAttribute(triangles.fill, 3));
      const paint = new THREE.MeshBasicMaterial({
        color: ink.color, opacity: ink.opacity * (ink.fill === 'soft' ? 0.25 : 1), transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3,
      });
      paint.userData.zoneLit = true;
      paint.userData.memoryLit = true;
      const fill = new THREE.Mesh(shape, paint);
      fill.name = 'fill';
      fill.renderOrder = this.object3d.renderOrder - 0.5e-4;
      this.object3d.add(fill);
    }
  }

  /** The cut it wears now (the floor under a drawing on the ground has openings), kept for the check. */
  cut: OpeningCut | null = null;

  /**
   * A drawing on the ground is open where the level's floor has openings (`cut`): its line and inside are not over a hole. One drawn on an
   * upright face (a wall's) is left whole, the wall is not cut. Null puts it whole.
   */
  setOpenings(cut: OpeningCut | null): void {
    if (this.ink.wall) return;
    this.cut = cut;
    cutWith(this.object3d.material as THREE.Material, cut);
    for (const child of this.object3d.children) if (child instanceof THREE.Mesh) cutWith(child.material as THREE.Material, cut);
  }

  dispose(): void {
    for (const child of this.object3d.children) if (child instanceof THREE.Mesh) { (child.material as THREE.Material).dispose(); child.geometry.dispose(); }
    (this.object3d.material as THREE.Material).dispose();
    this.object3d.geometry.dispose();
    this.object3d.removeFromParent();
  }
}
