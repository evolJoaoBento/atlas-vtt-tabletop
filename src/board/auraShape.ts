/**
 * An aura as the board draws it: the shape Atlas places around its token (`placeAura`, `auraArea.ts`) and not the circle its two
 * points hold. On a grid where tokens stand on cells it is the token's cells grown by the aura's reach under the map's diagonal
 * rule (a stepped square under equidistant diagonals, a ring of hexes on a hex grid); where tokens stand anywhere it is the
 * circle that far from the token's edge. Worked out from the token whenever it is asked, so a token that moves or changes
 * size takes its aura with it; nothing is written. The result is a flat mark (`TemplateMark.outline`) that the board draws,
 * cuts by walls, stands in 3D and tells Connect's players about like any other area.
 */
import { isAura, readMeasure } from '../atlasPort/app/measure/keptMeasures';
import { placeAura, type AuraRules, type PlacedAura } from '../atlasPort/app/measure/auraArea';
import type { KeptAura } from '../atlasPort/app/measure/measureTypes';
import type { ShapedArea } from '../atlasPort/app/measure/measureGeometry';
import type { TokenGrid } from '../atlasPort/app/measure/tokenDistance';
import type { TemplateOutline } from './playerTools';

type Place = { x: number; y: number };

/** What an aura is placed from: the tokens (centre and size), the grid they stand on and the map's rules. */
export interface AuraSetting {
  tokens: ReadonlyMap<string, { x: number; y: number; size: number }>;
  grid: TokenGrid;
  rules: AuraRules;
}

/** What auras are placed from on the map a board shows: its tokens, its grid (Snap decides whether tokens stand on cells) and the map's rules. */
export function auraSettingOfMap(map: { tokens: ReadonlyArray<{ id: string; x: number; y: number; size: number }>; grid: { type: TokenGrid['type']; size: number; offsetX: number; offsetY: number; snap: boolean } }, rules: AuraRules): AuraSetting {
  return {
    tokens: new Map(map.tokens.map((token) => [token.id, { x: token.x, y: token.y, size: token.size }] as const)),
    grid: { type: map.grid.type, size: map.grid.size, offsetX: map.grid.offsetX, offsetY: map.grid.offsetY, snapToGrid: map.grid.snap },
    rules,
  };
}

/** An aura as a mark draws it. */
export interface AuraMark {
  /** The token's middle. */
  start: Place;
  /** Where its far handle stands: on its outline, the way its points lie. */
  end: Place;
  outline: TemplateOutline;
}

/** The outline of a shape, as plain numbers: the same object for the same shape. */
const outlines = new WeakMap<ShapedArea, TemplateOutline>();

function outlineOf(shaped: ShapedArea): TemplateOutline {
  let outline = outlines.get(shaped);
  if (!outline) {
    outline = {
      origin: { x: shaped.origin.x, y: shaped.origin.y }, towards: { x: shaped.towards.x, y: shaped.towards.y }, reach: shaped.reach,
      rings: shaped.rings.map((ring) => ring.map((point) => ({ x: point.x, y: point.y }))),
    };
    outlines.set(shaped, outline);
  }
  return outline;
}

/** What a placed aura is as a mark. */
export function auraMarkOf(placed: PlacedAura): AuraMark | null {
  if (!placed.shaped.rings.some((ring) => ring.length > 2)) return null;
  return { start: { x: placed.token.x, y: placed.token.y }, end: { x: placed.end.x, y: placed.end.y }, outline: outlineOf(placed.shaped) };
}

/** Places auras, remembering how each was placed last so that one whose token stands on the same cells is worked out once. */
export class AuraShapes {
  private readonly placed = new Map<string, PlacedAura>();

  /** The aura `aura` (a kept measurement that follows a token) as it lies around its token now; null where it is no aura, its token is not here or it has no shape. */
  place(id: string, aura: KeptAura, setting: AuraSetting): PlacedAura | null {
    const token = setting.tokens.get(aura.follows);
    const placed = token ? placeAura(aura, token, setting.grid, setting.rules, this.placed.get(id) ?? null) : null;
    if (placed) this.placed.set(id, placed);
    else this.placed.delete(id);
    return placed;
  }

  /** `record` (one of the map's measures, as Atlas keeps it) as a mark; null where it is no aura or has no place. */
  mark(id: string, record: unknown, setting: AuraSetting): AuraMark | null {
    const kept = readMeasure(id, record);
    if (!kept || !isAura(kept)) return null;
    const placed = this.place(id, kept, setting);
    return placed ? auraMarkOf(placed) : null;
  }

  /** Forgets the auras not among `ids`. */
  keep(ids: ReadonlySet<string>): void {
    for (const id of this.placed.keys()) if (!ids.has(id)) this.placed.delete(id);
  }
}
