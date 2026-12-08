/**
 * Typing the combatants' numbers on their cards (Atlas 0.22's `useNumberEditing` and `InitiativeNumber`), the parts that
 * do not draw. A run of typing keeps the order the cards stood in when its first field opened; Tab and Shift+Tab go on to
 * the card after or before in that order until the run ends (Enter, Escape, leaving the field, or past either end): a
 * list that sorts itself anew after every number would otherwise bring a card back that was typed already.
 */
import { totalEdit } from '../atlasPort/app/initiative/initiativeEdit';

/** Where Tab and Shift+Tab move the editing to after a commit: the next card, the one before, or nowhere. */
export type NumberStep = -1 | 0 | 1;

/** The card a commit goes on to: the one `step` places on in `run` that is still `listed`, or none at the end of the run. */
export function nextInRun(run: readonly string[], listed: ReadonlySet<string>, from: string, step: NumberStep): string | undefined {
  // A combatant removed since the run began is passed over
  for (let index = run.indexOf(from) + step; step !== 0 && index >= 0 && index < run.length; index += step) {
    if (listed.has(run[index]!)) return run[index];
  }
  return undefined;
}

/** The change a typed number makes: the total where it reads as a whole number, else nothing (Atlas's `totalEdit`). */
export function typedNumber(text: string): { initiative: number } | null {
  const changes = totalEdit(text);
  return changes.initiative === undefined ? null : { initiative: changes.initiative };
}
