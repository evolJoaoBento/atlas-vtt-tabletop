// Stand-ins for the asset manager's authoring windows and actions that are Atlas's (Atlas 0.15.0, AGPL-3.0): the token
// creator, encounter builder, new scene, statblock link, new collection, collection export/import, Universal VTT import,
// player characters, deleting token assets (Atlas checks the maps that use them first), and the starter tokens offer. None needs the board, so the
// board opens Atlas's own asset manager on the tab instead of carrying a second copy of them.
import { createElement, useEffect, useState, type ReactNode } from 'react';
import { CreateCollectionModal as AtlasCreateCollectionModal } from '../app/packages/components/asset-manager/CreateCollectionModal';
import { CollectionTransferLayer as AtlasCollectionTransferLayer } from '../app/packages/components/asset-manager/collection-transfer/CollectionTransferLayer';
import { atlasHasCollectionScreens } from './collectionHandOffs';
import { Notice, type App } from 'obsidian';
import { AtlasBridge, type AssetTab } from '../../atlasBridge';

/** The app the asset manager on the board was opened with (set by src/assets/AssetWindow.tsx). */
let boardApp: App | null = null;
export function setHandOffApp(app: App | null): void { boardApp = app; }

function handOff(what: string, tab?: AssetTab): void {
  const opened = boardApp ? new AtlasBridge(boardApp).openGlobalAssetManager(tab) : false;
  new Notice(opened ? `Tabletop: ${what} in Atlas's asset manager.` : `Tabletop: ${what} needs Atlas.`);
}

/** A dialog that, when it opens, hands over to Atlas and closes. */
function HandOff({ open, onClose, what, tab }: { open: boolean; onClose?: () => void; what: string; tab?: AssetTab }): null {
  useEffect(() => {
    if (!open) return;
    handOff(what, tab);
    onClose?.();
  }, [open, onClose, what, tab]);
  return null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Props = Record<string, any>;

export function TokenCreator(props: Props): null {
  return HandOff({ open: props.isOpen === true, onClose: props.onClose, what: props.mode === 'map' ? 'Make maps' : 'Make tokens', tab: props.mode === 'map' ? 'maps' : 'tokens' });
}
export function EncounterBuilder(props: Props): null {
  return HandOff({ open: true, onClose: props.onClose, what: 'Build encounters', tab: 'encounters' });
}
/** A new collection (Atlas 0.21's `CreateCollectionModal`, copied) on an Atlas 0.21 or later; an older one makes it in Atlas. */
export function CreateCollectionModal(props: Props): ReactNode {
  return atlasHasCollectionScreens()
    ? createElement(AtlasCreateCollectionModal as never, props as never)
    : HandOff({ open: true, onClose: props.onClose, what: 'Make collections' });
}
/** Export and import of collections (Atlas 0.21's `CollectionTransferLayer`, copied) on an Atlas 0.21 or later. */
export function CollectionTransferLayer(props: Props): ReactNode {
  return atlasHasCollectionScreens()
    ? createElement(AtlasCollectionTransferLayer as never, props as never)
    : HandOff({ open: props.transfer != null, onClose: props.closeTransfer, what: 'Export and import collections' });
}
/** CreateSceneModal and StatblockLinkModal (both default exports in Atlas). */
export default function DialogHandOff(props: Props): null {
  return HandOff({ open: props.isOpen !== false, onClose: props.onClose, what: props.asset ? 'Link statblocks' : 'Make scenes', tab: props.asset ? undefined : 'scenes' });
}

export const TokenStatblockLinkService = {
  getInstance: (_app: App) => ({
    linkTokenToStatblock: async (): Promise<void> => { handOff('Link statblocks'); },
  }),
};

export async function findTokenDeleteImpact(..._args: unknown[]): Promise<never> {
  handOff('Delete token assets', 'tokens');
  throw new Error('Token assets are deleted in Atlas, which first checks the maps that use them.');
}
export function describeTokenDeleteImpact(..._args: unknown[]): string[] { return []; }
export async function applyTokenDeleteImpact(..._args: unknown[]): Promise<void> {}

export async function createScenesFromMaps(..._args: unknown[]): Promise<[]> {
  handOff('Make scenes from maps', 'maps');
  return [];
}

export async function setPlayerCharacters(..._args: unknown[]): Promise<void> { handOff('Mark player characters', 'party'); }
export function playerCharacterEntry(isOn: boolean, onToggle: (on: boolean) => void): { id: string; label: string; checked: boolean; onClick: () => void } {
  return { id: 'player-character', label: 'Player character', checked: isOn, onClick: () => onToggle(!isOn) };
}

export function transferTargets(..._args: unknown[]): [] { return []; }
/** The collection picker's order, as Atlas sorts it (by name, numbers in order). */
export function collectionsByName<T extends { name: string }>(collections: readonly T[]): T[] {
  return [...collections].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}
export async function transferToCollection(..._args: unknown[]): Promise<void> { handOff('Move assets between collections'); }

export function useCollectionTransfer(_deps: unknown): {
  transfer: null; handleExportCollection: () => Promise<void>; handleImportCollection: () => void;
  confirmExport: () => Promise<null>; confirmImport: () => Promise<void>; closeTransfer: () => void;
} {
  return {
    transfer: null,
    handleExportCollection: async () => { handOff('Export collections'); },
    handleImportCollection: () => { handOff('Import collections'); },
    confirmExport: async () => null,
    confirmImport: async () => {},
    closeTransfer: () => {},
  };
}

export type ImportMaps = (files: readonly File[], collectionId: string, stay?: () => boolean) => Promise<void>;
export function mapFilesAmong(_files: readonly File[]): File[] { return []; }
export function mayCarryMapFile(_transfer: unknown): boolean { return false; }
export function useUvttImport(_options: unknown): ImportMaps {
  return async () => { handOff('Import Universal VTT maps', 'maps'); };
}

/**
 * Atlas 0.15's starter tokens offer (packages/components/asset-manager/components/BestiaryTokensOffer.tsx) downloads a
 * token pack and its statblocks into the vault: Atlas's asset manager offers it. On the board the empty Tokens tab shows
 * its own way in (`fallback`, as Atlas does once the pack is in), and the sidebar shows no offer.
 */
export function BestiaryTokensOffer({ variant, fallback = null }: { variant: 'empty' | 'sidebar'; fallback?: ReactNode; [prop: string]: unknown }): ReactNode {
  return variant === 'empty' ? fallback : null;
}
/** The sidebar offer's dismissal (packages/components/asset-manager/hooks/useStarterOfferDismissal.ts): never shown. */
export function useStarterOfferDismissal(..._args: unknown[]): { dismissed: boolean; dismiss: undefined } {
  return { dismissed: true, dismiss: undefined };
}

// Atlas 0.21's Armarium (its store of shared collections, music and items) and sharing to it are Atlas's: the board's asset
// manager opens them in Atlas's own.
function openArmarium(page?: string): boolean {
  const manager = (boardApp as any)?.plugins?.plugins?.['atlas-vtt']?.globalAssetManager;
  if (typeof manager?.openArmarium !== 'function') return false;
  manager.openArmarium(page);
  return true;
}

/** The Armarium's pane: shown, it opens the Armarium in Atlas's asset manager (`openArmarium`). */
export function ArmariumPane({ shown = true, url }: Props): null {
  useEffect(() => {
    if (!shown) return;
    if (!openArmarium(typeof url === 'string' ? url : undefined)) new Notice('Tabletop: the Armarium needs Atlas.');
  }, [shown, url]);
  return null;
}
export function pickMusicToShare(..._args: unknown[]): void { if (!openArmarium()) handOff('Share music in the Armarium'); }
export function pickItemToShare(..._args: unknown[]): void { if (!openArmarium()) handOff('Share in the Armarium'); }
export function openItemShare(..._args: unknown[]): void { if (!openArmarium()) handOff('Share in the Armarium'); }
export function openMusicShare(..._args: unknown[]): void { if (!openArmarium()) handOff('Share music in the Armarium'); }
export function shareMusicFiles(..._args: unknown[]): void { if (!openArmarium()) handOff('Share music in the Armarium'); }
export function itemShareEntries(..._args: unknown[]): never[] { return []; }

/**
 * Atlas 0.21's `useInstalledItemOpener`: where an item installed from the Armarium opens. A game system opens the collection
 * settings on their System tab and a dice set on their Dice tab (the Dice Lab); a statblock template and music are Atlas's.
 */
export function useInstalledItemOpener({ selectedCollection, setSettingsModalCollectionId }: Props): {
  openerFor: (item: { kind: string }) => (() => void) | null; openSound: () => void; settingsTab: string; resetSettingsTab: () => void;
} {
  const [settingsTab, setSettingsTab] = useState('system');
  const openSettings = (tab: string): void => { setSettingsTab(tab); setSettingsModalCollectionId(selectedCollection); };
  return {
    openerFor: (item) => {
      if (item.kind === 'system-preset') return selectedCollection ? () => openSettings('system') : null;
      if (item.kind === 'dice-set') return selectedCollection ? () => openSettings('dice') : null;
      return null;
    },
    openSound: () => handOff('Music'),
    settingsTab,
    resetSettingsTab: () => setSettingsTab('system'),
  };
}
