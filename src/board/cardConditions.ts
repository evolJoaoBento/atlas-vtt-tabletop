/**
 * What a combatant's card shows of its conditions, read with Atlas's own rules (`combatantConditions.ts`, copied): the badges the
 * card draws (`cardConditions`: where no token on the map shows them, or while players see the TV at true scale), and every
 * condition it is under, named in the tooltip its hover opens (`entryConditions`). A valued condition carries its number
 * ("Frightened 2"), which its badge shows in a pip. Pure.
 */
import { cardConditions, entryConditions } from '../atlasPort/app/initiative/combatantConditions';
import type { ActiveCondition } from '../atlasPort/app/utils/activeConditions';
import type { ConditionDefinition } from './conditions';
import type { InitiativeEntry } from './initiative';
import type { BoardToken } from './mapModel';

export type { ActiveCondition };

/** The map's conditions as Atlas's readers take them: a list with each one's id. */
function definitionList(definitions: ReadonlyMap<string, ConditionDefinition>): unknown[] {
  return [...definitions].map(([id, definition]) => ({ id, name: definition.name, color: definition.color, valued: definition.valued, icon: definition.icon }));
}

export interface CardConditions {
  /** The badges its card draws, in the order it gained them (the card shows the first few and counts the rest). */
  shown: ActiveCondition[];
  /** Every condition it is under: the tooltip's rows. */
  all: ActiveCondition[];
}

export function cardConditionsOf(entry: InitiativeEntry, token: BoardToken | undefined, definitions: ReadonlyMap<string, ConditionDefinition> | undefined, trueScale: boolean): CardConditions {
  if (!definitions || definitions.size === 0) return { shown: [], all: [] };
  const list = definitionList(definitions);
  // Atlas's readers take a token entity and an entry; the board's token and entry carry the fields they read
  const asToken = token as never;
  const asEntry = entry as never;
  const asList = list as never;
  return { shown: cardConditions(asEntry, asToken, asList, trueScale), all: entryConditions(asEntry, asToken, asList) };
}
