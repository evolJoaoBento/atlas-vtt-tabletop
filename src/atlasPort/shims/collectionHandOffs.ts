// Stand-ins for what Atlas 0.21's collection screens (copied whole: the collection settings with the Dice Lab, new collection,
// export and import) reach that is Atlas's alone, and the Atlas records those screens read, opened for the board's copies as
// Atlas's plugin opens its own (Atlas's main.ts).
//
// - The Dice Lab's pictures of each die (`useDieImages`) are drawn by Atlas's 3D dice renderer: the Lab shows its dice by
//   their number of sides, as Atlas does while a picture is not drawn.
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

/* eslint-disable @typescript-eslint/no-explicit-any */

/** No die's picture: the Dice Lab draws each die by its sides (Atlas's own fallback while a picture is not drawn). */
export function useDieImages(_dice: readonly unknown[], _doc: Document | null): (die: unknown) => null {
  return () => null;
}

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
  if (opened === app) opened = null;
}
