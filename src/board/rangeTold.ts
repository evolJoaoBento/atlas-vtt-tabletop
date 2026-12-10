/**
 * What players are told of the GM's range marks (the rings of Ranges, the range check): Atlas Online's `RangeMarksState`
 * (`online/protocol/marks.ts`) worked out by the rule of its `GmRanges.shown` (`online/gm/gmRanges.ts`): nothing while the
 * GM measures for themselves, a mark that stands on tokens only while the players see every one of them and saw them when
 * it was first shown (`playersSeeMeasure`), at most 8 rings of a reach in (0, 100000] cells, text cut to 80 characters,
 * a colour only where a ring has its own, `loose` where tokens stand anywhere. The wire has no token ids, so the ids go
 * beside the state, never on the wire: Connect checks them against what it projects to each player.
 */
import { playersSeeMeasure, type MeasureOrigin, type TokenSeen } from '../atlasPort/app/vision/measureOrigin';
import type { RangeOrigin } from '../atlasPort/app/measure/rangeOutline';
import type { RangeRing } from '../atlasPort/app/measure/rangeRings';
import type { PlacedToken } from '../atlasPort/app/measure/tokenDistance';

export const MAX_MARK_RANGE_RINGS = 8;
export const MAX_RANGE_REACH = 100_000;
export const MAX_RANGE_TEXT = 80;

export interface RangePlace { x: number; y: number; size?: number }
export interface RangeRingState { reach: number; label: string; color?: string }
export interface RangeMarksState {
  rings?: { at: RangePlace; rings: RangeRingState[] };
  check?: { from: RangePlace; to: RangePlace; text: string };
  loose?: true;
}

/**
 * Which view of its map a told set belongs to, besides the map's path: the level the GM's board shows (null for a scene
 * with no more than one level) and the scene tab holding the map (Atlas's tab id, as Connect's snapshot names it; absent
 * where the board cannot tell). Connect gives players a told set only for the scene it sends them: the same level, and the
 * same tab where both say one. A set with no view is told for the map's path only, as before.
 */
export interface ToldView { level: string | null; scene?: string | null }

/** The level a board shows as a told view names it: null for a scene with no more than one level (Connect's snapshot has no level stack then). */
export const toldLevel = (levelCount: number, level: string | null): string | null => (levelCount > 1 ? level : null);

/** The state, the tokens each mark stands on, and the GM's colour (`#rrggbb`) for what has none of its own. */
export interface ToldRanges {
  state: RangeMarksState;
  /** The view of the map these marks were made on (`ToldView`). */
  view?: ToldView;
  rings: string[];
  check: string[];
  color?: string;
}

export interface ToldInput {
  /** The GM measures for themselves (the Players switch is off). */
  hidden: boolean;
  rings: { at: RangeOrigin; rings: readonly RangeRing[]; origin: MeasureOrigin | null } | null;
  check: { from: PlacedToken; to: PlacedToken; text: string; origin: MeasureOrigin | null } | null;
  loose: boolean;
  seen: TokenSeen;
  color?: string | null;
}

const cut = (text: string): string => text.slice(0, MAX_RANGE_TEXT);
const place = ({ x, y, size }: { x: number; y: number; size?: number | undefined }): RangePlace => (size === undefined ? { x, y } : { x, y, size });
const HEX = /^#[0-9a-fA-F]{6}$/;

export function toldRanges(input: ToldInput): ToldRanges | null {
  if (input.hidden) return null;
  const sees = (origin: MeasureOrigin | null): boolean => origin !== null && playersSeeMeasure({ origin }, input.seen);
  const { rings, check } = input;
  const told: RangeRingState[] = rings && sees(rings.origin)
    ? rings.rings.slice(0, MAX_MARK_RANGE_RINGS).filter((ring) => ring.reach > 0 && ring.reach <= MAX_RANGE_REACH)
      .map((ring) => ({ reach: ring.reach, label: cut(ring.label), ...(ring.color !== null && { color: ring.color }) }))
    : [];
  const shownRings = rings && told.length > 0 ? { at: place(rings.at), rings: told } : undefined;
  const shownCheck = check && sees(check.origin) ? { from: place(check.from), to: place(check.to), text: cut(check.text) } : undefined;
  if (shownRings === undefined && shownCheck === undefined) return null;
  const state: RangeMarksState = { ...(shownRings && { rings: shownRings }), ...(shownCheck && { check: shownCheck }), ...(input.loose && { loose: true as const }) };
  return {
    state,
    rings: shownRings && rings?.origin ? [...rings.origin.tokenIds] : [],
    check: shownCheck && check?.origin ? [...check.origin.tokenIds] : [],
    ...(input.color && HEX.test(input.color) ? { color: input.color } : {}),
  };
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_RANGE_TEXT;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function readPlace(value: unknown): RangePlace | null {
  if (!isRecord(value) || !finite(value.x) || !finite(value.y)) return null;
  if (value.size === undefined) return { x: value.x, y: value.y };
  return finite(value.size) && value.size > 0 && value.size <= MAX_RANGE_REACH ? { x: value.x, y: value.y, size: value.size } : null;
}

function readRing(value: unknown): RangeRingState | null {
  if (!isRecord(value) || !isText(value.label) || !finite(value.reach) || value.reach <= 0 || value.reach > MAX_RANGE_REACH) return null;
  if (value.color !== undefined && (typeof value.color !== 'string' || !HEX.test(value.color))) return null;
  return { reach: value.reach, label: value.label, ...(typeof value.color === 'string' && { color: value.color }) };
}

/**
 * The marks a scene carries (`PlayerScene.ranges`) as Atlas's `parseRanges` reads them: null for none and for anything
 * malformed (left out, the scene beside it still reads); `color` is the sender's, where the scene has one.
 */
export function readToldRanges(value: unknown): (RangeMarksState & { color?: string }) | null {
  if (!isRecord(value)) return null;
  let rings: RangeMarksState['rings'];
  if (isRecord(value.rings) && Array.isArray(value.rings.rings) && value.rings.rings.length > 0 && value.rings.rings.length <= MAX_MARK_RANGE_RINGS) {
    const at = readPlace(value.rings.at);
    const each = value.rings.rings.map(readRing);
    if (at && each.every((ring): ring is RangeRingState => ring !== null)) rings = { at, rings: each };
  }
  let check: RangeMarksState['check'];
  if (isRecord(value.check) && isText(value.check.text)) {
    const from = readPlace(value.check.from);
    const to = readPlace(value.check.to);
    if (from && to) check = { from, to, text: value.check.text };
  }
  if (!rings && !check) return null;
  return { ...(rings && { rings }), ...(check && { check }), ...(value.loose === true && { loose: true as const }), ...(typeof value.color === 'string' && HEX.test(value.color) ? { color: value.color } : {}) };
}
