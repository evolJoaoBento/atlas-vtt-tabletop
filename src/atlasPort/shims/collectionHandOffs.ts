// Stand-ins for what Atlas 0.21's collection screens (copied whole: the collection settings with the Dice Lab, new collection,
// export and import) reach that is Atlas's alone, and the Atlas records those screens read (and the look of Atlas's dice, which the copied dice renderer draws them in), opened for the board's copies as
// Atlas's plugin opens its own (Atlas's main.ts).
//
// - The Statblocks tab (offered only with Atlas's statblock editor switched on) is Atlas's editor: it says so.
// - Sharing a collection to the Armarium (`createShareSession`) is Atlas's: the Armarium opens in Atlas's asset manager.
import { createElement, type ReactElement } from 'react';
import type { App } from 'obsidian';
import { SystemPresetFiles } from '../app/services/systemPresets/SystemPresetFiles';
import { DiceSetFiles } from '../app/services/diceSets/DiceSetFiles';
import { CampaignFiles } from '../app/campaigns/CampaignFiles';
import { PlayedRules } from '../app/campaigns/playedRules';
import { TemplateLibrary } from '../app/statblocks/library/TemplateLibrary';
import { CreatureIndex } from '../app/creatures/CreatureIndex';
import { SoundLibrary } from '../app/soundLibrary/SoundLibrary';
import { SoundRecordStore } from '../app/soundLibrary/SoundRecordStore';
import { applyDiceLook } from '../app/dice3d/diceLookRuntime';
import type { DiceLook } from '../app/dice3d/diceLook';
import { releaseStagePools } from '../app/dice3d/stagePool';
import { withSettingsCompat } from '../settingsCompat';

/* eslint-disable @typescript-eslint/no-explicit-any */

export function StatblocksTab(_props: Record<string, unknown>): ReactElement {
  return createElement('p', { className: 'atlas-setting-hint' }, "Statblock templates are edited in Atlas's own collection settings.");
}

function openArmarium(app: App): void {
  const manager = (app as any)?.plugins?.plugins?.['atlas-vtt']?.globalAssetManager;
  if (typeof manager?.openArmarium === 'function') manager.openArmarium();
}

/** Sharing to the Armarium is Atlas's: its Armarium opens, and the board's export says it is not ready here. */
export function createShareSession(app: App, ..._rest: unknown[]): null {
  openArmarium(app);
  return null;
}

export async function leaveShare(session: { abandon?: () => Promise<unknown> }): Promise<void> {
  await session.abandon?.();
}

/**
 * Whether the running Atlas is 0.21 or later, whose services the copied collection screens (0.21's) save through. An
 * older Atlas lacks some of them and keeps settings of its own shape: its own screens stay where they are made.
 */
export function atlasHasCollectionScreens(): boolean {
  const version = (globalThis as any).app?.plugins?.plugins?.['atlas-vtt']?.manifest?.version;
  if (typeof version !== 'string') return false;
  const [major = 0, minor = 0] = version.split(/[.-]/).map(Number);
  return major > 0 || minor >= 21;
}

let opened: App | null = null;
let unfollowLook: (() => void) | null = null;

interface AtlasDiceSettings {
  getDiceLook?: () => DiceLook;
  onChange?: (listener: () => void) => (() => void) | void;
}

/**
 * Paints the board's copy of Atlas's dice renderer (the Dice Lab's and the Dice page's pictures of dice) with the look in
 * Atlas's settings, as Atlas's `registerDiceLookSync` paints its own: at once, when the setting changes, and when Obsidian's
 * CSS changes (accent dice take the accent colour).
 */
function followDiceLook(app: App): (() => void) | null {
  const raw = (app as any)?.plugins?.plugins?.['atlas-vtt']?.settingsService as AtlasDiceSettings | undefined;
  const settings = raw && typeof raw === 'object' ? withSettingsCompat(raw) : undefined;
  if (typeof settings?.getDiceLook !== 'function') return null;
  let applied = '';
  const apply = (force: boolean): void => {
    let look: DiceLook;
    try { look = settings.getDiceLook!(); } catch { return; }
    const key = `${look.colour}:${look.font}`;
    if (!force && key === applied) return;
    applied = key;
    void applyDiceLook(look).catch((error: unknown) => console.error('Tabletop: painting the dice failed:', error));
  };
  apply(true);
  const offSettings = typeof settings.onChange === 'function' ? settings.onChange(() => apply(false)) : undefined;
  const cssRef = app.workspace?.on?.('css-change', () => apply(true));
  return () => {
    if (typeof offSettings === 'function') offSettings();
    if (cssRef) app.workspace.offref(cssRef);
  };
}

/**
 * Opens the Atlas records the copies read for `app` (the vault's game system presets, dice sets and campaigns, and the
 * rules a played campaign sets), as Atlas's plugin opens its own: once, the first time the board's asset manager opens.
 * Each follows its folder of the vault, so what Atlas saves shows here and what is saved here shows in Atlas.
 */
export function openAtlasRecords(app: App): void {
  if (opened === app) return;
  opened = app;
  void SystemPresetFiles.open(app).load().catch((error: unknown) => console.error('Tabletop: reading the game system presets failed:', error));
  const campaigns = CampaignFiles.open(app);
  PlayedRules.open(app, campaigns);
  void campaigns.load().catch((error: unknown) => console.error('Tabletop: reading the campaigns failed:', error));
  void DiceSetFiles.open(app).load().catch((error: unknown) => console.error('Tabletop: reading the dice sets failed:', error));
  followAtlasDiceLook(app);
}

/**
 * Keeps the copied dice renderer painted with Atlas's dice look from now on (Tabletop's load, and the asset manager's first
 * opening in case Atlas was not there yet); once per app.
 */
export function followAtlasDiceLook(app: App): void {
  if (unfollowLook) return;
  const stop = followDiceLook(app);
  if (stop) unfollowLook = stop;
}

/** Lets go of every Atlas record the copies opened (Tabletop unloads). */
export function releaseAtlasRecords(app: App): void {
  SystemPresetFiles.release(app);
  PlayedRules.release(app);
  CampaignFiles.release(app);
  DiceSetFiles.release(app);
  TemplateLibrary.release(app);
  CreatureIndex.release(app);
  SoundRecordStore.release(app);
  SoundLibrary.release(app);
  // The WebGL contexts the copied dice renderer drew its pictures with (Atlas's `registerDiceStageRelease`).
  releaseStagePools();
  if (opened === app) opened = null;
  unfollowLook?.();
  unfollowLook = null;
}
