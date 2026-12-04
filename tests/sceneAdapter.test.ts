import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boardFromScene, DARKNESS_FOG_ID, liftOf, type PlayerSceneLike } from '../src/board/sceneAdapter';
import { packCells, type BoardBelow, type BoardExtras } from '../src/connectContract';
import { barParts } from '../src/board/labels';

const scene = (overrides: Partial<PlayerSceneLike> = {}): PlayerSceneLike => ({
  sceneId: 's1',
  map: { asset: 'MAP', width: 1400, height: 900, cellSize: 70 },
  grid: { type: 'square', size: 70, offsetX: 5, offsetY: 0, color: '#000000', opacity: 0.5, lineType: 'dashed', lineWidth: 1, hexNumbers: null, hexNumberOpacity: null, cellNumbers: 'letter-number', cellNumberOpacity: 0.6 },
  tokens: {
    t1: { x: 105, y: 105, size: 1, rotation: 90, layer: 0, image: 'ART', ring: '#ff0000', conditions: [{ id: 'prone', value: null, name: 'Prone', color: '#123456' }, { id: 'exh', value: 2 }], name: 'Anna', hp: { current: 5, max: 10 }, stress: null, resources: [{ color: '#00ff00', share: 0.5, spent: false, current: 3, max: 6 }], instance: 2, side: 'players', mini: { asset: 'GLB', scale: 1.5, turn: 45 } },
    t2: { x: 0, y: 0, size: 2, rotation: 0, layer: 0, image: null, ring: null, conditions: [], name: null, hp: null, stress: null, downed: true },
  },
  fog: {
    f1: { type: 'rectangle', erase: false, order: 1, x: 0, y: 0, width: 100, height: 100 },
    [DARKNESS_FOG_ID]: { type: 'lasso', erase: false, order: Number.MAX_SAFE_INTEGER, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] },
  },
  texts: { x1: { x: 10, y: 20, text: 'Hall', fontSize: 24, fontFamily: 'Arial', color: '#fff', backgroundColor: null, padding: 8, borderRadius: 0, opacity: 1, width: null, height: null, align: 'center', bold: false, italic: false, rotation: 0, scale: 1 } },
  drawings: {
    d1: { type: 'pen', order: 2, points: [{ x: 0, y: 0 }, { x: 5, y: 5 }], color: '#f00', width: 3, opacity: 1, icon: null },
    d2: { type: 'icon', order: 1, points: [{ x: 50, y: 60 }], color: '#fff', width: 70, opacity: 0.8, icon: 'skull' },
    d3: { type: 'eraser', order: 3, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], color: '#000', width: 9, opacity: 1, icon: null },
  },
  initiative: { round: 2, active: true, entries: [{ id: 'e1', tokenId: 't1', initiative: 15, name: 'Anna', hp: null, isActive: true }] },
  measurement: { mode: 'metric', unitType: 'feet', unitDistance: 5, ruleDistance: 5, diagonalRule: 'equidistant', rangeBands: [], snapToGrid: true, coneAngle: 53 },
  pins: [{ id: 'p1', x: 300, y: 400, label: '3', title: 'Crypt', icon: 'number' }],
  ...overrides,
});

const extras: BoardExtras = {
  sceneId: 's1',
  walls: [
    { id: 'w1', type: 'solid', p1: { x: 0, y: 0 }, p2: { x: 70, y: 0 }, height: 2, material: 'MAT', blocks: 'light' },
    { id: 'd1', type: 'door', p1: { x: 70, y: 0 }, p2: { x: 140, y: 0 }, height: null, material: null, door: { open: true, swing: 'right', prop: 'DOORGLB', chainId: 'c1' } },
  ],
  lights: [
    { id: 'l1', x: 30, y: 40, height: 1.5, color: '#ffaa00', bright: 10, dim: 20, intensity: 1, animation: 'torch', angle: null, rotation: 0, darkness: false, activeBelowAmbient: null },
    { id: 't1', x: 105, y: 105, height: null, color: '#ffffff', bright: 5, dim: 10, intensity: 1, animation: null, angle: 60, rotation: 90, darkness: false, activeBelowAmbient: 0.5 },
  ],
  props: [], materials: [], fogHeight: 2, wallThickness: 0.2,
  lighting: { enabled: true, ambient: 0.2, ambientColor: '#223344' },
};

test('the map, grid and tokens of a Connect scene, by asset id', () => {
  const { map } = boardFromScene(scene(), null);
  assert.equal(map.path, 's1');
  assert.equal(map.background, 'MAP');
  assert.deepEqual([map.grid.type, map.grid.size, map.grid.offsetX, map.grid.visible, map.grid.snap, map.grid.lineType, map.grid.numbers, map.grid.numberOpacity], ['square', 70, 5, true, true, 'dashed', 'letter-number', 0.6]);
  const anna = map.tokens.find((token) => token.id === 't1')!;
  assert.deepEqual([anna.x, anna.y, anna.rotation, anna.imagePath, anna.name, anna.showRing, anna.ringColor, anna.instanceNumber, anna.side, anna.statblockPath], [105, 105, 90, 'ART', 'Anna', true, '#ff0000', 2, 'players', null]);
  assert.deepEqual(anna.conditions, ['prone', 'exh']);
  assert.deepEqual(anna.conditionValues, { exh: 2 });
  assert.deepEqual(anna.resources.hp, { current: 5, max: 10 });
  assert.deepEqual(anna.resources.r0, { current: 3, max: 6 });
});

test('the scene\'s rules: its conditions named and coloured, its bars as resources, a downed token defeated', () => {
  const { rules, map } = boardFromScene(scene(), null);
  assert.deepEqual(rules.conditions.get('prone'), { name: 'Prone', color: '#123456', valued: false });
  assert.equal(rules.definitions.find((definition) => definition.key === 'r0')?.color, '#00ff00');
  const downed = map.tokens.find((token) => token.id === 't2')!;
  const defeating = rules.definitions.filter((definition) => definition.defeatedWhenSpent);
  assert.ok(defeating.some((definition) => downed.resources[definition.key]?.current === 0));
  assert.ok(!defeating.some((definition) => map.tokens[0]!.resources[definition.key]?.current === 0));
});

test('minis by token, pins as readable pins, texts, ink and icon stamps; erasers left out', () => {
  const { map, minis } = boardFromScene(scene(), null);
  assert.deepEqual(minis, { t1: { glb: 'GLB', scale: 1.5, turn: 45 } });
  assert.deepEqual(map.pins.map((pin) => [pin.id, pin.x, pin.y, pin.label, pin.icon]), [['p1', 300, 400, '3', 'number']]);
  assert.equal(map.texts[0]!.text, 'Hall');
  assert.deepEqual(map.inks.map((ink) => ink.id), ['d1']);
  assert.deepEqual(map.icons.map((icon) => [icon.icon, icon.x, icon.y, icon.size, icon.opacity]), [['skull', 50, 60, 70, 0.8]]);
  assert.deepEqual([map.initiative.round, map.initiative.isActive, map.initiative.entries[0]?.tokenId], [2, true, 't1']);
});

test('the darkness goes to its own layer, the GM\'s fog stays fog', () => {
  const { map } = boardFromScene(scene(), null);
  assert.deepEqual(map.fog.map((op) => [op.id, op.type, op.isErasing]), [['f1', 'rectangle', false]]);
  assert.deepEqual(map.darkness.map((op) => op.id), [DARKNESS_FOG_ID]);
});

test('the board extras become walls, doors and lights; a token\'s light follows its token', () => {
  const { map, look } = boardFromScene(scene(), extras);
  assert.deepEqual(map.walls.map((wall) => [wall.id, wall.type, wall.closed, wall.blocks, wall.chain]), [['w1', 'solid', true, 'light', null], ['d1', 'door', false, null, 'c1']]);
  assert.deepEqual(map.lights.map((light) => [light.id, light.tokenId, light.animation, light.angle, light.activeBelowAmbient]), [['l1', null, 'torch', null, null], ['t1', 't1', 'none', 60, 0.5]]);
  assert.deepEqual(map.lighting, { enabled: true, ambient: 0.2, ambientColor: '#223344' });
  assert.deepEqual([look.wallHeight('w1'), look.wallMaterial('w1'), look.doorProp('d1'), look.lightHeight('l1'), look.fogHeight, look.wallThickness], [2, 'MAT', 'DOORGLB', 1.5, 2, 0.2]);
  // Atlas's scene lighting is the board's one light level: the look carries none of its own (fusion 4E).
  assert.equal('ambient' in look, false);
  assert.equal('tint' in look, false);
  const bare = boardFromScene(scene(), null);
  assert.deepEqual([bare.map.walls, bare.map.lights], [[], []]);
});

test('board extras of another scene are not this scene\'s: none of their walls or lights are used', () => {
  const { map } = boardFromScene(scene(), { ...extras, sceneId: 'other' });
  assert.deepEqual([map.walls, map.lights], [[], []]);
});

test('each token\'s bars keep the colour Connect worked out for it (yellow, then red as it runs low)', () => {
  const low = scene();
  low.tokens.t2 = { ...low.tokens.t2!, resources: [{ color: '#ef4444', share: 0.2, spent: false, current: 2, max: 10 }] };
  low.tokens.t1 = { ...low.tokens.t1!, resources: [{ color: '#22c55e', share: 0.9, spent: false, current: 9, max: 10 }] };
  const { map, rules } = boardFromScene(low, null);
  assert.equal(map.tokens.find((token) => token.id === 't1')!.resourceColors?.r0, '#22c55e');
  assert.equal(map.tokens.find((token) => token.id === 't2')!.resourceColors?.r0, '#ef4444');
  // An older GM's plain HP bar: coloured as Atlas colours a defeating resource.
  assert.equal(rules.definitions.find((definition) => definition.key === 'hp')?.defeatedWhenSpent, true);
});

test("the world Connect sends, and where Atlas laid the map's image in it", () => {
  const plain = boardFromScene(scene(), null).map;
  assert.deepEqual(plain.world, { width: 1400, height: 900 });
  const matrix = [1000, 20, -20, 1000, 12, 8] as const;
  const turned = boardFromScene(scene({ map: { asset: 'MAP', width: 1400, height: 900, cellSize: 70, matrix } }), null).map;
  assert.deepEqual(turned.world, { width: 1400, height: 900, matrix });
});

test('Bar only comes as a bar without numbers, Number only as the number alone; a whole bar as both', () => {
  const shown = scene();
  shown.tokens.t1 = { ...shown.tokens.t1!, hp: null, resources: [
    { color: '#22c55e', share: 0.43, spent: false },
    { color: '#22c55e', share: 1, spent: false, current: 3, bar: false },
    { color: '#22c55e', share: 0.5, spent: false, current: 3, max: 6 },
  ] };
  const goblin = boardFromScene(shown, null).map.tokens.find((token) => token.id === 't1')!;
  assert.deepEqual(goblin.resourceShows, { r0: 'bar', r1: 'numbers' });
  assert.deepEqual(goblin.resources.r0, { current: 43, max: 100 });
  assert.deepEqual(goblin.resources.r1, { current: 3, max: 3 });
  assert.deepEqual(goblin.resources.r2, { current: 3, max: 6 });
  assert.equal(barParts('bar').numbers, false);
  assert.equal(barParts('bar').track, true);
  assert.deepEqual(barParts('numbers'), { track: false, numbers: true });
  assert.deepEqual(barParts('both'), { track: true, numbers: true });
});

test("a player's board draws Atlas 0.16's fills with their holes, a line of no width as none, and a stamp turned", () => {
  const square = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }, { x: 0, y: 0 }];
  const hole = [{ x: 40, y: 40 }, { x: 60, y: 40 }, { x: 60, y: 60 }];
  const { map } = boardFromScene(scene({ drawings: {
    box: { type: 'rectangle', order: 1, points: square, color: '#000000', width: 0, opacity: 1, icon: null, fill: 'solid', holes: [hole] },
    soft: { type: 'pen', order: 2, points: square, color: '#ff0000', width: 4, opacity: 1, icon: null, fill: 'soft' },
    mark: { type: 'icon', order: 3, points: [{ x: 5, y: 6 }], color: '#ffffff', width: 70, opacity: 1, icon: 'pin', rotation: 90 },
  } }), null);
  assert.deepEqual(map.inks.map((ink) => [ink.id, ink.closed, ink.fill, ink.holes.length, ink.width]), [['box', true, 'solid', 1, 0], ['soft', true, 'soft', 0, 4]]);
  assert.deepEqual(map.icons.map((icon) => [icon.id, icon.icon, icon.rotation]), [['mark', 'pin', 90]]);
});

test("a player's board stands a drawing the GM painted on a wall in it, and draws dashes and arrowheads", () => {
  const up = [{ x: 10, y: 50 }, { x: 10, y: 50 }];
  const { map } = boardFromScene(scene({ drawings: {
    spray: { type: 'pen', order: 1, points: up, color: '#ff0000', width: 4, opacity: 1, icon: null, dash: 'dashed', ends: 'end', wall: { heights: [5, 40], normal: { x: 0, y: 1 } } },
    odd: { type: 'pen', order: 2, points: up, color: '#ff0000', width: 4, opacity: 1, icon: null, wall: { heights: [5], normal: { x: 0, y: 1 } } },
    sign: { type: 'icon', order: 3, points: [{ x: 5, y: 50 }], color: '#ffffff', width: 70, opacity: 1, icon: 'skull', wall: { heights: [30], normal: { x: 0, y: 1 } } },
  } }), null);
  const spray = map.inks.find((ink) => ink.id === 'spray')!;
  assert.deepEqual([spray.dash, spray.ends, spray.wall], ['dashed', 'end', { heights: [5, 40], normal: { x: 0, y: 1 } }]);
  assert.deepEqual(map.inks.find((ink) => ink.id === 'odd')!.wall, { heights: [5, 5], normal: { x: 0, y: 1 } }, 'heights that do not fit its points, still in its face: kept on the wall, at their mean');
  assert.deepEqual(map.icons[0]!.wall, { heights: [30], normal: { x: 0, y: 1 } });
});

test("the light zones Connect sends become the map's zones, in order, with their tint", () => {
  const zones = [
    { polygon: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], ambient: 0.2 },
    { polygon: [{ x: 200, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 100 }], ambient: 0.9, ambientColor: '#ff0000' },
  ];
  const { map } = boardFromScene(scene(), { ...extras, zones });
  assert.equal(map.zones?.length, 2);
  assert.deepEqual(map.zones?.map((zone) => [zone.ambient, zone.ambientColor ?? null]), [[0.2, null], [0.9, '#ff0000']]);
  assert.equal(boardFromScene(scene(), extras).map.zones, undefined);
});

test("the openings Connect sends become two levels and the shown one's level surfaces, which cut its floor; none sent, no levels", async () => {
  const openings = [
    { polygon: [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 300 }, { x: 100, y: 300 }], open: true },
    { polygon: [{ x: 150, y: 150 }, { x: 200, y: 150 }, { x: 200, y: 200 }, { x: 150, y: 200 }], open: false },
  ];
  const { map } = boardFromScene(scene(), { ...extras, openings });
  assert.deepEqual(map.levels.map((level) => level.id), ['below', 'shown']);
  assert.equal(map.level, 'shown');
  assert.deepEqual(Object.values(map.levelSurfaces ?? {}).map((one) => [(one as { open: boolean }).open, (one as { level: string }).level]), [[true, 'shown'], [false, 'shown']]);
  // Atlas's own stack reads them: the hole is open, the floor laid over it closes its middle.
  const { readOpenings } = await import('../src/board/levelOpenings');
  const read = readOpenings(map.levels, map.level, map.levelSurfaces, { width: 600, height: 600 })!;
  const at = (x: number, y: number): number => read.mask.data[Math.floor((y - read.mask.y) / (read.mask.height / read.mask.rows)) * read.mask.columns + Math.floor((x - read.mask.x) / (read.mask.width / read.mask.columns))]!;
  assert.equal(at(120, 120), 255);
  assert.equal(at(175, 175), 0);
  const none = boardFromScene(scene(), extras).map;
  assert.deepEqual([none.levels, none.level, none.levelSurfaces], [[], null, undefined]);
  // A floor only (no opening) is no cut.
  assert.deepEqual(boardFromScene(scene(), { ...extras, openings: [{ ...openings[1]!, open: false }] }).map.levels, []);
});

test('the levels below Connect sends become the stack, layers under their level keys, what players are shown of each, and a lift of the darkness over its cells', () => {
  const grid = Uint8Array.from({ length: 20 * 13 }, (_, i) => (i % 20 >= 4 && i % 20 < 6 && Math.floor(i / 20) >= 4 && Math.floor(i / 20) < 6 ? 1 : 0));
  const runs = packCells(grid);
  const layer = { id: 'level-1', level: 'low', elevation: -2, stands: { x: 0, y: 0, turn: 0 }, image: 'LOW', grid: { size: 70, offsetX: 0, offsetY: 0 }, walls: [], lights: [], props: [], fogHeight: null, wallThickness: null };
  const below: BoardBelow = {
    shown: 'up',
    levels: [
      { id: 'low', cells: { cellSize: 70, cols: 20, rows: 13, runs }, layer, openings: [{ polygon: [{ x: 280, y: 280 }, { x: 420, y: 280 }, { x: 420, y: 420 }], open: true }] },
      { id: 'up', sees: ['low'] },
    ],
    tokens: [{ id: 'b1', level: 'low', x: 300, y: 300, size: 1, rotation: 0, image: 'ART', ring: '#ffffff' }, { id: 'lost', level: 'nowhere', x: 1, y: 1, size: 1, rotation: 0, image: null, ring: null }],
  };
  const shown = boardFromScene(scene(), { ...extras, openings: [{ polygon: [{ x: 280, y: 280 }, { x: 420, y: 280 }, { x: 420, y: 420 }, { x: 280, y: 420 }], open: true }], below });
  assert.deepEqual(shown.map.levels.map((level) => [level.id, level.sees ?? null]), [['low', null], ['up', ['low']]]);
  assert.equal(shown.map.level, 'up');
  assert.deepEqual(Object.values(shown.map.levelSurfaces ?? {}).map((one) => (one as { level: string }).level).sort(), ['low', 'up']);
  assert.deepEqual(shown.layers.map((one) => [one.path, one.elevation]), [['atlas-level:low', -2]]);
  assert.deepEqual(shown.layers[0]!.map.tokens.map((token) => [token.id, token.imagePath, token.name, token.hidden]), [['b1', 'ART', null, false]]);
  assert.deepEqual([...shown.below!.levels.keys()], ['low']);
  assert.deepEqual([...shown.below!.tokens], ['b1']);
  assert.equal(shown.below!.levels.get('low')!.shown.filter((v) => v === 1).length, 4);
  // The darkness is lifted over the cells (one rectangle for the two rows of two cells), after the darkness itself.
  const lift = shown.map.darkness.filter((op) => op.isErasing);
  assert.equal(lift.length, 1);
  assert.deepEqual(lift[0], { id: `${DARKNESS_FOG_ID}-lift-0`, timestamp: lift[0]!.timestamp, isErasing: true, offsetX: 0, offsetY: 0, type: 'rectangle', x: 280, y: 280, width: 140, height: 140 });
  assert.ok(lift[0]!.timestamp > Math.max(...shown.map.darkness.filter((op) => !op.isErasing).map((op) => op.timestamp)));
  // Nothing sent, nothing held; a level whose cells do not read, or a stack that does not end in the level shown, is nothing.
  assert.equal(boardFromScene(scene(), extras).below, null);
  const broken = { ...below, levels: [{ ...below.levels[0]!, cells: { cellSize: 70, cols: 20, rows: 13, runs: 'AAAA' } }, below.levels[1]!] };
  assert.equal(boardFromScene(scene(), { ...extras, below: broken }).below, null);
  assert.equal(boardFromScene(scene(), { ...extras, below: { ...below, shown: 'low' } }).below, null);
  assert.equal(boardFromScene(scene(), { ...extras, below: { ...below, shown: 'up' }, sceneId: 'other' }).below, null);
  // The levels below sent as layers (no `below`) stay layers of their own keys.
  assert.deepEqual(boardFromScene(scene(), { ...extras, layers: [layer] }).layers.map((one) => one.path), ['level-1']);
});

test('a lift of the darkness is a few rectangles for a few cells, and none where the cells are too scattered to lift', () => {
  const cells = (shown: (col: number, row: number) => boolean) => ({ cellSize: 10, cols: 100, rows: 100, shown: Uint8Array.from({ length: 10000 }, (_, i) => (shown(i % 100, Math.floor(i / 100)) ? 1 : 0)) });
  assert.equal(liftOf(new Map([['a', cells((c, r) => c >= 10 && c < 40 && r >= 5 && r < 30)]]), 1).length, 1);
  assert.equal(liftOf(new Map([['a', cells((c, r) => c >= 10 && c < 40 && r >= 5 && r < 30 && !(c === 20 && r === 10))]]), 1).length, 4);
  assert.equal(liftOf(new Map([['a', cells((c, r) => (c + r) % 2 === 0)]]), 1).length, 0);
});

test("the picture the GM's fog wears reaches the board's map as Atlas reads a scene file's look: the asset id where a path would be, a tile scale in its range, plain where none", () => {
  const look = (fogLook?: unknown) => boardFromScene(scene(), { ...extras, ...(fogLook === undefined ? {} : { fogLook }) } as BoardExtras).map.fogLook;
  assert.deepEqual(look(), { kind: 'plain' });
  assert.deepEqual(look({ picture: 'PIC', fit: 'stretch' }), { kind: 'picture', path: 'PIC', fit: { mode: 'stretch' } });
  assert.deepEqual(look({ picture: 'PIC', fit: 'tile', scale: 0.5 }), { kind: 'picture', path: 'PIC', fit: { mode: 'tile', scale: 0.5 } });
  assert.deepEqual(look({ picture: 'PIC', fit: 'tile', scale: 9 }), { kind: 'picture', path: 'PIC', fit: { mode: 'tile', scale: 4 } });
  assert.deepEqual(look({ picture: '', fit: 'stretch' }), { kind: 'plain' });
  assert.deepEqual(look({ fit: 'tile' }), { kind: 'plain' });
});
