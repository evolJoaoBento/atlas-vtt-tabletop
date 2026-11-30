import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { rayTargets, sourceOf } from '../src/board/rayChunks';

test('a large mesh is tried by its pieces: a ray meets it where it meets the mesh, the piece naming the mesh', () => {
  // A wall of many small faces, 2000 wide along x, 100 high, standing at z = 50, moved off the origin.
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(2000, 100, 200, 10), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  wall.position.set(300, 50, 50);
  const scene = new THREE.Scene();
  scene.add(wall);
  scene.updateMatrixWorld(true);
  const targets = rayTargets([wall]);
  assert.ok(targets.length > 1 && targets.every((target) => sourceOf(target) === wall));
  const ray = new THREE.Raycaster(new THREE.Vector3(717, 33, 500), new THREE.Vector3(0, 0, -1));
  const whole = ray.intersectObject(wall, false)[0]!;
  const cut = ray.intersectObjects(targets, false)[0]!;
  assert.ok(cut.point.distanceTo(whole.point) < 1e-6, JSON.stringify([cut.point, whole.point]));
  assert.ok(cut.face && Math.abs(cut.face.normal.z) > 0.99);
  // A small mesh is tried as it is.
  const small = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  assert.deepEqual(rayTargets([small]), [small]);
});
