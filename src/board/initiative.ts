/**
 * Atlas's initiative tracker (0.8.0) as the 3D board runs it: the tracker's state as the map file keeps it, the
 * collection's initiative rules, the sides of a fight by sides, the edit popup's fields, the modifier a combatant adds
 * to its roll, and every change the tracker makes (Atlas's `initiativeSlice`, `turns.ts`), each returning the state
 * after it. The token writer sends a change to Atlas's store when Atlas holds the map, else applies it here to the
 * file. Pure, so it is tested without Obsidian.
 *
 * Atlas 0.9 runs fights Tabletop's file path does not (by cards, by named or rolled sides) and keeps more on each
 * combatant (a delayed turn, a tie-break, a dealt card). Its rules are kept whole, so Atlas gets them as stored when it
 * starts a fight; its fight state is kept as written, the fields a change makes stale are cleared, and a fight only
 * Atlas can run is refused in the file (`fileCannotRun`).
 */
import { activeSides, listedBySides as atlasListedBySides, sideOf as atlasSideOf } from '../../packages/atlas-shared/src/index';
import { inSideOrder } from '../atlasPort/app/gameSystems/initiativeSideRules';

export type InitiativeSide = 'players' | 'opponents';
/** Atlas 0.9 adds fights by cards. */
export type InitiativeMode = 'turn-order' | 'sides' | 'cards';
/** A side: one of the two built-in ones, or one the collection named (Atlas 0.9). */
export type SideId = string;

/** A statblock field that gives an initiative modifier; `abilityScore` reads it as a score (DEX 16 gives +3). */
export interface ModifierSource {
  field: string;
  abilityScore?: true;
}

export interface InitiativeRules {
  mode: InitiativeMode;
  /** Turn order: the dice each combatant rolls (`1d20`). */
  roll: string;
  /** Sides: the side that acts first in every round. */
  firstSide: InitiativeSide;
  modifier?: ModifierSource;
  modifierFallback?: ModifierSource;
  /** Atlas 0.9's sides in the order they act, named ones among them; unset, `firstSide` then the other. */
  sides?: Array<{ id: SideId; name?: string }>;
  /** Atlas 0.9: the dice each side rolls every round for the order. */
  sideRoll?: string;
  /** Anything else Atlas stores (a deck of cards…), kept to hand back to Atlas as it is. */
  [field: string]: unknown;
}

/** A combatant, as Atlas keeps it; fields Tabletop does not know are kept as they are. */
export interface InitiativeEntry {
  id: string;
  /** Absent on an Atlas 0.18 party member (`partyMemberId`) and on an "Add enemy" entry. */
  tokenId?: string | undefined;
  name: string;
  initiative: number;
  initiativeModifier: number;
  modifierByHand?: true | undefined;
  imagePath: string;
  statblockPath?: string | undefined;
  isActive: boolean;
  isNPC: boolean;
  order: number;
  sitsOut?: boolean;
  /** A combatant that held its turn back (Atlas 0.9's delay). */
  delayed?: boolean;
  [field: string]: unknown;
}

export interface InitiativeState {
  entries: InitiativeEntry[];
  currentIndex: number;
  round: number;
  isActive: boolean;
  config: { autoSort: boolean; [field: string]: unknown };
  /** A fight by sides: the side whose turn it is (a named one in Atlas 0.9), and Atlas 0.9's order and rolls. */
  sides?: { first: InitiativeSide; active: SideId; order?: Array<{ id: SideId; name?: string }>; roll?: string; [field: string]: unknown };
  [field: string]: unknown;
}

/** A change the tracker makes; `roll` carries each combatant's statblock modifier, read beforehand. */
export type InitiativeAction =
  | { type: 'roll'; entryId?: string; roll: string; statblockModifiers: Record<string, number> }
  /** `defeated`: the entry ids whose combatant is defeated; turns pass them by (Atlas 0.9). */
  | { type: 'next'; defeated?: readonly string[] }
  | { type: 'previous'; defeated?: readonly string[] }
  | { type: 'reorder'; from: number; to: number }
  /** Atlas 0.19's `setSideOrder`: the order the GM dragged the sides into before a fight (`sideOrder`). Atlas only. */
  | { type: 'sideOrder'; order: SideId[] }
  | { type: 'front'; id: string }
  | { type: 'back'; id: string }
  | { type: 'start'; rules: InitiativeRules; defeated?: readonly string[] }
  | { type: 'end' }
  | { type: 'sitsOut'; id: string; sitsOut: boolean }
  | { type: 'reset' }
  /** Atlas 0.18's "Reset initiative": ends the fight and empties every number, keeping everyone. Atlas only. */
  | { type: 'resetNumbers' }
  /** Atlas's `addToInitiative` for a combatant with no token: an enemy added by name (Add enemy) or a party member. */
  | { type: 'add'; entry: Record<string, unknown> }
  | { type: 'edit'; id: string; changes: Partial<Pick<InitiativeEntry, 'initiative' | 'initiativeModifier' | 'modifierByHand' | 'name' | 'imagePath'>> }
  | { type: 'remove'; id: string; defeated?: readonly string[] }
  /** Atlas 0.9's delayed turn (by cards too since Atlas 0.21): the combatant waits outside the order; had it the turn, the turn passes on. Atlas only. */
  | { type: 'delay'; id: string; defeated?: readonly string[] }
  /** A delayed combatant acts now, before the combatant whose turn it is. Atlas only. */
  | { type: 'actNow'; id: string }
  /** A fight by cards: the combatant's card swapped with the combatant `withId`'s. Atlas only. */
  | { type: 'swapCard'; id: string; withId: string }
  /** Atlas 0.18's Hide from players for one combatant of the list (`hiddenFromPlayers`), its token left as it is. */
  | { type: 'hiddenFromPlayers'; id: string; hidden: boolean }
  /** Atlas 0.21's card menu: gives the combatant a condition or takes it away (its token's, else its entry's). Atlas only. */
  | { type: 'condition'; id: string; conditionId: string; on: boolean };

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isSide = (value: unknown): value is InitiativeSide => value === 'players' || value === 'opponents';

// ── The rules ───────────────────────────────────────────────────────────────

/** A collection without a game system: a d20 each, highest first. */
export const DEFAULT_INITIATIVE_RULES: Readonly<InitiativeRules> = { mode: 'turn-order', roll: '1d20', firstSide: 'players' };

/** The initiative rules of Atlas's built-in game systems, which a collection set from one follows until edited. */
const PRESET_RULES: Record<string, InitiativeRules> = {
  'builtin:cairn': { mode: 'sides', roll: '1d20', firstSide: 'players' },
  'builtin:cyberpunkred': { mode: 'turn-order', roll: '1d10', firstSide: 'players' },
  'builtin:dnd5e': {
    mode: 'turn-order', roll: '1d20', firstSide: 'players',
    modifier: { field: 'initiative' }, modifierFallback: { field: 'stats.1', abilityScore: true },
  },
  'builtin:pathfinder2e': { mode: 'turn-order', roll: '1d20', firstSide: 'players', modifier: { field: 'initiative' } },
  // Atlas 0.9: B/X group initiative, each side rolling 1d6 every round.
  'builtin:ose': { mode: 'sides', roll: '1d20', firstSide: 'players', sideRoll: '1d6' },
};

const DICE_GROUP = /^([1-9]\d?)?d([2-9]|[1-9]\d{1,2})$/i;

/** Count and sides of one dice group such as `2d6`; null when it is none. */
export function parseDiceGroup(roll: string): { count: number; sides: number } | null {
  const match = DICE_GROUP.exec(roll.trim());
  return match ? { count: Number(match[1] ?? '1'), sides: Number(match[2]) } : null;
}

function parseSource(raw: unknown): ModifierSource | undefined {
  if (!isObj(raw) || typeof raw.field !== 'string' || raw.field.trim() === '') return undefined;
  return { field: raw.field.trim(), ...(raw.abilityScore === true && { abilityScore: true as const }) };
}

/**
 * Stored rules (`settings.initiative`), or undefined when they are none. What Tabletop does not read (Atlas 0.9's
 * sides, side rolls, deck) is kept as stored, for Atlas.
 */
export function parseInitiativeRules(raw: unknown): InitiativeRules | undefined {
  if (!isObj(raw)) return undefined;
  const { mode, roll, firstSide } = raw;
  if ((mode !== 'turn-order' && mode !== 'sides' && mode !== 'cards') || !isSide(firstSide)) return undefined;
  if (typeof roll !== 'string' || parseDiceGroup(roll) === null) return undefined;
  const modifier = parseSource(raw.modifier);
  const modifierFallback = parseSource(raw.modifierFallback);
  const kept = { ...raw };
  delete kept.modifier;
  delete kept.modifierFallback;
  return { ...kept, mode, roll: roll.trim(), firstSide, ...(modifier && { modifier }), ...(modifierFallback && { modifierFallback }) };
}

/**
 * A collection's rules: its own, else those of the game system it was set from (one of Atlas's built-in ones, or one of
 * the user's `presets`, as Atlas 0.21 reads them for the players too), else the default.
 */
export function collectionInitiativeRules(
  settings: { initiative?: unknown; systemPresetId?: unknown } | null,
  presets: ReadonlyArray<{ id: string; initiative?: unknown }> = [],
): InitiativeRules {
  const own = parseInitiativeRules(settings?.initiative);
  if (own) return own;
  const id = typeof settings?.systemPresetId === 'string' ? settings.systemPresetId : undefined;
  const builtIn = id === undefined ? undefined : PRESET_RULES[id];
  if (builtIn) return structuredClone(builtIn);
  const users = id === undefined ? undefined : parseInitiativeRules(presets.find((preset) => preset.id === id)?.initiative);
  return users ?? { ...DEFAULT_INITIATIVE_RULES };
}

// ── Sides ───────────────────────────────────────────────────────────────────

export const SIDE_LABELS: Record<InitiativeSide, string> = { players: 'Players', opponents: 'Opponents' };

/** A side's name: a built-in one's label, a named one's name (from the fight's order or the rules). */
export function sideLabel(id: SideId, named: ReadonlyArray<{ id: SideId; name?: string }> = []): string {
  if (isSide(id)) return SIDE_LABELS[id];
  return named.find((side) => side.id === id)?.name ?? id;
}

/**
 * The sides of a fight by sides in the order they act: Atlas 0.9's order when set, else the two built-in ones. Before a fight
 * the order the GM dragged the sides into (Atlas 0.19's `sideOrder`) comes first, as Atlas's list shows them (`listedSides`).
 */
export function fightSides(state: Pick<InitiativeState, 'sides'> & { sideOrder?: unknown }, rules: InitiativeRules): SideId[] {
  const order = state.sides?.order ?? (state.sides ? undefined : rules.sides);
  const sides = order && order.length > 0 ? order.map((side) => side.id) : sidesInOrder(state.sides?.first ?? rules.firstSide);
  if (state.sides || !Array.isArray(state.sideOrder)) return sides;
  const dragged = state.sideOrder.filter((id): id is SideId => typeof id === 'string');
  return inSideOrder(sides.map((id) => ({ id })), dragged).map((side) => side.id);
}

export function otherSide(side: InitiativeSide): InitiativeSide {
  return side === 'players' ? 'opponents' : 'players';
}

export function sidesInOrder(first: InitiativeSide): [InitiativeSide, InitiativeSide] {
  return [first, otherSide(first)];
}

/** Whether the list groups the combatants by side: a running fight keeps its mode, else the rules decide (Atlas's own rule). */
export function listedBySides(initiative: Pick<InitiativeState, 'isActive' | 'sides'>, rules: InitiativeRules): boolean {
  return atlasListedBySides(initiative as never, rules as never);
}

/**
 * A token's side, by Atlas's own rule (`initiative/sides.ts`): the one the GM gave it where `known` has it (the fight's
 * sides; the two built-in ones by default), else the players' for a token that sees, else the opponents'.
 */
export function sideOf(token: { side: SideId | null; sees: boolean } | undefined, known?: readonly SideId[]): SideId {
  if (!token) return 'opponents';
  return atlasSideOf({ side: token.side ?? undefined, vision: { enabled: token.sees } } as never, known as never) as SideId;
}

// ── Modifiers and the edit popup ────────────────────────────────────────────

const SIGNED_WHOLE = /^[+\-−]?\d{1,9}$/;

/** A whole number with an optional sign (the typographic minus counts); anything else is none. */
export function parseInitiativeModifier(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim().replace('−', '-');
  return SIGNED_WHOLE.test(text) ? Number(text) : null;
}

/** The GM's own modifier on an entry, 0 included when set by hand; a plain 0 is none. */
export function ownModifier(entry: Pick<InitiativeEntry, 'initiativeModifier' | 'modifierByHand'>): number | undefined {
  return entry.modifierByHand || entry.initiativeModifier !== 0 ? entry.initiativeModifier : undefined;
}

/** The modifier field as the popup opens: the GM's own, empty where there is none. */
export function modifierText(entry: Pick<InitiativeEntry, 'initiativeModifier' | 'modifierByHand'>): string {
  const own = ownModifier(entry);
  return own === undefined ? '' : String(own);
}

/** A confirmed popup's changes: the total where it is a whole number; the modifier set, or cleared when emptied. */
export function initiativeEdit(totalText: string, modifierInput: string): Extract<InitiativeAction, { type: 'edit' }>['changes'] {
  const total = parseInitiativeModifier(totalText);
  const modifier = modifierInput.trim() === '' ? null : parseInitiativeModifier(modifierInput);
  return {
    ...(total !== null && { initiative: total }),
    ...(modifierInput.trim() === ''
      ? { initiativeModifier: 0, modifierByHand: undefined }
      : modifier !== null && { initiativeModifier: modifier, modifierByHand: true as const }),
  };
}

/** A statblock key without case, spaces, underscores and hyphens: `Max Stress` and `max_stress` are one field. */
const normalizedKey = (key: string): string => key.toLowerCase().replace(/[\s_-]/g, '');

/** A dotted path (`initiative`, `stats.1`) in a statblock's fields, a key matched however it is spelled. */
export function resolveField(record: Readonly<Record<string, unknown>>, path: string): unknown {
  let value: unknown = record;
  for (const part of path.split('.').map((piece) => piece.trim()).filter(Boolean)) {
    if (Array.isArray(value)) value = /^\d+$/.test(part) ? value[Number(part)] : undefined;
    else if (isObj(value)) {
      const key = part in value ? part : Object.keys(value).find((candidate) => normalizedKey(candidate) === normalizedKey(part));
      value = key === undefined ? undefined : value[key];
    } else return undefined;
  }
  return value;
}

function readSource(fields: Record<string, unknown>, source: ModifierSource | undefined): number | null {
  if (!source) return null;
  const value = parseInitiativeModifier(resolveField(fields, source.field));
  return value !== null && source.abilityScore ? Math.floor((value - 10) / 2) : value;
}

/** The modifier a statblock holds where the rules read it (their field, else their fallback); null where none does. */
export function statblockModifier(fields: Record<string, unknown>, rules: Pick<InitiativeRules, 'modifier' | 'modifierFallback'>): number | null {
  // Before the fallback, Fantasy Statblocks' own initiative modifier (`modifier`), as Atlas 0.9 reads it.
  return readSource(fields, rules.modifier) ?? readSource(fields, { field: 'modifier' }) ?? readSource(fields, rules.modifierFallback);
}

/** The total of a dice group; a d20 where `roll` is none. */
export function rollInitiativeDice(roll: string, random: () => number): number {
  const { count, sides } = parseDiceGroup(roll) ?? { count: 1, sides: 20 };
  let total = 0;
  for (let die = 0; die < count; die++) total += Math.floor(random() * sides) + 1;
  return total;
}

// ── The state ───────────────────────────────────────────────────────────────

export function emptyInitiative(): InitiativeState {
  return { entries: [], currentIndex: -1, round: 0, isActive: false, config: { autoSort: true } };
}

const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** The tracker as a map file holds it, defaulted as Atlas defaults it; entries without an id are left out. Entries without a token (Atlas 0.18's party members and enemies) are kept, so
 * indices equal Atlas's. */
export function readInitiative(raw: unknown): InitiativeState {
  if (!isObj(raw)) return emptyInitiative();
  const entries = (Array.isArray(raw.entries) ? raw.entries : []).filter(isObj)
    .filter((entry) => typeof entry.id === 'string')
    .map((entry, index): InitiativeEntry => ({
      ...entry,
      id: entry.id as string,
      ...(typeof entry.tokenId === 'string' ? { tokenId: entry.tokenId } : {}),
      name: typeof entry.name === 'string' ? entry.name : 'Token',
      initiative: num(entry.initiative, 0),
      initiativeModifier: num(entry.initiativeModifier, 0),
      imagePath: typeof entry.imagePath === 'string' ? entry.imagePath : '',
      isActive: entry.isActive === true,
      isNPC: entry.isNPC !== false,
      order: num(entry.order, index),
    }));
  // Atlas 0.9's side turn may be a named side's, with the order and rolls beside it: kept as written.
  const sides = isObj(raw.sides) && isSide(raw.sides.first) && typeof raw.sides.active === 'string'
    ? { ...raw.sides, first: raw.sides.first, active: raw.sides.active } as InitiativeState['sides']
    : undefined;
  const config = isObj(raw.config) ? raw.config : {};
  const isActive = raw.isActive === true;
  const currentIndex = num(raw.currentIndex, -1);
  return {
    ...raw,
    entries: sides || !isActive ? entries : withTurnMark(entries, raw.currentIndex),
    currentIndex,
    round: num(raw.round, 0),
    isActive,
    config: { ...config, autoSort: config.autoSort !== false },
    ...(sides ? { sides } : {}),
  };
}

/**
 * The entries of a running fight in turn order or by cards with the turn's mark where Atlas 0.21 has it in memory
 * (`initiativeFile.ts`): the entry carrying `isActive`. A file (and an Atlas before 0.21) may have the turn's place in
 * `currentIndex` alone, nobody carrying it, while the combatant with it delayed or left: the entry it goes on from carries
 * it then, read as Atlas 0.21 reads it (from the last place or past it, the last entry). Atlas 0.21's store has no
 * `currentIndex`, and its entries carry the mark already.
 */
function withTurnMark(entries: InitiativeEntry[], currentIndex: unknown): InitiativeEntry[] {
  if (entries.some((entry) => entry.isActive)) return entries;
  const place = Number(currentIndex);
  const waitsAt = place >= entries.length - 1 ? entries.at(-1) : Number.isInteger(place) && place >= 0 ? entries[place] : undefined;
  return waitsAt ? entries.map((entry) => (entry === waitsAt ? { ...entry, isActive: true } : entry)) : entries;
}

/** The combatants in the order the tracker lists them. */
export function sortedEntries(state: InitiativeState): InitiativeEntry[] {
  return [...state.entries].sort((a, b) => a.order - b.order);
}

/** Whether the turn an entry carries is its own (Atlas 0.21's `holdsTurn`): a combatant that delayed only keeps the turn's place. */
export function holdsTurn(entry: Pick<InitiativeEntry, 'isActive' | 'delayed'>): boolean {
  return entry.isActive && entry.delayed !== true;
}

/** What the turn of a fight by sides needs to know of a combatant: its side, and whether it is defeated. */
export interface SideTurnReader {
  side(entry: InitiativeEntry): SideId;
  defeated(entry: InitiativeEntry): boolean;
}

/**
 * How a fight by sides on the board reads its combatants: a party member is the players'; a token's side is its own where
 * the fight knows it (`sideOf`); an enemy without a token the opponents'. `defeated` says whether a token's resources
 * defeat it, as its card's skull shows.
 */
export function sideTurnOf(
  state: InitiativeState,
  rules: InitiativeRules,
  tokens: ReadonlyArray<{ id: string; side: SideId | null; sees: boolean }>,
  defeated: (tokenId: string) => boolean,
): SideTurnReader {
  const known = fightSides(state, rules);
  const byId = new Map(tokens.map((token) => [token.id, token]));
  return {
    side: (entry) => (entry.partyMemberId !== undefined ? 'players' : sideOf(entry.tokenId === undefined ? undefined : byId.get(entry.tokenId), known)),
    defeated: (entry) => entry.tokenId !== undefined && defeated(entry.tokenId),
  };
}

/**
 * The combatants whose turn it is while a fight runs, as Atlas 0.21 holds the turn (`turnHolders.ts`): in turn order or by
 * cards the one that carries the turn and has not delayed (none while the turn waits at a delayed one); by sides every
 * combatant on a side with the turn (tied sides share it) that acts this round: neither sitting out, delayed nor defeated.
 * By sides nobody carries the turn, so without `bySides` to read the sides by, nobody holds it.
 */
export function currentEntries(state: InitiativeState, bySides?: SideTurnReader): InitiativeEntry[] {
  if (!state.isActive) return [];
  const fight = state.sides;
  if (fight) {
    if (!bySides) return [];
    const turn = new Set<SideId>(activeSides(fight as never, state.round));
    return state.entries.filter((entry) => entry.sitsOut !== true && entry.delayed !== true && turn.has(bySides.side(entry)) && !bySides.defeated(entry));
  }
  const holder = state.entries.find(holdsTurn);
  return holder ? [holder] : [];
}

/**
 * What tells one turn from the next (the horn sounds on it): the round and who holds it, the combatant's entry or by sides
 * the sides with the turn (Atlas's `turnKey`).
 */
export function turnAnnouncement(state: InitiativeState): { key: string } | null {
  if (!state.isActive) return null;
  const fight = state.sides;
  if (fight) return { key: `${state.round}:s:${[...activeSides(fight as never, state.round)].sort().join(',')}` };
  const holder = state.entries.find(holdsTurn);
  return holder ? { key: `${state.round}:e:${holder.id}` } : null;
}

/** The tokens of the combatants holding their turn back, while a fight runs. */
export function delayedTokens(state: InitiativeState): string[] {
  return state.isActive ? state.entries.flatMap((entry) => (entry.delayed === true && entry.tokenId !== undefined ? [entry.tokenId] : [])) : [];
}

/** The tokens of the combatants whose turn it is: a party member or an enemy without a token has none to light. */
export function currentTokenIds(state: InitiativeState, bySides?: SideTurnReader): string[] {
  return currentEntries(state, bySides).flatMap((entry) => (entry.tokenId === undefined ? [] : [entry.tokenId]));
}
