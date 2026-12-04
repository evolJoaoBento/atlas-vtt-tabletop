/**
 * The player board harness: Tabletop's `playerBoard` mounted as Connect mounts it in a player's tab, with a fake Connect
 * that records what the board asks of it, a Connect scene and board extras, and files that arrive late on demand.
 */
import './dom-polyfill';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { playerBoardFactory, type PlayerBoardHandle, type PlayerBoardHost } from '../src/playerBoard';
import { encodeLayer } from '../src/background/backgroundCodec';
import { emptyLayers, TERRAINS } from '../src/background/backgroundData';
import { backgroundFrame } from '../src/background/terrainHeight';
import { readSpellNote } from '../src/board/spellNotes';
import type { SpellBook, SpellEntry } from '../src/board/spellPicker';
import { searchSpells } from '../src/spellLibrary';
import type { BoardExtras, PlayerDiceResult } from '../src/connectContract';
import { vendoredPack } from '../src/dice/dicePack';
import { DEFAULT_DICE_SETTINGS } from '../src/dice/diceSettings';

function exportGlb(root: THREE.Object3D): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => new GLTFExporter().parse(root, (out) => resolve(out as ArrayBuffer), reject, { binary: true }));
}

async function heroGlb(): Promise<ArrayBuffer> {
  const root = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 1.2, 24), new THREE.MeshStandardMaterial({ color: 0xc0392b }));
  body.position.y = 0.6;
  root.add(body);
  return exportGlb(root);
}

async function treeGlb(): Promise<ArrayBuffer> {
  const root = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.6, 8), new THREE.MeshStandardMaterial({ color: 0x5a3a1a }));
  trunk.position.y = 0.3;
  const crown = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.6, 10), new THREE.MeshStandardMaterial({ color: 0x1f6b2a }));
  crown.position.y = 1.4;
  root.add(trunk, crown);
  return exportGlb(root);
}

function drawn(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  return canvas.toDataURL('image/png');
}

const MAP = 'M'.repeat(43);
const MAP2 = 'N'.repeat(43);
const ART = 'A'.repeat(43);
const GLB = 'G'.repeat(43);
const TEX = 'T'.repeat(43);
const FOGPIC = 'F'.repeat(43);

const scene = {
  sceneId: 's1',
  map: { asset: MAP, width: 1400, height: 1000, cellSize: 70 },
  grid: { type: 'square', size: 70, offsetX: 0, offsetY: 0, color: '#000000', opacity: 0.4, lineType: 'solid', lineWidth: 1, hexNumbers: null, hexNumberOpacity: null },
  tokens: {
    mine: { x: 385, y: 385, size: 1, rotation: 0, layer: 0, image: ART, ring: '#2266ff', conditions: [{ id: 'prone', value: null, name: 'Prone', color: '#aa3300' }], name: 'Anna', hp: { current: 8, max: 10 }, stress: null, mini: { asset: GLB, scale: 1, turn: 0 } },
    theirs: { x: 525, y: 385, size: 1, rotation: 0, layer: 0, image: ART, ring: '#ff2222', conditions: [], name: 'Goblin', hp: null, stress: null },
  },
  fog: { f1: { type: 'rectangle', erase: false, order: 1, x: 1050, y: 0, width: 350, height: 1000 } },
  texts: {}, drawings: {}, widgets: [], initiative: null,
  measurement: { mode: 'metric', unitType: 'feet', unitDistance: 5, ruleDistance: 5, diagonalRule: 'equidistant', rangeBands: [], snapToGrid: true, coneAngle: 53 },
  pins: [{ id: 'pin-1', x: 700, y: 700, label: '1', title: 'Crypt', icon: 'number' }],
};

const extras: BoardExtras = {
  sceneId: 's1',
  walls: [
    { id: 'w1', type: 'solid', p1: { x: 280, y: 280 }, p2: { x: 630, y: 280 }, height: null, material: TEX },
    { id: 'd1', type: 'door', p1: { x: 630, y: 280 }, p2: { x: 700, y: 280 }, height: null, material: null, door: { open: false, swing: 'left', prop: null } },
  ],
  lights: [{ id: 'l1', x: 455, y: 455, height: 1.5, color: '#ffaa55', bright: 10, dim: 25, intensity: 1, animation: null, angle: null, rotation: 0, darkness: false, activeBelowAmbient: null }],
  props: [], materials: [{ id: TEX, scale: 1, maps: { color: TEX } }],
  ambient: 0.4, fogHeight: 1, wallThickness: 0.12,
  lighting: { enabled: true, ambient: 0.4, ambientColor: null },
};

async function main(): Promise<void> {
  const files = new Map<string, string | ArrayBuffer>();
  const late = new Map<string, string | ArrayBuffer>();
  late.set(MAP, drawn(1400, 1000, (context) => { context.fillStyle = '#9c8a6e'; context.fillRect(0, 0, 1400, 1000); }));
  files.set(MAP2, drawn(1000, 800, (context) => { context.fillStyle = '#6e8a9c'; context.fillRect(0, 0, 1000, 800); }));
  files.set(ART, drawn(64, 64, (context) => { context.fillStyle = '#3a8a3a'; context.fillRect(0, 0, 64, 64); }));
  // The picture the GM's fog wears (Atlas 0.22's fog look), as a Connect player is given it: held by asset id. Four plain quarters (red, green over blue, yellow).
  files.set(FOGPIC, drawn(256, 128, (context) => {
    context.fillStyle = '#d02020'; context.fillRect(0, 0, 128, 64);
    context.fillStyle = '#20c020'; context.fillRect(128, 0, 128, 64);
    context.fillStyle = '#2020d0'; context.fillRect(0, 64, 128, 64);
    context.fillStyle = '#e0e020'; context.fillRect(128, 64, 128, 64);
  }));
  files.set(GLB, await heroGlb());
  files.set(TEX, drawn(64, 64, (context) => { context.fillStyle = '#884422'; context.fillRect(0, 0, 64, 64); }));
  const record = {
    moves: [] as unknown[][], pings: [] as unknown[][], lasers: [] as unknown[][], templates: [] as unknown[], pins: [] as string[],
    hovers: [] as unknown[][], toolsChanged: 0, diceResults: [] as PlayerDiceResult[], spells: [] as unknown[], eyeChanged: 0,
    cutsceneOver: [] as number[],
  };
  const pack = vendoredPack();
  const host: PlayerBoardHost = {
    image: (id) => { const file = files.get(id); return typeof file === 'string' ? file : null; },
    model: (id) => { const file = files.get(id); return file instanceof ArrayBuffer ? file : null; },
    sendMove: (id, x, y) => { record.moves.push([id, x, y]); return true; },
    sendLaser: (points, lifted, dt, color) => { record.lasers.push([points.length, lifted, dt.length, color]); return true; },
    sendPing: (x, y) => { record.pings.push([x, y]); return true; },
    sendTemplate: (change) => { record.templates.push(change); return true; },
    sendSpell: (change) => { record.spells.push(change); return true; },
    eyeChanged: () => { record.eyeChanged++; },
    openPin: (pinId) => { record.pins.push(pinId); },
    hover: (id, client, modifier) => { record.hovers.push([id, client !== null, modifier]); },
    toolsChanged: () => { record.toolsChanged++; },
    sendDiceResult: (result) => { record.diceResults.push(result); return true; },
    diceRules: () => null,
    cutsceneOver: () => { record.cutsceneOver.push(performance.now()); },
  };
  const container = document.getElementById('board')!;
  // A player on Obsidian has their own spell notes (`setSpellNotes`); the web page none (null, the start).
  let spellEntries: SpellEntry[] | null = null;
  const spellBook: SpellBook = { search: async (query, limit) => searchSpells(spellEntries ?? [], query, limit) };
  const setSpellNotes = (notes: Array<{ path: string; text: string }> | null): void => {
    spellEntries = notes === null ? null : notes.flatMap(({ path, text }) => {
      const note = readSpellNote(text, path.replace(/^.*\//, '').replace(/( \(\d{4}\))?\.md$/, ''));
      return note ? [{ id: path, note, source: `SRD ${path.split('/')[0]}` }] : [];
    });
  };
  const factory = playerBoardFactory(() => 'medium', () => ({ tiltShift: false, occlusion: false, painted: false, sky: 'dusk' }), { settings: () => DEFAULT_DICE_SETTINGS, pack: () => pack }, () => (spellEntries === null ? null : spellBook));
  const handle: PlayerBoardHandle = factory.create(container, host);
  handle.setPlayers(['me', 'you'], 'me');
  handle.setConnected(true);
  handle.setControlled(['mine']);
  handle.setScene(scene);
  handle.setExtras(extras);
  /** Another player board in the page, as Connect makes one for a player who joins: nothing given to it yet. */
  const spawn = (): { handle: PlayerBoardHandle; board: unknown; container: HTMLElement } => {
    const holder = document.createElement('div');
    holder.style.cssText = 'position:relative;width:1000px;height:640px;';
    document.body.appendChild(holder);
    const made = factory.create(holder, host);
    made.setPlayers(['me', 'you'], 'me');
    made.setConnected(true);
    made.setControlled(['mine']);
    return { handle: made, board: (made as unknown as { board: unknown }).board, container: holder };
  };
  const board = (handle as unknown as { board: { view: THREE.PerspectiveCamera; canvas: HTMLCanvasElement } }).board;
  const project = (x: number, y: number, height = 0): { x: number; y: number } => {
    const point = new THREE.Vector3(x, height, y).project(board.view);
    const rect = board.canvas.getBoundingClientRect();
    return { x: rect.left + ((point.x + 1) / 2) * rect.width, y: rect.top + ((1 - point.y) / 2) * rect.height };
  };
  /** Files the harness holds back: they "arrive" with `deliver`, then the board is told. */
  const deliver = (): void => { for (const [id, file] of late) files.set(id, file); late.clear(); handle.refresh(); };
  /** Holds a map image back for `deliver`: a scene that names it draws without a background until then. */
  const hold = (id: string): void => { const file = files.get(id); if (file === undefined) return; late.set(id, file); files.delete(id); };
  // The GM's painted background as Connect sends it: three layer pictures held as files, a lava lake past the board's right edge.
  const frame = backgroundFrame(scene.map.width, scene.map.height, scene.map.cellSize);
  const layers = emptyLayers();
  const per = layers.size / frame.extent;
  const lava = TERRAINS.find((terrain) => terrain.id === 'lava')!.index;
  const cx = layers.size / 2 + 24 * per, cy = layers.size / 2 - 2 * per, radius = 8 * per;
  for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(layers.size - 1, Math.ceil(cy + radius)); y++) {
    for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(layers.size - 1, Math.ceil(cx + radius)); x++) {
      if (Math.hypot(x - cx, y - cy) <= radius) layers.terrain[y * layers.size + x] = lava;
    }
  }
  const PAINTED = { terrain: 'P'.repeat(43), material: 'Q'.repeat(43), height: 'R'.repeat(43) };
  for (const [key, layer] of [['terrain', layers.terrain], ['material', layers.material], ['height', layers.height]] as const) {
    files.set(PAINTED[key], URL.createObjectURL(new Blob([await encodeLayer(layer, layers.size, document)], { type: 'image/png' })));
  }
  const painted = {
    ...PAINTED, materials: [TEX, ''],
    settings: { patterns: [], height: { low: -2, high: 6 }, liquids: { water: { kind: 'ripples', amount: 0.5, direction: 90, tint: '#2d6b78', clarity: 0.6 }, lava: { kind: 'flow', amount: 0.35, direction: 90, tint: '#ff5a1f', clarity: 0, style: 'crust' }, acid: { kind: 'ripples', amount: 0.45, direction: 90, tint: '#8bd630', clarity: 0.35 } } },
  };
  // The same background with a forest on its right: a props picture (brush 1 over a band of cells) and one tree model, both held as files by asset id.
  const forest = emptyLayers();
  for (let y = Math.floor(layers.size / 2 - 8 * per); y <= Math.ceil(layers.size / 2 + 8 * per); y++) {
    for (let x = Math.floor(layers.size / 2 + 12 * per); x <= Math.ceil(layers.size / 2 + 18 * per); x++) forest.props[y * layers.size + x] = 1;
  }
  const PROPS = 'S'.repeat(43);
  const TREE = 'V'.repeat(43);
  files.set(PROPS, URL.createObjectURL(new Blob([await encodeLayer(forest.props, layers.size, document)], { type: 'image/png' })));
  files.set(TREE, await treeGlb());
  // A thinner band for a props-only change: the forest must be built again from it.
  const thin = emptyLayers();
  for (let y = Math.floor(layers.size / 2 - 8 * per); y <= Math.ceil(layers.size / 2 + 8 * per); y++) {
    for (let x = Math.floor(layers.size / 2 + 12 * per); x <= Math.ceil(layers.size / 2 + 14 * per); x++) thin.props[y * layers.size + x] = 1;
  }
  files.set('W'.repeat(43), URL.createObjectURL(new Blob([await encodeLayer(thin.props, layers.size, document)], { type: 'image/png' })));
  const paintedProps = { ...painted, props: PROPS, settings: { ...painted.settings, props: [{ name: 'Pines', props: [TREE], density: 4, scale: 1 }] } };
  Object.assign(window, { playerTest: { handle, board, record, project, deliver, scene, extras, files, late, hold, spawn, setSpellNotes, painted, paintedProps, PROPS, MAP, MAP2, FOGPIC, ready: true } });
}

main().catch((error: unknown) => { (window as unknown as { boardError: string }).boardError = String(error); console.error(error); });
