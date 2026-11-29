// Stand-ins for Atlas's authoring windows the copies open (react/components/CollectionSettingsModal.tsx and
// statblocks/editor/openTemplateEditor.ts, AGPL-3.0). The statblock editors are Atlas's: the board says where to find them.
// The collection settings are Atlas 0.21's own, copied, on an Atlas 0.21 or later (`CollectionSettingsModal` below).
import { createElement, useEffect, type ReactNode } from 'react';
import { MenuIcon, type ContextMenuEntry } from '../app/react/components/context-menu/AtlasContextMenu';
import { CollectionSettingsModal as AtlasCollectionSettingsModal } from '../app/react/components/CollectionSettingsModal';
import { atlasHasCollectionScreens } from './collectionHandOffs';
import { Notice, type App } from 'obsidian';

/**
 * The collection settings (Atlas 0.21's `CollectionSettingsModal`, copied whole: every tab, the Dice Lab among them): Atlas's
 * own on an Atlas 0.21 or later, whose services they save through. An older Atlas keeps its own settings, which the board
 * points to instead.
 */
export function CollectionSettingsModal(props: { isOpen: boolean; onClose: () => void; [prop: string]: unknown }): ReactNode {
  const { isOpen, onClose } = props;
  const own = atlasHasCollectionScreens();
  useEffect(() => {
    if (!isOpen || own) return;
    new Notice("Tabletop: change the collection's settings in Atlas (its Dashboard).");
    onClose();
  }, [isOpen, onClose, own]);
  return own ? createElement(AtlasCollectionSettingsModal as never, props as never) : null;
}

export async function openTemplateEditor(_app: App, _options: { templateId: string; collectionId: string }): Promise<void> {
  new Notice("Tabletop: edit statblock templates in Atlas.");
}

/** Atlas's statblock editor (statblocks/editor/create/entryPoints.ts): its menu entry is left out on the board. */
export function createStatblockEntry(_app: App, _context: unknown): null {
  return null;
}

export function newStatblockOption(_app: App, _context: unknown): undefined {
  return undefined;
}

/**
 * A token's statblock note, as Atlas 0.15's `openStatblockNote` opens it, but always as a note the Obsidian way (Atlas's
 * statblock pane is Atlas's): `missing` when the note is gone, so the asset manager offers to link another.
 */
export function openStatblockNote(app: App, path: string, _context: unknown): 'note' | 'missing' {
  const file = app.vault.getFileByPath(path);
  if (!file) return 'missing';
  void app.workspace.openLinkText(file.path, '', true);
  return 'note';
}

/** Atlas's dungeon generator (its own view): run through Atlas's command. */
export async function showDungeonGenerator(app: App, _collectionId?: string): Promise<void> {
  const commands = (app as unknown as { commands?: { executeCommandById?(id: string): boolean } }).commands;
  if (commands?.executeCommandById?.('atlas-vtt:generate-dungeon') !== true) new Notice('Tabletop: the dungeon generator needs Atlas.');
}

/**
 * Atlas 0.21's dungeon made for a pin (`generateDungeonFor`): Atlas's generator stands in its own map view, which the
 * board is not, so the pin's picker on the board makes none (it says where to) and places no pin for it.
 */
export async function generateDungeonFor(_store: unknown, _options: { name: string; collectionId: string }): Promise<null> {
  new Notice("Tabletop: generate the dungeon from a pin on Atlas's map; the board's picker links notes and scenes.");
  return null;
}

/**
 * Atlas 0.15's pressable Counters pips (statblocks/render/shared/noteCounters.tsx): a press in a statblock preview writes
 * the note through Atlas's note writer. On the board the preview stays read only; the pips are pressed in Atlas.
 */
export function PressableCounters({ children }: { children: ReactNode; [prop: string]: unknown }): ReactNode {
  return children;
}

/**
 * Atlas 0.21's `alignedEntries` (statblocks/editor/interaction/surfaceActions.ts, whose statblock editor actions are Atlas's):
 * Atlas's menus draw an item's icon only as `leading`, and once any row of a menu has an icon every row gets a slot.
 */
export function alignedEntries(entries: readonly ContextMenuEntry[]): ContextMenuEntry[] {
  const slots = entries.some((entry) => entry.type === 'submenu' || (entry.type === 'item' && (Boolean(entry.icon) || entry.leading !== undefined)));
  return entries.map((entry): ContextMenuEntry => {
    if (entry.type === 'submenu') return Array.isArray(entry.children) ? { ...entry, children: alignedEntries(entry.children) } : entry;
    if (entry.type !== 'item' || !slots || entry.leading !== undefined) return entry;
    return { ...entry, leading: createElement(MenuIcon, { name: entry.icon ?? '' }) };
  });
}
