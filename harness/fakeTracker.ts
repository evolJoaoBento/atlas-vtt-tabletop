/**
 * The harness's stand-in for Atlas's initiative tracker: its store actions (`initiativeSlice`, `turns.ts`) as the
 * harness's Atlas runs them on its map, so the board's tracker can be played without Atlas. Tabletop itself changes
 * the tracker only through Atlas's store (`tokenWriter.ts`); nothing here is used by the plugin. As in Atlas 0.21 the turn
 * is the entry that carries `isActive` (none by sides), and `currentIndex` is never written.
 */
import { otherSide, ownModifier, readInitiative, rollInitiativeDice, statblockModifier, type InitiativeAction, type InitiativeEntry, type InitiativeState } from '../src/board/initiative';

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const renumber = (entries: InitiativeEntry[]): void => entries.forEach((entry, index) => { entry.order = index; });

/** What breaks a tie (Atlas 0.9's `tieBreakModifier`): Act Now's place, else the GM's modifier, else the last roll's. */
function tieBreakOf(entry: InitiativeEntry): number {
  const tie = entry.tieBreak;
  const rolled = entry.rolledModifier;
  return (typeof tie === 'number' ? tie : undefined) ?? ownModifier(entry) ?? (typeof rolled === 'number' ? rolled : 0);
}

/** The higher total first, of equal totals the higher tie-break, else the order they had (the sort is stable). */
const byInitiative = (state: InitiativeState): void => {
  state.entries.sort((a, b) => b.initiative - a.initiative || tieBreakOf(b) - tieBreakOf(a));
  renumber(state.entries);
};

/** Whether a combatant takes its turn: not defeated, not sitting the round out, not delayed (Atlas 0.9's `actsInTurn`). */
const actsInTurn = (entry: InitiativeEntry, defeated: ReadonlySet<string>): boolean => !defeated.has(entry.id) && !entry.sitsOut && !entry.delayed;
const canStillAct = (entry: InitiativeEntry, defeated: ReadonlySet<string>): boolean => !defeated.has(entry.id) && !entry.delayed;

function clearSittingOut(state: InitiativeState): void {
  for (const entry of state.entries) delete entry.sitsOut;
}

/** A new round: its number, and the marks of the round left cleared (kept by round, so stepping back restores them). */
function beginRound(state: InitiativeState): void {
  state.round++;
  const cleared = state.entries.filter((entry) => entry.sitsOut).map((entry) => entry.id);
  clearSittingOut(state);
  if (cleared.length > 0) state.satOut = { ...(isObj(state.satOut) ? state.satOut : {}), [state.round]: cleared };
}

/** Back into the round before: the marks its end cleared come back. */
function backToRoundBefore(state: InitiativeState): void {
  const kept = isObj(state.satOut) ? state.satOut : {};
  const marks = kept[String(state.round)];
  clearSittingOut(state);
  if (Array.isArray(marks)) for (const entry of state.entries) if (marks.includes(entry.id)) entry.sitsOut = true;
  const rest = { ...kept };
  delete rest[String(state.round)];
  if (Object.keys(rest).length > 0) state.satOut = rest;
  else delete state.satOut;
  state.round--;
}

function giveTurn(state: InitiativeState, index: number): void {
  state.entries.forEach((entry, at) => { entry.isActive = at === index; });
}

function turnIndex(state: InitiativeState): number {
  return state.entries.findIndex((entry) => entry.isActive);
}

/** The next combatant that acts takes the turn; past the last one a round begins. Nothing moves while nobody can act. */
function nextTurn(state: InitiativeState, defeated: ReadonlySet<string>, from = turnIndex(state)): void {
  const { entries } = state;
  if (!entries.some((entry) => canStillAct(entry, defeated))) return;
  let index = from;
  for (let step = 0; step < 2 * entries.length; step++) {
    index++;
    if (index >= entries.length) {
      index = 0;
      beginRound(state);
    }
    if (actsInTurn(entries[index], defeated)) return giveTurn(state, index);
  }
}

/** The combatant before that acts takes the turn back; before the first, the round before (not before round 1). */
function previousTurn(state: InitiativeState, defeated: ReadonlySet<string>): void {
  const { entries } = state;
  if (!entries.some((entry) => canStillAct(entry, defeated))) return;
  let index = turnIndex(state);
  for (let step = 0; step < 2 * entries.length; step++) {
    index--;
    if (index < 0) {
      index = entries.length - 1;
      if (state.round > 1) backToRoundBefore(state);
    }
    if (actsInTurn(entries[index], defeated)) return giveTurn(state, index);
  }
}

/** What a fight leaves on the tracker that the next one must not read (Atlas 0.9's cards, round marks, delays). */
function clearFight(state: InitiativeState): void {
  delete state.sides;
  delete state.cards;
  delete state.satOut;
  for (const entry of state.entries) {
    entry.isActive = false;
    delete entry.sitsOut;
    delete entry.card;
    delete entry.delayed;
  }
}

/**
 * The tracker after `action`, as Atlas's store makes it; `random` rolls the dice. The state given is left as it is.
 * A fight only Atlas runs (`fileCannotRun`) is not changed here.
 */
export function applyInitiative(given: InitiativeState, action: InitiativeAction, random: () => number = Math.random): InitiativeState {
  const state = structuredClone(given);
  const { entries } = state;
  const find = (id: string): number => entries.findIndex((entry) => entry.id === id);
  const defeated = new Set('defeated' in action ? action.defeated ?? [] : []);
  switch (action.type) {
    case 'roll': {
      const rolled = entries.filter((entry) => action.entryId === undefined || entry.id === action.entryId);
      for (const entry of rolled) {
        const modifier = ownModifier(entry) ?? action.statblockModifiers[entry.id] ?? 0;
        entry.initiative = rollInitiativeDice(action.roll, random) + modifier;
        // Atlas 0.9: the roll fills the empty slot, and its modifier breaks ties.
        entry.rolledModifier = modifier;
        delete entry.awaitingInitiative;
        delete entry.tieBreak;
      }
      // Atlas re-sorts after rolling everyone, not after one.
      if (action.entryId === undefined && state.config.autoSort) byInitiative(state);
      break;
    }
    case 'next': {
      if (state.sides) {
        if (state.sides.active === state.sides.first) state.sides.active = otherSide(state.sides.first);
        else { state.sides.active = state.sides.first; beginRound(state); }
        break;
      }
      nextTurn(state, defeated);
      break;
    }
    case 'previous': {
      if (state.sides) {
        if (state.sides.active !== state.sides.first) state.sides.active = state.sides.first;
        else if (state.round > 1) { state.sides.active = otherSide(state.sides.first); backToRoundBefore(state); }
        break;
      }
      previousTurn(state, defeated);
      break;
    }
    case 'reorder': {
      const { from, to } = action;
      if (from < 0 || from >= entries.length || to < 0 || to >= entries.length) break;
      const [moved] = entries.splice(from, 1);
      entries.splice(to, 0, moved);
      renumber(entries);
      break;
    }
    // Atlas 0.19: the sides' order as dragged, kept on the tracker.
    case 'sideOrder': {
      state.sideOrder = [...action.order];
      break;
    }
    case 'front': {
      const index = find(action.id);
      if (index <= 0) break;
      const [moved] = entries.splice(index, 1);
      entries.unshift(moved);
      renumber(entries);
      break;
    }
    case 'back': {
      const index = find(action.id);
      if (index < 0 || index >= entries.length - 1) break;
      const [moved] = entries.splice(index, 1);
      entries.push(moved);
      renumber(entries);
      break;
    }
    case 'start': {
      clearFight(state);
      state.isActive = true;
      state.round = 1;
      // By sides the turn belongs to a side, never to one combatant.
      if (action.rules.mode === 'sides') {
        state.sides = { first: action.rules.firstSide, active: action.rules.firstSide };
        break;
      }
      // The first combatant that acts takes the turn; the first of all where none does.
      if (entries.length > 0) giveTurn(state, Math.max(entries.findIndex((entry) => actsInTurn(entry, defeated)), 0));
      break;
    }
    case 'end': {
      clearFight(state);
      state.isActive = false;
      state.round = 0;
      break;
    }
    case 'sitsOut': {
      const entry = entries[find(action.id)];
      if (!entry) break;
      if (action.sitsOut) entry.sitsOut = true;
      else delete entry.sitsOut;
      break;
    }
    case 'reset': {
      clearFight(state);
      state.entries = [];
      state.isActive = false;
      state.round = 0;
      break;
    }
    // Atlas's addToInitiative: a combatant with no token joins at the end of the order.
    case 'add': {
      const order = entries.reduce((most, entry) => Math.max(most, entry.order), -1) + 1;
      entries.push({ initiative: 0, initiativeModifier: 0, imagePath: '', isNPC: false, ...action.entry, id: 'e' + (entries.length + 1) + '-' + order, order, isActive: false } as InitiativeEntry);
      break;
    }
    // Atlas 0.18's Reset initiative: the fight ends and every number is emptied, everyone stays.
    case 'resetNumbers': {
      clearFight(state);
      state.isActive = false;
      state.round = 0;
      for (const entry of state.entries) { entry.initiative = 0; entry.awaitingInitiative = true; entry.isActive = false; }
      break;
    }
    case 'edit': {
      const entry = entries[find(action.id)];
      if (!entry) break;
      const changed = action.changes.initiative !== undefined && action.changes.initiative !== entry.initiative;
      const modifierChanged = action.changes.initiativeModifier !== undefined && action.changes.initiativeModifier !== entry.initiativeModifier;
      Object.assign(entry, action.changes);
      // `undefined` clears a field, as Atlas's store drops it when saving.
      for (const [key, value] of Object.entries(action.changes)) if (value === undefined) delete entry[key];
      // Atlas 0.9: a number of its own fills the empty slot; a new number or modifier ends Act Now's tie-break.
      if (action.changes.initiative !== undefined) delete entry.awaitingInitiative;
      if (changed || modifierChanged) delete entry.tieBreak;
      if (changed && state.config.autoSort) byInitiative(state);
      break;
    }
    case 'remove': {
      const index = find(action.id);
      if (index === -1) break;
      const hadTurn = entries[index].isActive;
      entries.splice(index, 1);
      renumber(entries);
      if (!hadTurn || entries.length === 0) break;
      // In a running fight in turn order the turn passes on as if it had ended; otherwise, and while nobody can act, the
      // one now there takes it, so a fight keeps one (Atlas 0.21).
      if (state.isActive && !state.sides && entries.some((entry) => canStillAct(entry, defeated))) {
        nextTurn(state, defeated, index - 1);
        break;
      }
      giveTurn(state, Math.min(index, entries.length - 1));
      break;
    }
    // Atlas 0.21: the combatant waits outside the order; had it the turn, the turn passes on as Next turn would.
    case 'delay': {
      const entry = entries[find(action.id)];
      if (!entry || entry.delayed) break;
      entry.delayed = true;
      if (entry.isActive) nextTurn(state, defeated);
      break;
    }
    // The delayed combatant takes its place right before the one with the turn, and the turn; by cards its number stays.
    case 'actNow': {
      const from = find(action.id);
      const entry = entries[from];
      if (!entry?.delayed) break;
      delete entry.delayed;
      if (state.sides) break;
      const current = entries.find((other) => other.isActive && !other.delayed && other !== entry);
      if (current) {
        entries.splice(from, 1);
        entries.splice(entries.indexOf(current), 0, entry);
        if (!state.cards) { entry.initiative = current.initiative; entry.tieBreak = tieBreakOf(current); }
        renumber(entries);
      }
      giveTurn(state, entries.indexOf(entry));
      break;
    }
    case 'swapCard': {
      const a = entries[find(action.id)];
      const b = entries[find(action.withId)];
      if (!a || !b) break;
      [a.card, b.card] = [b.card, a.card];
      break;
    }
    case 'condition': {
      // A combatant with a token holds its conditions on the token (the host's); one without keeps them on its entry.
      const entry = entries[find(action.id)];
      if (!entry || entry.tokenId !== undefined) break;
      const held = Array.isArray(entry.conditions) ? (entry.conditions as string[]).filter((id) => id !== action.conditionId) : [];
      entry.conditions = action.on ? [...held, action.conditionId] : held;
      break;
    }
    case 'hiddenFromPlayers': {
      const entry = entries[find(action.id)];
      if (!entry) break;
      if (action.hidden) entry.hiddenFromPlayers = true;
      else delete entry.hiddenFromPlayers;
      break;
    }
  }
  return state;
}
