// What scripts/sync-atlas-port.mjs copies from Atlas's source into src/atlasPort/app (Atlas's own folder layout under
// src/app, so the copies import each other unchanged). Each entry is copied with every Atlas file it imports, except
// the boundaries: an import of a boundary is pointed at Tabletop's stand-in under src/atlasPort/shims instead.

/** Atlas files (relative to Atlas's src/app) the board's copies of Atlas's panels use directly. */
export const PORT_ENTRIES = [
  // Random tables and loot (Task 4).
  'randomTables/tableRoller.ts',
  'randomTables/noteTables.ts',
  'randomTables/markdownTables.ts',
  'randomTables/generatorRoller.ts',
  'randomTables/generatorResults.ts',
  'randomTables/generatorReroll.ts',
  'randomTables/tableSettings.ts',
  'randomTables/tablePaths.ts',
  'randomTables/tableResults.ts',
  'loot/lootRoller.ts',
  'loot/lootHistory.ts',
  'loot/deviceLootHistory.ts',
  'loot/lootHistoryPaths.ts',
  'loot/lootRarity.ts',
  'stores/lootRollerSlice.ts',
  // Loot history (Task 5): Atlas's own store, writing this device's Tabletop file (see shims/deviceId.ts).
  'loot/LootHistoryStore.ts',
  // Atlas's DOM host (installed once by src/atlasPort/installHost.ts, as Atlas's plugin does).
  'plugin/host/dom.ts',
  // The random tables window (Task 6).
  'react/components/randomTables/RandomTablesPanel.tsx',
  'packages/components/asset-manager/AssetManager.tsx',
  // Atlas's shortcut help (its `help` key), with the board's keys added by a patch below.
  'keyboard/HotkeyHelp.tsx',
  // What the board takes of Atlas 0.21 directly: the players' initiative list and widget bar of the player window, the
  // widgets on the board, a kept measurement dragged whole, a token art's inset and an image's size.
  'services/PlayerInitiativePanel.ts',
  'services/PlayerWidgetBar.ts',
  'react/components/ResponsiveWidgetBar.tsx',
  'measure/measureMove.ts',
  'initiative/art/artInset.ts',
  'imageProcessing/imageDimensions.ts',
  // Atlas 0.21's collection screens, copied whole; the asset manager reaches them through gates in the stand-ins
  // (BOUNDARIES), which show them on an Atlas 0.21 or later and hand over to Atlas's own before.
  'react/components/CollectionSettingsModal.tsx',
  'packages/components/asset-manager/CreateCollectionModal.tsx',
  'packages/components/asset-manager/collection-transfer/CollectionTransferLayer.tsx',
  // What the stand-in for pixi/decodedImage.ts (shims/decodedImage.ts: Atlas's without its Pixi texture source) takes from Atlas.
  'imageProcessing/imageElement.ts',
  'imageProcessing/imageLayout.ts',
  'pixi/utils/textureCanvas.ts',
  // What the image worker's stand-in (shims/imageWorker.ts) runs on the main thread.
  'imageProcessing/imageRenderer.ts',
  'imageProcessing/band/bandTypes.ts',
];

/** Atlas file → Tabletop stand-in (relative to src/atlasPort/shims), for imports the copies must not follow. */
export const BOUNDARIES = {
  'i18n/index.ts': 'i18n.ts',
  'i18n/types.ts': 'i18n.ts',
  // Where Atlas's floating UI joins the page: Atlas's own copy would remove the running Atlas's host (and all in it).
  'host/portalHost.ts': 'portalHost.ts',
  'services/AssetService.ts': 'assetService.ts',
  'plugin/deviceId.ts': 'deviceId.ts',
  'statblocks/editor/openTemplateEditor.ts': 'handOffs.tsx',
  'services/PlayerLootDisplay.ts': 'playerWindow.ts',
  'services/SettingsService.ts': 'settingsService.ts',
  'react/root/AtlasUIContext.tsx': 'atlasUI.tsx',
  'react/ViewStoreContext.tsx': 'viewStore.ts',
  'onboarding/lootTutorials.ts': 'tutorials.ts',
  'randomTables/import/importFile.ts': 'importFile.ts',
  'packages/components/dungeon-generator/openDungeonGenerator.ts': 'handOffs.tsx',
  'statblocks/editor/create/entryPoints.ts': 'handOffs.tsx',
  // Atlas 0.15's pressable Counters pips in a statblock preview write the note (Atlas's note writer): read only here.
  'statblocks/render/shared/noteCounters.tsx': 'handOffs.tsx',
  'services/TokenStatblockLinkService.ts': 'assetHandOffs.tsx',
  'packages/components/asset-manager/TokenCreator.tsx': 'assetHandOffs.tsx',
  'packages/components/asset-manager/encounter-builder/EncounterBuilder.tsx': 'assetHandOffs.tsx',
  'packages/components/asset-manager/CreateSceneModal.tsx': 'assetHandOffs.tsx',
  'packages/components/asset-manager/StatblockLinkModal.tsx': 'assetHandOffs.tsx',
  'packages/components/asset-manager/hooks/useUvttImport.ts': 'assetHandOffs.tsx',
  'services/createScene.ts': 'assetHandOffs.tsx',
  // Atlas 0.15's starter tokens offer downloads a token pack into the vault: that is Atlas's to do, not the board's.
  'packages/components/asset-manager/components/BestiaryTokensOffer.tsx': 'assetHandOffs.tsx',
  'packages/components/asset-manager/hooks/useStarterOfferDismissal.ts': 'assetHandOffs.tsx',
  // Where the asset manager meets the board.
  'packages/components/asset-manager/hooks/useOpenAsset.ts': 'boardOpen.ts',
  'plugin/atlasLeaves.ts': 'boardLeaves.ts',
  'initiative/offMapCombatants.ts': 'offMap.ts',
  'packages/components/asset-manager/utils/tokenDeleteImpact.ts': 'assetHandOffs.tsx',
  'react/components/context-menu/playerCharacterMenu.ts': 'assetHandOffs.tsx',
  'pixi/mosaicCanvas/mapProcessing.ts': 'mapProcessing.ts',
  // Atlas 0.23's glide subclasses pixi-viewport's Animate, which Tabletop does not bundle: the running Atlas's viewport glides itself.
  'pixi/animateViewport.ts': 'viewportGlide.ts',
  'services/AssetThumbnailService.ts': 'thumbnails.ts',
  // The command palette (Task 10): Atlas's player window and settings pages are Atlas's.
  'services/PlayerWindowService.ts': 'palettePlayer.ts',
  'services/PlayerWindowPresenter.ts': 'palettePlayer.ts',
  'stores/playerWindowStore.ts': 'palettePlayer.ts',
  'react/components/command-palette/SceneSnapshotsPanel.tsx': 'palettePages.tsx',
  'react/components/command-palette/SceneLevelsPanel.tsx': 'palettePages.tsx',
  // Atlas 0.14's lighting page writes the scene lighting of Atlas's map view.
  'react/components/command-palette/LightingSettingsPanel.tsx': 'palettePages.tsx',
  'react/components/levels/replaceMapImage.ts': 'palettePages.tsx',
  'react/components/levels/MapImagePickerModal.ts': 'palettePages.tsx',
  'packages/components/shared/useMapProcessing.ts': 'mapProcessing.ts',
  // Atlas 0.19's settings pages (command-palette/*Panel.tsx) act on the running Atlas's map view; what they take from files that
  // build Atlas's own map (its store, its dice renderer) is stood in for.
  // Atlas 0.19's palette entries that act on Atlas's own map (its table mode, floors and map image): the board opens Atlas for them.
  'tableMode/viewTableMode.ts': 'palettePages.tsx',
  'react/components/levels/mapImagePicker.tsx': 'palettePages.tsx',
  'react/components/levels/levelEditing.ts': 'palettePages.tsx',
  'storeFactory.ts': 'paletteSettings.ts',
  // Atlas 0.21: what the asset manager and the palette pages reach that is Atlas's alone (sharing to the Armarium, the dice
  // previews of the Dice page's 3D renderer, the online play's key settings, the Appearance page's pictures).
  'pixi/decodedImage.ts': 'decodedImage.ts',
  'react/components/CollectionSettingsModal.tsx': 'handOffs.tsx',
  'packages/components/asset-manager/CreateCollectionModal.tsx': 'assetHandOffs.tsx',
  'packages/components/asset-manager/collection-transfer/CollectionTransferLayer.tsx': 'assetHandOffs.tsx',
  // The collection screens (Atlas 0.21, copied whole): the Dice Lab's pictures of each die are drawn by Atlas's 3D dice renderer,
  // the Statblocks tab is Atlas's statblock editor, and sharing a collection to the Armarium is Atlas's.
  'statblocks/settings/StatblocksTab.tsx': 'collectionHandOffs.ts',
  'armarium/upload/createShareSession.ts': 'collectionHandOffs.ts',
  'armarium/share/leaveShare.ts': 'collectionHandOffs.ts',
  'armarium/share/openItemShare.tsx': 'assetHandOffs.tsx',
  'armarium/share/openMusicShare.tsx': 'assetHandOffs.tsx',
  'dungeons/generatorSettings.ts': 'paletteSettings.ts',
  // The Armarium (Atlas's store of shared collections, music and items) is Atlas's: its pane opens it in Atlas.
  'armarium/ArmariumPane.tsx': 'assetHandOffs.tsx',
  'statblocks/editor/interaction/surfaceActions.ts': 'handOffs.tsx',
  // An installed song or sound opens in Atlas's own Sound view.
  'packages/components/asset-manager/hooks/useInstalledItemOpener.ts': 'assetHandOffs.tsx',
  'services/gmScreenKeysSettings.ts': 'paletteSettings.ts',
  'appearance/lookPictures.ts': 'paletteSettings.ts',
  // Atlas 0.21's light and zone popovers stand beside their marker on Atlas's Pixi map; on the board they stand beside the bulb's or the zone's place on the screen.
  'pixi/lighting/useLightPopoverPosition.ts': 'lightPopoverPosition.ts',
  // Atlas 0.22's animated art: the art stills key a video file by its content; the rest of viewVideos.ts holds videos as Pixi textures.
  'pixi/video/viewVideos.ts': 'viewVideos.ts',
};

/** Atlas's pictures the copies import with Vite's `?inline`, embedded as data URLs (src/atlasPort/assets). */
export const INLINE_ASSETS = [
  // The sample token of the collection settings' Resources tab (the fighter of the starter tokens).
  'assets/starter-tokens/fighter.webp',
  // The dice renderer's card and numeral sheets, which draw the Dice Lab's pictures of each die.
  'assets/dice3d/card.webp',
  'assets/dice3d/numerals.webp',
];

/**
 * Atlas's web workers (imported with Vite's `?worker&inline`) → Tabletop's stand-in under src/atlasPort/shims, which runs the
 * same job on the main thread behind the Worker interface (Tabletop's build makes no workers).
 */
export const WORKERS = {
  // The asset manager's collection export (pictures made WebP) and covers.
  'imageProcessing/imageWorker.ts': 'imageWorker.ts',
};

/** Packages the copies may import (Tabletop bundles or Obsidian provides them). */
export const ALLOWED_PACKAGES = [
  'obsidian', 'yaml', 'react', 'react-dom', 'framer-motion', 'lucide-react', 'clsx', 'tailwind-merge',
  '@radix-ui/react-tooltip', '@radix-ui/react-slot', '@radix-ui/react-dropdown-menu', '@radix-ui/react-slider', '@tanstack/react-virtual', 'zustand',
  // Atlas 0.15's lighting/polygonClip.ts (reached by the asset manager's scene menus); Tabletop bundles it already.
  'clipper2-ts',
  // Atlas 0.21's collection export and import (a .zip), at Atlas's own version.
  'jszip',
  // Atlas 0.21's dice renderer (dice3d), which draws the Dice Lab's pictures of each die; the board's own 3D view bundles it.
  'three',
  // Obsidian's editor, which Atlas's pin note opening reads (services/noteHeadings.ts); Obsidian provides it (esbuild's externals).
  '@codemirror/view',
  // Type-only imports (`import type`) of Atlas's Pixi types by the polygon area editor, which the board drives with stand-ins; erased by the bundler.
  'pixi.js', 'pixi-viewport',
];

/**
 * The few places Tabletop adds to a copy, as exact text replacements applied after each copy is made. `@shims/` in a
 * replacement becomes the relative path to src/atlasPort/shims. The sync fails if a `find` text is no longer in Atlas's
 * file, so a newer Atlas that moved it is noticed at once.
 */
export const PATCHES = [
  {
    // The board's Draw tool has no Text mode: Text is a tool of its own there (docs/BACKLOG.md).
    file: 'packages/components/toolbar/DrawToolBar.tsx',
    find: 'choices={DRAW_MODE_CHOICES}',
    replace: "choices={DRAW_MODE_CHOICES.filter((choice) => choice.value !== 'text')}",
  },
  {
    // Tabletop's own lighting and board settings in the palette's Settings tab, before Atlas's toolbar editor entry.
    file: 'react/components/CommandPalette.tsx',
    find: "    ...(onCustomizeToolbar ? [customizeToolbarCommand(",
    replace: "    ...tabletopCommands(onClose),\n    ...(onCustomizeToolbar ? [customizeToolbarCommand(",
  },
  {
    file: 'react/components/CommandPalette.tsx',
    find: "import { customizeToolbarCommand } from './command-palette/customizeToolbarCommand';",
    replace: "import { customizeToolbarCommand } from './command-palette/customizeToolbarCommand';\nimport { tabletopCommands, tabletopSettingsCommands } from '@shims/tabletopCommands';",
  },
  {
    // Tabletop Settings heads the palette's Settings, above Atlas's own settings pages.
    file: 'react/components/CommandPalette.tsx',
    find: "    // Settings\n    {\n      id: \"grid-settings\",",
    replace: "    // Settings\n    ...tabletopSettingsCommands(onClose),\n    {\n      id: \"grid-settings\",",
  },
  // Tabletop's own settings page in the palette's Settings section (src/atlasPort/shims/tabletopSettingsPanel.tsx), as a page like Atlas's.
  {
    file: 'react/components/command-palette/types.ts',
    find: "  'lighting-settings',\n] as const;",
    replace: "  'lighting-settings',\n  // Tabletop's own pages, in the palette like Atlas's.\n  'tabletop-settings',\n  'tabletop-sound-settings',\n] as const;",
  },
  {
    file: 'react/components/CommandPalette.tsx',
    find: "import { showNotice } from '../../ui/notice';",
    replace: "import { showNotice } from '../../ui/notice';\nimport { TabletopSettingsPanel, tabletopSettingsMeta } from '@shims/tabletopSettingsPanel';\nimport { TabletopSoundPanel, tabletopSoundMeta } from '@shims/tabletopSoundPanel';",
  },
  {
    file: 'react/components/CommandPalette.tsx',
    find: "  'lighting-settings': { title: t('sceneLight.settings'), icon: <SunMoon /> },\n};",
    replace: "  'lighting-settings': { title: t('sceneLight.settings'), icon: <SunMoon /> },\n  'tabletop-settings': tabletopSettingsMeta(),\n  'tabletop-sound-settings': tabletopSoundMeta(),\n};",
  },
  {
    file: 'react/components/CommandPalette.tsx',
    find: "      case 'lighting-settings':\n        return <LightingSettingsPanel />;\n",
    replace: "      case 'lighting-settings':\n        return <LightingSettingsPanel />;\n      case 'tabletop-settings':\n        return <TabletopSettingsPanel onClose={onClose} />;\n      case 'tabletop-sound-settings':\n        return <TabletopSoundPanel />;\n",
  },
  // Atlas's shortcut help on the board (`board`, src/atlasPort/shims/boardHotkeyHelp.ts): Atlas 0.21's cheat sheet with only the
  // shortcuts the board has, in the keys the board takes (a camera letter with Shift), and the board's own keys as sections of their
  // own in place of Atlas's map navigation (the 2D map's).
  {
    file: 'keyboard/HotkeyHelp.tsx',
    find: "import { useDialogFocus } from '../onboarding/useDialogFocus';",
    replace: `import { useDialogFocus } from '../onboarding/useDialogFocus';
import type { BoardHotkeyHelp } from '@shims/boardHotkeyHelp';`,
  },
  {
    file: 'keyboard/HotkeyHelp.tsx',
    find: `  onTour?: (() => void) | undefined;
}`,
    replace: `  onTour?: (() => void) | undefined;
  /** The 3D board's filter, keys and own sections (Tabletop). */
  board?: BoardHotkeyHelp | undefined;
}`,
  },
  {
    file: 'keyboard/HotkeyHelp.tsx',
    find: "export function HotkeyHelp({ settings: explicit, onClose, isPlayerView = false, onTour }: HotkeyHelpProps)",
    replace: "export function HotkeyHelp({ settings: explicit, onClose, isPlayerView = false, onTour, board }: HotkeyHelpProps)",
  },
  {
    file: 'keyboard/HotkeyHelp.tsx',
    find: "  const sections = useMemo(() => cheatSheetSections(bindings, isPlayerView, Platform.isMacOS), [bindings, isPlayerView]);",
    replace: `  const sections = useMemo(() => {
    if (!board) return cheatSheetSections(bindings, isPlayerView, Platform.isMacOS);
    const taken = Object.fromEntries(Object.entries(bindings).map(([id, key]) => [id, key ? board.binding(id, key) : key])) as typeof bindings;
    const atlas = cheatSheetSections(taken, isPlayerView, Platform.isMacOS).map((section) => ({ ...section, rows: section.rows.filter((row) => board.shows(row.id)) })).filter((section) => section.rows.length > 0);
    return [...atlas, ...(board.own ?? [])];
  }, [bindings, isPlayerView, board]);`,
  },
];
// (Until Atlas 0.12 three more patches swapped the palette's OverlayScroll for a plain div; Atlas 0.15's own palette
// renders the options as that plain scrolling div, so they are gone.)

/**
 * Atlas files the floor (0.15) lacks, copied from the newer Atlas (`--newer=`, default ../atlas-vtt-0.19-ref) in the same
 * layout, with what they import that the floor lacks too (what the floor has stays the floor's). Each copy's header names
 * the newer version. The fog tool's pure logic (snapping, cells, rooms, polygons, strokes) is here.
 */
export const NEWER_ENTRIES = [
  'imageProcessing/animatedImages.ts',
  'fog/fogSnap.ts',
  'fog/fogConstrain.ts',
  'fog/fogCells.ts',
  'fog/fogPolygon.ts',
  'fog/fogRooms.ts',
  'fog/fogKeyhole.ts',
  'fog/fogAreas.ts',
  'fog/fogBody.ts',
  'fog/fogCoverage.ts',
  'fog/fogOperationShape.ts',
  'types/fogTypes.ts',
  'tools/shapeStroke.ts',
  'types/toolSwitches.ts',
  'lighting/exploredEdits.ts',
  'vision/exploredShapes.ts',
  'lighting/polygonClip.ts',
  // Copy, cut and paste (Atlas's map clipboard): what is copied, where a paste lands, and the clipboard itself.
  'clipboard/mapClipboard.ts',
  'clipboard/mapObjectContent.ts',
  'clipboard/mapObjectPlacement.ts',
  // The turn banner (0.18 adds the fight's start and end, the players' hidden turn holders and the combatant's colour).
  'initiative/banner/turnBanner.ts',
  'initiative/banner/fightWatch.ts',
  'initiative/banner/turnBannerElement.ts',
  // Atlas 0.22's turn following: which token the turn's holders put the GM's view on (`followedToken`); the board eases its own camera.
  'initiative/followTurn.ts',
  // The card menu's Place on Map (0.21): a combatant kept beside the map put on it, where the GM sees, through Atlas's own store action.
  'initiative/placeCombatant.ts',
  // A number typed on a card (`totalEdit`, 0.22) and the party's entries following the roster (`partyEntryChanges`, in `party.ts`, already copied).
  'initiative/initiativeEdit.ts',
  // The players' turn banner stage (the banners' places at the lists, and the dimming of a hidden turn) the player window shows.
  'initiative/banner/turnBannerStage.ts',
  'services/PlayerTurnBanner.ts',
  // Saved rolls (0.18): the collection's `dicePresets` and `diceRow` as the dice tray reads, changes and writes them, and a roll's look.
  'react/components/dice/diceShelf.ts',
  'react/components/dice/presetLook.ts',
  // The dice row (0.18): how a saved roll shows on its place (the body of its first die, with marks).
  'react/components/dice/presetFaceParts.ts',
  // Saved rolls, the rest (Atlas 0.21): Atlas's own panel beside the tray, its editor (a roll's dice dressed as in the Dice Lab,
  // its bonus and rules), the flask that keeps a Dice Lab set as a saved roll, and the saved rolls' tour.
  'react/components/dice/DicePresetsPanel.tsx',
  'react/components/dice/DicePresetEditor.tsx',
  'onboarding/savedRollsTour.ts',
  // Atlas 0.21's Note Pin tool (P): its picker (icons, the note search, a note or a dungeon made for the pin), the cell switch,
  // editing a pin; the board draws its preview and places the picker (`src/board/pinTool.ts`).
  'tools/NotePinTool.ts',
  'selection/pinActionList.ts',
  // Atlas 0.21's Draw tool (B) on the 3D board: its bars (modes, colour, size, players, layer and each mode's own), its
  // gesture (press, drag, click by click), what a gesture makes, the eraser's cut and the Cells mode's fill; the board
  // finds the surface under the pointer and draws the strokes (`src/board/drawTool.ts`).
  'packages/components/toolbar/DrawToolBar.tsx',
  'pixi/annotations/drawGesture.ts',
  // Drawings selected on the board: Atlas's actions for them (its menu of drawings) and the rows that change their look
  // (`src/board/drawSelection.ts`); the bar under them is Atlas's `DrawModeTool`s, copied with the Draw tool's bars.
  'selection/annotationActionList.ts',
  'packages/components/toolbar/selectionMenuStyles.tsx',
  'annotations/madeDrawing.ts',
  'annotations/eraseSweep.ts',
  'annotations/annotationHit.ts',
  'annotations/annotationsBefore.ts',
  'annotations/cleanFills.ts',
  'annotations/cellFill.ts',
  'annotations/cellGrid.ts',
  'annotations/drawSnap.ts',
  'annotations/strokeLook.ts',
  'pixi/annotations/drawToolState.ts',
  'annotations/annotationStack.ts',
  // The selection's handles on the board (resize, stretch and turn): their geometry, the frame, and the transform each gesture
  // is (`src/board/drawHandles.ts`); the board draws and presses them itself, not Atlas's Pixi layer.
  'annotations/annotationHandles.ts',
  'annotations/annotationFrame.ts',
  'annotations/annotationTransform.ts',
  'annotations/linePoints.ts',
  // A second press on a line's point removes it (Atlas's own counter of double clicks).
  'pixi/annotations/DoubleClick.ts',
  // Atlas's own drawing actions (the store's annotations slice), which the harness's stand-in store runs.
  'stores/annotationsSlice.ts',
  // Atlas 0.21's Wall tool (W) on the 3D board, Walls mode: the tool's chain and stroke, the session that makes a chain one undo
  // step, the wall ends and joints it snaps and drags, the selection, drag and door placement of its walls, its menu, and the
  // choices and Snap switch of its bar. The Pixi renderer and editor are not copied: the board draws the marks and takes the
  // press itself (`src/board/wallTool.ts`).
  'tools/WallTool.ts',
  'pixi/lighting/WallDrawingSession.ts',
  'pixi/lighting/wallEnds.ts',
  'pixi/lighting/wallJoints.ts',
  'pixi/lighting/wallEdits.ts',
  'pixi/vision/WallInteraction.ts',
  'pixi/vision/DoorPlacement.ts',
  'pixi/lighting/lightingMenus.ts',
  'lighting/lightingTool.ts',
  'packages/components/toolbar/lightingToolChoices.ts',
  'packages/components/toolbar/ToolSwitchButton.tsx',
  'pixi/utils/openShape.ts',
  // Atlas 0.21's Wall tool, Rooms mode: carving and filling rooms out of the walls, a door across an opening, the shape's
  // stroke, the brush's steadying and axis lock, the closing of a polygon, the mode's choices and its menu. The Pixi
  // `RoomEditor`, `RoomPointer` and `RoomOverlay` are not copied: the board takes the press and draws the shape (`src/board/wallRooms.ts`).
  'lighting/wallCarving.ts',
  'lighting/rooms.ts',
  'lighting/wallSpaces.ts',
  'lighting/roomDoor.ts',
  'stores/roomsSlice.ts',
  'packages/components/toolbar/RoomMoreMenu.tsx',
  'pixi/areas/areaGeometry.ts',
  'tools/axisLock.ts',
  'tools/stabilizer.ts',
  // Atlas 0.21's Wall tool, Lights and Light zones modes: the light a click places (the collection's presets), the light's popover
  // (its emission fields, on/off and delete) and the zone's popover. Their place beside the light is the board's own
  // (shims/lightPopoverPosition.ts); the Pixi markers, interaction and zone editor are not copied: the board takes the press
  // itself (src/board/wallLights.ts, wallZones.ts).
  'react/hooks/useMapLightPresets.ts',
  'pixi/lighting/LightPopover.tsx',
  'pixi/lighting/LightZonePopover.tsx',
  'lighting/lightBeam.ts',
  'lighting/lightArea.ts',
  'lighting/lightPresetChoice.ts',
  'pixi/areas/PolygonAreaEditor.ts',
  'pixi/lighting/lightZoneGeometry.ts',
  // Atlas's level art (0.22): where a level's own map leaves its floor open (transparent pixels, outside the image), on the stack's grid.
  'levels/artRaster.ts',
  // Atlas 0.21's Wall tool, Openings mode: an opening's popover (open or floor, delete); the editor is the board's own (wallOpenings.ts).
  'pixi/levelSurfaces/LevelSurfacePopover.tsx',
  // Atlas 0.21's wall look: the dashes of a wall that blocks one thing only and the dots of a limited one (the board lays them out in map pixels).
  'pixi/vision/wallKindLook.ts',
  // Atlas 0.21's range rings of the open light: where their handles sit and what dragging one gives (the board draws them as 3D marks, wallRings.ts).
  'pixi/lighting/lightRingGeometry.ts',
  'pixi/lighting/lightPopoverPlacement.ts',
  // Atlas 0.19: dice sets that offer advantage only where they have a rule for it (a Plain d20 for a collection without a system).
  'gameSystems/builtInDiceSets.ts',
  'gameSystems/diceSetResolution.ts',
  'gameSystems/presets/daggerheart.ts',
  'gameSystems/presets/oldSchoolEssentials.ts',
  // Atlas 0.19: a side written after a value (`+7 adv`) is kept, summed and read by a reference as written.
  'statblocks/values/valueRolls.ts',
  'statblocks/values/valueCoercion.ts',
  'statblocks/values/numberText.ts',
  'statblocks/values/fillReferences.ts',
  // Atlas 0.19: what a kept area leaves where walls stop it (the sweep from its origin), and the shapes it is measured as.
  'measure/measureWalls.ts',
  'measure/measureGeometry.ts',
  // Atlas 0.19's command palette and the settings pages in it (Grid, Token, Widget, Player view, Dice, Experimental, Graphics).
  'react/components/CommandPalette.tsx',
  'react/components/command-palette/GridSettingsPanel.tsx',
  'react/components/command-palette/TokenSettingsPanel.tsx',
  'react/components/command-palette/WidgetSettingsPanel.tsx',
  'react/components/command-palette/PlayerViewSettingsPanel.tsx',
  'react/components/command-palette/DiceSettingsPanel.tsx',
  'react/components/command-palette/ExperimentalFeaturesPanel.tsx',
  'react/components/command-palette/GraphicsPanel.tsx',
  // Show toolbar on hover (Atlas 0.21): how near the pointer must come (`isNear`, `unitIsNear`) and how long a tool change shows the toolbar.
  'react/components/chrome-auto-hide/useChromeAutoHide.ts',
  'react/components/chrome-auto-hide/useToolbarPeek.ts',
  // The strip a finger ends a shape under way with (Done, Undo point: Enter and Backspace) and what it is made of.
  'types/tapPlacing.ts',
  'react/components/OpenShapeStrip.tsx',
  'react/components/PlacementHint.tsx',
  // The Rooms bucket (experimental `roomBucket`): the floor a pour finds over the map's colours (`pouredFloor`, its window reader
  // is the board's), the holes a carving pour fills; the board draws the spreading water itself (`src/board/wallBucket.ts`).
  'pixi/lighting/roomBucket.ts',
  'lighting/bucketFill/fillHoles.ts',
  'experimental/experimentalFeatures.ts',
  // Atlas's lift of dim light perceived as bright (`ambientLift`) and the channels a sense is drawn into (`sightChannels`): the board
  // works out where a sense perceives dim light as bright from the sight regions the view's lighting hands out (`liftSight.ts`).
  'pixi/lighting/engine/senseDrawing.ts',
  // The scene's weather (Atlas 0.22): its data model and defaults (`readSceneWeather`) and the lighting menu's section that sets it;
  // the board draws the weather itself (`src/board/weather*.ts`), Atlas's Pixi layer is not copied.
  'lighting/sceneWeather.ts',
  'packages/components/toolbar/SceneWeatherSection.tsx',
  // The fog's look (Atlas 0.22): its data model and the More menu's section that sets it, with the picker of the vault's pictures;
  // the board draws the picture on its own fog volume (`src/board/fogPicture.ts`), Atlas's Pixi fog art is not copied.
  'fog/fogLook.ts',
  'packages/components/toolbar/FogLookSection.tsx',
  'packages/components/toolbar/fogPicturePicker.ts',
  // How the GM sees ground the players cannot see (Atlas 0.22): the look's constants and its GLSL, which the board's shaders use as they are
  // (`src/board/gmGrey.ts`), and the GM's fog opacity they depend on.
  'fog/gmHiddenLook.ts',
  'fog/gmFogOpacity.ts',
  // The measure tool's Ranges mode (Atlas 0.19+): the rings (a collection's range bands, or a token's movement steps), their outline on the
  // grid, the range check between two tokens, and which of the GM's marks players see. The board draws them as 3D marks (`src/board/rangeMarks.ts`).
  'measure/rangeRings.ts',
  'measure/rangeOutline.ts',
  'measure/rangeCheck.ts',
  'vision/measureOrigin.ts',
  // The light a kept area gives (Atlas 0.19+: `measureLights`, what an area is given and an effect starts), the aura it may follow
  // (`auraArea`) and the measurements grouped with a token (`measureFollowers`).
  'measure/measureLights.ts',
  'measure/auraArea.ts',
  'measure/measureFollowers.ts',
  // The size Atlas's measure labels and ink keep on screen (`labelScale`, `CANVAS_INK`, `INK_SHADE`): the range marks take their sizes from them.
  'pixi/utils/measureLabelLayout.ts',
  'pixi/utils/canvasInk.ts',
  // The number Atlas's hex chip names a hex by (`HexLinkRenderer.numberOf`): one hex numbered at a time, as the map numbers it.
  'grid/cellNumbersInRect.ts',
];

/** Floor files the newer Atlas's version replaces (a superset: it only adds what the fog's room logic needs). */
export const NEWER_OVERRIDES = [
  // Atlas 0.19's command palette and the files of its folder the palette is made of.
  'react/components/CommandPalette.tsx',
  'react/components/command-palette/types.ts',
  'react/components/command-palette/palettePlacement.ts',
  'react/components/command-palette/CommandItem.tsx',
  'react/components/command-palette/SettingsPanelHeader.tsx',
  'react/components/command-palette/customizeToolbarCommand.tsx',
  'lighting/polygonClip.ts',
  'gameSystems/builtInDiceSets.ts',
  'gameSystems/diceSetResolution.ts',
  'gameSystems/presets/daggerheart.ts',
  'gameSystems/presets/oldSchoolEssentials.ts',
  'statblocks/values/valueRolls.ts',
  'statblocks/values/valueCoercion.ts',
  'statblocks/values/numberText.ts',
  'statblocks/values/fillReferences.ts',
];
