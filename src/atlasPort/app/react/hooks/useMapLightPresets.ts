// Atlas source: src/app/react/hooks/useMapLightPresets.ts @ 0.23.0 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
import { GENERIC_LIGHT_PRESETS } from '../../gameSystems/lightPresets/generic';
import { lightPresetsOnMap } from '../../lighting/lightPresetChoice';
import { mapLightPresets } from '../../services/mapCollectionRules';
import type { LightPresetDefinition } from '../../../shims/atlasTypes';
import { useAtlasUI } from '../../../shims/atlasUI';
import { useAtlasStore } from '../../../shims/viewStore';

/** A 5-foot grid, for a toolbar that has no Obsidian app to ask about its map. */
const FALLBACK_UNIT = { unitType: 'feet', ruleDistance: 5 } as const;

/** The light presets offered on the view's map, in what the map measures in (`mapLightPresets`). */
export function useMapLightPresets(): readonly LightPresetDefinition[] {
  const { app } = useAtlasUI();
  const mapPath = useAtlasStore((state) => state.mapPath);
  const grid = useAtlasStore((state) => state.grid);
  return app ? mapLightPresets(app, { mapPath, grid }) : lightPresetsOnMap(GENERIC_LIGHT_PRESETS, FALLBACK_UNIT, Infinity);
}
