// Atlas source: src/app/levels/pinSceneLevel.ts @ 0.23.0 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
import type { NotePin } from '../../shims/atlasTypes';
import { hasLevels, resolveLevel, type SceneLevels } from './sceneLevels';

/**
 * The level of its linked scene a pin opens, given that scene's `levels`: the one it names, the
 * first where the scene no longer has it, and null where it names none or the scene has one level
 * (the scene then opens as it opens). The one place that reads `NotePin.sceneLevel`.
 */
export function pinSceneLevel(pin: Pick<NotePin, 'sceneLevel'>, levels: SceneLevels): string | null {
  if (pin.sceneLevel === undefined || !hasLevels(levels)) return null;
  return resolveLevel(levels, pin.sceneLevel);
}
