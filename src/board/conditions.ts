/**
 * A map's rules from its collection, as Atlas keeps them in `atlas-vtt/.atlas-data/assets-metadata.json`: the
 * conditions a token may carry (name, colour, whether it takes a number), the resources its tokens track, how it
 * measures, and how it runs a fight. A map belongs to the collection whose folder (`atlas-vtt/collections/<id>/`)
 * holds it. Pure.
 */
import { collectionInitiativeRules, type InitiativeRules } from './initiative';
import type { UserPresetRules } from './userPresets';
import { mapDefinitions, type ResourceDefinition } from './resources';
import { NO_MOVEMENT_RULES, parseMovementRules, type MovementRules } from '../../packages/atlas-shared/src/index';

export interface ConditionDefinition {
  name: string;
  color: string;
  /** Carries a number on each token (Exhaustion 2). */
  valued: boolean;
  /** Its badge's glyph (an icon of Atlas's set); without one, its initial. */
  icon?: string;
}

export interface CollectionRules {
  conditions: Map<string, ConditionDefinition>;
  /** The resources its tokens track, as Atlas defines them for the map (`resources.ts`). */
  definitions: ResourceDefinition[];
  /** The collection's measuring rules (`settings.gridDefaults`), as Atlas stores them; null when none. */
  gridDefaults: unknown;
  /** How it runs a fight in the initiative tracker (`initiative.ts`). */
  initiative: InitiativeRules;
  /**
   * Its movement rules as it stores them (Atlas 0.15, read with Atlas's `parseMovementRules`): what a drag reads against
   * where Atlas's own drag ruler cannot say (no Atlas view holds the map). None: a drag reads as a plain distance.
   */
  movement: MovementRules;
}

export const ASSETS_METADATA_PATH = 'atlas-vtt/.atlas-data/assets-metadata.json';
const COLLECTIONS_FOLDER = 'atlas-vtt/collections/';

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The collection a map belongs to, or null when it is not in one. */
export function collectionOf(mapPath: string): string | null {
  if (!mapPath.startsWith(COLLECTIONS_FOLDER)) return null;
  const id = mapPath.slice(COLLECTIONS_FOLDER.length).split('/')[0];
  return id ? id : null;
}

/** The rules of a map Atlas knows nothing about: no conditions, and the resources Atlas gives such a map. */
export function emptyRules(inCollection = false): CollectionRules {
  return { conditions: new Map(), definitions: mapDefinitions(null, inCollection), gridDefaults: null, initiative: collectionInitiativeRules(null), movement: NO_MOVEMENT_RULES };
}

/**
 * Reads a collection's rules from Atlas's asset index; `collection` is null for a map outside every collection. `presets`
 * are the user's game system presets, whose initiative rules a collection set from one follows.
 */
export function readCollectionRules(metadata: unknown, collection: string | null, presets: readonly UserPresetRules[] = []): CollectionRules {
  const rules = emptyRules(collection !== null);
  if (collection === null) return rules;
  const settings = isObj(metadata) && isObj(metadata.collections) && isObj(metadata.collections[collection]) ? metadata.collections[collection].settings : null;
  if (!isObj(settings)) return rules;
  rules.definitions = mapDefinitions(settings, true);
  rules.gridDefaults = isObj(settings.gridDefaults) ? settings.gridDefaults : null;
  rules.initiative = collectionInitiativeRules(settings, presets);
  rules.movement = parseMovementRules(settings.movement) ?? NO_MOVEMENT_RULES;
  if (Array.isArray(settings.conditions)) {
    for (const entry of settings.conditions) {
      if (!isObj(entry) || typeof entry.id !== 'string' || typeof entry.name !== 'string') continue;
      rules.conditions.set(entry.id, {
        name: entry.name, color: typeof entry.color === 'string' ? entry.color : '#888888', valued: entry.valued === true,
        ...(typeof entry.icon === 'string' && entry.icon ? { icon: entry.icon } : {}),
      });
    }
  }
  return rules;
}

/** A condition's name as Atlas shows it: a valued one with its number (1 when unset). */
export function conditionLabel(definition: ConditionDefinition, value: number | undefined): string {
  return definition.valued ? `${definition.name} ${value ?? 1}` : definition.name;
}
