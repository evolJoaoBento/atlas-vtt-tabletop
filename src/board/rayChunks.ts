/**
 * A large mesh cut into pieces for rays only. Three's ray test on a mesh tries every triangle once the ray passes its
 * bounding sphere, and the board's walls are one mesh of tens of thousands of triangles spanning the whole map: each
 * look under the Draw tool's line would try them all. Cut into a grid of pieces, each with its own bounding sphere, a
 * ray tries only the triangles of the pieces it passes near.
 *
 * The pieces are never drawn: they share the mesh's materials and its place, and name it as their `source`.
 */
import * as THREE from 'three';

/** A mesh with fewer triangles than this is tested as it is. */
const FEW = 2000;
/** The grid's cells across each way. */
const CELLS = 16;

interface Cut {
  version: number;
  pieces: THREE.Mesh[];
}

const cuts = new WeakMap<THREE.BufferGeometry, Cut>();

/** The mesh a piece was cut from (the piece itself when it was not cut). */
export function sourceOf(object: THREE.Object3D): THREE.Object3D {
  return (object.userData.rayChunkOf as THREE.Object3D | undefined) ?? object;
}

/** What a ray should be tried against for `meshes` (and their meshes within): large ones as their pieces, placed where they are now. */
export function rayTargets(objects: readonly THREE.Object3D[]): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  for (const object of objects) {
    object.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh) { return; }
      const pieces = piecesOf(mesh);
      if (!pieces) { out.push(mesh); return; }
      for (const piece of pieces) {
        piece.matrixWorld.copy(mesh.matrixWorld);
        out.push(piece);
      }
    });
  }
  return out;
}

function piecesOf(mesh: THREE.Mesh): THREE.Mesh[] | null {
  const geometry = mesh.geometry as THREE.BufferGeometry | undefined;
  const position = geometry?.attributes.position as THREE.BufferAttribute | undefined;
  if (!geometry || !position) return null;
  const index = geometry.index;
  const count = index ? index.count : position.count;
  if (count / 3 < FEW) return null;
  const version = position.version + (index ? index.version * 1e6 : 0);
  const known = cuts.get(geometry);
  if (known && known.version === version) return known.pieces;
  const pieces = cut(mesh, geometry, position, index);
  cuts.set(geometry, { version, pieces });
  return pieces;
}

function cut(mesh: THREE.Mesh, geometry: THREE.BufferGeometry, position: THREE.BufferAttribute, index: THREE.BufferAttribute | null): THREE.Mesh[] {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const sizeX = Math.max(1e-6, box.max.x - box.min.x);
  const sizeZ = Math.max(1e-6, box.max.z - box.min.z);
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const groups = Array.isArray(mesh.material) && geometry.groups.length > 0
    ? geometry.groups
    : [{ start: 0, count: index ? index.count : position.count, materialIndex: 0 }];
  // Each cell's triangles, by the material they are drawn with: corner positions, three numbers each.
  const buckets = new Map<string, number[]>();
  const vertex = (i: number): number => (index ? index.getX(i) : i);
  for (const group of groups) {
    const material = group.materialIndex ?? 0;
    const end = Math.min(group.start + group.count, index ? index.count : position.count);
    for (let i = group.start; i + 2 < end; i += 3) {
      const a = vertex(i), b = vertex(i + 1), c = vertex(i + 2);
      const cx = (position.getX(a) + position.getX(b) + position.getX(c)) / 3;
      const cz = (position.getZ(a) + position.getZ(b) + position.getZ(c)) / 3;
      const gx = Math.min(CELLS - 1, Math.max(0, Math.floor(((cx - box.min.x) / sizeX) * CELLS)));
      const gz = Math.min(CELLS - 1, Math.max(0, Math.floor(((cz - box.min.z) / sizeZ) * CELLS)));
      const key = `${gx},${gz},${material}`;
      let bucket = buckets.get(key);
      if (!bucket) { bucket = []; buckets.set(key, bucket); }
      for (const v of [a, b, c]) bucket.push(position.getX(v), position.getY(v), position.getZ(v));
    }
  }
  const pieces: THREE.Mesh[] = [];
  for (const [key, corners] of buckets) {
    const material = materials[Number(key.split(',')[2])] ?? materials[0]!;
    const piece = new THREE.BufferGeometry();
    piece.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
    piece.computeBoundingSphere();
    const mesh2 = new THREE.Mesh(piece, material);
    mesh2.matrixAutoUpdate = false;
    mesh2.userData.rayChunkOf = mesh;
    pieces.push(mesh2);
  }
  return pieces;
}
