import type { ATLAS_FOG_TEXT_KEYS } from './atlasTextFog';
/**
 * The keys of Atlas's own texts the board's copies of Atlas's panels use. `npm run sync:atlas` copies exactly these, in every
 * language Atlas speaks, into `atlasTextData.ts`. Add a key here, then run the sync.
 */
export const ATLAS_TEXT_KEYS = [
  // The More button of the board's bar under selected drawings (`src/board/drawSelectionBar.tsx`).
  'selection.more',
  // Select more, the switch at the head of that bar (adds to the selection, as Shift does).
  'selection.selectMore',
  'toolbarEdit.assets.label',
  'toolbarEdit.assets.description',
  'toolbarEdit.palette.label',
  'toolbarEdit.palette.description',
  'hotkey.assets',
  'hotkey.palette',
  'hotkey.lootRoller',
  'hotkey.help',
  'toolbar.lootRoller',
  'toolbar.assetManager',
  'toolbar.commandPalette',
  'common.delete',
  // The saved rolls' tour, named as Atlas's tray names it (src/dice/savedRollsPanel.tsx).
  'tour.savedRolls.label',
  'toolbar.notePin',
  // The pin tool's options (Atlas's `PinToolGroup`): its cell switch on a hex grid, and why it is off without a grid.
  'toolbar.pinOptions',
  'toolbar.linkToHex',
  'toolbar.snapNeedsGrid',
  // Atlas's Draw tool on the board: its button, and its face while the eraser is its mode.
  'hotkey.draw',
  'draw.mode.eraser',
  // Atlas's Wall tool on the board: its button, its bars' names, the Snap switch and why the bars take no choice in the session view.
  'hotkey.wall',
  'toolbar.lightingModes',
  'toolbar.modeTools',
  'toolbar.snap',
  'toolbar.lightingNeedsGmView',
  'toolbar.drawWalls',
  // Rooms mode: its modes' name, the Snap switch's reason, and the menu's Stabilization row.
  'toolbar.drawRooms',
  'toolbar.snapNeedsSquares',
  'fog.more',
  // Light zones mode: the notice when the map holds as many zones as it may.
  'light.zonesFull',
  // Openings mode: why it is not offered without levels, and the notice when a level holds as many as it may.
  'openings.needsLevels',
  'openings.full',
  // Explored memory mode: why it is not offered, its menu's brush size and Reveal all.
  'sceneLight.memoryNeeded',
  'sceneLight.memory.brushSize',
  'sceneLight.revealAll',
  // The scene's weather in the board's lighting options bar (`SceneWeatherSection`).
  'sceneLight.weather',
  'sceneLight.weather.none',
  'sceneLight.weather.snow',
  'sceneLight.weather.rain',
  'sceneLight.weather.embers',
  'sceneLight.weather.sand',
  'sceneLight.weather.clouds',
  'sceneLight.weather.mist',
  'sceneLight.weather.direction',
  'sceneLight.weather.speed',
  'sceneLight.weather.density',
  // The fog's look in the fog tool's More menu (`FogLookSection`) and its picture picker.
  'fog.look',
  'fog.lookPlain',
  'fog.lookPicture',
  'fog.choosePicture',
  'fog.pictureFit',
  'fog.pictureStretch',
  'fog.pictureTile',
  'fog.tileSize',
  'fog.pickPicture',
  'fog.noPictures',
  // Rooms bucket: the notice when a pour found no floor.
  'rooms.bucketFoundNothing',
  // The tracker options menu's party row, Add enemy and Clear's confirmation (`src/board/trackerOptions.ts`).
  'initiative.addEnemy',
  'initiative.addEnemyHint',
  'initiative.partyAdd',
  'initiative.partySetUp',
  'initiative.partyEdit',
  // The card menu's rows Atlas 0.21 adds (Place on Map, the statblock preview, the conditions submenu) and the card's conditions label.
  'initiative.placeOnMap',
  'initiative.conditions',
  // A card's number typed in place (Atlas 0.22's `InitiativeNumber`) and the card dealt in a fight by cards (`DealtCard`).
  'initiative.typeNumber',
  'initiative.editNumber',
  'initiative.total',
  'initRules.noCard',
  'initRules.cardLabel',
  'menu.conditions',
  'menu.unnamedCondition',
  'preview.show',
  'initiative.clearTitle',
  'initiative.clearBody',
  // A kept area's popover: the light it gives, and the aura it follows a token as (Atlas 0.19's `MeasureLook`, `FollowsToken`).
  'measure.givesLight',
  'measure.magicalDarkness',
  'measure.sceneUnlit',
  'measure.shadowNeedsCircle',
  'measure.followsToken',
  'measure.noTokenUnder',
] as const;

/** The fog tool's texts are Atlas 0.18's, the synced snapshot lacks them: `atlasTextFog.ts` has them (generated from 0.18). */
export type AtlasTextKey = typeof ATLAS_TEXT_KEYS[number] | typeof ATLAS_FOG_TEXT_KEYS[number];
