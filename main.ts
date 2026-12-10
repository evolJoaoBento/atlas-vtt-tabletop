import { followAtlasDiceLook, releaseAtlasRecords } from './src/atlasPort/shims/collectionHandOffs';
import { Notice, addIcon, Plugin, PluginSettingTab, Setting, TFile, debounce, type App, type ButtonComponent, type SettingDefinitionItem, type SettingDefinitionRender, type WorkspaceLeaf } from 'obsidian';
import { readMaterialDefaults, type MaterialDefaults } from './src/materialDefaults';
import { readSurvey, type ArSurvey } from './src/arTable';
import { Assignments, readAssignments, type AssignmentData, type MiniPlacement } from './src/assignments';
import { mapViews, presentedSceneOf, tabViewOf } from './src/atlas';
import { SpellUpkeep } from './src/board/spellUpkeep';
import { extrasOf, followMovedPaths } from './src/board/recordExtras';
import { MovedPaths } from './src/board/movedPaths';
import { onFirstLevel, resolveLevel } from './src/board/levels';
import { BOARD_VIEW_TYPE, BoardView, HOVER_SOURCE } from './src/board/BoardView';
import { PLAYER_VIEW_TYPE, PlayerView } from './src/board/PlayerWindow';
import { BoardData, readBoardData, readVariants, type BoardDataJSON, type PropLook } from './src/board/boardData';
import { DEFAULT_QUALITY, readDofStrength, readEdges, readQuality, readSeeThroughSize, readLayerLook, MAX_SEE_THROUGH_SIZE, MIN_SEE_THROUGH_SIZE, type LayerLook, type Quality, type WallEdges } from './src/board/quality';
import { MAX_LAYER_TICK, MIN_LAYER_TICK, readLayerTick } from './src/board/layerRuler';
import { TABLETOP_ICON, TABLETOP_ICON_BODY } from './src/tabletopIcon';
import { lookOf, readSky, type LightingChoice, type Sky } from './src/board/look';
import { AtlasOpenButton } from './src/atlasButton';
import { setLanguage, t } from './src/i18n';
import { soundGroupText, SWITCHED_SOUND_GROUPS } from './src/sound/soundGroupText';
import { BOARD_PROTOCOL_ACTION, boardLink, DEFAULT_SNAPSHOT_FOLDER, latestSnapshot, parseBoardBlock, readBoardLink, snapshotPath } from './src/boardLinks';
import { renderBoardCard } from './src/boardCard';
import { resolveLaser, type LaserSettings } from './src/board/laser';
import { readMeasureToolOptions, type MeasureToolOptions } from './src/board/measureOptions';
import { writeBackup } from './src/backups';
import { StackMigration } from './src/stackMigration';
import { StackMoveModal } from './src/stackMoveModal';
import { sceneWorldSize } from './src/sceneSize';
import { collectionRulesOf } from './src/collectionRulesOf';
import { readMeasurement } from './src/board/measure';
import { carryOver } from './src/fusionCarryOver';
import { AtlasBridge } from './src/atlasBridge';
import { releasePortalHosts } from './src/atlasPort/shims/portalHost';
import { lookBody, readDiceLook, themeAccent } from './src/dice/diceLook';
import { TokenWriter } from './src/board/tokenWriter';
import type { AtlasSceneState } from './src/atlas';
import { UndoHistory } from './src/board/undoHistory';
import { recordAtlasWrites, recordTabletopData } from './src/board/undoRecorders';
import { GALLERY_VIEW_TYPE, GalleryView, importWithNotice, pickFiles, type GalleryTab } from './src/gallery';
import { DEFAULT_MINIS_FOLDER, DEFAULT_PROPS_FOLDER, MiniLibrary, PROPS } from './src/library';
import { DEFAULT_MATERIALS_FOLDER, MaterialLibrary } from './src/materials';
import { GpuSettings, currentChip, gpuChoices, type GpuPreference } from './src/gpu';
import { playerMiniPainter, type PlayerMiniPainter } from './src/playerMinis';
import { boardLookFor, lookMaps, MaterialIndex, waterOf } from './src/boardLook';
import { LayerIndex, layersFor } from './src/boardLayers';
import { playerBoardFactory, type PlayerBoardFactory } from './src/playerBoard';
import { documentHasWebgl } from './src/webgl';
import { FUSION_PROTOCOL, type BoardLook, type BoardSession, type BoardSurvey, type CutsceneSource, type GmCameraSource, type RangeMarksSource, type MeasureCutsSource } from './src/connectContract';
import { AtlasHost, atlasFloor, pairingNotice, watchAtlasFloor, type AtlasFloor } from './packages/atlas-host/src/index';
import { floorState, sessionPairs } from './src/atlasFloorGate';
import { CutsceneChannel } from './src/cutscene/cutsceneRun';
import { DEFAULT_PACK, defaultPackFiles, releaseDefaultPackSheets } from './src/dice/defaultPack';
import { choosePack, vendoredPack, type ChosenPack } from './src/dice/dicePack';
import { SpellLibrary } from './src/spellLibrary';
import { DEFAULT_SOUND_SETTINGS, readSoundSettings, type SoundChanges, type SoundSettings } from './src/sound/soundSettings';
import { DEFAULT_CINEMATIC_SETTINGS, readCinematicSettings, type CinematicSettings } from './src/cutscene/cinematicSettings';
import type { SoundId } from './src/sound/catalog';
import { DEFAULT_SOUNDS_FOLDER, SOUND_EXTENSIONS } from './src/sound/customSounds';
import type { SoundFilesHost } from './src/sound/SoundFilesWindow';
import { SoundEngine } from './src/sound/soundEngine';
import { VaultSounds } from './src/sound/vaultSounds';
import { BackgroundStore } from './src/background/backgroundStore';
import type { BackgroundSettings } from './src/background/backgroundData';
import { BackgroundSettingsCache } from './src/background/backgroundSettingsCache';
import { decodeLayer, encodeLayer, renderThumbnail } from './src/background/backgroundCodec';
import { vaultBackgroundFiles } from './src/background/vaultBackgroundFiles';
import { DEFAULT_DICE_SETTINGS, DIE_SQUARES, MOTION_THRESHOLD, readDiceSettings, TOLERANCE, type TabletopDiceSettings } from './src/dice/diceSettings';
import { ensureDefaultPack, listPacks, packsFolder, type PackFs } from './src/dice/kit/packs';
import { paletteChanged } from './src/palette/paletteHost';

export const API_READY_EVENT = 'tabletop-for-atlas:api-ready';
export const API_UNLOAD_EVENT = 'tabletop-for-atlas:api-unload';
/** The names they had before "Tabletop for Atlas VTT" took a new id: still announced, for a Connect that knows only those. */
const OLD_API_READY_EVENT = 'atlas-vtt-tabletop:api-ready';
const OLD_API_UNLOAD_EVENT = 'atlas-vtt-tabletop:api-unload';

interface TabletopSettings {
  /** The minis folder (the key keeps its old name so saved settings still read). */
  folder: string;
  propsFolder: string;
  /** Where the materials walls and doors are painted with are kept. */
  materialsFolder: string;
  /** How hard the 3D board works to look good. */
  quality: Quality;
  /** The miniature look: the 3D board blurred towards its top and bottom edges. */
  tiltShift?: boolean;
  /** Contact shadows: darker creases where things meet the floor. */
  occlusion?: boolean;
  /** The cinematic grade and the flames' halo (Tabletop Settings). */
  grade?: boolean;
  halo?: boolean;
  /** Depth of field: what the middle of the view rests on sharp, nearer and farther blurred (Tabletop Settings). */
  depthOfField?: boolean;
  /** Its intensity (1 as made) and whether it focuses on the middle of the view rather than the camera's pivot. */
  dofStrength?: number;
  dofCenter?: boolean;
  /** How round walls' edges are. */
  wallEdges?: WallEdges;
  /** Walls between the camera and what it looks at fade out. */
  seeThrough?: boolean;
  /** Props saved as variants: placed from the gallery with their look. */
  propVariants?: unknown;
  /** Dropped props snap to the grid (on unless turned off); tokens follow the map's own Snap to grid. */
  snapProps?: boolean;
  /** Whether the GM's view marks ground the players cannot see in grey (Atlas always does; this board's own switch, on unless false). */
  gmGrey?: boolean;
  /** How wide that window is, in grid squares. */
  seeThroughSize?: number;
  layerLook?: LayerLook;
  layerTick?: number;
  /** Whether Connect's players see a scene's other levels (their floors, walls and props, never what is on them); on unless false. */
  shareLayers?: boolean;
  /** The painted lighting. */
  painted?: boolean;
  /** The painted sky's palette. */
  sky?: Sky;
  /** The laser pointer of a Tabletop from before the laser was Atlas's own: read once, to carry it over (`fusionCarryOver`). */
  laser?: Partial<LaserSettings>;
  /** What the first fusion step stopped keeping here (a map's own light, the laser, the dice sound switch) was carried over or backed up. */
  fusion1Done?: true;
  /** The GM's dice on the board. */
  dice: TabletopDiceSettings;
  /** Board sounds: volume, mute and a switch per group (per device, as the plugin's data is). */
  sound: SoundSettings;
  /** How cinematic cutscenes look: letterbox bars, aspect, default transition and fade length. */
  cinematic: CinematicSettings;
  /** The vault folder of custom sounds that replace the built-in ones (created when first written to). */
  soundsFolder?: string;
  /** The material each kind of wall wears when none is painted on it (the gallery's Defaults); none unless set. */
  materialDefaults?: MaterialDefaults;
  /** The GM's Measure tool choices (mode, keep, players, colour, line width, effect). */
  measureTool?: Partial<MeasureToolOptions>;
}

const DEFAULT_SETTINGS: TabletopSettings = { folder: DEFAULT_MINIS_FOLDER, propsFolder: DEFAULT_PROPS_FOLDER, materialsFolder: DEFAULT_MATERIALS_FOLDER, quality: DEFAULT_QUALITY, dice: DEFAULT_DICE_SETTINGS, sound: DEFAULT_SOUND_SETTINGS, cinematic: DEFAULT_CINEMATIC_SETTINGS };

interface SavedData {
  settings?: Partial<TabletopSettings>;
  assignments?: AssignmentData;
  board?: BoardDataJSON;
  /** Material folders and prop models renamed in the vault, old path to new (`MovedPaths`). */
  movedPaths?: Record<string, string>;
}

const isMapPath = (path: string): boolean => path.toLowerCase().endsWith('.atlasmap');

/**
 * What other plugins (Connect for Atlas VTT) read of Tabletop: `app.plugins.plugins['tabletop-for-atlas'].api`, announced
 * with the workspace event `tabletop-for-atlas:api-ready` and withdrawn with `tabletop-for-atlas:api-unload`.
 */
export interface TabletopApi {
  readonly version: 1;
  /** The fusion step this Tabletop is a build of: Connect binds only to a Tabletop of its own step. */
  readonly fusion: number;
  /** The minis on a map's tokens, by Atlas token id. */
  placementsFor(mapPath: string): Readonly<Record<string, MiniPlacement>>;
  /** Calls `listener` when placements change: with the map's path, or null when any map may have changed. */
  onChange(listener: (mapPath: string | null) => void): () => void;
  /** The bytes of a mini's GLB, read from the vault. */
  readMini(path: string): Promise<ArrayBuffer>;
  /** Draws the minis in a joined player's view: without Tabletop a player sees none. */
  readonly playerMinis: PlayerMiniPainter;
  /** What the GM gave a map on the board (heights, materials, door props, props, fog height, ambient). */
  boardLook(mapPath: string, level?: string | null): BoardLook;
  /** Calls `listener` when a map's look may have changed: with its path, or null for any map. */
  onBoardChange(listener: (mapPath: string | null) => void): () => void;
  /** The bytes of a material's texture or a prop's GLB, for Connect to send its players. */
  readAsset(path: string): Promise<ArrayBuffer>;
  /** The GM's 3D view of a map, for Connect's players' "GM view". */
  readonly gmCamera: GmCameraSource;
  /** What players are told of the GM's range marks (Ranges rings, the range check) on a map; Connect reads it into the scene. */
  readonly rangeMarks: RangeMarksSource;
  /** Where walls cut the GM's kept areas on a map, for Connect's 2D pages that have no walls to cut with. */
  readonly measureCuts: MeasureCutsSource;
  /** The cutscene the GM runs for players (prepared, or the live follow of the GM's camera); at most one at a time. */
  readonly cutscene: CutsceneSource;
  /** The 3D board in a Connect player's tab, drawn from what Connect receives; absent while this window has no WebGL (Connect then draws its 2D map). */
  readonly playerBoard?: PlayerBoardFactory;
  /** The 3D boards open now: their map and their root, whose toolbar has Atlas's end slot for Connect's buttons. */
  boardViews(): Array<{ key: string; mapPath: string; root: HTMLElement }>;
  /** Connect hands over its hosted session: the boards show its templates, marks and handout. Returns the release. */
  attachSession(session: BoardSession): () => void;
}

/** A key for each board tab, kept as long as the tab is. */
const boardKeys = new WeakMap<object, number>();
let nextBoardKey = 1;
function boardKey(board: object): number {
  let key = boardKeys.get(board);
  if (key === undefined) {
    key = nextBoardKey++;
    boardKeys.set(board, key);
  }
  return key;
}

/** The files `readAsset` hands out: textures and GLBs, nothing else of the vault. */
const ASSET_EXTENSIONS = new Set(['glb', 'png', 'jpg', 'jpeg', 'webp']);

export default class TabletopPlugin extends Plugin {
  settings: TabletopSettings = { ...DEFAULT_SETTINGS };
  assignments = new Assignments();
  boardData = new BoardData();
  movedPaths = new MovedPaths();
  /** Tabletop's undo history, shared by every board. */
  readonly history = new UndoHistory();
  private readonly boardListeners = new Set<(mapPath: string | null) => void>();
  private readonly cameraListeners = new Set<() => void>();
  private readonly rangeListeners = new Set<() => void>();
  private readonly cutListeners = new Set<() => void>();
  /** The cutscene run Connect reads through `api.cutscene`. */
  private readonly cutscenes = new CutsceneChannel();
  private materialIndex: MaterialIndex | null = null;
  private layerIndex: LayerIndex | null = null;
  /** Connect's hosted session, while it hands one over. */
  private session: BoardSession | null = null;
  library!: MiniLibrary;
  props!: MiniLibrary;
  materials!: MaterialLibrary;
  /** The painted backgrounds kept in the vault (the gallery's Backgrounds tab edits them; boards use them). */
  backgrounds!: BackgroundStore;
  /** The settings of the backgrounds the look sent to players names, as last read (null: none there); the look is built at once, so a missing one is read and the look sent again. */
  private backgroundSettings: BackgroundSettingsCache | null = null;

  private backgroundSettingsOf(folder: string): BackgroundSettings | null {
    this.backgroundSettings ??= new BackgroundSettingsCache((from) => this.backgrounds.settings(from), () => this.boardChanged(null));
    return this.backgroundSettings.get(folder);
  }
  api: TabletopApi | null = null;
  /** The one Atlas view the boards edit through; null before load and after unload. */
  private host: AtlasHost | null = null;
  /** The API as built at load: published while Atlas is 0.15 or later (or absent), withdrawn while it is older. */
  private builtApi: TabletopApi | null = null;
  /** The Atlas versions below the floor already told of, and the Connect versions that did not pair: one notice each. */
  private readonly toldFloor = new Set<string>();
  private readonly toldPairing = new Set<string>();
  private players: ReturnType<typeof playerMiniPainter> | null = null;
  /** The "Open in 3D" button in stock Atlas's toolbar. */
  private atlasButton: AtlasOpenButton | null = null;
  /** The 3D board used last: props from the gallery go to it. */
  private lastBoard: BoardView | null = null;
  /** The pack the dice are made from: the default pack Tabletop carries until the chosen one is read. */
  private dicePack: ChosenPack | null = null;
  /** The vault's spell notes, read on the first spell search. */
  private spellLibrary: SpellLibrary | null = null;
  private spells(): SpellLibrary {
    return (this.spellLibrary ??= new SpellLibrary(this.app));
  }
  /** Tabletop's data as it is saved. */
  private saved(): SavedData {
    return { settings: this.settings, assignments: this.assignments.toJSON(), board: this.boardData.toJSON(), movedPaths: this.movedPaths.toJSON() };
  }
  private readonly save = debounce(() => {
    void this.saveData(this.saved());
  }, 500, true);

  /** Older Tabletop's scene stacks, to become Atlas levels when the GM says so (`stackMigration.ts`). */
  stackMigration: StackMigration | null = null;
  private stackNotice: Notice | null = null;

  /** While stacks are left in Tabletop's data: one notice that asks, at each start, until they are moved. */
  private askStacks(): void {
    const count = this.stackMigration?.pending().length ?? 0;
    if (count === 0 || this.stackNotice) return;
    const notice = new Notice(createFragment((body) => {
      body.createDiv({ text: `Tabletop: ${count} scene ${count === 1 ? 'stack' : 'stacks'} from before can become Atlas levels. Until then ${count === 1 ? 'it is' : 'they are'} not drawn stacked.` });
      const row = body.createDiv({ cls: 'atlas-tabletop-notice-buttons' });
      row.createEl('button', { text: 'Review and move', cls: 'mod-cta' }).addEventListener('click', () => { notice.hide(); this.stackNotice = null; this.reviewStacks(); });
      row.createEl('button', { text: 'Later' }).addEventListener('click', () => { notice.hide(); this.stackNotice = null; });
    }), 0);
    this.stackNotice = notice;
  }

  /** The ask itself: what each stack would become, then Move or Later. */
  private reviewStacks(): void {
    if (!this.stackMigration) return;
    new StackMoveModal(this.app, this.stackMigration, () => { this.refreshBoards(); this.boardChanged(null); }).open();
  }

  async onload(): Promise<void> {
    addIcon(TABLETOP_ICON, TABLETOP_ICON_BODY);
    // Obsidian's language, as Atlas follows it (`moment` holds it on versions before `getLanguage`).
    setLanguage((window as unknown as { moment?: { locale?: () => string } }).moment?.locale?.() ?? window.localStorage.getItem('language'));
    const saved = ((await this.loadData()) ?? {}) as SavedData;
    this.settings = { ...DEFAULT_SETTINGS, ...(saved.settings ?? {}) };
    // Tabletop's own sight settings went with fusion 4D (sight follows Atlas's lighting): what was saved of them is dropped.
    for (const retired of ['lineOfSight', 'sightStyle']) delete (this.settings as unknown as Record<string, unknown>)[retired];
    this.settings.quality = readQuality(this.settings.quality);
    this.settings.dice = readDiceSettings(saved.settings?.dice);
    this.settings.sound = readSoundSettings(saved.settings?.sound);
    this.settings.cinematic = readCinematicSettings(saved.settings?.cinematic);
    this.vaultSounds = new VaultSounds(this.app, () => this.settings.soundsFolder);
    // Obsidian announces every file as created while the vault loads: the folder is watched once that is done.
    // The folder is first listed then too, so a sound asked for while the vault was still loading is not missed.
    this.app.workspace.onLayoutReady(() => {
      for (const ref of this.vaultSounds.events()) this.registerEvent(ref);
      this.vaultSounds.folderChanged();
    });
    this.assignments = new Assignments(readAssignments(saved.assignments));
    this.boardData = new BoardData(readBoardData(saved.board));
    // Material folders and prop models renamed since they were put on a wall of Atlas's: still found.
    this.movedPaths = new MovedPaths(saved.movedPaths);
    followMovedPaths((path) => this.movedPaths.resolve(path));
    this.register(() => followMovedPaths(null));
    this.register(this.assignments.onChange(() => { this.save(); this.refreshBoards(); }));
    this.register(this.boardData.onChange(() => { this.save(); this.refreshBoards(); }));
    this.register(recordTabletopData(this.history, this.boardData, this.assignments));
    this.library = new MiniLibrary(this.app, () => this.settings.folder);
    this.props = new MiniLibrary(this.app, () => this.settings.propsFolder, PROPS);
    this.materials = new MaterialLibrary(this.app, () => this.settings.materialsFolder);
    this.backgrounds = new BackgroundStore(vaultBackgroundFiles(this.app), {
      encode: (layer, size) => encodeLayer(layer, size, document),
      decode: (bytes, size) => decodeLayer(bytes, size),
      thumbnail: (layers) => renderThumbnail(layers, document),
    });
    // A background saved, renamed or removed: the settings Connect's look carries are read again, and players are sent the look.
    this.register(this.backgrounds.onChange(() => { this.backgroundSettings?.clear(); this.boardChanged(null); }));
    this.register(() => { this.library.dispose(); this.props.dispose(); this.materials.dispose(); });
    this.register(this.materials.onChange(() => { for (const view of this.boards()) view.refreshMaterials(); }));
    // The one Atlas view every edit of Atlas's records goes through (Atlas keeps one map loaded at a time).
    const host = new AtlasHost(this.app, { pluginId: this.manifest.id });
    this.host = host;
    this.register(() => { host.dispose(); this.host = null; });
    const writer = new TokenWriter({
      // No map file is ever written: an edit of a map Atlas does not come to hold is refused, and the board's bar says why.
      views: () => mapViews(this.app),
      held: (path) => host.whenHeld(path).then((store) => (store ? store.getState() as unknown as AtlasSceneState : null)),
    });
    recordAtlasWrites(this.history, writer);
    const stacks = new StackMigration({
      boardData: this.boardData, assignments: this.assignments, writer,
      follow: async (path) => {
        const front = this.app.workspace.getMostRecentLeaf();
        if (front === null || (await host.follow(path, front)) !== 'held') return false;
        return (await host.whenHeld(path)) !== null;
      },
      heldState: (path) => (host.store(path)?.getState() as unknown as AtlasSceneState | undefined) ?? null,
      shownMap: () => mapViews(this.app)[0]?.atlasStore.getState().mapPath ?? null,
      read: async (path) => ((await this.app.vault.adapter.exists(path)) ? this.app.vault.adapter.read(path) : null),
      backup: (files) => writeBackup(this.app, new Date(), files),
      worldSize: (background, grid) => sceneWorldSize(this.app, background, grid),
      // Heights are in the units a square spans as the board reads them: the scene's own distance, else its collection's.
      unitDistance: async (path, grid) => {
        const measured = readMeasurement((await collectionRulesOf(this.app, path)).gridDefaults, grid).unitDistance;
        return measured > 0 ? measured : null;
      },
      // Atlas shows players the first level of a presented scene that names none: the base stays what they see.
      present: (base, level) => {
        const presented = presentedSceneOf(this.app);
        const scene = presented?.get() ?? null;
        if (scene && scene.filePath === base && !scene.levelId && typeof presented?.set === 'function') presented.set({ ...scene, levelId: level });
      },
      forget: (paths) => { for (const path of paths) this.history.forget(path); },
      save: () => this.saveData(this.saved()),
      // Atlas's one tab goes through the scenes while they are read: not under a session's players, nor under a cutscene.
      busy: () => (this.session?.hosting() ? 'a session is hosted in Connect (end it first)' : this.cutscenes.current() ? 'a cutscene is running' : null),
      newLevelId: () => `level_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      wait: (ms) => new Promise((resolve) => { window.setTimeout(resolve, ms); }),
    });
    this.stackMigration = stacks;
    this.register(() => { this.stackNotice?.hide(); this.stackNotice = null; this.stackMigration = null; });
    this.addCommand({
      id: 'move-stacks', name: 'Move scene stacks to Atlas levels',
      callback: () => { if (stacks.pending().length > 0) this.reviewStacks(); else new Notice('Tabletop: there are no scene stacks to move.'); },
    });
    // A move that stopped half way is finished (or dropped) first; then the ask, while stacks are left.
    this.app.workspace.onLayoutReady(() => {
      void stacks.finishJournals().catch((error: unknown) => { console.warn('Tabletop: a stack\'s move could not be finished:', error); }).then(() => this.askStacks());
    });
    // What Atlas holds for a kept spell goes with the spell on every map Atlas has open, board or no board.
    const upkeep = new SpellUpkeep(() => mapViews(this.app));
    this.register(() => upkeep.dispose());
    this.app.workspace.onLayoutReady(() => upkeep.sync());
    this.registerEvent(this.app.workspace.on('layout-change', () => upkeep.sync()));

    this.registerView(GALLERY_VIEW_TYPE, (leaf) => new GalleryView(leaf, this.library, this.props, this.materials, (glb, look) => this.placeProp(glb, look), (material) => this.paintWith(material), {
      list: () => readVariants(this.settings.propVariants),
      remove: (id) => { this.settings.propVariants = readVariants(this.settings.propVariants).filter((variant) => variant.id !== id); this.save(); this.props.emit(); },
    }, {
      get: () => readMaterialDefaults(this.settings.materialDefaults),
      set: (next) => {
        this.settings.materialDefaults = readMaterialDefaults(next);
        this.save();
        // Every board wears them at once; Connect's players get them with the board.
        for (const view of this.boards()) view.refreshMaterials();
        this.boardChanged(null);
      },
    }, this.backgrounds));
    this.registerView(BOARD_VIEW_TYPE, (leaf) => new BoardView(leaf, {
      history: this.history,
      assignments: this.assignments,
      boardData: this.boardData,
      minis: this.library,
      props: this.props,
      materials: this.materials,
      backgrounds: this.backgrounds,
      newBackground: () => { void this.openGallery('backgrounds', true); },
      writer,
      quality: () => this.settings.quality,
      tiltShift: () => this.settings.tiltShift === true,
      occlusion: () => this.settings.occlusion === true,
      grade: () => this.settings.grade === true,
      halo: () => this.settings.halo === true,
      depthOfField: () => this.settings.depthOfField === true,
      dofStrength: () => readDofStrength(this.settings.dofStrength),
      dofCenter: () => this.settings.dofCenter === true,
      painted: () => this.settings.painted === true,
      sky: () => readSky(this.settings.sky),
      wallEdges: () => readEdges(this.settings.wallEdges),
      setWallEdges: (edges) => { void this.setWallEdges(edges); },
      seeThrough: () => this.settings.seeThrough === true,
      setSeeThrough: (on) => { void this.setSeeThrough(on); },
      saveVariant: (variant) => {
        this.settings.propVariants = [...readVariants(this.settings.propVariants), { ...variant, id: `variant_${Date.now()}_${Math.random().toString(36).slice(2, 8)}` }];
        this.save();
        this.props.emit();
      },
      snapProps: () => this.settings.snapProps !== false,
      setSnapProps: (on) => { this.settings.snapProps = on; this.save(); },
      gmGrey: () => this.settings.gmGrey !== false,
      setGmGrey: (on) => { this.settings.gmGrey = on; this.save(); for (const view of this.boards()) view.refreshGmGrey(); },
      seeThroughSize: () => readSeeThroughSize(this.settings.seeThroughSize),
      setSeeThroughSize: (squares) => { void this.setSeeThroughSize(squares); },
      layerLook: () => readLayerLook(this.settings.layerLook),
      setLayerLook: (look) => { void this.setLayerLook(look); },
      layerTick: () => readLayerTick(this.settings.layerTick),
      setLighting: (choice) => { void this.setLighting(choice); },
      setTiltShift: (on) => { void this.setTiltShift(on); },
      setOcclusion: (on) => { void this.setOcclusion(on); },
      setGrade: (on) => { void this.setLook('grade', on); },
      setHalo: (on) => { void this.setLook('halo', on); },
      setDepthOfField: (on) => { void this.setLook('depthOfField', on); },
      setDofStrength: (strength) => { void this.setDof({ dofStrength: readDofStrength(strength) }); },
      setDofCenter: (on) => { void this.setDof({ dofCenter: on }); },
      setAutoRoll: (on) => this.setDice({ autoRoll: on }),
      setSheetPinned: (pinned) => this.setDice({ sheetPinned: pinned }),
      // The laser is Atlas's own (its colour and size, for every map): read from Atlas and changed there.
      laser: () => resolveLaser(new AtlasBridge(this.app).laser() ?? undefined),
      setLaser: (changes) => {
        if (!new AtlasBridge(this.app).setLaser(changes)) new Notice('Tabletop: the laser is kept in Atlas, which is not enabled.');
      },
      measureTool: () => readMeasureToolOptions(this.settings.measureTool),
      setMeasureTool: (changes) => {
        this.settings.measureTool = readMeasureToolOptions({ ...readMeasureToolOptions(this.settings.measureTool), ...changes });
        this.save();
        for (const view of this.boards()) view.refreshToolbar();
      },
      focused: (view) => { this.lastBoard = view; },
      togglePlayerView: (view) => { void this.togglePlayerView(view); },
      playerViewOpen: (path) => this.playerLeaves().some((leaf) => fileOf(leaf) === path),
      cutsMoved: () => {
        for (const listener of [...this.cutListeners]) {
          try { listener(); } catch (error) { console.error('[Tabletop] A measure cuts listener failed:', error); }
        }
      },
      rangesMoved: () => {
        for (const listener of [...this.rangeListeners]) {
          try { listener(); } catch (error) { console.error('[Tabletop] A range marks listener failed:', error); }
        }
      },
      cameraMoved: (view) => {
        for (const listener of [...this.cameraListeners]) listener();
        this.cutscenes.cameraMoved(view.cutsceneOwner);
      },
      publishCutscene: (owner, run) => this.cutscenes.publish(owner, run),
      session: () => this.session,
      spellBook: () => this.spells(),
      materialDefaults: () => readMaterialDefaults(this.settings.materialDefaults),
      diceSettings: () => this.settings.dice,
      soundSettings: () => this.soundForEngine(),
      boardSound: () => this.settings.sound,
      setBoardSound: (changes) => this.setSound(changes),
      soundFiles: () => this.soundFiles(),
      cinematicSettings: () => this.settings.cinematic,
      setCinematicSettings: (changes) => this.setCinematic(changes),
      soundLoader: () => this.vaultSounds.custom.load,
      dicePack: () => (this.dicePack ??= vendoredPack()),
      // Atlas's dice look, read at each throw: a change of it, or of the theme's accent, reaches the next die.
      diceBody: () => lookBody(readDiceLook(new AtlasBridge(this.app).diceLook()), themeAccent(document)),
      levelShown: (mapPath) => this.levelShown(mapPath),
      floor: () => atlasFloor(this.app),
      host,
      // What the GM set in 3D on a wall, a door or a light changed in Atlas's store: players are sent the look again.
      lookChanged: (mapPath) => this.boardChanged(mapPath),
      boardReady: (view) => {
        for (const player of this.playerViews()) if (player.mapPath === view.mapPath) view.showPlayer(player);
        this.refreshPlayerButtons();
      },
    }));
    this.registerView(PLAYER_VIEW_TYPE, (leaf) => new PlayerView(leaf, {
      attach: (view) => this.attachPlayer(view),
      detach: (view) => {
        for (const board of this.boards()) board.hidePlayer(view);
        this.refreshPlayerButtons();
      },
    }));
    this.registerHoverLinkSource(HOVER_SOURCE, { display: 'Tabletop 3D board', defaultMod: true });
    this.addRibbonIcon('box', 'Open Tabletop Gallery', () => { void this.openGallery(); });
    this.addCommand({ id: 'open-gallery', name: 'Open Tabletop Gallery', callback: () => { void this.openGallery(); } });
    this.addCommand({
      id: 'import-minis',
      name: 'Import GLB minis',
      callback: async () => { await importWithNotice(this.library, await pickFiles(document)); },
    });
    this.addCommand({
      id: 'open-board',
      name: 'Open map in 3D',
      checkCallback: (checking) => {
        const path = this.currentMap();
        if (!path) return false;
        if (!checking) void this.openBoard(path);
        return true;
      },
    });
    // Notes: a link that opens a map in 3D, a `tabletop` code block that shows a map's card, and snapshots of the board.
    this.registerObsidianProtocolHandler(BOARD_PROTOCOL_ACTION, (params) => {
      const map = readBoardLink(params);
      if (map && this.app.vault.getAbstractFileByPath(map) instanceof TFile) void this.openBoard(map);
      else new Notice(map ? `Tabletop: the map ${map} is not in this vault.` : 'Tabletop: that link names no Atlas map.');
    });
    this.registerMarkdownCodeBlockProcessor('tabletop', (source, el, ctx) => this.renderBoardBlock(source, el, ctx.sourcePath));
    this.addCommand({
      id: 'copy-board-link',
      name: 'Copy a link that opens this map in 3D',
      checkCallback: (checking) => {
        const path = this.currentMap();
        if (!path) return false;
        if (!checking) {
          void navigator.clipboard.writeText(`[Open ${path.split('/').pop()?.replace(/\.atlasmap$/i, '') ?? 'map'} in 3D](${boardLink(this.app.vault.getName(), path)})`);
          new Notice('Tabletop: link copied. Paste it in a note.');
        }
        return true;
      },
    });
    this.addCommand({
      id: 'save-snapshot',
      name: 'Save a snapshot of the 3D board',
      checkCallback: (checking) => {
        const view = this.lastBoard;
        if (!view?.mapPath) return false;
        if (!checking) void this.saveSnapshot(view);
        return true;
      },
    });
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || !isMapPath(file.path)) return;
      menu.addItem((item) => item.setTitle('Open in 3D').setIcon(TABLETOP_ICON).onClick(() => { void this.openBoard(file.path); }));
    }));
    // An "Open in 3D" button in stock Atlas's own toolbar; Atlas redraws its toolbar now and then, so it is put back.
    this.atlasButton = new AtlasOpenButton(this.app, (path) => { void this.openBoard(path); });
    const syncButton = (): void => this.atlasButton?.sync();
    this.app.workspace.onLayoutReady(syncButton);
    this.registerEvent(this.app.workspace.on('layout-change', syncButton));
    this.registerEvent(this.app.workspace.on('active-leaf-change', syncButton));
    this.addSettingTab(new TabletopSettingTab(this.app, this));

    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      this.assignments.rename(oldPath, file.path);
      this.boardData.rename(oldPath, file.path);
      if (this.movedPaths.note(oldPath, file.path, 'children' in file)) { this.save(); this.refreshBoards(); this.boardChanged(null); }
      this.library.fileChanged(file.path, oldPath);
      this.props.fileChanged(file.path, oldPath);
      this.materials.fileChanged(file.path, oldPath);
    }));
    this.registerEvent(this.app.vault.on('delete', (file) => {
      this.assignments.deleted(file.path);
      this.boardData.deleted(file.path);
      this.library.fileChanged(file.path);
      this.props.fileChanged(file.path);
      this.materials.fileChanged(file.path);
    }));
    const changed = (file: { path: string }): void => {
      // A scene stacked with another changed: Connect's players are sent it again.
      if (this.layerIndex?.has(file.path)) { this.layerIndex.forget(file.path); this.boardChanged(null); }
      this.library.fileChanged(file.path); this.props.fileChanged(file.path); this.materials.fileChanged(file.path); };
    this.registerEvent(this.app.vault.on('create', changed));
    this.registerEvent(this.app.vault.on('modify', changed));

    this.app.workspace.onLayoutReady(() => { this.library.emit(); this.props.emit(); void this.loadDicePack(); });

    this.materialIndex = new MaterialIndex(this.app.vault, () => this.boardChanged(null));
    this.layerIndex = new LayerIndex(this.app.vault, () => this.boardChanged(null));
    this.app.workspace.onLayoutReady(() => {
      const presented = presentedSceneOf(this.app);
      if (presented) this.register(presented.onChange(() => { const scene = presented.get(); this.boardChanged(scene?.filePath ?? null); }));
    });
    // A scene of a stack changed (its height, place or walls): every map it is stacked with is sent again.
    // A level hidden on the boards is kept under its scene path and level ("scene#atlas-level:id").
    this.register(this.boardData.onChange((changed) => { const mapPath = changed?.split("#")[0] ?? null; this.boardChanged(mapPath); }));
    this.register(this.materials.onChange(() => { this.materialIndex?.forgetAll(); this.boardChanged(null); }));
    this.players = playerMiniPainter();
    const board = playerBoardFactory(() => this.settings.quality, () => ({ tiltShift: this.settings.tiltShift === true, occlusion: this.settings.occlusion === true, grade: this.settings.grade === true, halo: this.settings.halo === true, depthOfField: this.settings.depthOfField === true, dofStrength: readDofStrength(this.settings.dofStrength), dofCenter: this.settings.dofCenter === true, painted: this.settings.painted === true, sky: readSky(this.settings.sky), edges: readEdges(this.settings.wallEdges), seeThrough: this.settings.seeThrough === true, seeThroughSize: readSeeThroughSize(this.settings.seeThroughSize), layerLook: readLayerLook(this.settings.layerLook) }), { settings: () => this.settings.dice, pack: () => (this.dicePack ??= vendoredPack()) }, () => this.spells(), undefined, { settings: () => this.soundForEngine(), load: () => this.vaultSounds.custom.load, onChange: (listener) => { this.soundListeners.add(listener); return () => { this.soundListeners.delete(listener); }; } });
    this.builtApi = Object.freeze({
      version: 1 as const,
      fusion: FUSION_PROTOCOL,
      playerMinis: this.players.painter,
      // Read fresh by Connect on each use: offered only where this window can draw it.
      get playerBoard(): PlayerBoardFactory | undefined { return documentHasWebgl(activeDocument) ? board : undefined; },
      attachSession: (session: BoardSession) => this.attachSession(session),
      boardViews: () => this.boards().flatMap((board) => (board.mapPath ? [{ key: `tabletop:${boardKey(board)}`, mapPath: board.mapPath, root: board.contentEl }] : [])),
      placementsFor: (mapPath: string) => this.assignments.forMap(mapPath),
      onChange: (listener: (mapPath: string | null) => void) => this.assignments.onChange(listener),
      readMini: async (path: string): Promise<ArrayBuffer> => {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile) || file.extension.toLowerCase() !== 'glb') throw new Error(`No mini at ${path}.`);
        return this.app.vault.readBinary(file);
      },
      boardLook: (mapPath: string, level?: string | null) => {
        // The level players are sent is the one the GM's Atlas view shows (Connect sends that level's objects), unless
        // one is asked for (a cutscene's scene at the level its shot names).
        const viewed = level ?? this.viewedLevel(mapPath);
        // A map Atlas holds is read from its store (what was just set or undone is there, saved or not), any other from its file.
        const { own, shown, levelMap } = lookMaps(mapPath, viewed, this.layerIndex!, this.host?.store(mapPath)?.getState() ?? null);
        const chosen = readMaterialDefaults(this.settings.materialDefaults);
        const layers = this.settings.shareLayers === false ? [] : layersFor(this.boardData, this.materialIndex!, this.layerIndex!, mapPath, viewed, chosen);
        // The walls players get: the scene's, and the level shown's.
        const walls = [...(own?.walls ?? []), ...(levelMap?.walls ?? [])];
        // What the GM set on them in 3D rides on Atlas's own records, as the map's file has them.
        const extras = extrasOf({ walls, lights: [...(own?.lights ?? []), ...(levelMap?.lights ?? [])] }, this.boardData.legacyExtras(mapPath));
        // The water of the level players are shown: Atlas's liquids, and an old mask not moved yet (it lies on the first level).
        const water = waterOf(levelMap ?? own, !shown || onFirstLevel(shown.levels, shown.level) ? this.boardData.legacyWater(mapPath) : null);
        // The lights the GM's kept areas give, from the board showing the map (a cutscene's own level has none of them).
        const areaLights = level == null ? this.boards().find((board) => board.mapPath === mapPath)?.playersAreaLights() ?? null : null;
        return Object.freeze({ ...boardLookFor(this.boardData, this.materialIndex!, mapPath, layers, shown, { walls, chosen }, extras, water, (folder) => this.backgroundSettingsOf(folder)), layerLook: readLayerLook(this.settings.layerLook), ...(areaLights ? { areaLights } : {}) });
      },
      onBoardChange: (listener: (mapPath: string | null) => void) => {
        this.boardListeners.add(listener);
        return () => { this.boardListeners.delete(listener); };
      },
      readAsset: async (path: string): Promise<ArrayBuffer> => {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile) || !ASSET_EXTENSIONS.has(file.extension.toLowerCase())) throw new Error(`No texture or model at ${path}.`);
        return this.app.vault.readBinary(file);
      },
      gmCamera: Object.freeze({
        camera: (mapPath: string) => this.gmCamera(mapPath),
        onChange: (listener: () => void) => {
          this.cameraListeners.add(listener);
          return () => { this.cameraListeners.delete(listener); };
        },
      }),
      rangeMarks: Object.freeze({
        marks: (mapPath: string) => {
          for (const board of this.boards()) {
            const told = board.mapPath === mapPath ? board.playersRanges() : null;
            if (told) return told.view ? { ...told, view: { ...told.view, scene: this.sceneTabOf(mapPath) } } : told;
          }
          return null;
        },
        onChange: (listener: () => void) => {
          this.rangeListeners.add(listener);
          return () => { this.rangeListeners.delete(listener); };
        },
      }),
      measureCuts: Object.freeze({
        cuts: (mapPath: string) => {
          for (const board of this.boards()) {
            const told = board.mapPath === mapPath ? board.playersCuts() : null;
            if (told) return told;
          }
          return null;
        },
        told: (mapPath: string) => {
          for (const board of this.boards()) {
            const cuts = board.mapPath === mapPath ? board.playersCuts() : null;
            const view = cuts ? board.playersCutsView() : null;
            if (cuts && view) return { cuts, view: { ...view, scene: this.sceneTabOf(mapPath) } };
          }
          return null;
        },
        onChange: (listener: () => void) => {
          this.cutListeners.add(listener);
          return () => { this.cutListeners.delete(listener); };
        },
      }),
      cutscene: Object.freeze({
        current: () => this.cutscenes.current(),
        onChange: (listener: () => void) => this.cutscenes.onChange(listener),
        camera: () => this.cutscenes.camera(),
        onCamera: (listener: () => void) => this.cutscenes.onCamera(listener),
      }),
    });
    this.applyFloor(atlasFloor(this.app));
    this.register(watchAtlasFloor(this.app, (floor) => this.applyFloor(floor)));
    this.register(() => { this.followedAtlas?.stop(); this.followedAtlas = null; });
    this.app.workspace.onLayoutReady(() => { this.followAtlasSettings(); void this.fusionCarryOver(); followAtlasDiceLook(this.app); });
  }

  /**
   * Follows the Atlas that is there: at 0.15 or later (or with none) the API is offered and boards draw; below it the
   * API is withdrawn, one notice names the version found, and board tabs say why they show nothing.
   */
  private applyFloor(floor: AtlasFloor): void {
    const state = floorState(floor);
    if (state.notice && floor.state === 'old' && !this.toldFloor.has(floor.version)) {
      this.toldFloor.add(floor.version);
      new Notice(state.notice, 0);
    }
    if (state.publish && !this.api && this.builtApi) {
      this.api = this.builtApi;
      this.app.workspace.trigger(API_READY_EVENT, this.api);
      this.app.workspace.trigger(OLD_API_READY_EVENT, this.api);
    } else if (!state.publish && this.api) {
      this.cutscenes.endRun();
      this.app.workspace.trigger(API_UNLOAD_EVENT);
      this.app.workspace.trigger(OLD_API_UNLOAD_EVENT);
      this.api = null;
    }
    for (const board of this.boards()) board.floorChanged();
    // A reloaded Atlas has a settings service of its own; what could not be carried over without Atlas is tried again.
    this.followAtlasSettings();
    if (floor.state === 'ok') void this.fusionCarryOver();
  }

  onunload(): void {
    // The Atlas records the board's copies of Atlas's collection screens opened (src/atlasPort/shims/collectionHandOffs.ts).
    releaseAtlasRecords(this.app);
    // A cutscene run for players ends, and Connect hears it (it reads the source once more on the unload event).
    this.cutscenes.dispose();
    this.spellLibrary?.dispose();
    this.atlasButton?.stop();
    this.atlasButton = null;
    if (this.api) {
      this.app.workspace.trigger(API_UNLOAD_EVENT);
      this.app.workspace.trigger(OLD_API_UNLOAD_EVENT);
    }
    this.api = null;
    this.builtApi = null;
    // Connect lets go of a painter that is gone on its next frame; its views are freed here at once.
    this.players?.dispose();
    this.players = null;
    // The boards closed with the plugin; the default sheets' URLs go with them.
    releaseDefaultPackSheets();
    // The hosts the copied Atlas panels made for their floating UI, if no Atlas host was there to join.
    releasePortalHosts();
    this.save.run();
  }

  /** Opens the Tabletop Gallery; on a tab, and with `newBackground` on its Backgrounds tab naming a new background. */
  async openGallery(tab?: GalleryTab, newBackground = false): Promise<void> {
    const open = this.app.workspace.getLeavesOfType(GALLERY_VIEW_TYPE)[0];
    const leaf = open ?? this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf('tab');
    if (!open) await leaf.setViewState({ type: GALLERY_VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
    if (tab && leaf.view instanceof GalleryView) await leaf.view.show(tab, newBackground);
  }

  async setFolder(key: 'folder' | 'propsFolder' | 'materialsFolder', folder: string): Promise<void> {
    this.settings[key] = folder.trim().replace(/^\/+|\/+$/g, '') || DEFAULT_SETTINGS[key];
    this.save();
    if (key === 'materialsFolder') this.materials.fileChanged(this.materials.folderPath);
    else (key === 'folder' ? this.library : this.props).emit();
  }

  /** The shared packs folder, beside the vault's config: both dice plugins read their packs there. */
  get packsFolder(): string {
    return packsFolder(this.app.vault.configDir);
  }

  get packFs(): PackFs {
    return this.app.vault.adapter;
  }

  /**
   * Writes the default pack into the shared folder when it is missing, then reads the chosen pack (the default pack
   * Tabletop carries when it cannot be read). The boards make their next dice from it.
   */
  async loadDicePack(): Promise<void> {
    const folder = this.packsFolder;
    try {
      await ensureDefaultPack(this.packFs, folder, defaultPackFiles());
    } catch (error) {
      console.warn('[Tabletop] Cannot write the default dice pack into the shared packs folder:', error);
    }
    const name = this.settings.dice.pack;
    const pack = await choosePack(this.packFs, folder, name);
    if (name !== this.settings.dice.pack) return;
    this.dicePack = pack;
    for (const view of this.boards()) view.diceChanged();
  }

  /** A dice setting changed: saved, and the boards' next dice follow it (a new pack is read first). */
  setDice(changes: Partial<TabletopDiceSettings>): void {
    const packChanged = changes.pack !== undefined && changes.pack !== this.settings.dice.pack;
    this.settings.dice = { ...this.settings.dice, ...changes };
    this.save();
    if (packChanged) void this.loadDicePack();
    // The colours are only the picker's: the dice on the table stay.
    else if (Object.keys(changes).some((key) => key !== 'colors' && key !== 'autoRoll' && key !== 'sheetPinned')) for (const view of this.boards()) view.diceChanged();
  }

  /** The custom sounds folder of the vault. */
  vaultSounds!: VaultSounds;

  /** Sets where custom sounds are kept; the folder is looked at afresh. */
  setSoundsFolder(value: string): void {
    this.settings.soundsFolder = value.trim() === '' ? undefined : value.trim();
    this.save();
    this.vaultSounds.folderChanged();
  }

  /** Sets how loud one sound is, from 0 to 2 times its normal level. */
  setSoundLevel(id: SoundId, level: number): void {
    this.setSound({ levels: { ...this.settings.sound.levels, [id]: level } });
  }

  /** The boards and player boards that follow the sound settings (Connect's player tab asks to be told). */
  private readonly soundListeners = new Set<() => void>();

  /**
   * The sound settings as an engine takes them: the player's own, with the dice group always on and as loud as Atlas
   * plays its dice (Atlas's "Dice volume"). Dice have no switch of their own here any more.
   */
  private soundForEngine(): SoundSettings {
    return { ...this.settings.sound, groups: { ...this.settings.sound.groups, dice: true }, diceVolume: new AtlasBridge(this.app).diceVolume() };
  }

  /** Atlas's settings changed (its dice volume, its laser, drag distance): the engines and the boards' toolbars follow. */
  private atlasSettingsChanged(): void {
    for (const view of this.boards()) {
      view.refreshSound();
      view.refreshToolbar();
    }
    for (const listener of [...this.soundListeners]) listener();
  }

  /** Atlas's settings service being followed, and the stop. */
  private followedAtlas: { plugin: unknown; stop: () => void } | null = null;

  /** Follows the settings of the Atlas that is there now (again after Atlas reloads). */
  private followAtlasSettings(): void {
    const plugin = (this.app as unknown as { plugins?: { plugins?: Record<string, unknown> } }).plugins?.plugins?.['atlas-vtt'] ?? null;
    if (this.followedAtlas?.plugin === plugin) return;
    this.followedAtlas?.stop();
    this.followedAtlas = plugin ? { plugin, stop: new AtlasBridge(this.app).onSettingsChange(() => this.atlasSettingsChanged()) } : null;
    this.atlasSettingsChanged();
  }

  /**
   * Once: what Tabletop kept of its own and now takes from Atlas is carried over or backed up, and one notice says so.
   * - A map's own light level and tint are written to a backup (the board is as light as Atlas's scene now).
   * - Tabletop's laser goes to Atlas while Atlas's is still its default.
   * - A dice sound switch that was off is named: dice are as loud as Atlas plays them.
   */
  private carryingOver = false;

  private async fusionCarryOver(): Promise<void> {
    if (this.settings.fusion1Done === true || this.carryingOver) return;
    this.carryingOver = true;
    try {
      const bridge = new AtlasBridge(this.app);
      const result = await carryOver({
        legacyLighting: () => this.boardData.legacyLighting(),
        dropLegacyLighting: () => this.boardData.dropLegacyLighting(),
        backup: (files) => writeBackup(this.app, new Date(), files),
        ownLaser: this.settings.laser,
        atlasLaser: () => bridge.laser(),
        setAtlasLaser: (laser) => bridge.setLaser(laser),
        diceOff: this.settings.sound.groups.dice === false,
      });
      if (result.laserHandled) delete this.settings.laser;
      // Not done (a backup that failed, or a laser waiting for Atlas): tried again at the next start, or when Atlas arrives.
      if (result.done) this.settings.fusion1Done = true;
      this.save();
      if (result.lines.length > 0) new Notice(`Tabletop: ${result.lines.join(' ')}`, 0);
    } finally {
      this.carryingOver = false;
    }
  }

  /** A sound setting changed: saved, and every board's engine follows. */
  setSound(changes: SoundChanges): void {
    this.settings.sound = readSoundSettings({ ...this.settings.sound, ...changes, groups: { ...this.settings.sound.groups, ...changes.groups } });
    this.save();
    for (const view of this.boards()) view.refreshSound();
    for (const listener of [...this.soundListeners]) listener();
    // The palette's Sound Settings page shows them: read again.
    paletteChanged();
  }

  /** The sound engine each window's Sound files window holds for its previews, until it closes. */
  private readonly previewEngines = new Map<Window, SoundEngine>();

  /** What the board's Sound files window reads and asks: each sound's level, preview and custom file, the folder, the export. */
  soundFiles(): SoundFilesHost {
    const files = this.vaultSounds;
    const failed = (what: string, error: unknown): void => { new Notice(`Tabletop: could not ${what}: ${error instanceof Error ? error.message : String(error)}`); };
    return {
      levels: () => this.settings.sound.levels,
      setLevel: (id, level) => this.setSoundLevel(id, level),
      muted: () => this.settings.sound.muted,
      isCustom: (id) => files.custom.isCustom(id),
      isFailed: (id) => files.custom.isFailed(id),
      onChange: (listener) => {
        const stopFiles = files.onChange(listener);
        this.soundListeners.add(listener);
        return () => { stopFiles(); this.soundListeners.delete(listener); };
      },
      preview: (id, win) => {
        if (this.settings.sound.muted) { new Notice(t('soundFiles.muted')); return; }
        let engine = this.previewEngines.get(win);
        if (!engine) {
          engine = SoundEngine.shared(win, files.custom.load) ?? undefined;
          if (!engine) return;
          this.previewEngines.set(win, engine);
        }
        engine.configure(this.soundForEngine());
        void engine.preview(id);
      },
      release: (win) => {
        this.previewEngines.get(win)?.dispose();
        this.previewEngines.delete(win);
      },
      replace: async (id, file) => {
        try {
          if (!(await files.replace(id, { name: file.name, arrayBuffer: () => file.arrayBuffer() }))) new Notice(`Tabletop: use an ${SOUND_EXTENSIONS.join(', ')} file.`);
        } catch (error) { failed('save the sound', error); }
      },
      reset: async (id) => {
        try { await files.reset(id); } catch (error) { failed('reset the sound', error); }
      },
      folderSetting: () => this.settings.soundsFolder ?? '',
      folder: () => files.folder,
      defaultFolder: () => DEFAULT_SOUNDS_FOLDER,
      setFolder: (value) => this.setSoundsFolder(value),
      exportBuiltIn: async () => {
        try {
          const count = await files.exportBuiltIn();
          new Notice(`Tabletop: wrote ${count} sounds and a README to ${files.folder}.`);
        } catch (error) { failed('export the sounds', error); }
      },
    };
  }

  /** A cinematic setting changed: saved. */
  setCinematic(changes: Partial<CinematicSettings>): void {
    this.settings.cinematic = readCinematicSettings({ ...this.settings.cinematic, ...changes });
    this.save();
  }

  async setTiltShift(on: boolean): Promise<void> {
    this.settings.tiltShift = on;
    this.save();
    for (const view of this.boards()) await view.applyQuality();
  }

  async setWallEdges(edges: WallEdges): Promise<void> {
    this.settings.wallEdges = edges;
    this.save();
    for (const view of this.boards()) await view.applyQuality();
  }

  async setSeeThroughSize(squares: number): Promise<void> {
    this.settings.seeThroughSize = readSeeThroughSize(squares);
    this.save();
    for (const view of this.boards()) await view.applyQuality();
  }

  async setLayerTick(squares: number): Promise<void> {
    this.settings.layerTick = readLayerTick(squares);
    this.save();
    for (const view of this.boards()) await view.applyQuality();
  }

  async setShareLayers(on: boolean): Promise<void> {
    this.settings.shareLayers = on;
    this.save();
    this.boardChanged(null);
  }

  async setLayerLook(look: LayerLook): Promise<void> {
    this.settings.layerLook = readLayerLook(look);
    this.save();
    for (const view of this.boards()) await view.applyQuality();
  }

  async setSeeThrough(on: boolean): Promise<void> {
    this.settings.seeThrough = on;
    this.save();
    for (const view of this.boards()) await view.applyQuality();
  }

  async setOcclusion(on: boolean): Promise<void> {
    this.settings.occlusion = on;
    this.save();
    for (const view of this.boards()) await view.applyQuality();
  }

  /** The cinematic grade, the flames' halo or depth of field turned on or off: kept, and every open board follows. */
  async setLook(look: 'grade' | 'halo' | 'depthOfField', on: boolean): Promise<void> {
    this.settings[look] = on;
    this.save();
    for (const view of this.boards()) await view.applyQuality();
    // Tabletop Settings shows the board's look: read again once every board has it.
    paletteChanged();
  }

  /** Depth of field's intensity or its centre focus changed: kept, and every open board follows. */
  async setDof(changes: { dofStrength?: number; dofCenter?: boolean }): Promise<void> {
    Object.assign(this.settings, changes);
    this.save();
    for (const view of this.boards()) await view.applyQuality();
    paletteChanged();
  }

  /** The lighting chosen on a board's toolbar: kept, and every open board follows. */
  async setLighting(choice: LightingChoice): Promise<void> {
    const { painted, sky } = lookOf(choice, readSky(this.settings.sky));
    this.settings.painted = painted;
    this.settings.sky = sky;
    this.save();
    for (const view of this.boards()) await view.applyQuality();
  }

  async setQuality(quality: Quality): Promise<void> {
    this.settings.quality = quality;
    this.save();
    for (const view of this.boards()) await view.applyQuality();
  }

  /** A `tabletop` code block: the card of a map, with its latest snapshot and a button that opens it in 3D. */
  private renderBoardBlock(source: string, el: HTMLElement, sourcePath: string): void {
    const block = parseBoardBlock(source);
    if (!block) {
      el.createEl('p', { text: 'Tabletop: write the path of an .atlasmap map in this block, for example [[Maps/Cave.atlasmap]].', cls: 'atlas-tabletop-board-card__error' });
      return;
    }
    const file = this.app.metadataCache.getFirstLinkpathDest(block.map, sourcePath) ?? this.app.vault.getAbstractFileByPath(block.map);
    if (!(file instanceof TFile)) {
      el.createEl('p', { text: `Tabletop: the map ${block.map} is not in this vault.`, cls: 'atlas-tabletop-board-card__error' });
      return;
    }
    const snapshot = latestSnapshot(this.app.vault.getFiles().map((candidate) => candidate.path), DEFAULT_SNAPSHOT_FOLDER, file.path);
    const picture = snapshot ? this.app.vault.getAbstractFileByPath(snapshot) : null;
    renderBoardCard(el, {
      title: block.caption ?? file.basename,
      snapshotUrl: picture instanceof TFile ? this.app.vault.getResourcePath(picture) : null,
      open: () => { void this.openBoard(file.path); },
    });
  }

  /** Saves what the board shows as a PNG in the snapshots folder, and copies the embed that shows it in a note. */
  private async saveSnapshot(view: BoardView): Promise<void> {
    const mapPath = view.mapPath;
    const blob = await view.snapshot();
    if (!mapPath || !blob) {
      new Notice('Tabletop: the board could not give a picture.');
      return;
    }
    const path = snapshotPath(DEFAULT_SNAPSHOT_FOLDER, mapPath, new Date());
    try {
      if (!(await this.app.vault.adapter.exists(DEFAULT_SNAPSHOT_FOLDER))) await this.app.vault.createFolder(DEFAULT_SNAPSHOT_FOLDER);
      await this.app.vault.createBinary(path, await blob.arrayBuffer());
      await navigator.clipboard.writeText(`![[${path}]]`);
      new Notice(`Tabletop: snapshot saved as ${path}. Its embed is copied.`);
    } catch (error) {
      new Notice(`Tabletop: the snapshot could not be saved: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The map to open in 3D: the open `.atlasmap` file, else the map of the Atlas view used last. */
  private currentMap(): string | null {
    const file = this.app.workspace.getActiveFile();
    if (file && isMapPath(file.path)) return file.path;
    const recent = this.app.workspace.getMostRecentLeaf()?.view as unknown as { viewId?: unknown } | undefined;
    const views = mapViews(this.app);
    const view = views.find((candidate) => candidate.viewId === recent?.viewId) ?? views[0];
    return view?.atlasStore.getState().mapPath ?? null;
  }

  /** Opens a map in 3D in a new tab (or shows the tab it is already open in). */
  async openBoard(path: string): Promise<void> {
    // By the tab's saved state: a tab Obsidian restored but has not shown yet holds no loaded view to ask.
    const open = this.app.workspace.getLeavesOfType(BOARD_VIEW_TYPE).find((leaf) => fileOf(leaf) === path);
    const leaf = open ?? this.app.workspace.getLeaf('tab');
    if (!open) await leaf.setViewState({ type: BOARD_VIEW_TYPE, state: { file: path }, active: true });
    await this.app.workspace.revealLeaf(leaf);
    if (leaf.view instanceof BoardView) this.lastBoard = leaf.view;
  }

  private playerLeaves(): WorkspaceLeaf[] {
    return this.app.workspace.getLeavesOfType(PLAYER_VIEW_TYPE);
  }

  private playerViews(): PlayerView[] {
    return this.playerLeaves().map((leaf) => leaf.view).filter((view): view is PlayerView => view instanceof PlayerView);
  }

  /**
   * The board's player view button: closes the player view when it shows this map, else shows this map in it,
   * opening it in its own window (one player view at a time, as Atlas has one player window).
   */
  private async togglePlayerView(board: BoardView): Promise<void> {
    const path = board.mapPath;
    if (!path) return;
    const leaves = this.playerLeaves();
    const showing = leaves.find((leaf) => fileOf(leaf) === path);
    if (showing) {
      showing.detach();
    } else {
      const leaf = leaves[0] ?? this.app.workspace.openPopoutLeaf({ size: { width: 1280, height: 720 } });
      await leaf.setViewState({ type: PLAYER_VIEW_TYPE, state: { file: path }, active: false });
    }
    this.refreshPlayerButtons();
  }

  /** A player view shows a map: the board of that map draws into it, or it waits for one. */
  private attachPlayer(view: PlayerView): void {
    for (const board of this.boards()) if (board.mapPath !== view.mapPath) board.hidePlayer(view);
    const board = this.boards().find((candidate) => candidate.mapPath === view.mapPath && candidate.ready);
    if (board) {
      board.showPlayer(view);
    } else {
      view.waiting(true);
      // A board tab Obsidian restored but has not shown yet holds no board: load it, and it reports when ready.
      const deferred = this.app.workspace.getLeavesOfType(BOARD_VIEW_TYPE).find((leaf) => fileOf(leaf) === view.mapPath);
      if (deferred) void deferred.loadIfDeferred();
    }
    this.refreshPlayerButtons();
  }

  /** Connect's session reaches every board: its templates, handout and banner now, its pings and lasers as they come. */
  private attachSession(session: BoardSession): () => void {
    // A Connect of another fusion step (or from before there was one) would exchange things each reads wrongly.
    if (!sessionPairs(session)) {
      const manifests = (this.app as unknown as { plugins?: { manifests?: Record<string, { version?: string } | undefined> } }).plugins?.manifests;
      const connect = manifests?.['atlas-vtt-connect']?.version ?? null;
      if (!this.toldPairing.has(connect ?? '')) {
        this.toldPairing.add(connect ?? '');
        new Notice(pairingNotice(this.manifest.version, connect), 0);
      }
      return () => undefined;
    }
    const stops = [
      session.onChange(() => { for (const board of this.boards()) board.sessionChanged(); }),
      session.onMark((mark) => { for (const board of this.boards()) board.mark(mark); }),
      // Players in augmented reality, as eyes (a newer Connect).
      ...(typeof session.onViewer === 'function' ? [session.onViewer((viewer) => { for (const board of this.boards()) board.viewer(viewer); })] : []),
      // Players' surveys of the AR table: the GM is asked, then places it.
      ...(typeof session.onSurvey === 'function' ? [session.onSurvey((heard) => this.surveyHeard(heard))] : []),
    ];
    this.session = session;
    for (const board of this.boards()) board.sessionChanged();
    return () => {
      for (const stop of stops) stop();
      if (this.session !== session) return;
      this.session = null;
      // The run for players needs the session: it ends with it.
      this.cutscenes.endRun();
      for (const board of this.boards()) board.sessionChanged();
    };
  }

  /**
   * A player sent a survey of the table's AR marker sheets for a map: the GM is asked whether to use it. Yes opens the
   * map's board (if it is not open) and puts the handles on the table to place it.
   */
  private surveyHeard(heard: BoardSurvey): void {
    const survey = readSurvey(heard.survey);
    if (!survey || typeof heard.mapPath !== 'string') return;
    const name = typeof heard.name === 'string' && heard.name !== '' ? heard.name.slice(0, 60) : 'A player';
    const mapName = heard.mapPath.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
    const fragment = activeDocument.createDocumentFragment();
    const text = activeDocument.createElement('div');
    text.textContent = `${name} sent the AR table for ${mapName}: ${survey.groups.length} sheet${survey.groups.length === 1 ? '' : 's'}.`;
    const use = activeDocument.createElement('button');
    use.textContent = this.app.vault.getAbstractFileByPath(heard.mapPath) ? 'Place it on the map' : 'Map not found';
    use.disabled = !this.app.vault.getAbstractFileByPath(heard.mapPath);
    fragment.append(text, use);
    const notice = new Notice(fragment, 0);
    use.addEventListener('click', () => {
      notice.hide();
      void this.placeSurveyOn(heard.mapPath, survey);
    });
  }

  private async placeSurveyOn(mapPath: string, survey: ArSurvey): Promise<void> {
    let board = this.boards().find((view) => view.mapPath === mapPath && view.ready);
    if (!board) {
      await this.openBoard(mapPath);
      for (let i = 0; i < 50 && !board; i++) {
        await new Promise((resolve) => window.setTimeout(resolve, 100));
        board = this.boards().find((view) => view.mapPath === mapPath && view.ready);
      }
    }
    if (!board) { new Notice('Tabletop: the map\'s board did not open, so the AR table was not placed.'); return; }
    board.takeSurvey(survey);
  }

  /** A map's look changed for Connect: its listeners hear it, and a changed material is read again. */
  /**
   * The level players are on: the one presented to them when this scene is (Connect keeps them there while the GM looks
   * at another floor), else the one the GM's Atlas view shows; null for none.
   */
  private viewedLevel(mapPath: string): string | null {
    const presented = presentedSceneOf(this.app)?.get();
    if (presented?.filePath === mapPath && typeof presented.levelId === 'string') return presented.levelId;
    const held = tabViewOf(this.app, mapPath)?.view.atlasStore.getState() as { viewedLevel?: unknown } | undefined;
    return typeof held?.viewedLevel === 'string' ? held.viewedLevel : null;
  }

  /** The id of the scene tab holding `mapPath` in the Atlas view that has it (its active tab when that is the map's); null when none. */
  private sceneTabOf(mapPath: string): string | null {
    const found = tabViewOf(this.app, mapPath);
    if (!found) return null;
    const { tabs, activeTabId } = found.view.tabMetaStore.getState();
    return (tabs.find((tab) => tab.id === activeTabId && tab.filePath === mapPath) ?? tabs.find((tab) => tab.filePath === mapPath))?.id ?? null;
  }

  /** A board showed another level of `mapPath`: Connect's players are sent its layers again. */
  levelShown(mapPath: string): void {
    this.boardChanged(mapPath);
  }

  private boardChanged(mapPath: string | null): void {
    for (const listener of [...this.boardListeners]) {
      try {
        listener(mapPath);
      } catch (error) {
        console.error('[Tabletop] A board listener failed:', error);
      }
    }
  }

  /** The players' window's camera on `mapPath` when one shows it, else the GM's board camera of that map. */
  private gmCamera(mapPath: string): ReturnType<GmCameraSource['camera']> {
    const boards = this.boards().filter((board) => board.mapPath === mapPath);
    for (const board of boards) {
      const players = board.playerPose();
      if (players) return players;
    }
    for (const board of boards) {
      const pose = board.cameraPose();
      if (pose) return pose;
    }
    return null;
  }

  private refreshPlayerButtons(): void {
    for (const board of this.boards()) board.refreshToolbar();
  }

  private boards(): BoardView[] {
    return this.app.workspace.getLeavesOfType(BOARD_VIEW_TYPE).map((leaf) => leaf.view).filter((view): view is BoardView => view instanceof BoardView);
  }

  private refreshBoards(): void {
    for (const view of this.boards()) view.refresh();
  }

  /** A prop picked in the gallery goes to the 3D board used last: the next click on it puts the prop there. */
  private placeProp(glb: string, look?: PropLook): void {
    const open = this.boards();
    const view = this.lastBoard && open.includes(this.lastBoard) ? this.lastBoard : open[0];
    if (!view) {
      new Notice('Tabletop: open a map in 3D first, then click a prop to put it on the board.');
      return;
    }
    void this.app.workspace.revealLeaf(view.leaf);
    view.placeProp(glb, look);
    new Notice('Tabletop: click the board where the prop goes (Esc to cancel).');
  }

  /** A material clicked in the gallery: the 3D board used last paints walls with it on click. */
  private paintWith(material: string): void {
    const open = this.boards();
    const view = this.lastBoard && open.includes(this.lastBoard) ? this.lastBoard : open[0];
    if (!view) {
      new Notice('Tabletop: open a map in 3D first, then click a material to paint its walls.');
      return;
    }
    void this.app.workspace.revealLeaf(view.leaf);
    view.paintWith(material);
    new Notice(`Tabletop: click walls or doors to paint them with ${material.split('/').pop()}. Shift-click paints the whole wall. Esc stops.`, 6000);
  }

}

/** The map a board or player tab shows, from its saved state: a tab Obsidian restored but has not shown holds no view to ask. */
function fileOf(leaf: WorkspaceLeaf): string | null {
  const file = (leaf.getViewState().state as { file?: unknown } | undefined)?.file;
  return typeof file === 'string' ? file : null;
}

/** A settings row both drawn by display() and handed to Obsidian 1.13's settings search. */
interface SettingRow extends SettingDefinitionRender {
  draw(setting: Setting): void;
}

class TabletopSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: TabletopPlugin) {
    super(app, plugin);
  }

  /** Obsidian 1.13 and later read the settings from here (and search them); earlier versions draw display(). */
  getSettingDefinitions(): SettingDefinitionItem[] {
    const items: SettingDefinitionItem[] = [...this.generalRows(), { type: 'group', heading: 'Dice', items: this.diceRows() }, { type: 'group', heading: 'Sound', items: this.soundRows() }, { type: 'group', heading: 'Cinematic', items: this.cinematicRows() }];
    if (GpuSettings.here()) items.push({ type: 'group', heading: 'Graphics card', items: [this.graphicsRow()] });
    return items;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const draw = (rows: SettingRow[]): void => { for (const row of rows) row.draw(new Setting(containerEl)); };
    draw(this.generalRows());
    new Setting(containerEl).setName('Dice').setHeading();
    draw(this.diceRows());
    new Setting(containerEl).setName('Sound').setHeading();
    draw(this.soundRows());
    new Setting(containerEl).setName('Cinematic').setHeading();
    draw(this.cinematicRows());
    if (GpuSettings.here()) {
      new Setting(containerEl).setName('Graphics card').setHeading();
      draw([this.graphicsRow()]);
    }
  }

  /** A settings row drawn imperatively: named and described here, so a search finds it before it is drawn. */
  private row(name: string, desc: string, build: (setting: Setting) => void, aliases: string[] = []): SettingRow {
    const draw = (setting: Setting): void => { setting.setName(name).setDesc(desc); build(setting); };
    return { name, desc, aliases, draw, render: draw };
  }

  private generalRows(): SettingRow[] {
    const { plugin } = this;
    const folder = (name: string, desc: string, key: 'folder' | 'propsFolder' | 'materialsFolder', fallback: string): SettingRow => this.row(name, desc, (setting) => {
      setting.addText((text) => text.setPlaceholder(fallback).setValue(plugin.settings[key]).onChange((value) => { void plugin.setFolder(key, value); }));
    });
    return [
      folder('Minis folder', 'Where imported GLB minis are kept. GLB files put in this folder by hand are listed too.', 'folder', DEFAULT_MINIS_FOLDER),
      folder('Props folder', 'Where imported GLB props (furniture, scenery) are kept. GLB files put in this folder by hand are listed too.', 'propsFolder', DEFAULT_PROPS_FOLDER),
      folder('Materials folder', 'Where imported materials (Poly Haven texture sets) are kept, one folder each. Drag one from the gallery onto a wall or door on a 3D board to paint it.', 'materialsFolder', DEFAULT_MATERIALS_FOLDER),
      this.row('Wall edges', 'How round the edges of walls and doors are. Sharp is a plain box; Soft rounds the edges a little so they catch the light; Rounded is more pillowy. Walls are drawn with more triangles when rounded.', (setting) => {
        setting.addDropdown((dropdown) => dropdown
          .addOptions({ sharp: 'Sharp', soft: 'Soft', round: 'Rounded' })
          .setValue(readEdges(plugin.settings.wallEdges))
          .onChange((value) => { void plugin.setWallEdges(readEdges(value)); }));
      }, ['rounded', 'bevel', 'corners']),
      this.row('See-through walls', 'Walls between the camera and the point it turns around fade out, so they never hide what you are looking at. Also in the board settings on the toolbar.', (setting) => {
        setting.addToggle((toggle) => toggle.setValue(plugin.settings.seeThrough === true).onChange((on) => { void plugin.setSeeThrough(on); }));
      }, ['transparent', 'cutaway', 'fade']),
      this.row('See-through window size', 'How wide the window is, in grid squares. Also in the board settings on the toolbar.', (setting) => {
        setting.addSlider((slider) => slider.setLimits(MIN_SEE_THROUGH_SIZE, MAX_SEE_THROUGH_SIZE, 0.1).setValue(readSeeThroughSize(plugin.settings.seeThroughSize)).setDynamicTooltip().onChange((squares) => { void plugin.setSeeThroughSize(squares); }));
      }, ['transparent', 'cutaway', 'window', 'size']),
      this.row('Layer ruler step', 'The height ruler down the right of the board, shown on a scene with floors (Atlas levels), has a dash for every this many squares of height. The top of the ruler is the highest layer. Two by default.', (setting) => {
        setting.addSlider((slider) => slider.setLimits(MIN_LAYER_TICK, MAX_LAYER_TICK, 0.5).setValue(readLayerTick(plugin.settings.layerTick)).setDynamicTooltip().onChange((squares) => { void plugin.setLayerTick(squares); }));
      }, ['layers', 'height', 'ruler', 'elevation']),
      this.row('Upper layers', 'How the floor image of a level above the one you are on (Atlas levels) is drawn in the 3D view: whole, half see-through, or hidden; its walls, doors, props, lights and minis take the same look. Transparent parts of the image always show what is below. Also in the board settings on the toolbar.', (setting) => {
        setting.addDropdown((dropdown) => dropdown
          .addOptions({ solid: 'Solid', faded: 'Faded', transparent: 'Hidden' })
          .setValue(readLayerLook(plugin.settings.layerLook))
          .onChange((value) => { void plugin.setLayerLook(readLayerLook(value)); }));
      }, ['elevation', 'floor', 'stack']),
      this.row('Show layers to Connect players', 'With Atlas VTT Connect, the players\' 3D board draws the other levels of the scene they are on: each floor, with its walls, doors, lights and props, at its height and place, as the Upper layers setting and line of sight show them. Players never get what is on those scenes (tokens, pins, notes, fog), and a layer is not hidden by its own fog: turn this off to keep the other floors from players.', (setting) => {
        setting.addToggle((toggle) => toggle.setValue(plugin.settings.shareLayers !== false).onChange((on) => { void plugin.setShareLayers(on); }));
      }, ['connect', 'players', 'layers', 'elevation', 'share']),
      this.row('3D board quality', 'Low draws fastest (no antialiasing, soft blob shadows). Medium is sharper. High gives minis their real shadows and draws at full resolution. Displacement (walls whose material has a height map physically relief out) is off on Low, coarse on Medium and fine on High. On all of them the resolution drops a little while the board cannot keep up.', (setting) => {
        setting.addDropdown((dropdown) => dropdown
          .addOptions({ low: 'Low', medium: 'Medium', high: 'High' })
          .setValue(plugin.settings.quality)
          .onChange((value) => { void plugin.setQuality(readQuality(value)); }));
      }),
    ];
  }

  /** Cinematic cutscenes: the letterbox bars, their shape, the default transition and how long a fade is. */
  private cinematicRows(): SettingRow[] {
    const { plugin } = this;
    return [
      this.row('Cinematic bars', 'Black bars above and below the board while a cutscene runs, like a film.', (setting) => {
        setting.addToggle((toggle) => toggle.setValue(plugin.settings.cinematic.bars).onChange((bars) => plugin.setCinematic({ bars })));
      }, ['cutscene', 'letterbox', 'film']),
      this.row('Aspect ratio', 'The shape of the picture between the bars.', (setting) => {
        setting.addDropdown((dropdown) => dropdown
          .addOptions({ '1.85': '1.85:1', '2': '2:1', '2.39': '2.39:1' })
          .setValue(String(plugin.settings.cinematic.aspect))
          .onChange((value) => plugin.setCinematic({ aspect: Number(value) as CinematicSettings['aspect'] })));
      }, ['cutscene', 'letterbox', 'widescreen']),
      this.row('Default transition', 'How a new shot is reached. Move glides the camera and only works between shots on the same map; across maps a new shot fades.', (setting) => {
        setting.addDropdown((dropdown) => dropdown
          .addOptions({ fade: 'Fade', cut: 'Cut', move: 'Move' })
          .setValue(plugin.settings.cinematic.transition)
          .onChange((value) => plugin.setCinematic({ transition: value as CinematicSettings['transition'] })));
      }, ['cutscene', 'shot']),
      this.row('Fade length', 'How long a fade takes each way (to black, then back), in seconds.', (setting) => {
        setting.addSlider((slider) => slider.setLimits(0.1, 3, 0.1).setValue(plugin.settings.cinematic.fadeMs / 1000).setDynamicTooltip().onChange((seconds) => plugin.setCinematic({ fadeMs: Math.round(seconds * 1000) })));
      }, ['cutscene', 'black', 'seconds']),
    ];
  }

  /** Board sounds, on this device: the volume, a mute, and a switch for each kind of sound. */
  private soundRows(): SettingRow[] {
    const { plugin } = this;
    return [
      this.row(t('soundSettings.volume'), t('soundSettings.volumeHint'), (setting) => {
        setting.addSlider((slider) => slider.setLimits(0, 1, 0.05).setValue(plugin.settings.sound.volume).setDynamicTooltip().onChange((volume) => plugin.setSound({ volume })));
      }, ['audio', 'loud', 'effects']),
      this.row(t('soundSettings.mute'), t('soundSettings.muteHint'), (setting) => {
        setting.addToggle((toggle) => toggle.setValue(plugin.settings.sound.muted).onChange((muted) => plugin.setSound({ muted })));
      }, ['audio', 'silent']),
      // Dice have no switch here: they are as loud as Atlas plays its dice (Atlas's own Dice volume).
      ...SWITCHED_SOUND_GROUPS.map((group) => this.row(soundGroupText(group).name, soundGroupText(group).hint, (setting) => {
        setting.addToggle((toggle) => toggle.setValue(plugin.settings.sound.groups[group]).onChange((on) => plugin.setSound({ groups: { [group]: on } })));
      }, ['audio'])),
    ];
  }

  /** The GM's dice: their size, pack, shadows, the highlight of a die caught on an edge, how they are read, their colours. */
  private diceRows(): SettingRow[] {
    const { plugin } = this;
    const number = (name: string, desc: string, key: 'dieSquares' | 'tolerance' | 'motionThreshold', bounds: { min: number; max: number }): SettingRow => this.row(name, `${desc} (${bounds.min} to ${bounds.max}; default ${DEFAULT_DICE_SETTINGS[key]}).`, (setting) => {
      setting.addText((text) => {
        text.setPlaceholder(String(DEFAULT_DICE_SETTINGS[key])).setValue(String(plugin.settings.dice[key]));
        // Taken when the field is left (or Enter), not at each keystroke: a change clears the dice on the boards.
        text.inputEl.addEventListener('change', () => {
          const value = text.getValue();
          const read = Number(value.trim().replace(',', '.'));
          const ok = value.trim() !== '' && Number.isFinite(read) && read >= bounds.min && read <= bounds.max;
          text.inputEl.toggleClass('atlas-tabletop-invalid', !ok);
          if (ok && read !== plugin.settings.dice[key]) plugin.setDice({ [key]: read });
        });
      });
    });
    const pack = this.row('Dice pack', `The texture pack the dice wear, from the shared packs folder (${plugin.packsFolder}), which Interactive Dice for Atlas VTT reads too.`, (setting) => { void this.packChoice(setting); });
    return [
      number('Die size', 'How big a die is on the 3D board, in grid squares', 'dieSquares', DIE_SQUARES),
      pack,
      this.row('Shadows', 'Dice cast shadows on the board.', (setting) => {
        setting.addToggle((toggle) => toggle.setValue(plugin.settings.dice.shadows).onChange((value) => plugin.setDice({ shadows: value })));
      }),
      this.row('Highlight caught dice', 'A die that lands caught on an edge, with no face up, is lit in this colour until it is thrown again.', (setting) => {
        const dice = plugin.settings.dice;
        setting
          .addToggle((toggle) => toggle.setValue(dice.highlight).onChange((value) => plugin.setDice({ highlight: value })))
          .addColorPicker((picker) => picker.setValue(dice.highlightColor).onChange((value) => plugin.setDice({ highlightColor: value })));
      }),
      number('Face detection tolerance', 'How far from flat a die may rest and still be read; a die tilted more is caught', 'tolerance', TOLERANCE),
      number('Motion threshold', 'Higher waits for stiller dice before reading them', 'motionThreshold', MOTION_THRESHOLD),
    ];
  }

  /** The dice pack dropdown: the packs are listed from disk, so it is added once they are known. */
  private async packChoice(pack: Setting): Promise<void> {
    const { plugin } = this;
    let packs: string[] = [];
    try {
      packs = await listPacks(plugin.packFs, plugin.packsFolder);
    } catch (error) {
      console.warn('[Tabletop] Cannot list the dice packs:', error);
    }
    if (!pack.settingEl.isConnected) return;
    // The pack chosen, and the default pack, are offered even when the folder cannot be listed.
    const names = [...new Set([plugin.settings.dice.pack, DEFAULT_PACK, ...packs])].sort();
    pack.addDropdown((dropdown) => dropdown
      .addOptions(Object.fromEntries(names.map((name) => [name, name])))
      .setValue(plugin.settings.dice.pack)
      .onChange((value) => plugin.setDice({ pack: value })));
  }

  /**
   * Windows only: which graphics card Obsidian draws on. Saving writes Windows' own per-app setting for Obsidian; it
   * takes effect when the GM restarts Obsidian, which Tabletop leaves to them.
   */
  private graphicsRow(): SettingRow {
    return this.row('Card Obsidian draws on', 'The 3D board runs much faster on a dedicated graphics card. This is the same setting as Windows Settings → System → Display → Graphics, for Obsidian; it takes effect after you restart Obsidian.', (status) => { void this.graphicsCard(status); }, ['graphics card', 'gpu']);
  }

  private async graphicsCard(status: Setting): Promise<void> {
    const gpu = GpuSettings.here();
    if (!gpu) return;
    const containerEl = status.settingEl;
    status.setName('Checking the graphics cards…').setDesc('');
    let adapters;
    let saved: GpuPreference;
    try {
      [adapters, saved] = await Promise.all([gpu.adapters(), gpu.preference()]);
    } catch (error) {
      status.setName('Cannot read the graphics cards').setDesc(error instanceof Error ? error.message : String(error));
      return;
    }
    if (!containerEl.isConnected) return;
    const now = currentChip(containerEl.ownerDocument);
    const choices = gpuChoices(adapters);
    if (!choices) {
      status.setName('Only one graphics card').setDesc(`Obsidian draws on ${now ?? adapters[0]?.name ?? 'the only card'}: there is no other to choose.`);
      return;
    }
    const cardFor = { 2: choices.performance, 1: choices.power, 0: null } as const;
    // Word keys keep this order: an object lists number keys smallest first.
    const keys: Record<GpuPreference, string> = { 2: 'performance', 1: 'power', 0: 'windows' };
    const options: Record<string, string> = {
      performance: `High performance: ${choices.performance} (recommended)`,
      power: `Power saving: ${choices.power}`,
      windows: 'Let Windows decide',
    };
    const preferenceOf = (key: string): GpuPreference => (key === 'performance' ? 2 : key === 'power' ? 1 : 0);
    const same = (a: string, b: string): boolean => a.toLowerCase().includes(b.toLowerCase()) || b.toLowerCase().includes(a.toLowerCase());
    /** Which card is in use, and, in red, what the GM has to do: restart for a saved change, or pick the fast card. */
    const describe = (): { using: string; warning: string } => {
      const using = now ? `Obsidian is drawing on ${now} now.` : '';
      const wanted = cardFor[saved];
      if (wanted && now && !same(now, wanted)) return { using, warning: `Restart Obsidian to switch to ${wanted}.` };
      if (now && same(now, choices.power) && saved !== 2) return { using, warning: `This is the slower built-in chip: choose ${choices.performance} and save for a faster 3D board.` };
      return { using, warning: '' };
    };
    const show = (): void => {
      const { using, warning } = describe();
      note.setText(using);
      alert.setText(warning);
      alert.toggle(warning !== '');
    };
    // The card names are long: the choice gets its own row under the text.
    status.settingEl.addClass('atlas-tabletop-gpu-setting');
    status.setName('Card Obsidian draws on')
      .setDesc('The 3D board runs much faster on a dedicated graphics card. This is the same setting as Windows Settings → System → Display → Graphics, for Obsidian; it takes effect after you restart Obsidian.');
    const note = status.descEl.createDiv({ cls: 'atlas-tabletop-gpu-status' });
    const alert = status.descEl.createDiv({ cls: 'atlas-tabletop-gpu-alert' });
    show();
    let chosen: GpuPreference = saved;
    status.addDropdown((dropdown) => dropdown.addOptions(options).setValue(keys[saved]).onChange((value) => {
      chosen = preferenceOf(value);
      save.setDisabled(chosen === saved);
    }));
    let save!: ButtonComponent;
    status.addButton((button) => {
      save = button.setButtonText('Save').setCta().setDisabled(true).onClick(async () => {
        save.setDisabled(true);
        try {
          await gpu.save(chosen);
          saved = chosen;
          show();
          const card = cardFor[chosen];
          new Notice(card ? `Tabletop: saved. Restart Obsidian to draw on ${card}.` : 'Tabletop: saved. Restart Obsidian to let Windows choose the card.', 10000);
        } catch (error) {
          new Notice(`Tabletop: the graphics card setting was not saved: ${error instanceof Error ? error.message : String(error)}`, 10000);
          save.setDisabled(chosen === saved);
        }
      });
    });
  }
}
