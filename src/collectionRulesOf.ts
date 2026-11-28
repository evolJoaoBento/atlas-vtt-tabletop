/**
 * The rules of the collection a map belongs to (its grid defaults, conditions, resources, initiative), as the board reads them:
 * from Atlas's running asset service while Atlas is there (it has the settings as they are now, and writes them to
 * disk a moment after a change, in a hidden folder Obsidian announces nothing of), else from Atlas's metadata file.
 */
import type { App } from 'obsidian';
import { AtlasBridge } from './atlasBridge';
import { ASSETS_METADATA_PATH, collectionOf, emptyRules, readCollectionRules, type CollectionRules } from './board/conditions';
import { readUserPresets } from './board/userPresets';

export async function collectionRulesOf(app: App, path: string): Promise<CollectionRules> {
  const collection = collectionOf(path);
  if (!collection) return emptyRules();
  // A collection set from a preset of the user's plays by its initiative rules (Atlas 0.21 reads them for the players too).
  const presets = await readUserPresets(app);
  try {
    const bridge = new AtlasBridge(app);
    const service = bridge.assetService();
    const id = bridge.collectionFor(path) ?? collection;
    const settings = service?.getCollectionSettings(id);
    if (settings && typeof settings === 'object') return readCollectionRules({ collections: { [collection]: { settings } } }, collection, presets);
  } catch {
    // Not readable just now: the file is.
  }
  try {
    return readCollectionRules(JSON.parse(await app.vault.adapter.read(ASSETS_METADATA_PATH)), collection, presets);
  } catch {
    return emptyRules(true);
  }
}
