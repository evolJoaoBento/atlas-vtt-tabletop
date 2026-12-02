/**
 * Atlas's light zones on the 3D board's lighting. A zone is an area whose own ambient light (a level and a tint) replaces the scene's
 * inside its polygon, later zones over earlier ones (`ambientAt`, `lightZoneList`). The board lights with daylight at the scene's ambient
 * level, so a zone is laid over the ground as a flat sheet, on the board's own terms: where the zone is darker than the scene the sheet
 * multiplies the ground by the ratio of the two lights (the zone's tint and level as Atlas shows them, `zoneLightColor`, over the scene's);
 * where it is brighter the sheet adds the difference. A zone that lies under a later one shows only where that one does not reach, so
 * zones never stack. Tokens, walls and props keep the scene's light. Nothing is made while the map has no zone, so the frame pays nothing.
 */
import * as THREE from 'three';
import { zoneLightColor } from '../atlasPort/app/pixi/lighting/lightZoneGeometry';
import { normalizePolygon, shapeParts, subtractShapes, unionShapes } from '../atlasPort/app/lighting/polygonClip';
import { Q_SCALE, type QShape } from '../atlasPort/app/types/shapeTypes';
import { quantizeCoordinate } from '../atlasPort/app/lighting/quantizedPoint';

interface Point { x: number; y: number }
export interface ZoneShape { id?: string; polygon: readonly Point[]; ambient: number; ambientColor?: string }
export interface SceneLight { ambient: number; ambientColor?: string | null }

/** Just over the map and its grid, under what stands on it. */
const LIFT = 0.55;
/** How much of the light a zone adds over the scene shows on the ground: the ground is lit by more than the ambient. */
const ADD_GAIN = 0.6;

/** How a zone changes the ground: multiplied by `color` where it is darker than the scene, or `color` added where it is brighter; null where it is the scene's own light. */
export interface ZoneSheet { mode: 'multiply' | 'add'; color: number }

const channels = (hex: number): [number, number, number] => [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];

export function zoneSheet(zone: Pick<ZoneShape, 'ambient' | 'ambientColor'>, scene: SceneLight): ZoneSheet | null {
  const own = channels(zoneLightColor(zone));
  const base = channels(zoneLightColor({ ambient: scene.ambient, ...(scene.ambientColor ? { ambientColor: scene.ambientColor } : {}) }));
  const brighter = own.some((c, i) => c > base[i]!);
  const darker = own.some((c, i) => c < base[i]!);
  if (!brighter && !darker) return null;
  const lum = (c: number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  if (lum(own) < lum(base)) {
    // The ratio of the two lights, channel by channel (a channel the scene has none of stays dark).
    const ratio = own.map((c, i) => (base[i]! > 0 ? Math.min(1, c / base[i]!) : c > 0 ? 1 : 0));
    return { mode: 'multiply', color: (Math.round(ratio[0]! * 255) << 16) | (Math.round(ratio[1]! * 255) << 8) | Math.round(ratio[2]! * 255) };
  }
  const add = own.map((c, i) => Math.round(Math.max(0, c - base[i]!) * ADD_GAIN));
  return { mode: 'add', color: (add[0]! << 16) | (add[1]! << 8) | add[2]! };
}

const shapeOf = (polygon: readonly Point[]): QShape => normalizePolygon(polygon.flatMap((p) => [quantizeCoordinate(p.x), quantizeCoordinate(p.y)]));

/** Each zone's area as it shows: its polygon less every later zone's (a later zone replaces the earlier one under it). */
export function visibleAreas(zones: readonly ZoneShape[]): QShape[] {
  const shapes = zones.map((zone) => shapeOf(zone.polygon));
  const out: QShape[] = new Array(zones.length);
  let over: QShape = [];
  for (let i = zones.length - 1; i >= 0; i--) {
    out[i] = over.length > 0 ? subtractShapes(shapes[i]!, over) : shapes[i]!;
    over = over.length > 0 ? unionShapes(over, shapes[i]!) : shapes[i]!;
  }
  return out;
}

export class ZoneLight {
  readonly object3d = new THREE.Group();
  private key = '';
  private readonly materials: THREE.Material[] = [];

  constructor() {
    this.object3d.name = 'zone-light';
    this.object3d.visible = false;
  }

  /** Lays the zones over the ground for a scene of this light (none: nothing). Does nothing again for what it already shows. */
  update(zones: readonly ZoneShape[], scene: SceneLight): void {
    const key = zones.length === 0 ? '' : JSON.stringify([scene.ambient, scene.ambientColor ?? null, zones.map((z) => [z.polygon, z.ambient, z.ambientColor ?? null])]);
    if (key === this.key) return;
    this.key = key;
    this.clear();
    if (zones.length === 0) { this.object3d.visible = false; return; }
    const areas = visibleAreas(zones);
    zones.forEach((zone, i) => {
      const sheet = zoneSheet(zone, scene);
      if (!sheet) return;
      const material = new THREE.MeshBasicMaterial({
        color: sheet.color, side: THREE.DoubleSide, transparent: true, depthWrite: false, premultipliedAlpha: sheet.mode === 'multiply',
        blending: sheet.mode === 'multiply' ? THREE.MultiplyBlending : THREE.AdditiveBlending,
      });
      this.materials.push(material);
      for (const part of shapeParts(areas[i]!)) {
        const ring = (flat: readonly number[]): THREE.Vector2[] => {
          const points: THREE.Vector2[] = [];
          for (let k = 0; k < flat.length; k += 2) points.push(new THREE.Vector2(flat[k]! / Q_SCALE, flat[k + 1]! / Q_SCALE));
          return points;
        };
        const outline = ring(part.outline);
        if (outline.length < 3) continue;
        const shape = new THREE.Shape(outline);
        for (const hole of part.holes) if (hole.length >= 6) shape.holes.push(new THREE.Path(ring(hole)));
        const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2), material);
        mesh.position.y = LIFT;
        mesh.renderOrder = 1;
        this.object3d.add(mesh);
      }
    });
    this.object3d.visible = this.object3d.children.length > 0;
  }

  /** How many sheets lie over the ground. */
  get sheets(): number {
    return this.object3d.children.length;
  }

  private clear(): void {
    for (const child of [...this.object3d.children]) {
      (child as THREE.Mesh).geometry.dispose();
      this.object3d.remove(child);
    }
    for (const material of this.materials.splice(0)) material.dispose();
  }

  dispose(): void {
    this.clear();
  }
}
