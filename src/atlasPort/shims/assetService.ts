// Stand-in for Atlas's services/AssetService.ts @ 0.15.0 (AGPL-3.0) in the copies. Tabletop never builds Atlas's asset
// service: `getInstance` hands over Atlas's running one (through a map view, src/atlasBridge.ts). Without it, the copies
// get an empty one that knows no collection, so they show nothing instead of failing. It answers what the copies call
// on it as they mount (`initialize`, `getCollections`, `getDefaultCollectionId`): a board is often made before any Atlas
// view has loaded (Atlas's tab deferred after a restart).
import type { App } from 'obsidian';
import { AtlasBridge, type AtlasAssetService } from '../../atlasBridge';

const NONE: AtlasAssetService = {
  initialize: async () => {},
  getCollections: async () => [],
  getDefaultCollectionId: () => 'default',
  getCollectionForMap: () => null,
  getCollectionSettings: () => ({}),
  updateCollectionSettings: async () => {},
};

/** The service last handed over, for Atlas's static helpers that have no app at hand. */
let last: AtlasAssetService | null = null;

export type AssetService = AtlasAssetService;

export const AssetService = {
  getInstance(app?: App): AtlasAssetService {
    const running = app ? new AtlasBridge(app).assetService() : null;
    if (running) last = running;
    return running ?? NONE;
  },
  /** The default collection of the loaded index (Atlas's own answer while its service is reachable). */
  defaultCollectionId(): string {
    const id = typeof last?.getDefaultCollectionId === 'function' ? (last.getDefaultCollectionId as () => unknown)() : null;
    return typeof id === 'string' ? id : 'default';
  },
  newAssetId(type: string): string {
    return `${type}-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
  },
};

// Atlas's folders (`services/assetPaths.ts`), which Atlas's AssetService hands on to the collection export and import.
export { ATLAS_VTT_DIR, COLLECTIONS_DIR, GLOBAL_ASSETS_DIR } from '../app/services/assetPaths';
