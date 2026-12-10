/**
 * The cell the Note Pin tool puts its pin in, lit up on the board as Atlas's map lights it (`HexLinkRenderer`): the
 * accent colour over the cell, its inset outline stroked. On the board it lies on the ground under it, a raised
 * shape's top or a solid prop where one is there, as the pin in its middle stands: each side is cut in short steps,
 * each step at the height of the ground under it.
 */
import * as THREE from 'three';
import type { PinCell } from './pinPlacing';
import { pinChipSprite, pinChipTexture } from './pinChip';

/** Atlas's fill of a highlighted cell, over the accent colour. */
export const PIN_CELL_FILL = 0.28;
/** Above the ground, under the grid's own lines' lift, so the cell is never inside the surface it lies on. */
const LIFT = 0.5;

/** The outline cut in steps of at most `step` map pixels, closed (the first point is not repeated). */
export function steppedOutline(points: ReadonlyArray<{ x: number; y: number }>, step: number): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  points.forEach((from, i) => {
    const to = points[(i + 1) % points.length]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Math.max(1e-6, step)));
    for (let k = 0; k < steps; k++) out.push({ x: from.x + ((to.x - from.x) * k) / steps, y: from.y + ((to.y - from.y) * k) / steps });
  });
  return out;
}

/** The lit cell, lying on the ground `height` says is under each place (map pixels up). */
export function pinCellMesh(cell: PinCell, height: (x: number, y: number) => number, color: string, step: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'atlas-tabletop-pin-cell';
  const ring = steppedOutline(cell.points, step);
  if (ring.length < 3) return group;
  const centre = ring.reduce((sum, p) => ({ x: sum.x + p.x / ring.length, y: sum.y + p.y / ring.length }), { x: 0, y: 0 });
  const at = (p: { x: number; y: number }): [number, number, number] => [p.x, height(p.x, p.y) + LIFT, p.y];

  // The fill: a fan from the middle, every corner of it on its own ground.
  const fill: number[] = [];
  const middle = at(centre);
  ring.forEach((p, i) => { fill.push(...middle, ...at(p), ...at(ring[(i + 1) % ring.length]!)); });
  // The stroke: a band along the outline, `stroke` wide about it.
  const band: number[] = [];
  const half = cell.stroke / 2;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    const length = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const nx = (-(q.y - p.y) / length) * half;
    const ny = ((q.x - p.x) / length) * half;
    const a = at({ x: p.x + nx, y: p.y + ny }), b = at({ x: q.x + nx, y: q.y + ny }), c = at({ x: q.x - nx, y: q.y - ny }), d = at({ x: p.x - nx, y: p.y - ny });
    band.push(...a, ...b, ...c, ...a, ...c, ...d);
  });
  for (const [positions, opacity, order] of [[fill, PIN_CELL_FILL, 4], [band, 1, 5]] as const) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }));
    mesh.renderOrder = order;
    group.add(mesh);
  }
  // On a hex grid, Atlas's chip stands over the hex's top edge, on the ground there.
  const chip = cell.chip && pinChipTexture(cell.chip);
  if (cell.chip && chip) {
    const top = { x: cell.chip.middle.x, y: cell.chip.middle.y - cell.chip.height / 2 };
    group.add(pinChipSprite(chip, cell.chip, { x: top.x, y: height(top.x, top.y) + LIFT, z: top.y }));
  }
  return group;
}

/** Frees what `pinCellMesh` made. */
export function disposePinCell(group: THREE.Group): void {
  group.removeFromParent();
  group.traverse((node) => {
    const sprite = node as THREE.Sprite;
    if (sprite.isSprite) { sprite.material.map?.dispose(); sprite.material.dispose(); return; }
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  });
}
