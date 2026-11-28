/**
 * Atlas's writes of a scene's objects, whichever Atlas is running. Atlas 0.21 has one add, change and removal for every
 * kind (`addObject`, `patchObject`, `removeObjects`, in its `sceneObjectsSlice`), each one write and so one undo step, and
 * no longer has the actions of each kind that 0.20 and before had (`addWall`, `updateLight`, `deleteMeasure`,
 * `removeMapObjects`…). These ask for the 0.21 action first and fall back on the older one, so the board writes through
 * Atlas's own actions on every Atlas it supports. Each says beforehand whether the running Atlas can (`can…`), so a
 * caller refuses with a reason instead of writing half.
 */

/** The kinds the board adds, changes or removes. */
export type AddedKind = 'walls' | 'lights';
export type PatchedKind = 'walls' | 'lights' | 'pins' | 'measures' | 'mapFeatures';
export type RemovedKind = 'tokens' | 'walls' | 'lights' | 'liquids' | 'mapFeatures' | 'measures' | 'mapObjects';

type Fn = (...args: never[]) => unknown;
/** Atlas's store state, of any version: read by the names of its actions. */
type Store = object;

const fn = (state: Store, name: string): Fn | undefined => {
  const member = (state as Readonly<Record<string, unknown>>)[name];
  return typeof member === 'function' ? (member as Fn) : undefined;
};

/** Atlas 0.20's action that adds one object of each kind. */
const LEGACY_ADD: Readonly<Record<AddedKind, string>> = { walls: 'addWall', lights: 'addLight' };
/** Atlas 0.20's action that changes one object of each kind (a field given as undefined is removed, as `patchObject` does). */
const LEGACY_PATCH: Readonly<Record<PatchedKind, string>> = {
  walls: 'updateWall', lights: 'updateLight', pins: 'updateNotePin', measures: 'updateMeasure', mapFeatures: 'updateMapFeature',
};
/**
 * Atlas 0.20's removal of each kind: an action taking every id at once where it had one (`deleteTokens`, `deleteWalls`,
 * `removeMapObjects`, which takes tokens, drawings, texts, pins and stairs), else one taking one id.
 */
const LEGACY_REMOVE: Readonly<Record<RemovedKind, { many?: string; one?: string }>> = {
  tokens: { many: 'deleteTokens' },
  walls: { many: 'deleteWalls' },
  lights: { one: 'deleteLight' },
  liquids: { one: 'deleteLiquid' },
  mapFeatures: { one: 'deleteMapFeature' },
  measures: { one: 'deleteMeasure' },
  mapObjects: { many: 'removeMapObjects' },
};

export function canAdd(state: Store, kind: AddedKind): boolean {
  return fn(state, 'addObject') !== undefined || fn(state, LEGACY_ADD[kind]) !== undefined;
}

/** Adds an object of `kind` as Atlas's own tool would (Atlas gives its id and places it on the level shown); its id. */
export function addObject(state: Store, kind: AddedKind, data: Record<string, unknown>): string {
  const add = fn(state, 'addObject');
  if (add) return (add as unknown as (kind: string, data: object) => string)(kind, data);
  const legacy = fn(state, LEGACY_ADD[kind]);
  if (!legacy) throw new Error(`Atlas cannot add ${kind}`);
  return (legacy as unknown as (data: object) => string)(data);
}

export function canPatch(state: Store, kind: PatchedKind): boolean {
  return fn(state, 'patchObject') !== undefined || fn(state, LEGACY_PATCH[kind]) !== undefined;
}

/** Changes an object of `kind`; a field given as undefined is removed. */
export function patchObject(state: Store, kind: PatchedKind, id: string, changes: Record<string, unknown>): void {
  const patch = fn(state, 'patchObject');
  if (patch) return void (patch as unknown as (kind: string, id: string, changes: object) => void)(kind, id, changes);
  const legacy = fn(state, LEGACY_PATCH[kind]);
  if (!legacy) throw new Error(`Atlas cannot change ${kind}`);
  (legacy as unknown as (id: string, changes: object) => void)(id, changes);
}

export function canRemove(state: Store, kind: RemovedKind): boolean {
  const { many, one } = LEGACY_REMOVE[kind];
  return fn(state, 'removeObjects') !== undefined || (many !== undefined && fn(state, many) !== undefined) || (one !== undefined && fn(state, one) !== undefined);
}

/**
 * Removes objects of `kind` by id, with what Atlas takes along (a token's auras; on 0.21 its combatant too). On 0.21 and
 * with an action taking every id this is one write; an older Atlas's removal of one id is called for each.
 */
export function removeObjects(state: Store, kind: RemovedKind, ids: readonly string[]): void {
  if (ids.length === 0) return;
  const remove = fn(state, 'removeObjects');
  if (remove) return void (remove as unknown as (ids: readonly string[]) => void)([...ids]);
  const { many, one } = LEGACY_REMOVE[kind];
  const all = many === undefined ? undefined : fn(state, many);
  if (all) return void (all as unknown as (ids: string[]) => void)([...ids]);
  const each = one === undefined ? undefined : fn(state, one);
  if (!each) throw new Error(`Atlas cannot remove ${kind}`);
  for (const id of ids) (each as unknown as (id: string) => void)(id);
}
