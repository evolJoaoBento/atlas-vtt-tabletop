/**
 * Browser harness for the 3D board: a made-up map (a drawn background, a square 70 px grid, four tokens: one with a
 * mini, a standee, a hidden one and one whose art is missing; two pins and a prop) on a `Board` with a fake host that
 * records what the board asks of it. Driven by Playwright; not shipped.
 */
import { GM_HIDDEN_LOOK, GM_UNSEEN_STRENGTH } from '../src/atlasPort/app/fog/gmHiddenLook';
import { pouredFloor } from '../src/atlasPort/app/pixi/lighting/roomBucket';
import { roomSizesOf } from '../src/atlasPort/app/stores/roomsSlice';
import { bucketMapOf } from '../src/board/wallBucket';
import { boardHotkeyAction } from '../src/board/boardHotkeys';
import { DEFAULT_MAP_HOTKEYS } from '../src/atlasPort/app/keyboard/mapHotkeys';
import type { TerrainShape } from '../src/board/terrainShapes';
import { DEFAULT_GROUND, type GroundSettings } from '../src/board/ground';
import { equipWindow } from './dom-polyfill';
import * as THREE from 'three';
import { spellReaches, type Spell } from '../src/board/spells';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { Board, type BoardHost } from '../src/board/board';
import { SceneTabBar } from '../src/board/sceneTabBar';
import type { PropPlacement } from '../src/board/boardData';
import { UndoHistory, type UndoStep } from '../src/board/undoHistory';
import { watchAtlasHistory } from '../src/board/undoRecorders';
import { withHistory } from '../src/atlasPort/app/stores/history/historyMiddleware';
import { LIQUID_DEFAULTS, LIQUID_KINDS, readWaterMotion, WaterMask, type LiquidKind, type SavedWaterMask, type WaterMotion } from '../src/board/water';
import { maskOutlines, readLiquids, strokeLiquids, waterSourceOf, type LiquidMasks, type WaterArea, type WaterSource } from '../src/board/liquids';
import { emptyRules } from '../src/board/conditions';
import { QUALITY, readSeeThroughSize } from '../src/board/quality';
import { lookOf } from '../src/board/look';
import { renderBoardCard } from '../src/boardCard';
import { setLanguage } from '../src/i18n';
import { readMap, type BoardMap, type BoardToken } from '../src/board/mapModel';
import { readFog } from '../src/board/fog';
import type { FogHost } from '../src/board/fogTool';
import { CutsceneStudio, type StudioHost } from '../src/cutscene/studio';
import { DEFAULT_CINEMATIC_SETTINGS, readCinematicSettings, type CinematicSettings } from '../src/cutscene/cinematicSettings';
import { levelOfPlace, mapOfPlace, placeAt, type Cutscene } from '../src/cutscene/cutsceneData';
import { CutsceneChannel } from '../src/cutscene/cutsceneRun';
import type { BoardSession } from '../src/connectContract';
import { insideFog } from '../src/board/playerView';
import { AtlasMenu, type MenuEntry } from '../src/board/atlasMenu';
import { AtlasPinTool } from '../src/board/pinTool';
import { BoardDrawTool } from '../src/board/drawTool';
import { BoardDrawBars } from '../src/board/drawToolBar';
import { BoardWallTool } from '../src/board/wallTool';
import { BoardExplored, applyEditTo, exploredGrid } from '../src/board/exploredMemory';
import { decodeExploredMask } from '../packages/atlas-host/src/lighting/exploredMemory';
import { readSceneWeather } from '../src/atlasPort/app/lighting/sceneWeather';
import { PLAIN_FOG_LOOK } from '../src/atlasPort/app/fog/fogLook';
import { BoardFogLookMenu } from '../src/board/fogLookMenu';
import { DEFAULT_EXPLORED_BRUSH, type ExploredEdit } from '../src/atlasPort/app/lighting/exploredEdits';
import { BoardWallBars } from '../src/board/wallToolBar';
import { BoardWeatherMenu } from '../src/board/weatherMenu';
import { readBoardFogLook, readMapLights, readMapWalls } from '../src/board/mapModel';
import { addObjectIn, patchObjectIn, removeObjectsIn } from '../src/atlasPort/app/stores/sceneObjectWrites';
import { BoardDrawSelection } from '../src/board/drawSelection';
import { BoardDrawSelectionBar } from '../src/board/drawSelectionBar';
import { createAnnotationsActions } from '../src/atlasPort/app/stores/annotationsSlice';
import { DEFAULT_DRAW_TOOL } from '../src/atlasPort/app/annotations/annotationTypes';
import { createStore } from 'zustand/vanilla';
import { tokenMenuEntries } from '../src/board/tokenMenu';
import { conditionChange, conditionStep, resetChange } from '../src/board/tokenEdits';
import { defeatedResources } from '../src/board/resources';
import { HP_RESOURCE, type ResourceDefinition, type ResourceValue } from '../src/board/resources';
import { readInitiative, type InitiativeAction } from '../src/board/initiative';
import { applyInitiative } from './fakeTracker';
import { InitiativePanel } from '../src/board/initiativePanel';
import { bannerStateOf, TurnAnnouncer, turnFollowPlan, followTurnTo } from '../src/board/turnBanner';
import { clearAsking, newEnemy, partyRow, trackerCompact, trackerOptionEntries, type TrackerSettings } from '../src/board/trackerOptions';
import { NO_FLIP, type BoardWall, type DoorFlip } from '../src/board/walls';
import { materialDrag, type LoadedMaterial } from '../src/materials';
import { parseMini, type LoadedMini } from '../src/library';
import { DiceTable } from '../src/dice/diceTable';
import { TFile, TFolder } from 'obsidian';
import { BackgroundEditor } from '../src/background/backgroundEditor';
import { BackgroundStore } from '../src/background/backgroundStore';
import { decodeLayer, encodeLayer, renderThumbnail } from '../src/background/backgroundCodec';
import { DEFAULT_BACKGROUND, emptyLayers, TERRAINS } from '../src/background/backgroundData';
import { backgroundFrame } from '../src/background/terrainHeight';
import { chooseAction } from '../src/atlasPort/app/ui/confirmDialog';
import { LootWindow } from '../src/loot/LootWindow';
import { AssetWindow } from '../src/assets/AssetWindow';
import { HOST_BAR_LABELS, hostBar, mapName } from '../src/board/hostBar';
import { PaletteWindow } from '../src/palette/PaletteWindow';
import { HotkeyHelpWindow } from '../src/board/HotkeyHelpWindow';
import { BoardWidgets } from '../src/board/widgetBar';
import { widgetTakes } from '../src/board/widgetKeys';
import { createStore } from 'zustand/vanilla';
import type { PaletteHost } from '../src/palette/paletteHost';
import { tabletopCommands } from '../src/palette/tabletopCommands';
import { boardKey } from '../src/board/atlasTools';
import { areaLightsOf, NO_AREA_LIGHTS } from '../src/board/areaLights';
import { AuraShapes, auraSettingOfMap } from '../src/board/auraShape';
import { marksOfMeasures, measureWrite, type BoardMeasure, type MeasureChange } from '../src/board/boardMeasures';
import { DEFAULT_MEASURE_TOOL, readMeasureToolOptions, type MeasureToolOptions } from '../src/board/measureOptions';
import { placeOnBoard, type BoardSpawnHost } from '../src/assets/boardTarget';
import { TokenWriter } from '../src/board/tokenWriter';
import { readSpellNote } from '../src/board/spellNotes';
import type { SpellBook, SpellEntry } from '../src/board/spellPicker';
import { searchSpells } from '../src/spellLibrary';
import { DEFAULT_RULES, type RollRequest } from '../src/dice/rollRules';
import { RollSession } from '../src/dice/rollSession';
import type { Flick } from '../src/dice/throwInput';
import { BoardDice } from '../src/dice/boardDice';
import { savedRollsAccess } from '../src/dice/savedRollsAccess';
import type { MapViewLike } from '../src/dice/atlasDice';
import { vendoredPack } from '../src/dice/dicePack';
import { DiceTextures } from '../src/dice/diceTextures';
import { DEFAULT_DICE_SETTINGS, readDiceSettings } from '../src/dice/diceSettings';
import { mountSoundControl, webSound } from '../src/web/soundControl';
import { SoundEngine } from '../src/sound/soundEngine';
import { FreeCamera } from '../src/cutscene/freeCamera';
import { CustomSounds } from '../src/sound/customSounds';
import { CATALOG, loadSound } from '../src/sound/catalog';
import { DEFAULT_SOUND_SETTINGS } from '../src/sound/soundSettings';
import { deviceProfile } from '../src/atlasPort/app/platform/deviceProfile';
import { buildSheet } from '../packages/atlas-host/src/sheets/sheets';
import { routeAtlasWindowRolls } from '../src/sheets/atlasPreview';

function exportGlb(root: THREE.Object3D, animations: THREE.AnimationClip[] = []): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => new GLTFExporter().parse(root, (out) => resolve(out as ArrayBuffer), reject, { binary: true, animations }));
}

async function heroGlb(): Promise<ArrayBuffer> {
  const root = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 1.2, 24), new THREE.MeshStandardMaterial({ color: 0xc0392b }));
  body.position.y = 0.6;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 24, 16), new THREE.MeshStandardMaterial({ color: 0xf1c27d }));
  head.position.y = 1.5;
  head.name = 'Head';
  root.add(body, head);
  const idle = new THREE.AnimationClip('Idle', 2, [new THREE.VectorKeyframeTrack('Head.position', [0, 1, 2], [0, 1.5, 0, 0, 1.6, 0, 0, 1.5, 0])]);
  const walk = new THREE.AnimationClip('Walk', 0.6, [new THREE.VectorKeyframeTrack('Head.position', [0, 0.3, 0.6], [0, 1.5, 0, 0, 1.75, 0, 0, 1.5, 0])]);
  return exportGlb(root, [idle, walk]);
}

async function barrelGlb(): Promise<ArrayBuffer> {
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 1, 24), new THREE.MeshStandardMaterial({ color: 0x8b5a2b }));
  barrel.position.y = 0.5;
  const root = new THREE.Group();
  root.add(barrel);
  return exportGlb(root);
}

/** A tree: a brown trunk and a green cone of leaves, taller than it is wide (for the painted props). */
async function treeGlb(): Promise<ArrayBuffer> {
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.6, 10), new THREE.MeshStandardMaterial({ color: 0x6b4a2b }));
  trunk.position.y = 0.3;
  const leaves = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.6, 14), new THREE.MeshStandardMaterial({ color: 0x2f7a3a }));
  leaves.position.y = 1.2;
  const root = new THREE.Group();
  root.add(trunk, leaves);
  return exportGlb(root);
}

/** A low grey boulder. */
async function rockGlb(): Promise<ArrayBuffer> {
  const rock = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), new THREE.MeshStandardMaterial({ color: 0x8a8a90 }));
  rock.scale.set(1, 0.6, 0.8);
  rock.position.y = 0.3;
  const root = new THREE.Group();
  root.add(rock);
  return exportGlb(root);
}

function drawn(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  return canvas.toDataURL('image/png');
}

const background = drawn(1400, 1000, (context) => {
  for (let x = 0; x < 1400; x += 70) for (let y = 0; y < 1000; y += 70) {
    context.fillStyle = (x / 70 + y / 70) % 2 === 0 ? '#9c8a6e' : '#8a7a60';
    context.fillRect(x, y, 70, 70);
  }
  context.fillStyle = '#3d6b8a';
  context.fillRect(980, 140, 280, 210);
});
/** A balcony drawn on a transparent image: an elevation layer shows the map below through what is not drawn. */
const balcony = drawn(1400, 1000, (context) => {
  context.fillStyle = '#c9a66b';
  context.fillRect(280, 140, 490, 280);
  context.fillStyle = '#8a6a3c';
  context.fillRect(280, 140, 490, 12);
});
/** A picture for the fog's look (Atlas 0.22): four plain quarters (red, green, blue, yellow from the top left) so where it lies, how it is turned and where it tiles can be read from the screen. */
const fogPicture = drawn(256, 128, (context) => {
  context.fillStyle = '#d02020'; context.fillRect(0, 0, 128, 64);
  context.fillStyle = '#20c020'; context.fillRect(128, 0, 128, 64);
  context.fillStyle = '#2020d0'; context.fillRect(0, 64, 128, 64);
  context.fillStyle = '#e0e020'; context.fillRect(128, 64, 128, 64);
});
const face = (color: string): string => drawn(128, 128, (context) => {
  context.fillStyle = color;
  context.beginPath();
  context.arc(64, 64, 62, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = '#ffffff';
  context.fillRect(44, 40, 12, 12);
  context.fillRect(72, 40, 12, 12);
});

const token = (over: Partial<BoardToken> & Pick<BoardToken, 'id' | 'x' | 'y'>): BoardToken => ({
  size: 1, rotation: 0, imagePath: null, kind: 'character', name: null, hidden: false, showRing: true, ringColor: '#ffffff',
  showNameplate: true, conditions: [], conditionValues: {}, resources: {}, overriddenMax: [], instanceNumber: null, statblockPath: null, side: null, sees: false, offMap: false, elevation: 0, speed: null, ...over,
});

const wall = (id: string, x1: number, y1: number, x2: number, y2: number, over: Partial<BoardWall> = {}): BoardWall => ({
  id, type: 'solid', p1: { x: x1, y: y1 }, p2: { x: x2, y: y2 }, direction: null, closed: true, locked: false, blocks: null, limited: false, chain: null, ...over,
});

/** A brick pattern standing in for a Poly Haven material. */
function brickMaterial(): LoadedMaterial {
  const texture = new THREE.CanvasTexture((() => {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#d9d2c5';
    context.fillRect(0, 0, 128, 128);
    context.fillStyle = '#a0412d';
    for (let row = 0; row < 4; row++) for (let col = -1; col < 3; col++) context.fillRect(col * 64 + (row % 2) * 32 + 3, row * 32 + 3, 58, 26);
    return canvas;
  })());
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return { name: 'Bricks', apply: (material) => { material.color.set(0xffffff); material.map = texture; } };
}

const map: BoardMap = {
  path: 'harness.atlasmap',
  background: 'bg.png',
  grid: { enabled: true, visible: true, snap: true, type: 'square', size: 70, offsetX: 0, offsetY: 0, opacity: 0.5, lineWidth: 2, color: null, lineType: 'dashed', numbers: 'letter-number', numberOpacity: 0.8 },
  tokenSettings: { showNameplates: false, showInstanceBadges: true, hiddenResources: [] },
  tokens: [
    token({ id: 'hero', x: 245, y: 245, imagePath: 'red.png', name: 'Hero', statblockPath: 'Bestiary/Hero.md', conditions: ['c-poisoned', 'c-frightened'], resources: { hp: { current: 20, max: 27 }, ac: { current: 15, max: 15 }, slots: { current: 2, max: 4 }, ki: { current: 3, max: 5 } } }),
    token({ id: 'gob', x: 525, y: 385, imagePath: 'green.png', name: 'Goblin', resources: { hp: { current: 3, max: 7 } }, instanceNumber: 1 }),
    token({ id: 'gob2', x: 875, y: 385, imagePath: 'green.png', name: 'Goblin', resources: { hp: { current: 7, max: 7 } }, instanceNumber: 2 }),
    token({ id: 'orc', x: 735, y: 525, imagePath: 'red.png', name: 'Orc', hidden: true, resources: { hp: { current: 15, max: 15 } } }),
    token({ id: 'noart', x: 385, y: 665, imagePath: 'missing.png', kind: 'token' }),
    token({ id: 'fallen', x: 1155, y: 525, imagePath: 'red.png', name: 'Fallen', resources: { hp: { current: 0, max: 9 } } }),
    // Inside the fogged room: the GM sees it, players do not.
    token({ id: 'lurker', x: 1015, y: 805, imagePath: 'red.png', name: 'Lurker', resources: { hp: { current: 9, max: 9 } } }),
    // On another floor (Atlas 0.10): kept for the tracker, not drawn, and it does not count as a third goblin.
    token({ id: 'upstairs', x: 245, y: 385, imagePath: 'green.png', name: 'Goblin', instanceNumber: 3, offLevel: true, levelId: 'upper' }),
    token({ id: 'fallenDisc', x: 1225, y: 525, imagePath: 'green.png', name: 'Fallen disc', resources: { hp: { current: 0, max: 9 } } }),
  ],
  rawGrid: null,
  measures: [], measuresElsewhere: [], liquids: [],
  // A room at the bottom of the map: a door in its north wall, a secret door in its south wall, its west wall one-way.
  walls: [
    wall('n1', 455, 840, 525, 840, { chain: 'room' }), wall('door', 525, 840, 595, 840, { type: 'door' }), wall('n2', 595, 840, 665, 840, { chain: 'room' }),
    wall('e', 665, 840, 665, 980, { chain: 'room' }),
    wall('s1', 665, 980, 595, 980, { chain: 'room' }), wall('secret', 595, 980, 525, 980, { type: 'secret-door' }), wall('s2', 525, 980, 455, 980, { chain: 'room' }),
    wall('w', 455, 980, 455, 840, { chain: 'room', direction: 'left' }),
    // Inside the fogged room: players must not see these.
    wall('fogwall', 1000, 800, 1070, 800), wall('fogdoor', 1260, 800, 1300, 800, { type: 'door' }),
  ],
  // A torch and a magic light in the room, and a candle the second goblin carries.
  lights: [
    { id: 'torch', x: 490, y: 875, bright: 20, dim: 40, color: '#ff9a3c', intensity: 1, animation: 'torch', angle: null, rotation: 0, hidden: false, darkness: false, activeBelowAmbient: null, tokenId: null },
    { id: 'magic', x: 630, y: 945, bright: 0, dim: 15, color: '#93c5fd', intensity: 0.8, animation: 'pulse', angle: null, rotation: 0, hidden: false, darkness: false, activeBelowAmbient: null, tokenId: null },
    { id: 'gob2', x: 875, y: 385, bright: 10, dim: 20, color: '#ffd28a', intensity: 1, animation: 'candle', angle: null, rotation: 0, hidden: false, darkness: false, activeBelowAmbient: null, tokenId: 'gob2' },
  ],
  lighting: { enabled: false, ambient: 0.1, ambientColor: null },
  // Four combatants, not fighting yet: the hero (own modifier +2), the two goblins (copies 1 and 2), the hidden orc.
  initiative: readInitiative({
    entries: [
      { id: 'e-hero', tokenId: 'hero', name: 'Hero', initiative: 18, initiativeModifier: 2, imagePath: 'red.png', isActive: false, isNPC: false, order: 0 },
      { id: 'e-gob', tokenId: 'gob', name: 'Goblin', initiative: 12, initiativeModifier: 0, imagePath: 'green.png', isActive: false, isNPC: true, order: 1 },
      { id: 'e-gob2', tokenId: 'gob2', name: 'Goblin', initiative: 9, initiativeModifier: 0, imagePath: 'green.png', isActive: false, isNPC: true, order: 2 },
      { id: 'e-orc', tokenId: 'orc', name: 'Orc', initiative: 5, initiativeModifier: 0, imagePath: 'red.png', isActive: false, isNPC: true, order: 3 },
    ],
    currentIndex: -1, round: 0, isActive: false, config: { autoSort: true },
  }),
  // A fogged room with a corridor erased through it, and a brush stroke beside it.
  fog: [
    { id: 'f1', type: 'rectangle', timestamp: 1, isErasing: false, offsetX: 0, offsetY: 0, x: 980, y: 770, width: 350, height: 210 },
    { id: 'f2', type: 'rectangle', timestamp: 2, isErasing: true, offsetX: 0, offsetY: 0, x: 1085, y: 840, width: 140, height: 70 },
    { id: 'f3', type: 'brush', timestamp: 3, isErasing: false, offsetX: 0, offsetY: 0, points: [{ x: 70, y: 900 }, { x: 280, y: 940 }], brushRadius: 35 },
  ],
  inks: [
    { id: 'd1', points: [{ x: 160, y: 520 }, { x: 260, y: 560 }, { x: 330, y: 520 }, { x: 420, y: 600 }], color: '#d13b3b', width: 8, opacity: 1, rank: 0, layer: 'above' },
    { id: 'd2', points: [{ x: 600, y: 120 }, { x: 760, y: 120 }, { x: 760, y: 220 }, { x: 600, y: 220 }, { x: 600, y: 120 }], color: '#3b7dd1', width: 5, opacity: 0.6, rank: 1, layer: 'above' },
  ],
  texts: [
    { id: 't1', x: 560, y: 560, text: 'The Common Room', fontSize: 28, fontFamily: 'Georgia', color: '#ffe8b0', backgroundColor: '#000000', padding: 8, borderRadius: 6, opacity: 0.55, align: 'center', bold: true, italic: false, rotation: 0, scale: 1 },
    { id: 't2', x: 300, y: 450, text: 'To the\ndocks', fontSize: 22, fontFamily: 'Arial', color: '#ffffff', backgroundColor: null, padding: 8, borderRadius: 0, opacity: 1, align: 'left', bold: false, italic: true, rotation: -30, scale: 1.5 },
  ],
  icons: [
    { id: 'i1', icon: 'flame', x: 630, y: 700, color: '#ff8800', size: 70, opacity: 1 },
    { id: 'i2', icon: 'door-closed', x: 770, y: 700, color: '#ffffff', size: 70, opacity: 0.9 },
  ],
  pins: [
    { id: 'p1', x: 1050, y: 300, notePath: 'Notes/Tavern.md', icon: 'treasure', label: null, hex: false },
    { id: 'p2', x: 1100, y: 700, notePath: 'Notes/Area.md#3. Slanted Room', icon: 'number', label: '3', hex: false },
  ],
};

async function main(): Promise<void> {
  // ?lang=pt opens the board in Portuguese, as Obsidian's language does in the plugin.
  setLanguage(new URLSearchParams(location.search).get('lang'));
  const hero: LoadedMini = await parseMini(await heroGlb());
  const barrel: LoadedMini = await parseMini(await barrelGlb());
  const tree: LoadedMini = await parseMini(await treeGlb());
  const rock: LoadedMini = await parseMini(await rockGlb());
  const images: Record<string, string> = { 'bg.png': background, 'red.png': face('#b03030'), 'green.png': face('#3a8a3a'), 'balcony.png': balcony, 'fogpic.png': fogPicture };
  const snapping = { tokens: true, props: true };
  /** The GM's grey switch, kept by the host as the plugin keeps it in its settings. */
  const gmGrey = { on: true };
  const props: PropPlacement[] = [{ id: 'barrel', glb: 'props/barrel.glb', x: 910, y: 805, rotation: 0, scale: 1 }];
  /** The raised shapes kept (Shapes tool), as the board data keeps them. */
  const shapes: TerrainShape[] = [];
  /** The ground round the map (Board settings, Ground), as the board data keeps it. */
  const groundState = { value: { ...DEFAULT_GROUND } as GroundSettings };
  const record = {
    shapeSaves: 0,
    moves: [] as Array<[string, number, number]>, propMoves: [] as Array<[string, number, number]>, propScales: [] as Array<[string, number]>, propLifts: [] as Array<[string, number]>, added: [] as Array<[string, number, number, unknown?]>,
    notes: [] as string[], menus: [] as string[], propMenus: [] as string[], previews: [] as string[], warnings: [] as string[],
    copies: [] as Array<[string, string, number, number]>, menuActions: [] as unknown[][], initiative: [] as unknown[], shown: [] as string[], conditionsShown: [] as Array<[string, boolean]>,
    placed: [] as Array<[string, number, number]>, cardPreviews: [] as string[], cardHovers: [] as string[], raised: [] as string[],
    heights: [] as unknown[][], doors: [] as string[], wallMenus: [] as string[], paints: [] as Array<[string, string, boolean]>, lightMenus: [] as string[], ambients: [] as number[], forgets: 0, tints: [] as Array<string | null>, lasers: [] as Array<Record<string, unknown>>, fogHeights: [] as number[], thicknesses: [] as number[], toolActions: [] as unknown[], opened: 0, imageReads: [] as string[], sceneTabs: [] as unknown[][],
    /** Resource edits as the host saved them: token, key, the value it held, the value written, max edited. */
    edits: [] as Array<[string, string, ResourceValue, ResourceValue, boolean]>,
    rotations: [] as Array<Array<{ id: string; rotation: number }>>,
    /** Spell rules carried out: tokens moved, tokens summoned, tokens removed, casts claimed. */
    ruleMoves: [] as Array<Array<{ id: string; x: number; y: number }>>, summons: [] as unknown[], removed: [] as string[], clip: [] as Array<[string, ...unknown[]]>, claims: [] as string[],
  };
  /** What the host holds, as Atlas or the file would: edits apply to it. */
  const stored = new Map(map.tokens.map((entry) => [entry.id, structuredClone(entry.resources)]));
  const rules = emptyRules();
  rules.conditions.set('c-poisoned', { name: 'Poisoned', color: '#16a34a', valued: false, icon: 'poison' });
  rules.conditions.set('c-frightened', { name: 'Frightened', color: '#7c3aed', valued: false, icon: 'terror' });
  rules.conditions.set('c-exhaustion', { name: 'Exhaustion', color: '#facc15', valued: true });
  // As DotMM's collection: HP and a static AC on the bars, the rest on wheels.
  const definitions: ResourceDefinition[] = [
    { ...HP_RESOURCE },
    { key: 'ac', name: 'AC', field: 'ac', direction: 'static', color: '#64748b', visibleToPlayers: true },
    { key: 'slots', name: 'Spell Slots', field: 'spell_slots', direction: 'drains', color: '#6366f1', visibleToPlayers: true },
    { key: 'ki', name: 'Ki', field: 'ki', direction: 'fills', color: '#eab308', visibleToPlayers: true },
  ];
  rules.definitions = definitions;
  let fogHeight = 1;
  // Atlas 0.15's movement steps and drag-distance choice, as a feature sets them (none, and always, by default).
  // What a feature changes of the map's measuring rules (range bands, an abstract map); nothing by default.
  let measurementOver: Record<string, unknown> = {};
  let movement: { rules: { steps: Array<{ name: string; multiple: number; color: string }>; countPerTurn: boolean }; speeds: Record<string, number>; late?: Record<string, number> } | null = null;
  // A statblock speed Atlas has not read yet: `late[id]` ms after it is first asked for, it is there (the ask is Atlas's `prepare`).
  const asked: Record<string, number> = {};
  const askedFor: string[] = [];
  let dragDistance: 'always' | 'combat' | 'never' = 'always';
  // Atlas 0.21's "Show toolbar on hover", as a feature sets it (off by default).
  let toolbarAutoHide = false;
  let measureTool: MeasureToolOptions = { ...DEFAULT_MEASURE_TOOL };
  // Atlas's GM view switch (`isGMView` in the store of the Atlas view holding the map): null stands for an Atlas without one; `sets` records what the board wrote.
  const gmViewSwitch: { on: boolean | null; sets: boolean[] } = { on: true, sets: [] };
  // Whether the pointer is a finger (Atlas's coarse pointer): the lighting peek's button is there only then.
  const pointer = { coarse: false };
  let keptMeasures: BoardMeasure[] = [];
  const auraShapes = new AuraShapes();
  let nextMeasureId = 1;
  const syncKeptMeasures = (): void => {
    const shown = (board as unknown as { map: BoardMap }).map;
    shown.measures = keptMeasures;
    const tokens = new Map(shown.tokens.map((entry) => [entry.id, entry]));
    const measured = host.measurement() as { unitDistance: number; diagonalRule: never };
    const auraSetting = auraSettingOfMap(shown, { unitDistance: measured.unitDistance, diagonalRule: measured.diagonalRule });
    auraShapes.keep(new Set(keptMeasures.map(({ id }) => id)));
    board.receiveTemplates(marksOfMeasures(keptMeasures, {
      aura: (id, record) => auraShapes.mark(id, record, auraSetting),
      cell: shown.grid.size,
      accent: '#7c5cff',
      tokenAt: (id) => { const found = tokens.get(id); return found ? { x: found.x, y: found.y } : null; },
      unseen: (id) => tokens.get(id)?.hidden !== false,
    }));
    // The light the areas give, as the view feeds it (`BoardView.showMeasures`).
    board.receiveAreaLights(shown.lighting.enabled ? areaLightsOf(keptMeasures, { tokens, measurement: { unitDistance: 5, coneAngle: 90 }, cell: shown.grid.size }) : NO_AREA_LIGHTS);
  };
  const applyMeasureChange = (change: MeasureChange): void => {
    const write = measureWrite(change, keptMeasures, null);
    const before = keptMeasures.map((entry) => structuredClone(entry));
    if ('add' in write) {
      const id = `m_${nextMeasureId++}`;
      keptMeasures = [...keptMeasures, { id, record: { id, kind: 'measure', ...(write.add as Record<string, unknown>) } as never }];
    } else {
      const drop = new Set(write.remove);
      if (drop.size === 0) return;
      keptMeasures = keptMeasures.filter((entry) => !drop.has(entry.id));
    }
    const after = keptMeasures.map((entry) => structuredClone(entry));
    syncKeptMeasures();
    history.push({
      paths: [waterPath],
      label: 'add' in write ? 'measure' : 'clear measures',
      undo: () => { keptMeasures = before.map((entry) => structuredClone(entry)); syncKeptMeasures(); return true; },
      redo: () => { keptMeasures = after.map((entry) => structuredClone(entry)); syncKeptMeasures(); return true; },
    });
  };
  // A kept measurement edited on the board (its handle and popover): what Atlas's `updateMeasure` / `deleteMeasure` do, each one step of history; `update: false` stands for an Atlas without `updateMeasure`.
  const measureEdit = { update: true, log: [] as string[] };
  const editKept = (change: (list: BoardMeasure[]) => BoardMeasure[], label: string): void => {
    const before = keptMeasures.map((entry) => structuredClone(entry));
    keptMeasures = change(keptMeasures);
    const after = keptMeasures.map((entry) => structuredClone(entry));
    syncKeptMeasures();
    history.push({
      paths: [waterPath], label,
      undo: () => { keptMeasures = before.map((entry) => structuredClone(entry)); syncKeptMeasures(); return true; },
      redo: () => { keptMeasures = after.map((entry) => structuredClone(entry)); syncKeptMeasures(); return true; },
    });
  };
  const updateKept = (id: string, changes: Record<string, unknown>): void => {
    if (!measureEdit.update) return;
    measureEdit.log.push(`update ${id} ${Object.keys(changes).join(',')}`);
    editKept((list) => list.map((entry) => {
      if (entry.id !== id) return entry;
      const next: Record<string, unknown> = { ...(entry.record as unknown as Record<string, unknown>), ...changes };
      for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
      return { id, record: next as never };
    }), 'measure');
  };
  /** Tokens a Connect player controls (what the GM board asks Connect). */
  const controlled = new Set<string>();
  let wallThickness = 0.12;
  let hosting = false;
  /** Tells the cutscene source the GM's camera moved (set once the studio exists). */
  let cutsceneCameraMoved: () => void = () => {};
  const wallPaint = new Map<string, string>();
  const doorProps = new Map<string, string>();
  const doorFlips = new Map<string, DoorFlip>();
  const wallHeights = new Map<string, number>();
  const wallWidthsKept = new Map<string, number>();
  const windowSpans = new Map<string, { bottom: number; top: number }>();
  // The toolbar's modes, off unless a check turns them on (the other checks see every tool).
  const modes: { on: boolean; mode: 'play' | 'edit' } = { on: false, mode: 'play' };
  // The cutscene studio, once it exists: Cinematic is its gallery or editor being open (never kept in `modes`), as in BoardView.
  let cinematicStudio: { readonly cinematic: boolean; openGallery(): void; leaveCinematic(): void } | null = null;
  const lightHeights = new Map<string, number>();
  let ambientLevel = 1;
  let tintKept: string | null = null;
  let menu: AtlasMenu | null = null;
  const initiative = new Set<string>();
  let players: Window | null = null;
  let laser = { color: '#ff0059', size: 16 };
  // The dice settings the board and its dice read; the Board settings tick changes `autoRoll`.
  // Kept in the page's storage, as Tabletop keeps its settings in the vault, so a reload of the page shows them kept.
  const kept = (): Partial<typeof DEFAULT_DICE_SETTINGS> => { try { return JSON.parse(window.localStorage.getItem('harness-dice') ?? '{}'); } catch { return {}; } };
  let diceSettings = readDiceSettings({ ...DEFAULT_DICE_SETTINGS, ...kept() });
  const keep = (changes: Partial<typeof DEFAULT_DICE_SETTINGS>): void => {
    diceSettings = { ...diceSettings, ...changes };
    try { window.localStorage.setItem('harness-dice', JSON.stringify({ ...kept(), ...changes })); } catch { /* storage is unavailable */ }
  };
  // The base under the hero's mini, set by the checks (the board reads placements when it syncs).
  let heroBase: 'none' | 'round' | 'square' = 'none';
  // The map's water as these checks' host keeps it (a saved mask and its motion: in the plugin it is Atlas's liquids),
  // each change a step of the undo history, a slider's run of changes one step.
  const history = new UndoHistory();
  const waterPath = 'map.atlasmap';
  type KeptWater = { mask: SavedWaterMask | null; motion: WaterMotion | null };
  const waterStore: KeptWater = { mask: null, motion: null };
  const setWaterStore = (value: KeptWater): void => { waterStore.mask = value.mask; waterStore.motion = value.motion; board.refresh(); };
  const waterStep = (from: KeptWater, to: KeptWater, look: boolean): UndoStep => Object.assign({
    paths: [waterPath], label: look ? 'water look' : 'water',
    undo: () => { setWaterStore(from); return true; },
    redo: () => { setWaterStore(to); return true; },
    ...(look ? { mergeKey: `board:${waterPath}:waterLook`, merge: (earlier: UndoStep) => waterStep((earlier as { from?: KeptWater }).from ?? from, to, look) } : {}),
  }, { from });
  const putWater = (next: KeptWater, look: boolean): void => {
    const before = { ...waterStore };
    if (JSON.stringify(before) === JSON.stringify(next)) return;
    setWaterStore(next);
    history.push(waterStep(before, { ...next }, look));
  };
  // Lava and acid as this host keeps them out of Atlas's record: their outlines (traced as Atlas would keep them) and
  // their motions, not undone.
  const otherLiquids: Record<'lava' | 'acid', { areas: WaterArea[]; motion: WaterMotion | null }> = { lava: { areas: [], motion: null }, acid: { areas: [], motion: null } };
  const keepOthers = (masks: Record<LiquidKind, SavedWaterMask | null>): void => {
    const size = board.mapSize;
    if (!size) return;
    for (const liquid of ['lava', 'acid'] as const) {
      const mask = masks[liquid] ? WaterMask.read(masks[liquid], size.width, size.height, map.grid.size) : null;
      otherLiquids[liquid].areas = mask ? maskOutlines(mask).map((area) => ({ ...area, liquid })) : [];
    }
  };
  const keptWater = (): WaterSource | null => {
    const areas = [...otherLiquids.lava.areas, ...otherLiquids.acid.areas];
    const motions = { ...(otherLiquids.lava.motion ? { lava: otherLiquids.lava.motion } : {}), ...(otherLiquids.acid.motion ? { acid: otherLiquids.acid.motion } : {}) };
    if (!waterStore.mask && !waterStore.motion && areas.length === 0 && Object.keys(motions).length === 0) return null;
    return { mask: waterStore.mask, motion: waterStore.motion, ...(areas.length > 0 ? { areas } : {}), ...motions };
  };
  // The same water kept as Atlas keeps it (`setLiquids`): a record of liquids, of which the brush changes only its
  // own. The board is then handed outlines, and a stroke is kept as the plugin's view keeps it (`strokeLiquids`).
  let liquids: Record<string, Record<string, unknown>> | null = null;
  let liquidCount = 0;
  const setLiquids = (record: Record<string, Record<string, unknown>> | null): void => { liquids = record; board.refresh(); };
  const keepStroke = (masks: Record<LiquidKind, SavedWaterMask | null>, record: Record<string, Record<string, unknown>>): Promise<void> | void => {
    const size = board.mapSize;
    const cell = map.grid.size;
    if (!size) return;
    const painted = {} as LiquidMasks;
    for (const liquid of LIQUID_KINDS) {
      const mask = masks[liquid] ? WaterMask.read(masks[liquid], size.width, size.height, cell) : WaterMask.forMap(size.width, size.height, cell);
      if (!mask) return;
      painted[liquid] = mask;
    }
    const now = readLiquids(record);
    const motion = (liquid: LiquidKind): WaterMotion => now.find((one) => one.liquid === liquid && one.motion)?.motion ?? (liquid === 'water' ? readWaterMotion(waterStore.motion) : otherLiquids[liquid].motion ?? LIQUID_DEFAULTS[liquid]);
    const stroke = strokeLiquids(painted, now, null, { water: motion('water'), lava: motion('lava'), acid: motion('acid') });
    for (const id of stroke.remove) delete record[id];
    for (const liquid of stroke.add) { const id = `brush_${++liquidCount}`; record[id] = { id, kind: 'liquid', ...liquid }; }
    // As the view does when Atlas's store changes; the stroke is kept by the time the promise settles.
    board.refresh();
    return Promise.resolve();
  };
  const travel = (way: 'undo' | 'redo'): void => { void history[way]([waterPath]).then(() => board.refreshToolbar()); };
  // The spell notes searched: none until a test gives them (`setSpellNotes`).
  let spellEntries: SpellEntry[] | null = null;
  const spellBook: SpellBook = { search: async (query, limit) => searchSpells(spellEntries ?? [], query, limit) };
  const setSpellNotes = (notes: Array<{ path: string; text: string }> | null): void => {
    spellEntries = notes === null ? null : notes.flatMap(({ path, text }) => {
      const note = readSpellNote(text, path.replace(/^.*\//, '').replace(/( \(\d{4}\))?\.md$/, ''));
      return note ? [{ id: path, note, source: `SRD ${path.split('/')[0]}` }] : [];
    });
  };
  /** Stands in for the sound engine and records what the board asks of it. */
  const sounds = {
    plays: [] as unknown[][],
    loops: [] as unknown[][],
    /** The keys as the board gave them (each board's own prefix on them). */
    loopKeys: [] as string[],
    /** A closed tab's host gives no engine any more. */
    gone: false,
    /** Another window's engine, once the tab has moved there: the host gives it instead of this one. */
    other: null as unknown,
    listeners: [] as Array<{ listener: unknown; span: number }>,
    /** What the board's own rule for being heard said as each sound was asked (null: no rule given). */
    heards: [] as Array<boolean | null>,
    play(id: string, options?: unknown, heard?: () => boolean) { this.plays.push([id, options]); this.heards.push(heard ? heard() : null); },
    loop(key: string, id: string | null, gain: number) { this.loopKeys.push(key); this.loops.push([key.replace(/^board\d+:/, ''), id, gain]); },
    setListener(listener: unknown, span: number) { this.listeners.push({ listener, span }); },
  };
  // The map's fog as Atlas keeps it (`state.objects.fog`: a record of operations), written by the fog tool's actions, each one
  // step of the undo history. `fogOffers` says which of Atlas's fog actions this stand-in has (a feature turns one off, as
  // Atlas 0.15 has none of cover all and hide rooms).
  let fogRecord: Record<string, Record<string, unknown>> = Object.fromEntries(map.fog.map((operation) => [operation.id, structuredClone(operation) as unknown as Record<string, unknown>]));
  let nextFog = 1;
  const fogOffers = { add: true, clear: true, cover: true, hideRooms: true, reveal: true, hide: true, forget: true };
  const fogState = { gmOpacity: 0.5 as number | null, rooms: { rooms: 0, hidden: 0 }, switches: { fogSnap: true, fogConstrain: false } as Record<string, boolean>, switchesKept: false, adds: [] as unknown[][], notices: [] as string[], fail: false, menuWrites: [] as string[] };
  const setFog = (next: Record<string, Record<string, unknown>>): void => {
    fogRecord = next;
    (board as unknown as { map: BoardMap }).map.fog = readFog(fogRecord);
    board.refresh();
  };
  const writeFog = (label: string, change: (draft: Record<string, Record<string, unknown>>) => void): void => {
    const before = structuredClone(fogRecord);
    const draft = structuredClone(fogRecord);
    change(draft);
    setFog(draft);
    const after = structuredClone(draft);
    history.push({ paths: [waterPath], label, undo: () => { setFog(before); return true; }, redo: () => { setFog(after); return true; } });
  };
  const putFog = (draft: Record<string, Record<string, unknown>>, input: Record<string, unknown>): void => {
    const id = `fog_${nextFog++}`;
    draft[id] = { id, kind: 'fog', timestamp: 1_000_000 + nextFog, offsetX: 0, offsetY: 0, ...input };
  };
  const fogHost: FogHost = {
    offers: () => ({ ...fogOffers }),
    add: async (operations) => {
      fogState.adds.push(structuredClone(operations));
      if (fogState.fail) return false;
      writeFog('fog', (draft) => { for (const operation of operations) putFog(draft, operation as unknown as Record<string, unknown>); });
      return true;
    },
    clear: () => { writeFog('fog removed', (draft) => { for (const id of Object.keys(draft)) delete draft[id]; }); },
    cover: (rect) => {
      if (!rect) return false;
      writeFog('fog', (draft) => putFog(draft, { type: 'rectangle', isErasing: false, ...rect }));
      return true;
    },
    hideRooms: () => fogState.rooms,
    // Atlas 0.18's store actions of the fog menu, as its fogSlice does them: a revealing lasso with the mark; hiding brings the
    // fog back (a painting operation after every other); forgetting takes the mark off.
    reveal: (outlines) => {
      fogState.menuWrites.push(`reveal ${outlines.length}`);
      writeFog('fog revealed', (draft) => { for (const outline of outlines) if (outline.length >= 3) putFog(draft, { type: 'lasso', isErasing: true, points: outline.map(({ x, y }) => ({ x, y })), area: {} }); });
    },
    hide: (id) => {
      fogState.menuWrites.push(`hide ${id}`);
      writeFog('fog hidden', (draft) => {
        const area = draft[id];
        if (!area || !('area' in area)) return;
        const { area: _mark, ...plain } = area;
        draft[id] = { ...plain, isErasing: false, timestamp: Math.max(...Object.values(draft).map((operation) => operation.timestamp as number)) + 1 };
      });
    },
    forget: (id) => {
      fogState.menuWrites.push(`forget ${id}`);
      writeFog('revealed fog forgotten', (draft) => { const area = draft[id]; if (area) delete area.area; });
    },
    gmOpacity: () => fogState.gmOpacity,
    setGmOpacity: (opacity) => { fogState.gmOpacity = opacity; },
    switchOn: (id) => (fogState.switchesKept ? fogState.switches[id] ?? null : null),
    setSwitch: (id, on) => { if (!fogState.switchesKept) return false; fogState.switches[id] = on; return true; },
    brushKeys: () => ', .',
    notice: (text) => { fogState.notices.push(text); },
  };
  // The saved painted backgrounds the Painted ground offers, kept fresh for the host's synchronous `backgrounds()`.
  let backgroundList: readonly { folder: string; name: string; thumb: string | null }[] = [];
  const host: BoardHost = {
    fog: fogHost,
    fogHotkey: () => 'F',
    fogMenu: (entries, event, onClose) => {
      menu?.close();
      menu = new AtlasMenu(document, () => entries, { x: event.clientX, y: event.clientY }, (element, name) => { element.dataset.icon = name; }, () => { menu = null; onClose(); });
    },
    spellBook: () => (spellEntries === null ? null : spellBook),
    water: () => (liquids ? waterSourceOf(readLiquids(liquids), null, { ...(otherLiquids.lava.motion ? { lava: otherLiquids.lava.motion } : {}), ...(otherLiquids.acid.motion ? { acid: otherLiquids.acid.motion } : {}) }) : keptWater()),
    saveWater: (masks) => {
      if (liquids) return keepStroke(masks, liquids);
      keepOthers(masks);
      putWater({ mask: masks.water, motion: waterStore.motion }, false);
      board.refresh();
    },
    // Without water yet the motion is only remembered, for the first stroke.
    saveWaterMotion: (motion, liquid) => {
      if (liquid !== 'water') { otherLiquids[liquid].motion = motion; return; }
      if (waterStore.mask) putWater({ mask: waterStore.mask, motion }, true); else waterStore.motion = motion;
    },
    undo: () => travel('undo'),
    redo: () => travel('redo'),
    canUndo: () => history.canUndo([waterPath]),
    canRedo: () => history.canRedo([waterPath]),
    readImage: async (path) => { record.imageReads.push(path); return images[path] ?? null; },
    // Atlas 0.11's Mosaic Canvas: a map of 65,535 pixels a side arrives as a small picture and the size it stands for.
    readPicture: async (path) => {
      if (path !== 'mosaic.png') return null;
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 512;
      const context = canvas.getContext('2d')!;
      const paint = context.createLinearGradient(0, 0, 512, 512);
      paint.addColorStop(0, '#2f5d3a');
      paint.addColorStop(1, '#8a6b3c');
      context.fillStyle = paint;
      context.fillRect(0, 0, 512, 512);
      return { bitmap: await createImageBitmap(canvas), width: 65535, height: 65535 };
    },
    readMini: async (path) => {
      // Painted props: a tree, a rock, and a file that is gone.
      if (path.includes('gone')) throw new Error('the file is gone');
      return path.includes('barrel') ? barrel : path.includes('tree') ? tree : path.includes('rock') ? rock : hero;
    },
    placement: (id) => (id === 'hero' || id === 'fallen' ? { mini: 'minis/hero.glb', scale: 1, turn: 0, ...(heroBase === 'none' ? {} : { base: heroBase }) } : null),
    style: (id) => (id === 'gob' ? 'standee' : 'disc'),
    props: () => props,
    shapes: () => shapes,
    ground: () => groundState.value,
    setGround: (settings) => { groundState.value = settings; queueMicrotask(() => board.refresh()); },
    backgrounds: () => backgroundList,
    // Making a new background opens the gallery in Obsidian; here it is counted.
    newBackground: () => { const w = window as unknown as { newBackgroundCalls?: number }; w.newBackgroundCalls = (w.newBackgroundCalls ?? 0) + 1; },
    // A slot naming a material folder the gallery does not hold reads as gone (null).
    readBackground: async (ref) => {
      const loaded = await backgrounds.load(ref);
      return loaded ? { ...loaded, materials: loaded.settings.materials.map((path) => (['materials/brick', 'materials/stone'].includes(path) ? path : null)) } : null;
    },
    saveShape: (shape) => { const at = shapes.findIndex((one) => one.id === shape.id); if (at >= 0) shapes[at] = shape; else shapes.push(shape); record.shapeSaves += 1; queueMicrotask(() => board.refresh()); },
    removeShape: (id) => { const at = shapes.findIndex((one) => one.id === id); if (at >= 0) shapes.splice(at, 1); queueMicrotask(() => board.refresh()); },
    rules: () => rules,
    moveToken: (id, x, y) => { record.moves.push([id, x, y]); },
    // As one move each (what the board did without it), and kept as one batch.
    moveTokens: (moves) => { for (const move of moves) record.moves.push([move.id, move.x, move.y]); record.ruleMoves.push(moves.map((move) => ({ ...move }))); },
    claimSpell: (id) => { if (record.claims.includes(id)) return false; record.claims.push(id); return true; },
    summonTokens: (tokens) => { record.summons.push(JSON.parse(JSON.stringify(tokens))); return tokens.map((_, k) => (k === 0 ? 'gob' : `summoned${k}`)); },
    removeTokens: (ids) => { record.removed.push(...ids); },
    copyTokens: async (ids) => { record.clip.push(['copy', [...ids]]); return true; },
    cutTokens: async (ids) => { record.clip.push(['cut', [...ids]]); return true; },
    pasteTokens: async (at) => { record.clip.push(['paste', { ...at }]); return ['hero', 'orc']; },
    duplicateTokens: async (ids) => { record.clip.push(['duplicate', [...ids]]); return [...ids]; },
    moveProp: (id, x, y) => { record.propMoves.push([id, x, y]); },
    scaleProp: (id, scale) => { record.propScales.push([id, scale]); },
    liftProp: (id, lift) => { record.propLifts.push([id, lift]); },
    snapProps: () => snapping.props,
    gmGrey: () => gmGrey.on,
    setGmGrey: (on) => { gmGrey.on = on; },
    setWallEdges: (edges) => { (board as unknown as { quality: { edges: string } }).quality.edges = edges; },
    setMovement: (value: typeof movement) => { movement = value; for (const id of Object.keys(asked)) delete asked[id]; askedFor.length = 0; },
    speedAsks: () => [...askedFor],
    setSnap: (kind, on) => { snapping[kind] = on; if (kind === 'tokens') ((board as unknown as { map: BoardMap }).map.grid as { snap: boolean }).snap = on; },
    addProp: (glb, x, y, look) => { record.added.push([glb, x, y, look]); },
    openNote: (path) => { record.notes.push(path); },
    // The token menu the board's tab opens, with the same entries; its actions change the board and are recorded.
    tokenMenu: (id, event) => {
      record.menus.push(id);
      // The map the board shows now: a reload hands it a new one.
      const shown = (): BoardMap => (board as unknown as { map: BoardMap }).map;
      const token = () => shown().tokens.find((t) => t.id === id) ?? null;
      const change = (fields: Partial<BoardToken>): void => { const now = token(); if (now) board.changeToken(id, { ...now, ...fields }); };
      const conditions = (fields: { conditions: string[] | undefined; conditionValues?: Record<string, number> | undefined } | null): void => {
        if (fields) change({ conditions: fields.conditions ?? [], conditionValues: fields.conditionValues ?? {} });
      };
      menu?.close();
      menu = new AtlasMenu(document, () => tokenMenuEntries({
        token, rules, settings: () => shown().tokenSettings,
        inInitiative: () => initiative.has(id), pov: () => board.povToken === id, hasMini: () => id === 'hero' || id === 'fallen', miniBase: () => 'none', standee: () => id === 'gob',
        lightHeight: () => (id === 'gob2' ? 1 : null),
        icon: (element, name) => { element.dataset.icon = name; },
        actions: {
          setCondition: (condition, active) => { record.menuActions.push(['condition', condition, active]); conditions(conditionChange(token()!, condition, active)); },
          stepCondition: (condition, delta) => { record.menuActions.push(['step', condition, delta]); conditions(conditionStep(token()!, condition, delta)); },
          setHidden: (hidden) => { record.menuActions.push(['hidden', hidden]); change({ hidden }); },
          setPov: (on) => { board.setPov(on ? id : null); },
          setInitiative: (join) => { record.menuActions.push(['initiative', join]); if (join) initiative.add(id); else initiative.delete(id); },
          assignMini: () => record.menuActions.push(['assignMini']),
          removeMini: () => record.menuActions.push(['removeMini']),
          setBase: (base) => record.menuActions.push(['base', base]),
          setStandee: (standee) => record.menuActions.push(['standee', standee]),
          setLightHeight: (height) => record.menuActions.push(['lightHeight', height]),
          reset: () => { record.menuActions.push(['reset']); const r = resetChange(token()!, rules.definitions); change({ resources: r.resources ?? token()!.resources, conditions: [], conditionValues: {} }); },
          kill: () => { record.menuActions.push(['kill']); change({ resources: defeatedResources(token()!, rules.definitions) ?? token()!.resources }); },
          remove: () => { record.menuActions.push(['delete']); board.changeToken(id, null); },
        },
      }), { x: event.clientX, y: event.clientY }, (element, name) => { element.dataset.icon = name; }, () => { menu = null; });
    },
    propMenu: (id) => { record.propMenus.push(id); },
    statblockPreview: (id) => { record.previews.push(id); },
    copyToken: (id, newId, x, y) => { record.copies.push([id, newId, x, y]); },
    rotateTokens: (turns) => { record.rotations.push(turns.map((turn) => ({ ...turn }))); },
    editResource: (id, key, edit, maxEdited) => {
      const held = stored.get(id)?.[key];
      if (!held) return;
      const next = edit(held);
      stored.get(id)![key] = next;
      record.edits.push([id, key, held, next, maxEdited]);
    },
    controlledByPlayers: (id) => controlled.has(id),
    fogHeight: () => fogHeight,
    setFogHeight: (height) => { fogHeight = height; record.fogHeights.push(height); board.refresh(); },
    wallThickness: () => wallThickness,
    setWallThickness: (thickness) => { wallThickness = thickness; record.thicknesses.push(thickness); board.refresh(); },
    measurement: () => ({ mode: 'metric', unitType: 'feet', unitDistance: 5, diagonalRule: 'equidistant', bands: [], ...measurementOver }),
    movement: () => (movement ? { rules: movement.rules, speedOf: (id: string) => {
      const wait = movement?.late?.[id];
      if (wait !== undefined) { askedFor.push(id); asked[id] ??= performance.now(); return performance.now() - asked[id]! >= wait ? movement?.speeds[id] ?? null : null; }
      return movement?.speeds[id] ?? null;
    } } : null),
    dragDistance: () => dragDistance,
    toolbarAutoHide: () => toolbarAutoHide,
    setDragDistance: (value) => { dragDistance = value; board.refreshToolbar(); },
    measureTool: () => measureTool,
    setMeasureTool: (changes) => { measureTool = readMeasureToolOptions({ ...measureTool, ...changes }); board.refreshToolbar(); },
    measureAction: (change) => applyMeasureChange(change),
    measureWrites: () => ({ update: measureEdit.update, remove: true }),
    updateMeasure: (id, changes) => updateKept(id, changes),
    deleteMeasure: (id) => { measureEdit.log.push(`delete ${id}`); editKept((list) => list.filter((entry) => entry.id !== id), 'measure removed'); },
    measureHotkeys: () => ({ measure: 'M', measureKeep: 'K', gmView: 'Shift + D', diceTray: 'R', diceLog: 'Enter' }),
    // Atlas's map shortcuts as the shell routes them (src/board/boardAtlasTools.ts): the GM view key, which is Shift + D here.
    // Atlas's undo and redo keys (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y) on the board's history, as `boardAtlasTools` binds them.
    atlasKey: (event) => { const undoKey = (event.ctrlKey || event.metaKey) && !event.altKey ? (event.key.toLowerCase() === 'z' ? (event.shiftKey ? 'redo' : 'undo') : event.key.toLowerCase() === 'y' ? 'redo' : null) : null; if (undoKey) { if (board.fogKey(event, undoKey === 'undo') === true) return true; travel(undoKey); return true; } const action = boardHotkeyAction(event, (id) => DEFAULT_MAP_HOTKEYS[id] ?? null); return action === 'gmView' ? board.toggleGmView() : action === 'peek' ? board.peek(true, event.key.toLowerCase()) : action === 'measure' ? board.measureKey(event) : action === 'delete' ? (board.wallKey(event) || board.deleteSelection()) : action === 'wall' ? board.toggleWallTool() : action === 'pin' ? board.togglePinTool() : action === 'draw' ? board.toggleDrawTool() : action === 'erase' ? board.drawEraser() : action === 'brushSmaller' ? board.stepDrawSize(-1) : action === 'brushLarger' ? board.stepDrawSize(1) : false; },
    gmView: () => gmViewSwitch.on,
    coarsePointer: () => pointer.coarse,
    setGmView: (on) => { if (gmViewSwitch.on === null) return false; gmViewSwitch.on = on; gmViewSwitch.sets.push(on); board.gmViewChanged(); return true; },
    warn: (message) => { if (!record.warnings.includes(message)) record.warnings.push(message); },
    // A popup window stands in for Obsidian's pop-out: same process, another document.
    switchLayer: (path) => { record.sceneTabs.push(['layer', path]); },
    layerMenu: (path) => { record.sceneTabs.push(['menu', path]); },
    tablePlaced: (table) => { record.sceneTabs.push(['table', table]); board.setArTable(table); },
    tableRemoved: () => { record.sceneTabs.push(['table-removed']); board.setArTable(null); },
    raiseToken: (id) => { record.raised.push(id); },
    moveTokensToLayer: (ids, path, places, follow) => { record.sceneTabs.push(['toLayer', [...ids], path, ...(places ? [places, follow === true] : [])]); },
    togglePlayerView: () => {
      if (players && !players.closed) {
        board.detachPlayer();
        players.close();
        players = null;
      } else {
        players = window.open('', 'players', 'width=640,height=400');
        if (!players) return;
        equipWindow(players);
        players.document.body.style.cssText = 'margin:0;background:#0f0c0a';
        const stage = players.document.createElement('div');
        stage.style.cssText = 'position:fixed;inset:0';
        players.document.body.appendChild(stage);
        board.attachPlayer(stage);
      }
      board.refreshToolbar();
    },
    playerViewOpen: () => !!players && !players.closed,
    laser: () => laser,
    setLaser: (changes) => { laser = { ...laser, ...changes }; record.lasers.push(changes); },
    autoRoll: () => diceSettings.autoRoll,
    setAutoRoll: (on) => keep({ autoRoll: on }),
    setTiltShift: (on) => { board.setQuality({ ...board.quality, tiltShift: on }); },
    setOcclusion: (on) => { board.setQuality({ ...board.quality, occlusion: on }); },
    setGrade: (on) => { board.setQuality({ ...board.quality, grade: on }); },
    setHalo: (on) => { board.setQuality({ ...board.quality, halo: on }); },
    setSeeThrough: (on) => { board.setQuality({ ...board.quality, seeThrough: on }); },
    setSeeThroughSize: (squares) => { board.setQuality({ ...board.quality, seeThroughSize: readSeeThroughSize(squares) }); },
    setLayerLook: (look) => { board.setQuality({ ...board.quality, layerLook: look }); },
    setLighting: (choice) => { const { painted, sky } = lookOf(choice, 'dusk'); board.setQuality({ ...QUALITY.medium, painted, sky }); },
    initiativeOpen: () => panel.isOpen,
    toggleInitiative: () => panel.setOpen(!panel.isOpen),
    wallMaterial: (id) => wallPaint.get(id) ?? null,
    materialDefaults: () => (window as unknown as { __materialDefaults?: Record<string, string> }).__materialDefaults ?? {},
    wallHeight: (id) => wallHeights.get(id) ?? null,
    windowOf: (id) => windowSpans.get(id) ?? null,
    wallWidth: (id) => wallWidthsKept.get(id) ?? null,
    setWallWidth: (id, squares) => { wallWidthsKept.set(id, squares); board.refresh(); },
    setWindowSpan: (id, span) => { windowSpans.set(id, span); board.refresh(); },
    setWallHeight: (id, squares, whole) => { record.heights.push(['wall', id, squares, whole]); wallHeights.set(id, squares); board.refresh(); },
    setLightHeight: (id, squares) => { record.heights.push(['light', id, squares]); lightHeights.set(id, squares); board.refresh(); },
    doorProp: (id) => doorProps.get(id) ?? null,
    doorFlip: (id) => doorFlips.get(id) ?? NO_FLIP,
    readMaterial: async () => brickMaterial(),
    materials: () => [{ path: 'materials/brick', name: 'brick', thumb: null }, { path: 'materials/stone', name: 'stone', thumb: null }],
    boardMode: () => (modes.on ? (cinematicStudio?.cinematic ? 'cinematic' : modes.mode) : null),
    setBoardMode: (mode) => {
      if (mode === 'cinematic') { cinematicStudio?.openGallery(); return; }
      modes.mode = mode;
      cinematicStudio?.leaveCinematic();
    },
    toggleDoor: (id) => { record.doors.push(id); },
    wallMenu: (id) => { record.wallMenus.push(id); },
    paintWall: (id, material, whole) => {
      record.paints.push([id, material, whole]);
      const walls = (board as unknown as { map: BoardMap }).map.walls;
      const chain = walls.find((w) => w.id === id)?.chain;
      for (const w of whole && chain ? walls.filter((other) => other.chain === chain) : walls.filter((other) => other.id === id)) { if (material) wallPaint.set(w.id, material); else wallPaint.delete(w.id); }
      board.refresh();
    },
    ambient: () => ambientLevel,
    // Atlas's scene lighting, switched off by the 'lighting from Atlas' feature.
    lightingOn: () => (window as unknown as { __lightingOff?: boolean }).__lightingOff !== true,
    setAmbient: (level) => { ambientLevel = level; record.ambients.push(level); board.refresh(); },
    tint: () => tintKept,
    setTint: (color) => { tintKept = color; record.tints.push(color); board.refresh(); },
    clearTint: () => { tintKept = null; record.tints.push(null); board.refresh(); },
    // Atlas's Forget explored areas; the 'forget explored 0.18' feature turns the offer off for an Atlas without it.
    forgetExplored: () => { record.forgets += 1; const before = explored.count; engine.forget(); explored.forgot(before); },
    forgetExploredOffered: () => (window as unknown as { __noForget?: boolean }).__noForget !== true,
    lightHeight: (light) => lightHeights.get(light.id) ?? 1,
    lightMenu: (id) => { record.lightMenus.push(id); },
    hosting: () => hosting,
    cameraMoved: () => cutsceneCameraMoved(),
    sounds: () => (sounds.gone ? null : ((sounds.other ?? sounds) as unknown as SoundEngine)),
    playerAction: (action) => { record.toolActions.push(JSON.parse(JSON.stringify(action))); },
  };
  // Atlas's Note Pin tool (copied, `pinTool.ts`) over a stand-in for the Atlas view's store of this map: Atlas's pin
  // actions write the pins, and the board's map shows them, as the Atlas view's map does. Two notes in the vault to pick.
  const pinNotes = ['Notes/Tavern.md', 'Notes/Area.md'].map((path) => new TFile(path));
  const pinRecord = { opened: [] as string[], adds: [] as unknown[], patches: [] as unknown[], removed: [] as string[] };
  /** Atlas's experimental switches as the Wall tool's Rooms bucket reads them (`roomBucket`), and who listens to Atlas's settings. */
  const bucketSwitch = {
    state: {} as Record<string, boolean>,
    listeners: new Set<() => void>(),
    set(on: boolean) { this.state = { roomBucket: on }; for (const listener of [...this.listeners]) listener(); },
    /** The running Atlas's version: from 0.23 the bucket is no longer experimental. */
    version: '0.21.3',
    setVersion(version: string) { this.version = version; for (const listener of [...this.listeners]) listener(); },
  };
  const pinApp = {
    plugins: { plugins: { 'atlas-vtt': { manifest: { get version() { return bucketSwitch.version; } }, settingsService: { getHotkeys: () => ({}), getSetting: () => ({}), isExperimentalOn: (feature: string) => bucketSwitch.state[feature] === true, getAllSettings: () => ({ experimental: { ...bucketSwitch.state } }), onChange: (listener: () => void) => { bucketSwitch.listeners.add(listener); return () => { bucketSwitch.listeners.delete(listener); }; } } } }, manifests: {} },
    fileManager: { getNewFileParent: () => ({ path: 'Notes' }) },
    loadLocalStorage: () => null, saveLocalStorage: () => {},
    vault: {
      create: async (path: string) => { const file = new TFile(path); pinNotes.push(file); return file; },
      on: () => ({}), offref: () => {}, getAllLoadedFiles: () => pinNotes, getMarkdownFiles: () => pinNotes, getFiles: () => pinNotes,
      getAbstractFileByPath: (path: string) => pinNotes.find((file) => file.path === path) ?? null, getFileByPath: (path: string) => pinNotes.find((file) => file.path === path) ?? null,
    },
    metadataCache: { on: () => ({}), offref: () => {}, getFileCache: () => ({}), getFirstLinkpathDest: (link: string) => pinNotes.find((file) => file.path === link || file.basename === link) ?? null },
    workspace: { on: () => ({}), offref: () => {}, getLeavesOfType: () => [], openLinkText: async (link: string) => { pinRecord.opened.push(link); } },
  };
  const showPins = (pins: Record<string, { id: string; x: number; y: number; notePath: string; icon?: string; label?: string; hex?: boolean }>): void => {
    void board.load({ ...board.map, pins: Object.values(pins).map((pin) => ({ id: pin.id, x: pin.x, y: pin.y, notePath: pin.notePath, icon: pin.icon ?? 'pin', label: pin.label ?? null, hex: pin.hex === true })) });
  };
  // The drawings the store holds, shown on the board as the Atlas view's map file would give them (`readMap`).
  const showDrawings = (objects: { drawings?: object; texts?: object }): void => {
    const read = readMap('map.atlasmap', JSON.stringify({ state: { objects: { tokens: {}, pins: {}, drawings: objects.drawings ?? {}, texts: objects.texts ?? {} } } }));
    // As the board's tab does: laid at once from Atlas's store, ahead of the map's next read.
    if (board.map) { Object.assign(board.map, { inks: read.inks, icons: read.icons, texts: read.texts }); board.annotationsChanged(); }
  };
  const drawRecord = { adds: 0, replaces: 0, writes: 0 };
  /** How many times the scene's weather was written into the store. */
  const weatherRecord = { writes: 0 };
  /** How many times the fog's look was written into the store, and how many of those were undo steps (none: Atlas keeps it out of history). */
  const fogLookRecord = { writes: 0 };
  /** What the Wall tool wrote into the store, by Atlas's own wall actions. */
  const wallRecord = { adds: [] as unknown[], patches: [] as unknown[], removed: [] as string[], edits: [] as unknown[], locked: [] as unknown[] };
  /** A write of the scene's objects as Atlas's immer store hands it: a draft, taken back whole. */
  const sceneWrite = (fn: (draft: Record<string, unknown>) => void): void => {
    const state = pinStore.getState() as { objects: object; selectedIds?: string[]; levels?: unknown; viewedLevel?: unknown };
    const draft = { objects: structuredClone(state.objects), selectedIds: [...(state.selectedIds ?? [])], levels: state.levels, viewedLevel: state.viewedLevel };
    fn(draft as never);
    pinStore.setState({ objects: draft.objects, selectedIds: draft.selectedIds });
  };
  // Under Atlas's own undo history (its middleware), over the drawings, texts and pins: the board's undo takes its steps.
  const pinStore = createStore<Record<string, unknown>>()(withHistory({ objects: 2, exploredEdits: 0 })((set: any, get: any) => ({
    // Atlas's own drawing actions (its annotations slice), over a draft as Atlas's immer store hands it.
    ...createAnnotationsActions((fn) => {
      const state = get() as { objects: object; selectedIds?: string[]; levels?: unknown; viewedLevel?: unknown };
      const draft = { objects: structuredClone(state.objects), selectedIds: [...(state.selectedIds ?? [])], levels: state.levels, viewedLevel: state.viewedLevel };
      fn(draft as never);
      drawRecord.writes += 1;
      set({ objects: draft.objects, selectedIds: draft.selectedIds });
    }, () => get() as never),
    drawTool: { ...DEFAULT_DRAW_TOOL },
    setDrawTool: (changes: Record<string, unknown>) => set({ drawTool: { ...(get().drawTool as object), ...changes } }),
    selectedIds: [],
    setSelection: (ids: string[]) => set({ selectedIds: ids }),
    mapPath: 'map.atlasmap', mapLoaded: true, isGMView: true, activeTool: 'move', levels: [], toolSwitches: {},
    grid: { enabled: true, visible: true, type: 'square', size: 70, offsetX: 0, offsetY: 0 },
    lighting: { enabled: true, ambient: 0.1 },
    // Atlas's explored memory (0.18): the saved mask, the count of edits its undo history moves, and the Explored memory mode's choices.
    exploredEdits: 0, exploredMask: null, exploredMasks: undefined,
    // Atlas 0.22's scene weather: set as its store sets it (read into range, never an undo step), counted for the tests.
    weather: null,
    setSceneWeather: (weather: unknown) => { weatherRecord.writes += 1; set({ weather: readSceneWeather(weather) }); },
    // Atlas 0.22's fog look: set as its store sets it (what it is handed, never an undo step), counted for the tests.
    fogLook: PLAIN_FOG_LOOK,
    setFogLook: (look: unknown) => { fogLookRecord.writes += 1; set({ fogLook: look }); },
    setExploredMask: (dataUrl: string | null) => set({ exploredMask: dataUrl }),
    setExploredEdits: (count: number) => set({ exploredEdits: count }),
    exploredBrush: { ...DEFAULT_EXPLORED_BRUSH },
    setExploredBrush: (changes: Record<string, unknown>) => set({ exploredBrush: { ...(get().exploredBrush as object), ...changes } }),
    // Atlas's light popovers (the board's Wall tool keeps its own open state; these say the Atlas has them).
    openLightPopover: () => {}, closeLightPopover: () => {}, openLightZonePopover: () => {}, closeLightZonePopover: () => {}, openLevelSurfacePopover: () => {}, closeLevelSurfacePopover: () => {},
    objects: { drawings: {}, texts: {}, lights: {}, lightZones: {}, levelSurfaces: {}, walls: Object.fromEntries(map.walls.map((w) => [w.id, { id: w.id, kind: 'wall', type: w.type, p1: w.p1, p2: w.p2, ...(w.chain && { chainId: w.chain }), ...(w.type !== 'solid' && { closed: w.closed }), ...(w.direction && { direction: w.direction }) }])), pins: Object.fromEntries(map.pins.map((pin) => [pin.id, { id: pin.id, kind: 'pin', x: pin.x, y: pin.y, notePath: pin.notePath, icon: pin.icon, ...(pin.label && { label: pin.label }) }])) },
    addNotePin: (x: number, y: number, notePath: string, icon?: string, options: { hex?: boolean } = {}) => {
      const id = `pin-${Object.keys((get().objects as { pins: object }).pins).length + 1}`;
      pinRecord.adds.push({ x, y, notePath, icon, ...options });
      const pins = { ...(get().objects as { pins: Record<string, never> }).pins, [id]: { id, kind: 'pin', x, y, notePath, icon, ...(options.hex && { hex: true }) } };
      set({ objects: { ...(get().objects as object), pins } });
      showPins(pins);
      return id;
    },
    patchObject: (kind: string, id: string, patch: Record<string, unknown>) => {
      if (kind === 'walls' || kind === 'lights' || kind === 'lightZones' || kind === 'levelSurfaces') { wallRecord.patches.push({ kind, id, ...patch }); sceneWrite((draft) => patchObjectIn(draft as never, kind as never, id, patch as never)); return; }
      pinRecord.patches.push({ kind, id, ...patch });
      const all = (get().objects as { pins: Record<string, Record<string, unknown>> }).pins;
      const pins = { ...all, [id]: { ...all[id], ...patch } };
      set({ objects: { ...(get().objects as object), pins } });
      showPins(pins as never);
    },
    removeObjects: (ids: string[]) => {
      const sceneObjects = get().objects as { walls: Record<string, unknown>; lights?: Record<string, unknown>; lightZones?: Record<string, unknown>; levelSurfaces?: Record<string, unknown> };
      if (ids.some((id) => sceneObjects.walls[id] || sceneObjects.lights?.[id] || sceneObjects.lightZones?.[id] || sceneObjects.levelSurfaces?.[id])) { wallRecord.removed.push(...ids); sceneWrite((draft) => removeObjectsIn(draft as never, ids, 'stay')); return; }
      pinRecord.removed.push(...ids);
      const objects = get().objects as { pins: Record<string, never>; drawings: Record<string, never>; texts: Record<string, never> };
      const without = (record: Record<string, never>): Record<string, never> => Object.fromEntries(Object.entries(record).filter(([id]) => !ids.includes(id)));
      const pins = without(objects.pins);
      set({ objects: { ...objects, pins, drawings: without(objects.drawings ?? {}), texts: without(objects.texts ?? {}) } });
      showPins(pins);
    },
    duplicateMapObjects: () => {},
    // Atlas's insert of copies (what duplicate, paste and an Alt-drag end in): fresh ids, the copies selected, their ids returned.
    insertMapObjects: (content: { drawings: Record<string, unknown>[] }) => {
      const ids: string[] = [];
      const drawings = { ...(get().objects as { drawings: Record<string, unknown> }).drawings };
      for (const drawing of content.drawings) { const id = `copy-${Object.keys(drawings).length + 1}`; drawings[id] = { ...drawing, id }; ids.push(id); }
      set({ objects: { ...(get().objects as object), drawings }, selectedIds: ids });
      return ids;
    },
    setViewedLevel: () => {},
    setToolSwitch: (id: string, on: boolean) => set({ toolSwitches: { ...(get().toolSwitches as object), [id]: on } }),
    // Atlas's lighting tool's choices, and its wall actions over its own writes (the same ones its store runs).
    lightingTool: { mode: 'rooms', drawMode: 'point-to-point', lightPreset: null },
    setLightingTool: (changes: Record<string, unknown>) => set({ lightingTool: { ...(get().lightingTool as object), ...changes } }),
    // Atlas's rooms mode's choices (its store's `roomTool`, `setRoomTool`): the stroke's action and shape, its stabilization.
    roomTool: { action: 'carve', shape: 'rectangle', bucketSensitivity: 5, stabilize: false },
    setRoomTool: (changes: Record<string, unknown>) => { const { brushSize, bucketRadius, ...tool } = changes; set({ roomTool: { ...(get().roomTool as object), ...tool }, ...(brushSize !== undefined || bucketRadius !== undefined ? { roomSizes: { brushSize: brushSize ?? 32, bucketRadius: bucketRadius ?? 224 } } : {}) }); },
    addObject: (kind: string, data: Record<string, unknown>) => {
      let id = '';
      wallRecord.adds.push({ kind, ...data });
      sceneWrite((draft) => { id = addObjectIn(draft as never, kind as never, data as never); });
      return id;
    },
    editWalls: (remove: string[], add: Record<string, unknown>[]) => {
      const ids: string[] = [];
      wallRecord.edits.push({ remove, add });
      sceneWrite((draft) => { removeObjectsIn(draft as never, remove, 'stay'); for (const data of add) ids.push(addObjectIn(draft as never, 'walls', data as never)); });
      return ids;
    },
    toggleDoor: (id: string) => {
      const wall = (get().objects as { walls: Record<string, { closed?: boolean }> }).walls[id];
      sceneWrite((draft) => { const one = (draft.objects as { walls: Record<string, { closed?: boolean }> }).walls[id]; if (one) one.closed = wall?.closed === false; });
    },
    setDoorLocked: (id: string, locked: boolean) => wallRecord.locked.push([id, locked]),
  })));
  watchAtlasHistory(history, waterPath, pinStore as never);
  // Atlas's lighting as far as the explored memory goes: its own texture of the memory (a coverage array here), its edits (each one
  // step of the store's count, which its undo history moves), and the save of the mask a moment after a change, as Atlas does.
  const engine = (() => {
    let coverage: Uint8Array | null = null;
    let grid = { columns: 0, rows: 0 };
    let saved: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const edits: ExploredEdit[] = [];
    const state = () => pinStore.getState() as { exploredEdits: number; exploredMask: string | null; setExploredEdits(n: number): void; setExploredMask(mask: string | null): void };
    const save = (): void => {
      if (!coverage) return;
      const canvas = document.createElement('canvas');
      canvas.width = grid.columns; canvas.height = grid.rows;
      const image = new ImageData(grid.columns, grid.rows);
      for (let i = 0; i < coverage.length; i++) { image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = 255; image.data[i * 4 + 3] = coverage[i]!; }
      canvas.getContext('2d')!.putImageData(image, 0, 0);
      saved = canvas.toDataURL('image/png');
      state().setExploredMask(saved);
    };
    const schedule = (): void => { clearTimeout(timer); timer = setTimeout(save, 400); };
    const ensure = (): boolean => {
      const size = pinBoard?.mapSize;
      if (!size) return false;
      if (!coverage) { const g = exploredGrid(size); grid = { columns: g.columns, rows: g.rows }; coverage = new Uint8Array(g.columns * g.rows); }
      return true;
    };
    // The engine takes up a mask the store holds that it did not save itself (a scene loaded, a mask set).
    pinStore.subscribe((now) => {
      const mask = (now as { exploredMask: string | null }).exploredMask;
      if (mask === saved) return;
      saved = mask;
      if (!mask) { coverage = null; return; }
      void decodeExploredMask(mask).then((image) => { if (saved === mask) { coverage = image.coverage; grid = { columns: image.width, rows: image.height }; } });
    });
    return {
      edits,
      edit(edit: ExploredEdit): boolean {
        if (!ensure()) return false;
        const changed = applyEditTo(coverage!, grid.columns, grid.rows, pinBoard!.mapSize!, edit);
        if (!changed) return false;
        edits.push(edit);
        state().setExploredEdits(state().exploredEdits + 1);
        schedule();
        return true;
      },
      forget(): void {
        if (!coverage) return;
        coverage.fill(0);
        state().setExploredEdits(state().exploredEdits + 1);
        schedule();
      },
      get saved() { return saved; },
    };
  })();
  const explored = new BoardExplored({
    view: () => ({ atlasStore: pinStore as never, renderer: { lighting: { playerSight: () => null, renderer: { editExplored: (edit: ExploredEdit) => engine.edit(edit) } } } }),
    level: () => pinLevel.board,
    size: () => pinBoard?.mapSize ?? null,
    changed: (snapshot) => { pinBoard?.setExplored(snapshot); },
  });
  explored.refresh();
  // The board is made after the tool (the board reads its host's tool as it starts). The level the board shows, for a
  // scene with levels the store is given (a test sets both).
  let pinBoard: Board | null = null;
  const pinLevel = { board: null as string | null };
  const pinTool = new AtlasPinTool({
    app: pinApp as never,
    store: () => pinStore as never,
    gmView: () => pinBoard?.sessionView !== true,
    board: () => pinBoard,
    hotkey: () => 'P',
    level: () => pinLevel.board,
  });
  host.pinTool = pinTool;
  // Atlas's Draw tool (copied, `drawTool.ts`) over the same store: Atlas's drawing actions write the drawings, and the
  // board's map shows them.
  const drawTool = new BoardDrawTool({
    store: () => pinStore as never,
    gmView: () => pinBoard?.sessionView !== true,
    board: () => pinBoard,
    level: () => pinLevel.board,
    changed: () => pinBoard?.refreshToolbar(),
  });
  host.drawTool = drawTool;
  host.drawBars = (slot) => { new BoardDrawBars(slot, pinApp as never, drawTool); };
  host.drawHotkey = () => 'B';
  // Atlas's Wall tool (copied, `wallTool.ts`) over the same store: Atlas's wall actions write the walls, and the board's map stands them.
  const wallTool = new BoardWallTool({
    app: () => pinApp as never,
    store: () => pinStore as never,
    gmView: () => pinBoard?.sessionView !== true,
    board: () => pinBoard,
    level: () => pinLevel.board,
    explored: () => explored,
    changed: () => pinBoard?.refreshToolbar(),
    lightingOn: () => pinStore.getState().lighting?.enabled === true,
  });
  host.wallTool = wallTool;
  host.wallBars = (slot) => { new BoardWallBars(slot, pinApp as never, wallTool); };
  host.weatherMenu = (slot) => { new BoardWeatherMenu(slot, pinApp as never, wallTool); };
  host.fogLookMenu = (slot, closeMenu) => { new BoardFogLookMenu(slot, pinApp as never, wallTool, closeMenu); };
  host.fileExists = (path) => path in images;
  host.wallHotkey = () => 'Shift + W';
  // Drawings selected with the Move tool (`drawSelection.ts`), over the same store.
  const drawSelection = new BoardDrawSelection({ store: () => pinStore as never, board: () => pinBoard, level: () => pinLevel.board, changed: () => undefined });
  host.drawSelection = drawSelection;
  const openAt = (entries: () => MenuEntry[], at: { x: number; y: number }): void => {
    menu?.close();
    menu = new AtlasMenu(document, entries, at, (element, name) => { element.dataset.icon = name; }, () => { menu = null; });
  };
  host.drawSelectionBar = (parent) => new BoardDrawSelectionBar(parent, pinApp as never, drawSelection, openAt);
  host.drawSelectionMenu = openAt;
  pinStore.subscribe((state, previous) => {
    // As the board's tab does: the weather drawn at once from Atlas's store.
    if ((state as { weather?: unknown }).weather !== (previous as { weather?: unknown }).weather && pinBoard?.map) { pinBoard.map.weather = readSceneWeather((state as { weather?: unknown }).weather); pinBoard.weatherChanged(); }
    // The fog's look drawn at once from Atlas's store.
    if ((state as { fogLook?: unknown }).fogLook !== (previous as { fogLook?: unknown }).fogLook && pinBoard?.map) { pinBoard.map.fogLook = readBoardFogLook((state as { fogLook?: unknown }).fogLook); pinBoard.fogLookChanged(); }
    const now = state.objects as { drawings?: object; texts?: object };
    const before = previous.objects as { drawings?: object; texts?: object };
    if (now.drawings !== before.drawings || now.texts !== before.texts) showDrawings(now);
    // As the board's tab does: the walls stood at once from Atlas's store, ahead of the map's next read.
    const wallsNow = state.objects as { walls?: unknown };
    // As the board's tab does: the lights lit at once from Atlas's store.
    const lightsNow = state.objects as { lights?: unknown; tokens?: unknown };
    if (lightsNow.lights !== (before as { lights?: unknown }).lights && pinBoard?.map) { pinBoard.map.lights = readMapLights(lightsNow, pinBoard.map.level, pinBoard.map.levels ?? []); pinBoard.lightsChanged(); }
    // As the board's tab does: the floor cut at once where an opening was written.
    const surfacesNow = (state.objects as { levelSurfaces?: Record<string, unknown> }).levelSurfaces;
    if (surfacesNow !== (before as { levelSurfaces?: unknown }).levelSurfaces && pinBoard?.map) pinBoard.openingsChanged(surfacesNow);
    if (wallsNow.walls !== (before as { walls?: unknown }).walls && pinBoard?.map) { pinBoard.map.walls = readMapWalls(wallsNow, pinBoard.map.level, pinBoard.map.levels ?? []); pinBoard.wallsChanged(); }
  });
  host.pinMenu = (id, event) => {
    menu?.close();
    menu = new AtlasMenu(document, () => pinTool.menu(id, { x: event.clientX, y: event.clientY }), { x: event.clientX, y: event.clientY }, (element, name) => { element.dataset.icon = name; }, () => { menu = null; });
  };
  const container = document.getElementById('board')!;
  const board = new Board(container, host, QUALITY.medium);
  pinBoard = board;
  history.onChange(() => board.refreshToolbar());
  // Atlas's scene tabs over the board, from the Atlas view holding its map.
  const sceneTabs = new SceneTabBar(container, {
    tabs: () => [
      { id: 't1', name: 'Tavern', filePath: 'maps/tavern.atlasmap', active: true, presented: false, loaded: true, dirty: false },
      { id: 't2', name: 'Crypt', filePath: 'maps/crypt.atlasmap', active: false, presented: true, loaded: false, dirty: false, layer: '+2' },
      { id: 't3', name: 'Cellar', filePath: 'maps/cellar.atlasmap', active: false, presented: false, loaded: true, dirty: true },
    ],
    switchTab: (id) => { record.sceneTabs.push(['switch', id]); },
    presentTab: (id) => { record.sceneTabs.push(['present', id]); },
    closeTab: (id) => { record.sceneTabs.push(['close', id]); },
    addTab: () => { record.sceneTabs.push(['add']); },
    layerMenu: (id) => { record.sceneTabs.push(['layers', id]); },
  });
  sceneTabs.refresh();
  await board.load(map);

  // Atlas's initiative tracker, as the board's tab runs it on a map in the file: each change shown at once.
  const shownMap = (): BoardMap => (board as unknown as { map: BoardMap }).map;
  /** The dice land on these, in turn: the rolls are known. */
  const landings = [0.9, 0.1, 0.5, 0.3, 0.7];
  let landing = 0;
  const act = (action: InitiativeAction): void => {
    record.initiative.push(action);
    // Atlas's `setCombatantCondition`: a combatant with a token holds its conditions on the token, else on its entry.
    if (action.type === 'condition') {
      const entry = shownMap().initiative.entries.find((candidate) => candidate.id === action.id);
      const token = entry?.tokenId === undefined ? undefined : shownMap().tokens.find((candidate) => candidate.id === entry.tokenId);
      if (token) { const fields = conditionChange(token, action.conditionId, action.on); if (fields) changeShown(token.id, { conditions: fields.conditions ?? [] }); }
    }
    const now = shownMap();
    now.initiative = applyInitiative(now.initiative, action, () => landings[landing++ % landings.length]!);
    panel.render();
    announce();
  };
  /** Atlas's turn banner, wired as the board's tab wires it (`BoardView.showInitiative`); `bannerOn` is Atlas's Turn banner switch. */
  const announcer = new TurnAnnouncer();
  const bannerSwitch = { on: true };
  /** Whether a players' window is open (the board's tab passes `playerWindow !== null`): a combatant hidden from players is not followed. */
  const followState = { playersWatch: false, showLevel: async (_level: string): Promise<void> => undefined };
  const announce = (): void => {
    const now = shownMap();
    const state = bannerStateOf(now.path, now.initiative, now.tokens);
    board.showTurnBanner(announcer.look(state, bannerSwitch.on), (path) => images[path] ?? null);
    // Atlas's GM view follows the turn (`BoardView.followTurn`), whatever the banner's switch says.
    if (announcer.turnMoved) {
      const plan = turnFollowPlan(state, now.tokens, followState.playersWatch, (tokenId) => board.holdsToken(tokenId), rules.definitions);
      if (plan !== null) void followTurnTo(plan, { showLevel: followState.showLevel, follow: (id) => board.followTurn(id), stale: () => false });
    }
  };
  const changeShown = (id: string, fields: Partial<BoardToken>): void => {
    const now = shownMap().tokens.find((t) => t.id === id);
    if (now) board.changeToken(id, { ...now, ...fields });
    panel.render();
  };
  /**
   * Atlas's settings service as the tracker's options see it: the Compact view and the Turn banner are Atlas's own switches,
   * kept here; `without` names members an older Atlas (0.15) lacks. A change redraws the tracker, as BoardView's listener does.
   */
  const trackerSettings = {
    compact: false,
    without: new Set<string>(),
    members(): TrackerSettings | null {
      const all: TrackerSettings = {
        showsCompactInitiative: () => this.compact,
        setCompactInitiative: (on) => { this.compact = on; panel.render(); },
        initiativeTurnOptions: () => ({ banner: bannerSwitch.on, movesOnTurn: false }),
        setInitiativeTurnOptions: (changes) => { if (changes.banner !== undefined) bannerSwitch.on = changes.banner; },
      };
      return Object.fromEntries(Object.entries(all).filter(([name]) => !this.without.has(name))) as TrackerSettings;
    },
  };
  /** The collection's party and enemy picture as Atlas's asset service gives them; `opened` lists the collections whose party the row opened. */
  /** Whether the harness's players see the TV at true scale (a card then shows its conditions whatever its token does). */
  const cardBadgesLook = { trueScale: false };
  const partyState = { collectionId: null as string | null, party: [] as Array<{ id: string; name: string; imagePath?: string }>, enemyImage: '', opened: [] as string[] };
  const panel = new InitiativePanel(container, {
    party: () => partyRow({ collectionId: partyState.collectionId, party: partyState.party, entries: shownMap().initiative.entries, add: (entry) => act({ type: 'add', entry }), openParty: (id) => { partyState.opened.push(id); } }),
    roster: () => (partyState.collectionId === null ? null : partyState.party),
    addEnemy: () => act({ type: 'add', entry: newEnemy(shownMap().initiative.entries, partyState.enemyImage) }),
    clear: () => { void clearAsking(shownMap().initiative.entries.length === 0, () => act({ type: 'reset' })); },
    compact: () => trackerCompact(trackerSettings.members()),
    options: () => trackerOptionEntries(trackerSettings.members()),
    state: () => shownMap().initiative,
    rules: () => rules.initiative,
    tokens: () => shownMap().tokens,
    hasToken: (id) => shownMap().tokens.some((t) => t.id === id),
    tokenSettings: () => shownMap().tokenSettings,
    definitions: () => rules.definitions,
    imageUrl: (path) => images[path] ?? '',
    icon: (element, name) => { element.dataset.icon = name; },
    roll: (entryId) => act({ type: 'roll', roll: rules.initiative.roll, statblockModifiers: {}, ...(entryId !== undefined && { entryId }) }),
    act,
    offers: () => true,
    setHidden: (id, hidden) => { record.initiative.push(['hidden', id, hidden]); changeShown(id, { hidden }); },
    setSide: (id, side) => { record.initiative.push(['side', id, side]); changeShown(id, { side }); },
    showToken: (id) => { record.shown.push(id); board.showToken(id); },
    // As the board's tab tells Atlas's view (`showCombatantConditions`), which the players' list reads.
    conditionsShown: (id, shown) => { record.conditionsShown.push([id, shown]); },
    conditions: () => rules.conditions,
    trueScale: () => cardBadgesLook.trueScale,
    // Atlas's `placeCombatantOnMap` (copied) against the board's view of the spawn target; the store's action is what the harness stands in for.
    placeOnMap: (id) => placeOnBoard({
      ...spawnHost, tokens: () => Object.fromEntries(shownMap().tokens.map((t) => [t.id, t])) as never, placeByHand: (request) => board.placeByHand(request),
      placeOffMapToken: (tokenId, x, y) => { record.placed.push([tokenId, x, y]); changeShown(tokenId, { offMap: false, x, y }); },
    }, id),
    preview: (entry) => { record.cardPreviews.push(entry.id); },
    hoverPreview: (entry) => { record.cardHovers.push(`show ${entry.id}`); },
    hoverPreviewEnd: () => { record.cardHovers.push('end'); },
    menu: (entries, at) => {
      menu?.close();
      menu = new AtlasMenu(document, entries, at, (element, name) => { element.dataset.icon = name; }, () => { menu = null; });
    },
  });
  announce();
  // The tab's keys: I shows or hides the tracker; the arrows step the turns while it shows a running fight.
  container.addEventListener('keydown', (event) => {
    if (menu?.isOpen || event.ctrlKey || event.metaKey || event.altKey || (event.target as HTMLElement).tagName === 'INPUT') return;
    if (event.key.toLowerCase() === 'i') { panel.setOpen(!panel.isOpen); board.refreshToolbar(); }
    else if (panel.isOpen && shownMap().initiative.isActive && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      act({ type: event.key === 'ArrowUp' ? 'previous' : 'next' });
      panel.press(event.key === 'ArrowUp' ? 'prev' : 'next');
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  const view = (board as unknown as { view: THREE.PerspectiveCamera }).view;
  /** Where a point of the map (`height` above the board) is on the page. */
  const project = (x: number, y: number, height = 0): { x: number; y: number } => {
    const point = new THREE.Vector3(x, height, y).project(view);
    const rect = board.canvas.getBoundingClientRect();
    return { x: rect.left + ((point.x + 1) / 2) * rect.width, y: rect.top + ((1 - point.y) / 2) * rect.height };
  };
  /** Physical dice on the board: a table made on first use, a roll of `dice` thrown with `flick`, each die settled into the session. */
  const dice: { table: DiceTable | null; session: RollSession | null; readings: Array<{ id: number; face: number | null; caught: boolean }>; throwRoll(counts: RollRequest['dice'], flick: Flick): void } = {
    table: null,
    session: null,
    readings: [],
    throwRoll(counts, flick) {
      if (!this.table) {
        const pack = vendoredPack();
        const textures = new DiceTextures(pack, document, () => board.wake(true));
        this.table = new DiceTable({ ...board.diceHost(), pack: () => pack.config, textures: (type, color) => textures.textures(type, color) }, { dieSquares: 0.6, tolerance: 0.3, motionThreshold: 2, shadows: true, highlight: true, highlightColor: '#ffd700' });
        board.attachDice(this.table);
      }
      const session = new RollSession({ dice: counts, modifier: 0 }, DEFAULT_RULES);
      this.session = session;
      this.readings = [];
      this.table.onSettled = (id, reading) => { this.readings.push({ id, face: reading.face, caught: reading.caught }); session.settle(id, reading); };
      this.table.throwRoll(session, flick);
    },
  };
  // The GM's dice as the board's tab makes them, logging rolls on a stand-in Atlas map view of this map.
  const atlasRolls: Array<[string, unknown]> = [];
  // A stand-in Atlas map view with a bus that tells its listeners; `otherAtlas()` makes a second one.
  const makeAtlas = () => {
    const listeners = new Set<(roll: unknown) => void>();
    const bus = {
      emit: (event: string, roll: unknown) => { atlasRolls.push([event, roll]); if (event === 'dice-rolled') for (const listener of [...listeners]) listener(roll); },
      on: (event: string, listener: (roll: unknown) => void) => { if (event === 'dice-rolled') listeners.add(listener); },
      off: (event: string, listener: (roll: unknown) => void) => { if (event === 'dice-rolled') listeners.delete(listener); },
    };
    const view: MapViewLike = {
      getViewType: () => 'atlas-vtt',
      file: { path: map.path },
      atlasStore: { getState: () => ({ mapPath: map.path }) },
      serviceManager: { getEventBus: () => bus },
    };
    return { view, bus, listeners };
  };
  const first = makeAtlas();
  let current = first.view;
  const atlasView = first.view;
  const atlasBus = first.bus;
  const atlasListeners = first.listeners;
  const otherAtlas = () => makeAtlas();
  const useAtlasView = (view: MapViewLike) => { current = view; };
  const diceWarnings: string[] = [];
  // Atlas 0.18's collection of this map, with two saved rolls a GM made in Atlas: designed dice (a coloured fireball) and a formula.
  const savedSettings: Record<string, unknown> = {
    dicePresets: [
      { id: 'fire', name: 'Fireball', formula: '+2', look: { dice: [{ count: 2, sides: 6, colour: '#ff6a00', name: 'Fire' }, { count: 1, sides: 8 }], crit: 'none' } },
      { id: 'stats', name: 'Stats', formula: '4d6kh3' },
    ],
  };
  const savedState = {
    version: '0.18.0' as string | null, collection: 'c1' as string | null, failing: false,
    writes: [] as Array<Record<string, unknown>>, warnings: [] as string[], storage: new Map<string, unknown>(),
  };
  const savedListeners = new Set<(id: string) => void>();
  // What Atlas's saved rolls panel (copied) reads through Obsidian's app: an empty vault (only the built-in dice sets for its
  // flask), and Atlas's settings with the saved rolls' tour, still to show where `savedTour.show` says so.
  const savedTour = { show: false, completed: [] as string[] };
  const savedTourListeners = new Set<() => void>();
  const savedRef = { off: () => {} };
  const savedApp = {
    vault: {
      on: () => savedRef, offref: () => {},
      getAbstractFileByPath: () => null, getFolderByPath: () => null, getFiles: () => [], getMarkdownFiles: () => [], getAllLoadedFiles: () => [],
      adapter: { exists: async () => false, read: async () => '', list: async () => ({ files: [], folders: [] }) },
    },
    workspace: { on: () => savedRef, offref: () => {}, onLayoutReady: (callback: () => void) => callback() },
    metadataCache: { on: () => savedRef, offref: () => {}, getFileCache: () => ({}) },
    plugins: { plugins: { 'atlas-vtt': { manifest: { version: '0.21.3' }, settingsService: {
      getHotkeys: () => ({}), getSetting: () => ({}), isExperimentalOn: () => false,
      onChange: (listener: () => void) => { savedTourListeners.add(listener); return () => savedTourListeners.delete(listener); },
      shouldShowTutorial: (id: string) => savedTour.show && !savedTour.completed.includes(id),
      // As Atlas: a tour seen is saved, and the settings tell who listens.
      completeTutorial: (id: string) => { savedTour.completed.push(id); for (const listener of [...savedTourListeners]) listener(); },
    } } }, manifests: {} },
    loadLocalStorage: () => null, saveLocalStorage: () => {},
  };
  const savedRolls = savedRollsAccess({
    app: savedApp as never,
    bridge: {
      version: () => savedState.version,
      collectionFor: () => savedState.collection,
      collectionSettings: () => savedSettings,
      updateCollectionSettings: async (id, change) => {
        if (savedState.failing) throw new Error('disk');
        savedState.writes.push({ ...change });
        for (const [key, value] of Object.entries(change)) { if (value === undefined) delete savedSettings[key]; else savedSettings[key] = value; }
        for (const listener of [...savedListeners]) listener(id);
        return true;
      },
    },
    mapPath: () => map.path,
    changed: (listener) => { savedListeners.add(listener); return () => savedListeners.delete(listener); },
    storage: { load: (key) => savedState.storage.get(key), save: (key, value) => { savedState.storage.set(key, value); } },
    menu: (entries, at) => {
      menu?.close();
      menu = new AtlasMenu(document, () => entries, at, (element, name) => { element.dataset.icon = name; }, () => { menu = null; });
    },
    icon: (element, name) => { element.dataset.icon = name; },
    warn: (message) => { savedState.warnings.push(message); },
  });
  const boardDice = new BoardDice({
    savedRolls,
    board,
    container,
    mapPath: () => map.path,
    atlasView: () => current,
    settings: () => diceSettings,
    setSheetPinned: (pinned) => keep({ sheetPinned: pinned }),
    pack: () => vendoredPack(),
    warn: (message) => { diceWarnings.push(message); },
    // The hero's stat block, as Fantasy Statblocks would give it; markup in a note stays text.
    sheetOf: async (tokenId) => (tokenId === 'hero' ? buildSheet({
      name: 'Hero', size: 'Medium', type: 'humanoid', subtype: 'human', alignment: 'neutral good', ac: 16, hp: 27, hit_dice: '5d8 + 5', speed: '30 ft.',
      stats: [16, 12, 14, 10, 13, 8], saves: [{ strength: 5 }, { constitution: 4 }], skillsaves: [{ athletics: 5 }, { perception: 3 }],
      senses: 'passive Perception 13', languages: ['Common'], cr: '2',
      traits: [{ name: 'Second Wind', desc: 'Once per rest the hero regains 1d10 + 5 hit points. <img src=x onerror="window.sheetXss=1">' }],
      actions: [
        { name: 'Longsword', desc: 'Melee Weapon Attack: +5 to hit, reach 5 ft. Hit: 7 (1d8 + 3) slashing damage.' },
        { name: 'Hex', desc: 'Hit: 2d6 - 1d4 necrotic damage.' },
      ],
    }) : null),
  });
  // Atlas's Random tables window over the board (src/loot/LootWindow.tsx): one table note, listed for the map's collection
  // by a stand-in of Atlas's asset service on a stand-in Atlas map view (what src/atlasBridge.ts reaches).
  const lootNotes: Record<string, string> = { 'Tables.md': ['## Weather', '', '| d6 | Weather |', '| --- | --- |', '| 1-2 | Rain |', '| 3-4 | Fog |', '| 5-6 | Sun |', ''].join('\n') };
  const lootSaves: unknown[] = [];
  const lootFiles: Record<string, string> = {};
  const lootCollection = { randomTables: [{ path: 'Tables.md', index: 0, kind: 'text' }] };
  // Atlas's asset service as the asset manager reads it: one collection holding one goblin token, and a map with a scene on it.
  const goblinAsset = { id: 'tok-goblin', type: 'token', name: 'Goblin', imagePath: 'art/goblin.png', size: 1, collection: 'col1', tags: [], createdAt: 1, modifiedAt: 1 };
  const coveScene = { id: 'scene-cove', type: 'scene', name: 'Cove', collection: 'col1', tags: [], createdAt: 1, modifiedAt: 1, data: { mapPath: 'maps/cove.atlasmap' } };
  const coveMap = { id: 'map-cove', type: 'map', name: 'Cove map', mapFilePath: 'art/cove.png', collection: 'col1', tags: [], createdAt: 1, modifiedAt: 1 };
  const libraryAssets = [goblinAsset, coveScene, coveMap];
  // The scene's map file, as Atlas saves it: its background is the map's image (how Atlas finds a map's scenes).
  const sceneFiles: Record<string, string> = { 'maps/cove.atlasmap': JSON.stringify({ version: 1, state: { background: 'art/cove.png' } }) };
  const sceneFile = (path: string): TFile => Object.assign(new TFile(path), { stat: { mtime: 1, ctime: 1, size: sceneFiles[path]!.length } });
  const openedMaps: string[] = [];
  const lootAssets = {
    initialize: async () => {},
    getCollectionForMap: () => 'col1', getCollectionSettings: () => lootCollection, updateCollectionSettings: async () => {},
    getCollections: async () => [{ id: 'col1', name: 'col1' }], getDefaultCollectionId: () => 'col1',
    getAssets: async (_collection?: string, type?: string) => libraryAssets.filter((asset) => !type || asset.type === type),
    getAssetById: async (id: string) => libraryAssets.find((asset) => asset.id === id) ?? null,
    getCollectionTags: async () => [], refreshMetadata: async () => {},
  };
  const lootAtlasView = {
    viewId: 'atlas', atlasStore: { getState: () => ({ mapPath: 'maps/tavern.atlasmap', remoteView: null }), subscribe: () => () => {} },
    serviceManager: { getAssetService: () => lootAssets },
  };
  const noRef = { off: () => {} };
  const lootApp = {
    vault: {
      getFileByPath: (path: string) => (path in lootNotes ? new TFile(path) : null),
      getAbstractFileByPath: (path: string) => (path in lootNotes ? new TFile(path) : path in sceneFiles ? sceneFile(path) : null),
      getFolderByPath: (path: string) => new TFolder(path),
      cachedRead: async (file: TFile) => lootNotes[file.path] ?? sceneFiles[file.path] ?? '',
      read: async (file: TFile) => lootNotes[file.path] ?? '',
      on: () => noRef, offref: () => {},
      createFolder: async () => {},
      create: async (path: string, text: string) => { lootFiles[path] = text; return new TFile(path); },
      process: async (file: TFile, edit: (text: string) => string) => { lootFiles[file.path] = edit(lootFiles[file.path] ?? ''); },
      adapter: { exists: async () => false, read: async () => '' },
    },
    metadataCache: { getFileCache: () => ({}), getFirstLinkpathDest: () => null, on: () => noRef, offref: () => {} },
    workspace: { getLeavesOfType: (type: string) => (type === 'atlas-vtt' ? [{ view: lootAtlasView }] : []), on: () => noRef, offref: () => {}, getLeaf: () => null, openLinkText: async () => {}, revealLeaf: async () => {}, setActiveLeaf: () => {} },
    plugins: { plugins: {}, manifests: {} },
    loadLocalStorage: () => null, saveLocalStorage: () => {},
    keymap: { pushScope: () => {}, popScope: () => {} },
  };
  const loot = new LootWindow(container, { app: lootApp as never, readMap: async () => JSON.stringify({ state: {} }), save: async (_path, settings) => { lootSaves.push(settings); } });
  void loot.setMap('maps/tavern.atlasmap');
  // Atlas's asset manager over the board: spawned tokens go to this stand-in for Atlas's store (its `addTokens`), and are recorded.
  const spawnTokens: Record<string, Record<string, unknown>> = {};
  const spawnState = {
    mapPath: 'maps/tavern.atlasmap', mapLoaded: true, isMapLoading: false, objects: { tokens: spawnTokens },
    addTokens: (inputs: ReadonlyArray<Record<string, unknown>>): string[] => inputs.map((input) => {
      const id = typeof input.id === 'string' ? input.id : `tok_spawn_${Object.keys(spawnTokens).length + 1}`;
      spawnTokens[id] = { kind: 'token', ...input, id };
      return id;
    }),
  };
  const spawnView = { viewId: 'spawn', atlasStore: { getState: () => spawnState, subscribe: () => () => {} } };
  const spawnWriter = new TokenWriter({ views: () => [spawnView as never], held: async () => spawnState as never });
  const spawnHost: BoardSpawnHost = {
    leaf: {} as never, writer: spawnWriter, mapPath: () => 'maps/tavern.atlasmap', centre: () => board.viewCentre(),
    grid: () => map.grid, tokens: () => spawnTokens as never, select: () => {}, joinInitiative: async () => {}, openMap: async (path) => { openedMaps.push(path); },
  };
  const assets = new AssetWindow(container, lootApp as never, spawnHost);
  // A second asset window whose app has no Atlas view yet (Atlas's tab deferred, or the board opened first): what it logs
  // while it is made, and while its Open is refused, is kept for the 'asset manager without Atlas' feature.
  const assetErrors: string[] = [];
  const logError = console.error;
  console.error = (...parts: unknown[]) => { assetErrors.push(parts.map((part) => (part instanceof Error ? part.message : String(part))).join(' ')); logError(...parts); };
  const noAtlasAssets = new AssetWindow(container, { ...lootApp, workspace: { ...(lootApp as { workspace?: object }).workspace, getLeavesOfType: () => [] }, plugins: { plugins: {}, manifests: {} } } as never, spawnHost);
  const spawned = (): Record<string, { x: number; y: number; name: string }> => spawnTokens as never;
  // Atlas's own map view as the palette's settings pages reach it: its store (grid, tokens, widgets) and its settings service. What a page
  // writes is recorded in `paletteAtlas.calls`, and the state follows as Atlas's store follows its actions.
  const paletteAtlasCalls: string[] = [];
  const paletteAtlasListeners = new Set<() => void>();
  let paletteAtlasState: Record<string, unknown>;
  const paletteAtlasSet = (name: string, patch: Record<string, unknown>): void => {
    paletteAtlasCalls.push(name);
    paletteAtlasState = { ...paletteAtlasState, ...patch };
    for (const listener of [...paletteAtlasListeners]) listener();
  };
  paletteAtlasState = {
    mapPath: 'maps/tavern.atlasmap', mapLoaded: true, remoteView: null,
    grid: { type: 'square', size: 70, visible: true, snapToGrid: true, opacity: 0.5, lineWidth: 1, lineType: 'solid' },
    setGrid: (grid: object) => paletteAtlasSet(`setGrid:${JSON.stringify(grid)}`, { grid }),
    setGridVisible: (visible: boolean) => paletteAtlasSet(`setGridVisible:${visible}`, { grid: { ...(paletteAtlasState.grid as object), visible } }),
    setSnapToGrid: (snap: boolean) => paletteAtlasSet(`setSnapToGrid:${snap}`, { grid: { ...(paletteAtlasState.grid as object), snapToGrid: snap } }),
    tokenSettings: { showNameplates: false, hiddenResources: [], showInstanceBadges: true, tokenRingSize: 1 },
    setTokenSettings: (tokenSettings: object) => paletteAtlasSet(`setTokenSettings:${JSON.stringify(tokenSettings)}`, { tokenSettings }),
    widgetSettings: { widgets: {} },
    setWidgetSettings: () => {}, updateWidget: () => {}, addWidget: () => {}, removeWidget: () => {}, setWidgetOn: (id: string, on: boolean) => paletteAtlasCalls.push(`setWidgetOn:${id}:${on}`),
  };
  const paletteSettingsState: Record<string, unknown> = { playerView: { sharedHiddenResources: [] }, diceVolume: 0.5, diceDisplay: 'both', diceLook: { colour: 'light', font: 'medieval' }, view4k: false, detectGrid: false, experimental: {} };
  const paletteSettings = {
    getHotkeys: () => ({ ...DEFAULT_MAP_HOTKEYS }), getSetting: () => ({}), onChange: () => () => {},
    isExperimentalOn: (feature: string) => (paletteSettingsState.experimental as Record<string, boolean>)[feature] === true,
    setExperimental: (feature: string, on: boolean) => { (paletteSettingsState.experimental as Record<string, boolean>)[feature] = on; paletteAtlasCalls.push(`setExperimental:${feature}:${on}`); },
    getLocalPlayerViewSettings: () => paletteSettingsState.playerView,
    setLocalPlayerViewSettings: (changes: object) => { paletteSettingsState.playerView = { ...(paletteSettingsState.playerView as object), ...changes }; paletteAtlasCalls.push(`setLocalPlayerViewSettings:${JSON.stringify(changes)}`); },
    isPlayerView4k: () => paletteSettingsState.view4k, setPlayerView4k: (on: boolean) => { paletteSettingsState.view4k = on; paletteAtlasCalls.push(`setPlayerView4k:${on}`); },
    getDiceVolume: () => paletteSettingsState.diceVolume, setDiceVolume: (volume: number) => { paletteSettingsState.diceVolume = volume; paletteAtlasCalls.push(`setDiceVolume:${volume}`); },
    getDiceDisplay: () => paletteSettingsState.diceDisplay, setDiceDisplay: (display: string) => { paletteSettingsState.diceDisplay = display; paletteAtlasCalls.push(`setDiceDisplay:${display}`); },
    getDiceLook: () => paletteSettingsState.diceLook, setDiceLook: (look: object) => { paletteSettingsState.diceLook = { ...(paletteSettingsState.diceLook as object), ...look }; paletteAtlasCalls.push(`setDiceLook:${JSON.stringify(look)}`); },
    detectsGridOnNewScenes: () => paletteSettingsState.detectGrid, setDetectGridOnNewScenes: (on: boolean) => { paletteSettingsState.detectGrid = on; paletteAtlasCalls.push(`setDetectGridOnNewScenes:${on}`); },
    getTableTvDevice: () => ({ trueScale: false }),
    initiativeTurnOptions: () => ({}), setInitiativeTurnOptions: () => {}, initiativeLayout: () => ({ fromTurn: true, dock: 'right', edges: ['right'], facesPlayers: false }), setInitiativeLayout: (layout: object) => { paletteAtlasCalls.push(`setInitiativeLayout:${JSON.stringify(layout)}`); },
    getGraphics: () => ({}), setGraphics: (choice: object) => { paletteAtlasCalls.push(`setGraphics:${JSON.stringify(choice)}`); }, resetGraphics: () => { paletteAtlasCalls.push('resetGraphics'); }, isLightingQualityPicked: () => false, setLightingQuality: (level: string) => { paletteAtlasCalls.push(`setLightingQuality:${level}`); },
    shouldShowTutorial: () => false, completeTutorial: () => {}, replayTutorial: () => {},
  };
  const paletteApp = { ...lootApp, plugins: { plugins: { 'atlas-vtt': { settingsService: paletteSettings } }, manifests: {} } };
  const paletteView = {
    viewId: 'palette-atlas', app: paletteApp, renderer: null,
    atlasStore: { getState: () => paletteAtlasState, subscribe: (listener: () => void) => { paletteAtlasListeners.add(listener); return () => paletteAtlasListeners.delete(listener); } },
    serviceManager: { getSettingsService: () => paletteSettings, getAssetService: () => lootAssets },
  };
  // Atlas's command palette over the board: what each entry asks of the board is recorded.
  const paletteCalls: string[] = [];
  const paletteHost: PaletteHost = {
    selectTool: (tool) => { paletteCalls.push(`tool:${tool}`); if (tool === 'move' || tool === 'measure') board.goToToolbar(tool); },
    setDiceLogOpen: (open) => { paletteCalls.push(`diceLog:${open}`); if (open) boardDice.setLogOpen(true); },
    setLootRollerOpen: (open) => { paletteCalls.push(`loot:${open}`); if (open) loot.open(); },
    initiativeOpen: () => panel.isOpen,
    setInitiativeOpen: (open) => { paletteCalls.push(`initiative:${open}`); panel.setOpen(open); },
    openSceneBrowser: () => paletteCalls.push('sceneBrowser'),
    playerViewOpen: () => false, togglePlayerView: () => paletteCalls.push('playerView'), playerFrozen: () => false,
    togglePlayerFreeze: () => paletteCalls.push('freeze'), presentInAtlas: () => paletteCalls.push('present'), openInAtlas: (page) => paletteCalls.push(`atlas:${page ?? ''}`),
    tabletopCommands: () => tabletopCommands(board.toolbarActions(), () => board.refreshToolbar(), board.toolbarCommandHost()),
    atlasView: () => paletteView,
    tabletopSettings: () => board.toolbarActions(),
  };
  const palette = new PaletteWindow(container, paletteApp as never, paletteHost, () => board.refreshToolbar());
  const hotkeyHelp = new HotkeyHelpWindow(container, lootApp as never, () => board.refreshToolbar());
  // Atlas's widget bar on the board over a store of its own (a counter, a clock and a timer, in this order: keys 1, 2, 3), as the
  // 'widget keys' features press them. Off until a feature turns it on (`widgets.show`), so no other feature sees a bar.
  const widgetCounter = { id: 'w-count', type: 'counter', label: 'Rage', icon: 'flame', visible: true, visibleToPlayers: true, value: 3, order: 1, min: 0, max: 9 };
  const widgetClock = { id: 'w-clock', type: 'clock', label: 'Doom', icon: 'skull', visible: true, visibleToPlayers: true, value: 1, order: 2, segments: 6 };
  const widgetTimer = { id: 'w-timer', type: 'timer', label: 'Fuse', icon: 'timer', visible: true, visibleToPlayers: true, value: 60, order: 3, duration: 60, direction: 'down' };
  const widgetStore = createStore<Record<string, unknown>>((set, get) => ({
    widgetSettings: { widgets: { 'w-count': widgetCounter, 'w-clock': widgetClock, 'w-timer': widgetTimer }, offWidgets: ['w-count', 'w-clock', 'w-timer'], globalVisible: true, position: 'top', scale: 1 },
    widgetValues: {},
    isDiceTrayOpen: false,
    setWidgetValue: (id: string, value: number) => set({ widgetValues: { ...(get().widgetValues as object), [id]: value } }),
    // Atlas's setTimerState replaces the timer's state: a patch with no `running` pauses it.
    setTimerState: (id: string, patch: object) => { const ws = get().widgetSettings as { widgets: Record<string, object> }; const { running: _running, ...rest } = ws.widgets[id] as Record<string, unknown>; set({ widgetSettings: { ...ws, widgets: { ...ws.widgets, [id]: { ...rest, ...patch } } } }); },
    updateWidget: (id: string, patch: object) => { const ws = get().widgetSettings as { widgets: Record<string, object> }; set({ widgetSettings: { ...ws, widgets: { ...ws.widgets, [id]: { ...ws.widgets[id], ...patch } } } }); },
  }));
  const boardWidgets = new BoardWidgets(container, lootApp as never);
  const widgets = {
    store: widgetStore,
    show: (on: boolean): void => {
      const ws = widgetStore.getState().widgetSettings as { offWidgets: string[] };
      widgetStore.setState({ widgetSettings: { ...ws, offWidgets: on ? [] : ['w-count', 'w-clock', 'w-timer'] } });
      // Atlas's key guard wants the view inside the active workspace leaf, as Obsidian has it.
      container.classList.toggle('workspace-leaf', on);
      container.classList.toggle('mod-active', on);
      boardWidgets.setView(on ? { atlasStore: widgetStore } : null);
    },
    values: () => ({ ...(widgetStore.getState().widgetValues as Record<string, number>) }),
    timer: () => (widgetStore.getState().widgetSettings as { widgets: Record<string, { value: number; running?: unknown }> }).widgets['w-timer'],
    reset: () => widgetStore.setState({ widgetValues: {} }),
  };
  board.setHelp({ label: 'Keyboard shortcuts', shortcut: '?', active: () => hotkeyHelp.isOpen(), open: () => hotkeyHelp.toggle() });
  // Attach Atlas's toolbar tools (Random tables & Asset manager in Play mode; Command Palette rightmost in every mode).
  const runAtlasTool = (id: 'loot' | 'assets' | 'palette'): void => {
    if (id === 'loot') loot.toggle();
    else if (id === 'assets') assets.toggle();
    else palette.toggle();
    board.refreshToolbar();
  };
  board.setAtlasTools([
    { id: 'loot', label: 'Random tables', shortcut: 'L', enabled: () => true, active: () => loot.isOpen(), run: () => runAtlasTool('loot') },
    { id: 'assets', label: 'Asset manager', shortcut: 'Shift+A', enabled: () => true, active: () => assets.isOpen(), run: () => runAtlasTool('assets') },
    { id: 'palette', label: 'Command Palette', shortcut: 'Space', enabled: () => true, active: () => palette.isOpen(), run: () => runAtlasTool('palette'), openPage: (page: string) => { palette.open(page); board.refreshToolbar(); } },
  ]);
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || widgetTakes(event)) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"], .atlas-tabletop-atlas-ui, .modal-container')) return;
    const id = boardKey(event, { carrying: board.carryingToken, typing: false, hotkeys: { lootRoller: 'l', assets: 'a', palette: 'Space' } });
    if (!id) return;
    event.preventDefault();
    event.stopPropagation();
    runAtlasTool(id);
  }, true);
  // Atlas's own Ctrl-hover window, as BoardView routes it: its dice links throw the board's dice for the hovered hero.
  routeAtlasWindowRolls(document, (formula, label, side) => boardDice.cardRoll('hero', formula, label, side));
  // The cutscene studio over the board. Its host keeps cutscenes in memory; `switchMap` loads a second fixture map on the
  // same board (as BoardView gives the studio a new one) and tells the studio, as BoardView does.
  const crypt: BoardMap = { ...map, path: 'maps/crypt.atlasmap', tokens: map.tokens.slice(0, 2) };
  const cutsceneStore = new Map<string, Cutscene[]>();
  const cutsceneLog = {
    saves: [] as Array<{ mapPath: string; cutscene: Cutscene }>,
    notices: [] as string[],
    holds: [] as boolean[],
    asked: [] as string[],
    /** The names askName gives, in turn. */
    names: [] as string[],
    settings: { ...DEFAULT_CINEMATIC_SETTINGS } as CinematicSettings,
    switches: [] as string[],
    /** Each time the players' window was lent to a run (true) or given back (false). */
    lent: [] as boolean[],
  };
  let cutsceneMap = map.path;
  let cutsceneLevel: string | null = null;
  const studioHost: StudioHost = {
    board,
    mapPath: () => cutsceneMap,
    cutscenes: (mapPath) => cutsceneStore.get(mapPath) ?? [],
    save: (mapPath, cutscene) => {
      cutsceneLog.saves.push({ mapPath, cutscene: JSON.parse(JSON.stringify(cutscene)) as Cutscene });
      const list = cutsceneStore.get(mapPath) ?? [];
      cutsceneStore.set(mapPath, list.some((c) => c.id === cutscene.id) ? list.map((c) => (c.id === cutscene.id ? cutscene : c)) : [...list, cutscene]);
    },
    remove: (mapPath, id) => { cutsceneStore.set(mapPath, (cutsceneStore.get(mapPath) ?? []).filter((c) => c.id !== id)); },
    mapTabs: () => [map.path, crypt.path],
    // A place is a map, or a level of one (`cutsceneData.ts`): these checks' maps have no levels, so a level is only kept.
    place: () => placeAt(cutsceneMap, cutsceneLevel),
    at: (place) => place === placeAt(cutsceneMap, cutsceneLevel),
    showPlace: async (place) => {
      const mapPath = mapOfPlace(place);
      if (mapPath !== map.path && mapPath !== crypt.path) return false;
      if (place !== placeAt(cutsceneMap, cutsceneLevel)) {
        cutsceneLog.switches.push(place);
        const other = mapPath !== cutsceneMap;
        cutsceneMap = mapPath;
        cutsceneLevel = levelOfPlace(place);
        if (other) await board.load(mapPath === crypt.path ? crypt : map);
        studio.mapChanged();
      }
      return true;
    },
    settings: () => cutsceneLog.settings,
    setSettings: (changes) => { cutsceneLog.settings = readCinematicSettings({ ...cutsceneLog.settings, ...changes }); },
    askName: (initial) => { cutsceneLog.asked.push(initial); return Promise.resolve(cutsceneLog.names.shift() ?? null); },
    notice: (text) => { cutsceneLog.notices.push(text); },
    holdPlayers: (hold) => { cutsceneLog.holds.push(hold); board.holdPlayers(hold); },
    session: () => fakeSession as unknown as BoardSession,
    lendPlayers: (lend) => { cutsceneLog.lent.push(lend); },
    publishRun: (run) => { channel.publish(owner, run); },
  };
  // Connect's session as the run sees it: hosting follows `setHosting`; a test can take `cutscenes` away.
  const fakeSession: { hosting(): boolean; cutscenes: true | undefined } = { hosting: () => hosting, cutscenes: true };
  // `api.cutscene`, as main.ts makes it: one channel, with this studio as the owner of its run.
  const channel = new CutsceneChannel();
  const owner = { end: () => studio.endRun(), dispose: () => studio.endRunNow(), liveCamera: () => studio.liveCamera() };
  cutsceneCameraMoved = () => channel.cameraMoved(owner);
  const studio = new CutsceneStudio(container, studioHost);
  cinematicStudio = studio;
  board.cinemaButton({ live: () => studio.live, toggleLive: () => studio.toggleLive() });
  const cutsceneHarness = { studio, host: studioHost, store: cutsceneStore, log: cutsceneLog, first: map.path, second: crypt.path, session: fakeSession, channel, owner };
  // Painted backgrounds: a store over in-memory files with the real codec, and the editor mounted on demand in an
  // overlay. "Isle" and "Badlands" are made the first time they are needed (`backgroundsReady()`), not at boot:
  // writing a background encodes six million pixels, which would slow every other feature's page.
  const backgroundFiles = new Map<string, ArrayBuffer | string>();
  const under = (folder: string): string[] => [...backgroundFiles.keys()].filter((path) => path.startsWith(`${folder}/`));
  const backgrounds = new BackgroundStore({
    read: async (path) => { const value = backgroundFiles.get(path); return value instanceof ArrayBuffer ? value.slice(0) : null; },
    readText: async (path) => { const value = backgroundFiles.get(path); return typeof value === 'string' ? value : null; },
    write: async (path, data) => { backgroundFiles.set(path, typeof data === 'string' ? data : data.slice(0)); },
    folders: async (root) => [...new Set([...backgroundFiles.keys()].filter((path) => path.startsWith(`${root}/`)).map((path) => `${root}/${path.slice(root.length + 1).split('/')[0]}`))],
    remove: async (folder) => { for (const path of under(folder)) backgroundFiles.delete(path); },
    rename: async (from, to) => { for (const path of under(from)) { backgroundFiles.set(`${to}${path.slice(from.length)}`, backgroundFiles.get(path) as ArrayBuffer | string); backgroundFiles.delete(path); } },
  }, {
    encode: (layer, size) => encodeLayer(layer, size, document),
    decode: (bytes, size) => decodeLayer(bytes, size),
    thumbnail: (layers) => renderThumbnail(layers, document),
  });
  let seeded: Promise<void> | null = null;
  const backgroundsReady = (): Promise<void> => (seeded ??= (async () => { await backgrounds.create('Isle'); await backgrounds.create('Badlands'); })());
  const refreshBackgroundList = (): void => {
    backgrounds.list()
      .then((list) => { backgroundList = list.map(({ folder, name, thumb }) => { const bytes = backgroundFiles.get(thumb); return { folder, name, thumb: bytes instanceof ArrayBuffer ? URL.createObjectURL(new Blob([bytes], { type: 'image/png' })) : null }; }); board.refreshToolbar(); })
      .catch((error) => { console.warn('Harness: the background list could not be read:', error); });
  };
  backgrounds.onChange(refreshBackgroundList);
  let backgroundOverlay: HTMLDivElement | null = null;
  let backgroundEditor: BackgroundEditor | null = null;
  const closeBackgroundEditor = (): void => {
    backgroundEditor?.dispose();
    backgroundOverlay?.remove();
    backgroundEditor = null;
    backgroundOverlay = null;
    (window as unknown as { boardTest: { backgroundEditor: BackgroundEditor | null } }).boardTest.backgroundEditor = null;
  };
  const openBackgroundEditor = async (folder: string | null = null): Promise<BackgroundEditor> => {
    await backgroundsReady();
    closeBackgroundEditor();
    backgroundOverlay = document.createElement('div');
    backgroundOverlay.style.cssText = 'position:fixed;inset:0;z-index:50;background:#1e1e1e';
    document.body.appendChild(backgroundOverlay);
    const editor = new BackgroundEditor(backgroundOverlay, {
      store: backgrounds,
      materials: host.materials,
      props: () => [{ path: 'props/barrel.glb', name: 'barrel', thumb: null }, { path: 'props/crate.glb', name: 'crate', thumb: null }, { path: 'props/tree.glb', name: 'tree', thumb: null }, { path: 'props/rock.glb', name: 'rock', thumb: null }],
      thumbnail: async (path) => { const bytes = backgroundFiles.get(path); return bytes instanceof ArrayBuffer ? URL.createObjectURL(new Blob([bytes], { type: 'image/png' })) : null; },
    });
    backgroundEditor = editor;
    (window as unknown as { boardTest: { backgroundEditor: BackgroundEditor | null } }).boardTest.backgroundEditor = editor;
    await editor.open(folder);
    return editor;
  };
  Object.assign(window, { boardTest: { cardBadgesLook, widgets, initiativeRules: rules.initiative, trackerSettings, partyState, bannerSwitch, followState, announce, gmViewSwitch, pointer, hotkeyHelp, backgrounds, backgroundFiles, backgroundsReady, backgroundKit: { DEFAULT_BACKGROUND, emptyLayers, TERRAINS, backgroundFrame }, openBackgroundEditor, closeBackgroundEditor, backgroundEditor: null, studio: cutsceneHarness, api: { cutscene: channel },Board, FreeCamera, fog: { offers: fogOffers, state: fogState, record: () => fogRecord, reset: () => setFog({}) }, host, sounds, SoundEngine, CustomSounds, CATALOG, loadSound, DEFAULT_SOUND_SETTINGS, controlled, mountSoundControl, webSound, materialDrag, setHeroBase: (base: 'none' | 'round' | 'square') => { heroBase = base; board.refresh(); }, readMap, renderBoardCard, images, boardDice, savedState, savedTour, savedSettings, savedListeners, atlasBus, atlasListeners, otherAtlas, useAtlasView, atlasRolls, diceWarnings, setHosting: (on: boolean) => { hosting = on; board.refreshToolbar(); }, setSpellNotes, setLiquids, liquids: () => liquids, spellReaches: (spell: Spell, x: number, h: number, y: number) => { const shown = (board as unknown as { map: BoardMap; mapSize: { width: number; height: number } | null }); return spellReaches(spell, new THREE.Vector3(x, h, y), shown.map.walls, { size: shown.mapSize, cell: shown.map.grid.size }); }, keptMeasures: () => keptMeasures, measureEdit, setKeptMeasures: (list: BoardMeasure[]) => { keptMeasures = list; syncKeptMeasures(); }, clearKeptMeasures: () => { keptMeasures = []; syncKeptMeasures(); }, measureTool: () => measureTool, pinTool, pinStore, weatherRecord, fogLookRecord, bucketSwitch, atlasPour: async (points: { x: number; y: number }[]) => { const picture = (board as unknown as { bucketPicture(): never }).bucketPicture(); const state = pinStore.getState() as never; return picture ? pouredFloor(bucketMapOf(picture), points, { radius: roomSizesOf(state).bucketRadius, cell: 70, sensitivity: (pinStore.getState() as { roomTool: { bucketSensitivity: number } }).roomTool.bucketSensitivity }) : null; }, deviceProfile, explored, engine, pinRecord, pinNotes, pinLevel, drawTool, wallTool, wallRecord, drawSelection, drawRecord, handoutUrl: images['green.png'], board, history, map, record, snapping, gmGrey, gmHiddenLook: { GM_HIDDEN_LOOK, GM_UNSEEN_STRENGTH }, panel, rules, doorProps, doorFlips, wallHeights, windowSpans, wallWidthsKept, modes, props, shapes, groundState, stored, project, hero, QUALITY, Raycaster: THREE.Raycaster, Vector3: THREE.Vector3, Box3: THREE.Box3, Matrix4: THREE.Matrix4, Quaternion: THREE.Quaternion, insideFog, dice, loot, lootSaves, lootFiles, assets, noAtlasAssets, assetErrors, hostBar, mapName, HOST_BAR_LABELS, spawned, openedMaps, palette, paletteCalls, paletteAtlas: { calls: paletteAtlasCalls, state: () => paletteAtlasState, settings: paletteSettingsState }, chooseAction, ready: true } });
  Object.assign((window as unknown as { boardTest: object }).boardTest, { setMeasurement: (over: Record<string, unknown>) => { measurementOver = over; board.refreshToolbar(); }, setToolbarAutoHide: (on: boolean) => { toolbarAutoHide = on; board.syncToolbarAutoHide(); } });
}

main().catch((error: unknown) => { (window as unknown as { boardError: string }).boardError = String(error); console.error(error); });
